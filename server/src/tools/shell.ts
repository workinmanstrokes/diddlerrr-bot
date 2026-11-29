import { spawn } from 'node:child_process';
import path from 'node:path';

export interface CommandAssessment {
  safe: boolean;
  reason: string;
}

const META = /[&|;`<>\r\n]|\$\(|\$\{/;
const UNSAFE_WORD = /\b(Remove-Item|rmdir|format|mkfs|shutdown|restart|Stop-Computer|Restart-Computer|Invoke-Expression|Invoke-WebRequest|iwr|curl|wget|Start-Process|Set-Content|Add-Content|Out-File|Move-Item|Copy-Item|Rename-Item|Clear-Content|regedit|diskpart|netsh|bcdedit|chmod|chown|sudo|mkfs)\b|\b(rm|del|erase|reg|sc|iex)\b/i;
const READ_ONLY_HEAD = /^(pwd|whoami|hostname|date|ver|cls|clear|ls|dir|echo|type|Get-Location|Get-Date|Get-ChildItem|Get-Content|Write-Output)$/i;
const VERSION_BIN = /^(node|npm|pnpm|yarn|python|python3|py|ollama)$/i;
const GIT_READ = /^(status|diff|log|branch|show|rev-parse)$/i;

export function gitPushRefusal(command: string): string | null {
  if (!/\bgit\s+push\b/i.test(command)) return null;
  if (/--force(?:-with-lease)?|\s-f\b/i.test(command)) return 'Refusing to force-push.';
  if (/\b(main|master)\b/i.test(command)) return 'Refusing to push to the default branch.';
  if (/^\s*git\s+push(?:\s+\S+)?\s*$/i.test(command)) return 'Refusing a push that does not name a non-default branch.';
  return null;
}

export function assessCommand(command: string): CommandAssessment {
  const cmd = command.trim();
  if (!cmd) return { safe: false, reason: 'Empty command' };
  if (META.test(cmd)) return { safe: false, reason: 'Command chaining or substitution needs approval' };
  if (UNSAFE_WORD.test(cmd)) return { safe: false, reason: 'Command can change the system or the network' };
  if (referencesOutside(cmd)) return { safe: false, reason: 'Paths outside the workspace need approval' };

  const tokens = tokenize(cmd);
  const [a = '', b = ''] = tokens;
  const headOk = READ_ONLY_HEAD.test(a);
  const gitOk = /^git$/i.test(a) && GIT_READ.test(b);
  const versionOk = VERSION_BIN.test(a) && /^(-v|--version)$/i.test(b) && tokens.length === 2;
  if (headOk || gitOk || versionOk) return { safe: true, reason: 'Read-only allowlist' };
  return { safe: false, reason: 'Not on the read-only allowlist' };
}

function tokenize(command: string): string[] {
  return (command.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((token) => token.replace(/^['"]|['"]$/g, ''));
}

function referencesOutside(command: string): boolean {
  return tokenize(command).some((token) => {
    if (token.startsWith('-')) return false;
    if (/^[A-Za-z]:[\\/]/.test(token)) return true;
    if (token.startsWith('/') || token.startsWith('~/') || token.startsWith('~\\')) return true;
    return token.split(/[\\/]/).includes('..');
  });
}

export function runShell(command: string, cwd: string, signal?: AbortSignal): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const isWindows = process.platform === 'win32';
    const child = spawn(
      isWindows ? 'powershell.exe' : 'bash',
      isWindows ? ['-NoProfile', '-NonInteractive', '-Command', command] : ['-lc', command],
      { cwd: path.resolve(cwd), windowsHide: true, env: process.env },
    );
    let output = '';
    let killed = false;
    const append = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > 100_000) {
        output = `${output.slice(0, 100_000)}\n…truncated`;
        killed = true;
        child.kill();
      }
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timer = setTimeout(() => {
      killed = true;
      child.kill();
    }, 60_000);
    const onAbort = () => {
      killed = true;
      child.kill();
    };
    signal?.addEventListener('abort', onAbort);
    child.on('error', (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const suffix = killed && signal?.aborted ? '\nStopped.' : killed ? '\nStopped because it ran too long or produced too much output.' : '';
      resolve({ code, output: `${output.trim()}${suffix}`.trim() });
    });
  });
}
