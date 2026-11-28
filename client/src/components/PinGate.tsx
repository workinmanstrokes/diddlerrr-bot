import { useState, type FormEvent } from 'react';
import { api, setToken } from '../api';
import { Logo, Wordmark } from './Brand';

export function PinGate({ onUnlock }: { onUnlock: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ pin }),
      });
      setToken(result.token);
      onUnlock();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wrong PIN.');
      setShake(true);
      window.setTimeout(() => setShake(false), 450);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="pin-screen">
      <form className={shake ? 'pin-card shake' : 'pin-card'} onSubmit={(event) => void submit(event)}>
        <Logo size={64} />
        <Wordmark />
        <p>This bot is on your Wi-Fi. Enter the PIN to open it.</p>
        <label className="sr-only" htmlFor="pin">
          PIN
        </label>
        <input
          id="pin"
          type="password"
          inputMode="text"
          autoComplete="current-password"
          autoFocus
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          placeholder="PIN"
        />
        {error ? <p className="form-error">{error}</p> : null}
        <button className="btn primary wide" type="submit" disabled={busy || pin.trim().length < 4}>
          {busy ? 'Checking…' : 'Unlock'}
        </button>
      </form>
    </main>
  );
}
