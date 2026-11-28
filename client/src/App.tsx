import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { Icon, Logo, Wordmark } from './components/Brand';
import { ChatView } from './components/ChatView';
import { MemoryView, RoutinesView, SettingsView } from './components/Panels';
import { PinGate } from './components/PinGate';
import type { Conversation, Settings, View } from './types';

const ACTIVE_KEY = 'diddlerrr.conversation';

function ago(timestamp: number): string {
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

export function App() {
  const [auth, setAuth] = useState<'loading' | 'pin' | 'ready'>('loading');
  const [view, setView] = useState<View>('chat');
  const [sidebar, setSidebar] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(sessionStorage.getItem(ACTIVE_KEY));
  const [settings, setSettings] = useState<Settings | null>(null);
  const [ollamaUp, setOllamaUp] = useState<boolean | null>(null);
  const [toast, setToast] = useState('');
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((current) => (current === message ? '' : current)), 3400);
  }, []);

  const refreshConversations = useCallback(() => {
    api<Conversation[]>('/api/conversations')
      .then(setConversations)
      .catch((error: Error) => notify(error.message));
  }, [notify]);

  useEffect(() => {
    const onLock = () => setAuth('pin');
    window.addEventListener('diddlerrr-unauthorized', onLock);
    return () => window.removeEventListener('diddlerrr-unauthorized', onLock);
  }, []);

  useEffect(() => {
    api<{ pinRequired: boolean; authenticated: boolean }>('/api/auth/status')
      .then((status) => setAuth(status.pinRequired && !status.authenticated ? 'pin' : 'ready'))
      .catch(() => setAuth('ready'));
  }, []);

  useEffect(() => {
    if (auth !== 'ready') return;
    api<Settings>('/api/settings').then(setSettings).catch((error: Error) => notify(error.message));
    refreshConversations();
  }, [auth, notify, refreshConversations]);

  useEffect(() => {
    if (auth !== 'ready') return;
    let stop = false;
    const tick = () => {
      api<{ ollama: boolean }>('/api/health')
        .then((health) => {
          if (!stop) setOllamaUp(health.ollama);
        })
        .catch(() => {
          if (!stop) setOllamaUp(false);
        });
    };
    tick();
    const timer = window.setInterval(tick, 20000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [auth]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        openChat(null);
      }
      if (event.key === 'Escape') setSidebar(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function openChat(id: string | null) {
    setActiveId(id);
    if (id) sessionStorage.setItem(ACTIVE_KEY, id);
    else sessionStorage.removeItem(ACTIVE_KEY);
    setView('chat');
    setSidebar(false);
    setEditing(false);
  }

  function openView(next: View) {
    setView(next);
    setSidebar(false);
  }

  const active = conversations.find((conversation) => conversation.id === activeId);

  if (auth === 'loading') {
    return (
      <main className="pin-screen">
        <Logo size={64} />
        <Wordmark />
      </main>
    );
  }
  if (auth === 'pin') return <PinGate onUnlock={() => setAuth('ready')} />;

  return (
    <div className="app">
      <aside className={sidebar ? 'sidebar open' : 'sidebar'}>
        <div className="side-top">
          <Logo size={34} />
          <div>
            <Wordmark />
            <p className="side-tag">On this PC</p>
          </div>
        </div>
        <button type="button" className="btn primary new-chat" onClick={() => openChat(null)}>
          <Icon name="plus" />
          New chat
        </button>
        <div className="conv-list">
          {conversations.map((conversation) => (
            <div key={conversation.id} className={conversation.id === activeId && view === 'chat' ? 'conv active' : 'conv'}>
              <button type="button" onClick={() => openChat(conversation.id)}>
                <span>{conversation.title}</span>
                <time>{ago(conversation.updatedAt)}</time>
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Delete ${conversation.title}`}
                onClick={() => {
                  void api(`/api/conversations/${conversation.id}`, { method: 'DELETE' }).then(() => {
                    setConversations((current) => current.filter((item) => item.id !== conversation.id));
                    if (activeId === conversation.id) openChat(null);
                  });
                }}
              >
                <Icon name="close" />
              </button>
            </div>
          ))}
          {!conversations.length ? <p className="hint side-empty">Chats you start will sit here.</p> : null}
        </div>
        <nav className="side-nav">
          <SideLink view="memory" current={view} onClick={openView} label="Memory" />
          <SideLink view="routines" current={view} onClick={openView} label="Routines" />
          <SideLink view="settings" current={view} onClick={openView} label="Settings" />
        </nav>
      </aside>
      {sidebar ? <button type="button" className="backdrop" aria-label="Close menu" onClick={() => setSidebar(false)} /> : null}
      <main className="main">
        <header className="topbar">
          <button type="button" className="icon-btn menu-btn" aria-label="Open chats" onClick={() => setSidebar(true)}>
            <Icon name="menu" />
          </button>
          <div className="top-title">
            {view === 'chat' ? (
              editing ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!activeId || !title.trim()) return;
                    void api<Conversation>(`/api/conversations/${activeId}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ title: title.trim() }),
                    }).then((conversation) => {
                      setConversations((current) => current.map((item) => (item.id === conversation.id ? conversation : item)));
                      setEditing(false);
                    });
                  }}
                >
                  <input value={title} onChange={(event) => setTitle(event.target.value)} aria-label="Chat title" autoFocus />
                </form>
              ) : (
                <button
                  type="button"
                  className="title-button"
                  onClick={() => {
                    if (!active) return;
                    setTitle(active.title);
                    setEditing(true);
                  }}
                >
                  {active?.title ?? 'New chat'}
                </button>
              )
            ) : (
              <strong>{view === 'memory' ? 'Memory' : view === 'routines' ? 'Routines' : 'Settings'}</strong>
            )}
            <span className={ollamaUp ? 'dot on' : 'dot off'} title={ollamaUp ? 'Ollama is reachable' : 'Ollama is not reachable'} />
          </div>
          <button type="button" className="model-pill" onClick={() => openView('settings')}>
            {settings?.model || 'No model'}
          </button>
        </header>
        <section className={view === 'chat' ? 'stage' : 'stage hidden'}>
          <ChatView
            conversationId={activeId}
            settings={settings}
            onConversation={(id) => {
              setActiveId(id);
              if (id) sessionStorage.setItem(ACTIVE_KEY, id);
              refreshConversations();
            }}
            onNotify={notify}
          />
        </section>
        {view === 'memory' ? (
          <section className="stage scroll">
            <MemoryView onNotify={notify} />
          </section>
        ) : null}
        {view === 'routines' ? (
          <section className="stage scroll">
            <RoutinesView onNotify={notify} />
          </section>
        ) : null}
        {view === 'settings' && settings ? (
          <section className="stage scroll">
            <SettingsView settings={settings} onChange={setSettings} onNotify={notify} />
          </section>
        ) : null}
      </main>
      <nav className="tabbar">
        <Tab view="chat" current={view} label="Chat" onClick={openView} />
        <Tab view="memory" current={view} label="Memory" onClick={openView} />
        <Tab view="routines" current={view} label="Routines" onClick={openView} />
        <Tab view="settings" current={view} label="Settings" onClick={openView} />
      </nav>
      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

function SideLink({
  view,
  current,
  label,
  onClick,
}: {
  view: View;
  current: View;
  label: string;
  onClick: (view: View) => void;
}) {
  const icon = view === 'memory' ? 'memory' : view === 'routines' ? 'routines' : 'settings';
  return (
    <button type="button" className={current === view ? 'active' : ''} onClick={() => onClick(view)}>
      <Icon name={icon} />
      {label}
    </button>
  );
}

function Tab({
  view,
  current,
  label,
  onClick,
}: {
  view: View;
  current: View;
  label: string;
  onClick: (view: View) => void;
}) {
  const icon = view === 'chat' ? 'chat' : view === 'memory' ? 'memory' : view === 'routines' ? 'routines' : 'settings';
  return (
    <button type="button" className={current === view ? 'active' : ''} onClick={() => onClick(view)}>
      <Icon name={icon} />
      {label}
    </button>
  );
}
