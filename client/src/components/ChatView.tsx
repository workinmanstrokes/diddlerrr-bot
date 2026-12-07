import { useEffect, useRef, useState } from 'react';
import { api, streamChat } from '../api';
import { pendingNotOnScreen } from '../approvalView';
import { applyLive, emptyLive, visibleParts, type LiveState } from '../live';
import type { ChatMessage, Part, Settings } from '../types';
import { Icon } from './Brand';
import { MessageBody } from './MessageBody';

const SUGGESTIONS = [
  'What can you help me with on this PC?',
  'Summarize the files in my workspace',
  'Remember that I prefer short answers',
  'Remind me weekdays at 8:00 to check my notes',
];

export function ChatView({
  conversationId,
  settings,
  onConversation,
  onNotify,
}: {
  conversationId: string | null;
  settings: Settings | null;
  onConversation: (id: string | null) => void;
  onNotify: (message: string) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<LiveState | null>(null);
  const [pending, setPending] = useState<{ id: string; title: string; detail: string }[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;

  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      setLoadedFor(null);
      return;
    }
    if (loadedFor === conversationId) return;
    let cancelled = false;
    api<{ messages: ChatMessage[] }>(`/api/conversations/${conversationId}`)
      .then((body) => {
        if (cancelled) return;
        setMessages(body.messages);
        setLoadedFor(conversationId);
      })
      .catch((error: Error) => notifyRef.current(error.message));
    return () => {
      cancelled = true;
    };
  }, [conversationId, loadedFor]);

  useEffect(() => {
    let stop = false;
    const tick = () => {
      api<{ id: string; title: string; detail: string }[]>('/api/approvals/pending')
        .then((rows) => {
          if (!stop) setPending(rows);
        })
        .catch(() => {
          if (!stop) setPending([]);
        });
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);

  const liveParts = live ? visibleParts(live) : [];
  const extras = pendingNotOnScreen(pending, [...messages.flatMap((message) => message.parts), ...liveParts]);
  const extraKey = extras.map((item) => item.id).join(',');

  useEffect(() => {
    if (!stick.current || !scroller.current) return;
    scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [messages, live, extraKey]);

  function resize(element: HTMLTextAreaElement) {
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }

  async function decide(id: string, approved: boolean) {
    const status = approved ? 'approved' : 'denied';
    setPending((current) => current.filter((item) => item.id !== id));
    setLive((current) => (current ? applyLive(current, 'approval_result', { id, status }) : current));
    setMessages((current) =>
      current.map((message) => ({
        ...message,
        parts: message.parts.map((part) => (part.type === 'approval' && part.id === id ? { ...part, status } : part)),
      })),
    );
    try {
      await api(`/api/approvals/${id}`, { method: 'POST', body: JSON.stringify({ approved }) });
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Could not send that decision.');
    }
  }

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    if (!settings?.model) {
      onNotify('Pick a model in Settings first.');
      return;
    }
    setDraft('');
    if (box.current) box.current.style.height = 'auto';
    const optimistic: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      parts: [{ type: 'text', text: content }],
      createdAt: Date.now(),
    };
    setMessages((current) => [...current, optimistic]);
    setLive(emptyLive());
    setBusy(true);
    stick.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    let settled = false;
    try {
      await streamChat(
        { conversationId, content },
        ({ event, data }) => {
          if (event === 'ready') {
            const id = String(data.conversationId);
            const userMessage = data.userMessage as ChatMessage;
            setLoadedFor(id);
            onConversation(id);
            setMessages((current) => current.map((message) => (message.id === optimistic.id ? userMessage : message)));
            return;
          }
          if (event === 'done') {
            settled = true;
            const message = data.message as ChatMessage | null;
            setLive(null);
            if (message) setMessages((current) => [...current, message]);
            return;
          }
          if (event === 'error') onNotify(String(data.message ?? 'Chat failed.'));
          setLive((current) => applyLive(current ?? emptyLive(), event, data));
        },
        controller.signal,
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setLive((current) => {
          if (!current) return null;
          const parts = visibleParts(current);
          if (parts.length) {
            setMessages((existing) => [
              ...existing,
              { id: crypto.randomUUID(), role: 'assistant', parts, createdAt: Date.now() },
            ]);
          }
          return null;
        });
      } else if (!settled) {
        onNotify(error instanceof Error ? error.message : 'Chat failed.');
        setLive(null);
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  const showEmpty = messages.length === 0 && !live && extras.length === 0;
  return (
    <div className="chat">
      <div
        className="thread"
        ref={scroller}
        onScroll={(event) => {
          const el = event.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
        }}
      >
        <div className="thread-inner">
          {showEmpty ? (
            <div className="empty">
              <p className="eyebrow">Local assistant</p>
              <h1>On this machine.<br />Nowhere else.</h1>
              <p className="lede">Ask Diddlerrr to read your workspace, search the web, remember a fact, or run something on a schedule.</p>
              <div className="chips">
                {SUGGESTIONS.map((suggestion) => (
                  <button key={suggestion} type="button" className="chip" onClick={() => void send(suggestion)}>
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {messages.map((message) =>
            message.role === 'user' ? (
              <div key={message.id} className="msg-user">
                {message.parts.map((part) => (part.type === 'text' ? part.text : '')).join('\n')}
              </div>
            ) : (
              <article key={message.id} className="msg-assistant">
                <MessageBody parts={message.parts} onDecide={(id, approved) => void decide(id, approved)} />
              </article>
            ),
          )}
          {live ? (
            <article className="msg-assistant" aria-busy="true">
              <MessageBody parts={liveParts} live onDecide={(id, approved) => void decide(id, approved)} />
            </article>
          ) : null}
          {extras.map((item) => (
            <article key={item.id} className="msg-assistant" aria-live="polite">
              <MessageBody parts={pendingParts(item)} onDecide={(id, approved) => void decide(id, approved)} />
            </article>
          ))}
        </div>
      </div>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
        }}
      >
        <div className="composer-box">
          <label className="sr-only" htmlFor="draft">
            Message
          </label>
          <textarea
            id="draft"
            ref={box}
            rows={1}
            placeholder={settings?.model ? 'Message Diddlerrr' : 'Pick a model in Settings'}
            value={draft}
            disabled={busy}
            onChange={(event) => {
              setDraft(event.target.value);
              resize(event.target);
            }}
            onKeyDown={(event) => {
              const coarse = window.matchMedia('(pointer: coarse)').matches;
              if (event.key === 'Enter' && !event.shiftKey && !coarse && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send(draft);
              }
            }}
          />
          {busy ? (
            <button type="button" className="send stop" aria-label="Stop" onClick={() => abortRef.current?.abort()}>
              <Icon name="stop" />
            </button>
          ) : (
            <button type="submit" className="send" aria-label="Send" disabled={!draft.trim()}>
              <Icon name="send" />
            </button>
          )}
        </div>
        <p className="composer-note">Shell commands outside the read-only list wait for your approval.</p>
      </form>
      <div className="sr-only" aria-live="polite">
        {busy ? 'Diddlerrr is responding' : ''}
      </div>
    </div>
  );
}

function pendingParts(item: { id: string; title: string; detail: string }): Part[] {
  return [{ type: 'approval', id: item.id, title: item.title, detail: item.detail, status: 'pending' }];
}
