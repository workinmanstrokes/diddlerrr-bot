import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

let failures = 0;
let lockedUntil = 0;

export function resetAuthState(): void {
  failures = 0;
  lockedUntil = 0;
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const hash = (await scryptAsync(pin, salt, 32)) as Buffer;
  return `scrypt$${salt}$${hash.toString('hex')}`;
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const [scheme, salt, hex] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hex) return false;
  const hash = (await scryptAsync(pin, salt, 32)) as Buffer;
  const expected = Buffer.from(hex, 'hex');
  if (hash.length !== expected.length) return false;
  return timingSafeEqual(hash, expected);
}

export function assertPinShape(pin: string): string {
  const value = pin.trim();
  if (value.length < 4 || value.length > 64) {
    throw new Error('Use a PIN or passphrase between 4 and 64 characters.');
  }
  return value;
}

export function noteFailure(): { locked: boolean; retryIn: number } {
  failures += 1;
  if (failures >= 8) {
    failures = 0;
    lockedUntil = Date.now() + 60_000;
  }
  return lockStatus();
}

export function noteSuccess(): void {
  failures = 0;
  lockedUntil = 0;
}

export function lockStatus(): { locked: boolean; retryIn: number } {
  const retryIn = Math.max(0, lockedUntil - Date.now());
  return { locked: retryIn > 0, retryIn };
}
