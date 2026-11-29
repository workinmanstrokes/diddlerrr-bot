import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './config.js';

const SERVICE = 'diddlerrr-github';

export type SecretStore = 'keychain' | 'file';

export function sealSecret(token: string, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]);
}

export function openSecret(payload: Buffer, key: Buffer): string {
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const ciphertext = payload.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export async function saveGithubToken(token: string): Promise<SecretStore> {
  const clean = token.trim();
  if (clean.length < 8 || clean.length > 300 || /\s/.test(clean)) {
    throw new Error('That does not look like a GitHub token.');
  }
  if (await keychainSet(clean)) {
    clearFile();
    return 'keychain';
  }
  writeEncrypted(clean);
  return 'file';
}

export async function readGithubToken(): Promise<string | null> {
  const fromKeychain = await keychainGet();
  if (fromKeychain) return fromKeychain;
  return readEncrypted();
}

export async function clearGithubToken(): Promise<void> {
  await keychainDelete();
  clearFile();
}

async function keychainSet(token: string): Promise<boolean> {
  if (process.platform === 'win32') {
    const script = `
$ErrorActionPreference = 'Stop'
$token = [Console]::In.ReadToEnd()
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class DiddlerrrCred {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct CREDENTIAL {
    public uint Flags; public uint Type; public string TargetName; public string Comment;
    public long LastWritten; public uint CredentialBlobSize; public IntPtr CredentialBlob;
    public uint Persist; public uint AttributeCount; public IntPtr Attributes;
    public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern bool CredWrite(ref CREDENTIAL userCredential, uint flags);
}
"@
$bytes = [Text.Encoding]::Unicode.GetBytes($token)
$ptr = [Runtime.InteropServices.Marshal]::AllocHGlobal($bytes.Length)
[Runtime.InteropServices.Marshal]::Copy($bytes, 0, $ptr, $bytes.Length)
$cred = New-Object DiddlerrrCred+CREDENTIAL
$cred.Type = 1
$cred.TargetName = '${SERVICE}'
$cred.CredentialBlobSize = $bytes.Length
$cred.CredentialBlob = $ptr
$cred.Persist = 2
$cred.UserName = 'token'
$ok = [DiddlerrrCred]::CredWrite([ref]$cred, 0)
[Runtime.InteropServices.Marshal]::FreeHGlobal($ptr)
if (-not $ok) { exit 1 }
`;
    const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], token);
    return result.code === 0;
  }
  if (process.platform === 'linux' && (await commandExists('secret-tool'))) {
    const result = await run('secret-tool', ['store', '--label', 'Diddlerrr GitHub', 'service', SERVICE, 'account', 'token'], token);
    return result.code === 0;
  }
  return false;
}

async function keychainGet(): Promise<string | null> {
  if (process.platform === 'win32') {
    const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class DiddlerrrCredRead {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct CREDENTIAL { public uint Flags; public uint Type; public string TargetName; public string Comment; public long LastWritten; public uint CredentialBlobSize; public IntPtr CredentialBlob; public uint Persist; public uint AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName; }
  [DllImport("advapi32", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern bool CredRead(string target, uint type, uint reservedFlag, out IntPtr credential);
  [DllImport("advapi32")] public static extern void CredFree(IntPtr cred);
}
"@
$ptr = [IntPtr]::Zero
if (-not [DiddlerrrCredRead]::CredRead('${SERVICE}', 1, 0, [ref]$ptr)) { exit 1 }
$cred = [Runtime.InteropServices.Marshal]::PtrToStructure($ptr, [type][DiddlerrrCredRead+CREDENTIAL])
$bytes = New-Object byte[] $cred.CredentialBlobSize
[Runtime.InteropServices.Marshal]::Copy($cred.CredentialBlob, $bytes, 0, $bytes.Length)
[DiddlerrrCredRead]::CredFree($ptr)
[Console]::Out.Write([Text.Encoding]::Unicode.GetString($bytes))
`;
    const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    return result.code === 0 ? result.out : null;
  }
  if (process.platform === 'linux' && (await commandExists('secret-tool'))) {
    const result = await run('secret-tool', ['lookup', 'service', SERVICE, 'account', 'token']);
    return result.code === 0 ? result.out : null;
  }
  return null;
}

async function keychainDelete(): Promise<void> {
  if (process.platform === 'win32') {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `cmdkey /delete:${SERVICE}`]);
  } else if (process.platform === 'linux' && (await commandExists('secret-tool'))) {
    await run('secret-tool', ['clear', 'service', SERVICE, 'account', 'token']);
  }
}

function tokenPath(): string {
  return path.join(dataDir(), 'github.token');
}

function keyPath(): string {
  return path.join(dataDir(), 'secret.key');
}

function writeEncrypted(token: string): void {
  fs.mkdirSync(dataDir(), { recursive: true });
  let key: Buffer;
  if (fs.existsSync(keyPath())) key = fs.readFileSync(keyPath());
  else {
    key = randomBytes(32);
    fs.writeFileSync(keyPath(), key, { mode: 0o600 });
  }
  if (key.length !== 32) {
    key = randomBytes(32);
    fs.writeFileSync(keyPath(), key, { mode: 0o600 });
  }
  fs.chmodSync(keyPath(), 0o600);
  fs.writeFileSync(tokenPath(), sealSecret(token, key), { mode: 0o600 });
  fs.chmodSync(tokenPath(), 0o600);
}

function readEncrypted(): string | null {
  if (!fs.existsSync(tokenPath()) || !fs.existsSync(keyPath())) return null;
  try {
    return openSecret(fs.readFileSync(tokenPath()), fs.readFileSync(keyPath()));
  } catch {
    return null;
  }
}

function clearFile(): void {
  for (const file of [tokenPath()]) {
    if (fs.existsSync(file)) fs.rmSync(file);
  }
}

function commandExists(command: string): Promise<boolean> {
  return run('which', [command]).then((result) => result.code === 0);
}

function run(command: string, args: string[], input?: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true });
    let out = '';
    const timer = setTimeout(() => child.kill(), 8000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: 1, out: '' });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out: out.trim() });
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}
