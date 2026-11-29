import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import type { MemoryFact, OllamaModel, Routine, Settings } from '../types';

const PRESETS = [
  { label: 'Every day at 8:00', cron: '0 8 * * *' },
  { label: 'Weekdays at 8:00', cron: '0 8 * * 1-5' },
  { label: 'Every hour', cron: '0 * * * *' },
  { label: 'Every 15 minutes', cron: '*/15 * * * *' },
];

function describeCron(cron: string): string {
  return PRESETS.find((preset) => preset.cron === cron)?.label ?? cron;
}

function formatBytes(size?: number): string {
  if (!size) return '';
  const gb = size / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.max(1, Math.round(size / 1024 ** 2))} MB`;
}

function preferModel(models: OllamaModel[]): string {
  const names = models.map((model) => model.name);
  const exact = ['qwen2.5:14b', 'llama3.1:8b', 'qwen2.5-coder:14b', 'qwen2.5-coder:7b', 'qwen2.5-coder', 'llama3.1', 'qwen2.5'];
  for (const name of exact) {
    const found = names.find((item) => item === name);
    if (found) return found;
  }
  for (const name of ['qwen2.5:14b', 'llama3.1', 'qwen2.5-coder', 'qwen2.5']) {
    const found = names.find((item) => item.startsWith(name));
    if (found) return found;
  }
  return names[0] ?? '';
}

export function SettingsView({
  settings,
  onChange,
  onNotify,
}: {
  settings: Settings;
  onChange: (settings: Settings) => void;
  onNotify: (message: string) => void;
}) {
  const [draft, setDraft] = useState(settings);
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [modelError, setModelError] = useState('');
  const [pin, setPin] = useState('');
  const [pinAgain, setPinAgain] = useState('');
  const [currentPin, setCurrentPin] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadModels() {
    const body = await api<{ ok: boolean; models: OllamaModel[]; error?: string }>('/api/models');
    setModels(body.models);
    setModelError(body.ok ? '' : body.error || 'Ollama is not reachable.');
    return body.models;
  }

  useEffect(() => {
    void loadModels().catch((error: Error) => setModelError(error.message));
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const saved = await api<Settings>('/api/settings', { method: 'PUT', body: JSON.stringify(draft) });
      onChange(saved);
      setDraft(saved);
      onNotify('Settings saved.');
      await loadModels();
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Could not save settings.');
    } finally {
      setBusy(false);
    }
  }

  async function useSuggested() {
    const list = models.length ? models : await loadModels();
    const next = preferModel(list);
    if (!next) {
      onNotify('No models yet. Pull one with ollama pull.');
      return;
    }
    setDraft((current) => ({ ...current, model: next }));
  }

  async function setLock(enable: boolean) {
    try {
      if (enable) {
        if (pin.trim().length < 4) throw new Error('Use at least 4 characters.');
        if (pin !== pinAgain) throw new Error('The two PINs do not match.');
        const result = await api<{ token: string }>('/api/auth/pin', {
          method: 'POST',
          body: JSON.stringify({ pin, currentPin: currentPin || undefined }),
        });
        localStorage.setItem('diddlerrr.token', result.token);
        const next = { ...draft, pinEnabled: true };
        onChange(next);
        setDraft(next);
        setPin('');
        setPinAgain('');
        setCurrentPin('');
        onNotify('PIN saved on this PC.');
      } else {
        await api('/api/auth/pin/disable', { method: 'POST', body: JSON.stringify({ currentPin }) });
        localStorage.removeItem('diddlerrr.token');
        const next = { ...draft, pinEnabled: false };
        onChange(next);
        setDraft(next);
        setCurrentPin('');
        onNotify('PIN removed.');
      }
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Could not update the PIN.');
    }
  }

  const names = new Set(models.map((model) => model.name));
  return (
    <div className="panel">
      <header className="panel-head">
        <h1>Settings</h1>
        <p>Ollama stays on this PC. The phone only talks to Diddlerrr.</p>
      </header>
      <form className="stack" onSubmit={(event) => void save(event)}>
        <label>
          Ollama URL
          <input value={draft.ollamaUrl} onChange={(event) => setDraft({ ...draft, ollamaUrl: event.target.value })} />
        </label>
        <label>
          Ollama model
          <select value={draft.model} onChange={(event) => setDraft({ ...draft, model: event.target.value })}>
            <option value="">Select a model</option>
            {draft.model && !names.has(draft.model) ? (
              <option value={draft.model}>{modelError ? draft.model : `${draft.model} (not pulled)`}</option>
            ) : null}
            {models.map((model) => (
              <option key={model.name} value={model.name}>
                {model.name}
                {formatBytes(model.size) ? ` · ${formatBytes(model.size)}` : ''}
              </option>
            ))}
          </select>
          <span className="hint">Best fit: qwen2.5:14b, llama3.1:8b, or qwen2.5-coder. They all support tool calling.</span>
          {modelError ? <span className="form-error">{modelError}</span> : null}
        </label>
        <div className="row-actions">
          <button type="button" className="btn" onClick={() => void useSuggested()}>
            Use recommended
          </button>
          <button type="button" className="btn" onClick={() => void loadModels().catch((error: Error) => setModelError(error.message))}>
            Refresh models
          </button>
        </div>
        <label>
          Temperature <strong>{draft.temperature.toFixed(2)}</strong>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.05}
            value={draft.temperature}
            onChange={(event) => setDraft({ ...draft, temperature: Number(event.target.value) })}
          />
        </label>
        <label>
          Persona
          <textarea rows={5} value={draft.persona} onChange={(event) => setDraft({ ...draft, persona: event.target.value })} />
        </label>
        <label>
          Max steps <strong>{draft.maxSteps}</strong>
          <input
            type="range"
            min={1}
            max={20}
            step={1}
            value={draft.maxSteps}
            onChange={(event) => setDraft({ ...draft, maxSteps: Number(event.target.value) })}
          />
          <span className="hint">How many model rounds one message can take before Diddlerrr stops and asks you to continue.</span>
        </label>
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save settings'}
        </button>
      </form>

      <FilesSection
        folders={draft.allowedFolders ?? []}
        onChange={(allowedFolders) => setDraft({ ...draft, allowedFolders })}
        onSaved={(saved) => {
          onChange(saved);
          setDraft(saved);
        }}
        onNotify={onNotify}
      />
      <GitHubSection login={draft.githubLogin} onLogin={(githubLogin) => setDraft({ ...draft, githubLogin })} onNotify={onNotify} />

      <section className="stack lock-card">
        <h2>LAN PIN</h2>
        <p className="hint">Optional. Hashed on this PC. Use it if other people share the Wi-Fi.</p>
        {draft.pinEnabled ? <label>
          Current PIN
          <input type="password" value={currentPin} onChange={(event) => setCurrentPin(event.target.value)} />
        </label> : null}
        <label>
          {draft.pinEnabled ? 'New PIN' : 'PIN'}
          <input type="password" value={pin} onChange={(event) => setPin(event.target.value)} placeholder="At least 4 characters" />
        </label>
        <label>
          Confirm PIN
          <input type="password" value={pinAgain} onChange={(event) => setPinAgain(event.target.value)} />
        </label>
        <div className="row-actions">
          <button type="button" className="btn primary" onClick={() => void setLock(true)}>
            {draft.pinEnabled ? 'Change PIN' : 'Turn on PIN'}
          </button>
          {draft.pinEnabled ? (
            <button type="button" className="btn danger" onClick={() => void setLock(false)}>
              Turn off
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function FilesSection({
  folders,
  onChange,
  onSaved,
  onNotify,
}: {
  folders: string[];
  onChange: (folders: string[]) => void;
  onSaved: (settings: Settings) => void;
  onNotify: (message: string) => void;
}) {
  const [presets, setPresets] = useState<{ id: string; label: string; path: string }[]>([]);
  const [custom, setCustom] = useState('');

  useEffect(() => {
    void api<{ presets: { id: string; label: string; path: string }[] }>('/api/folders/presets')
      .then((body) => setPresets(body.presets))
      .catch((error: Error) => onNotify(error.message));
  }, [onNotify]);

  function add(folder: string) {
    const next = folder.trim();
    if (!next || folders.includes(next)) return;
    onChange([...folders, next]);
  }

  return (
    <section className="stack lock-card">
      <h2>Files</h2>
      <p className="hint">Diddlerrr can read these folders without asking. Writes, moves, and deletes show an approval card. System folders are refused.</p>
      <div className="preset-row">
        {presets.map((preset) => (
          <button key={preset.id} type="button" className="btn slim" onClick={() => add(preset.path)}>
            {preset.label}
          </button>
        ))}
      </div>
      <p className="hint">On Windows those are Documents, Desktop, and Downloads. In Termux, run termux-setup-storage first. Shared storage is /storage/emulated/0.</p>
      <ul className="plain-list">
        {folders.map((folder) => (
          <li key={folder} className="folder-row">
            <code>{folder}</code>
            <button type="button" className="btn danger slim" onClick={() => onChange(folders.filter((item) => item !== folder))}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      {!folders.length ? <p className="hint">No folders yet. Add one, then save settings.</p> : null}
      <label>
        Custom folder
        <input value={custom} onChange={(event) => setCustom(event.target.value)} placeholder="C:\Users\Michael\Notes or /storage/emulated/0/Download" />
      </label>
      <button
        type="button"
        className="btn"
        onClick={() => {
          add(custom);
          setCustom('');
        }}
        disabled={!custom.trim()}
      >
        Add folder
      </button>
      <button
        type="button"
        className="btn primary"
        disabled={!folders.length}
        onClick={() => {
          void api<Settings>('/api/settings', { method: 'PUT', body: JSON.stringify({ allowedFolders: folders }) })
            .then((saved) => {
              onSaved(saved);
              onNotify('Folders saved.');
            })
            .catch((error: Error) => onNotify(error.message));
        }}
      >
        Save folders
      </button>
    </section>
  );
}

function GitHubSection({
  login,
  onLogin,
  onNotify,
}: {
  login: string;
  onLogin: (login: string) => void;
  onNotify: (message: string) => void;
}) {
  const [token, setToken] = useState('');
  const [configured, setConfigured] = useState(false);
  const [storage, setStorage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<{ configured: boolean; login: string; storage: string | null }>('/api/github')
      .then((body) => {
        setConfigured(body.configured);
        setStorage(body.storage);
        if (body.login) onLogin(body.login);
      })
      .catch((error: Error) => onNotify(error.message));
  }, [onNotify]);

  return (
    <section className="stack lock-card">
      <h2>GitHub</h2>
      <p className="hint">
        Paste a fine-grained personal access token. It stays on this machine, in the OS keychain when that is available, otherwise in an encrypted file. It is never sent to the model.
      </p>
      <p className="hint">
        Repository access: Contents read and write, Issues read and write, Pull requests read and write, and Administration read and write so it can create repositories. Metadata is included automatically. For a new repo under an organization, select that organization as the resource owner. For a repo on your user, set the resource owner to your user.
      </p>
      {configured ? (
        <p>
          Connected{login ? ` as ${login}` : ''}. Stored in {storage === 'keychain' ? 'the OS keychain' : 'an encrypted local file'}.
        </p>
      ) : (
        <p className="hint">No token saved.</p>
      )}
      <label>
        Personal access token
        <input
          type="password"
          autoComplete="off"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder={configured ? 'Paste a new token to replace it' : 'github_pat_…'}
        />
      </label>
      <div className="row-actions">
        <button
          type="button"
          className="btn primary"
          disabled={busy || token.trim().length < 8}
          onClick={() => {
            setBusy(true);
            void api<{ login: string; storage: string }>('/api/github', { method: 'PUT', body: JSON.stringify({ token }) })
              .then((body) => {
                setConfigured(true);
                setStorage(body.storage);
                setToken('');
                onLogin(body.login);
                onNotify(body.login ? `GitHub connected as ${body.login}.` : 'Token saved. The connection test did not return an account.');
              })
              .catch((error: Error) => onNotify(error.message))
              .finally(() => setBusy(false));
          }}
        >
          Save token
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy || !configured}
          onClick={() => {
            setBusy(true);
            void api<{ ok: boolean; login?: string; error?: string }>('/api/github/test', { method: 'POST', body: '{}' })
              .then((body) => {
                if (body.ok && body.login) {
                  onLogin(body.login);
                  onNotify(`GitHub answered as ${body.login}.`);
                } else onNotify(body.error || 'GitHub did not accept the token.');
              })
              .catch((error: Error) => onNotify(error.message))
              .finally(() => setBusy(false));
          }}
        >
          Test connection
        </button>
        <button
          type="button"
          className="btn danger"
          disabled={busy || !configured}
          onClick={() => {
            setBusy(true);
            void api('/api/github', { method: 'DELETE' })
              .then(() => {
                setConfigured(false);
                setStorage(null);
                onLogin('');
                onNotify('GitHub token removed.');
              })
              .catch((error: Error) => onNotify(error.message))
              .finally(() => setBusy(false));
          }}
        >
          Remove
        </button>
      </div>
    </section>
  );
}

export function MemoryView({ onNotify }: { onNotify: (message: string) => void }) {
  const [facts, setFacts] = useState<MemoryFact[]>([]);
  const [content, setContent] = useState('');
  const [query, setQuery] = useState('');

  async function load() {
    setFacts(await api<MemoryFact[]>('/api/memory'));
  }

  useEffect(() => {
    void load().catch((error: Error) => onNotify(error.message));
  }, [onNotify]);

  const shown = facts.filter((fact) => fact.content.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="panel">
      <header className="panel-head">
        <h1>Memory</h1>
        <p>Facts Diddlerrr keeps and slips into the next conversation when they matter.</p>
      </header>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void api<MemoryFact>('/api/memory', { method: 'POST', body: JSON.stringify({ content }) })
            .then((fact) => {
              setFacts((current) => [fact, ...current.filter((item) => item.id !== fact.id)]);
              setContent('');
            })
            .catch((error: Error) => onNotify(error.message));
        }}
      >
        <label>
          New fact
          <input value={content} onChange={(event) => setContent(event.target.value)} placeholder="Michael prefers short answers" />
        </label>
        <button className="btn primary" type="submit" disabled={!content.trim()}>
          Remember
        </button>
      </form>
      <label>
        Search
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter facts" />
      </label>
      <ul className="plain-list">
        {shown.map((fact) => (
          <li key={fact.id}>
            <p>{fact.content}</p>
            <button
              type="button"
              className="btn danger slim"
              onClick={() =>
                void api(`/api/memory/${fact.id}`, { method: 'DELETE' }).then(() =>
                  setFacts((current) => current.filter((item) => item.id !== fact.id)),
                )
              }
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
      {!shown.length ? <p className="hint">Nothing stored yet.</p> : null}
    </div>
  );
}

export function RoutinesView({ onNotify }: { onNotify: (message: string) => void }) {
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [name, setName] = useState('');
  const [cron, setCron] = useState('0 8 * * 1-5');
  const [prompt, setPrompt] = useState('');

  async function load() {
    setRoutines(await api<Routine[]>('/api/routines'));
  }

  useEffect(() => {
    void load().catch((error: Error) => onNotify(error.message));
  }, [onNotify]);

  return (
    <div className="panel">
      <header className="panel-head">
        <h1>Routines</h1>
        <p>A routine runs a saved prompt on a schedule and posts the answer into its own chat.</p>
      </header>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void api<Routine>('/api/routines', { method: 'POST', body: JSON.stringify({ name, cron, prompt }) })
            .then((routine) => {
              setRoutines((current) => [routine, ...current]);
              setName('');
              setPrompt('');
              onNotify(`Routine “${routine.name}” is on.`);
            })
            .catch((error: Error) => onNotify(error.message));
        }}
      >
        <label>
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Morning notes" />
        </label>
        <label>
          Schedule
          <select value={PRESETS.some((preset) => preset.cron === cron) ? cron : 'custom'} onChange={(event) => {
            if (event.target.value !== 'custom') setCron(event.target.value);
          }}>
            {PRESETS.map((preset) => (
              <option key={preset.cron} value={preset.cron}>
                {preset.label}
              </option>
            ))}
            <option value="custom">Custom cron</option>
          </select>
        </label>
        <label>
          Cron
          <input value={cron} onChange={(event) => setCron(event.target.value)} spellCheck={false} />
          <span className="hint">Five fields: minute hour day month weekday. {describeCron(cron)}</span>
        </label>
        <label>
          Prompt
          <textarea rows={4} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Check the workspace and summarize anything new." />
        </label>
        <button className="btn primary" type="submit" disabled={!name.trim() || !prompt.trim()}>
          Create routine
        </button>
      </form>
      <ul className="plain-list">
        {routines.map((routine) => (
          <li key={routine.id}>
            <div>
              <strong>{routine.name}</strong>
              <p className="hint">
                {describeCron(routine.cron)} · {routine.enabled ? 'On' : 'Off'}
                {routine.lastStatus ? ` · last ${routine.lastStatus}` : ''}
              </p>
              {routine.lastOutput ? <p>{routine.lastOutput}</p> : <p className="hint">Has not run yet.</p>}
            </div>
            <div className="row-actions">
              <button
                type="button"
                className="btn slim"
                onClick={() =>
                  void api(`/api/routines/${routine.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ enabled: !routine.enabled }),
                  }).then((updated) =>
                    setRoutines((current) => current.map((item) => (item.id === routine.id ? (updated as Routine) : item))),
                  )
                }
              >
                {routine.enabled ? 'Pause' : 'Resume'}
              </button>
              <button
                type="button"
                className="btn slim"
                onClick={() => {
                  void api(`/api/routines/${routine.id}/run`, { method: 'POST', body: '{}' });
                  onNotify(`Running “${routine.name}”. The result lands in its chat.`);
                }}
              >
                Run now
              </button>
              <button
                type="button"
                className="btn danger slim"
                onClick={() =>
                  void api(`/api/routines/${routine.id}`, { method: 'DELETE' }).then(() =>
                    setRoutines((current) => current.filter((item) => item.id !== routine.id)),
                  )
                }
              >
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
      {!routines.length ? <p className="hint">No routines yet.</p> : null}
    </div>
  );
}
