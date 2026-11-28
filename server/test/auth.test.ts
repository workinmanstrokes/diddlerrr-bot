import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertPinShape, hashPin, resetAuthState, verifyPin } from '../src/auth.js';
import { buildApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';

const dirs: string[] = [];

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diddlerrr-db-'));
  dirs.push(dir);
  return openDatabase(path.join(dir, 'bot.db'));
}

afterEach(() => {
  resetAuthState();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('pin hashing', () => {
  it('verifies the right pin and rejects the wrong one', async () => {
    const stored = await hashPin('2468');
    expect(await verifyPin('2468', stored)).toBe(true);
    expect(await verifyPin('2469', stored)).toBe(false);
    expect(await verifyPin('2468', 'nope')).toBe(false);
    expect(() => assertPinShape('12')).toThrow(/4 and 64/);
  });
});

describe('lan lock', () => {
  it('keeps the API open until a pin is set, then requires it', async () => {
    const db = tempDb();
    db.updateSettings({ model: 'qwen2.5:14b' });
    const app = await buildApp({ db, startScheduler: false });
    const open = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(open.statusCode).toBe(200);

    const created = await app.inject({
      method: 'POST',
      url: '/api/auth/pin',
      payload: { pin: '2468' },
    });
    expect(created.statusCode).toBe(200);
    const token = created.json().token as string;
    expect(token).toBeTruthy();

    const locked = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(locked.statusCode).toBe(401);

    const wrong = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { pin: '0000' } });
    expect(wrong.statusCode).toBe(401);

    const authed = await app.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(authed.statusCode).toBe(200);
    expect(authed.json().model).toBe('qwen2.5:14b');
    expect(authed.json().pinHash).toBeUndefined();

    await app.close();
    db.close();
  });
});
