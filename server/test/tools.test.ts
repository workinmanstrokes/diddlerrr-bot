import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { calculate, formatResult } from '../src/tools/calc.js';
import { validateCron } from '../src/tools/cron.js';
import { listFiles, readFileInWorkspace, resolveInWorkspace, writeFileInWorkspace } from '../src/tools/files.js';
import { createTools } from '../src/tools/registry.js';
import { assessCommand } from '../src/tools/shell.js';
import { assertFetchableUrl, htmlToText, parseDuckDuckGo } from '../src/tools/web.js';
import { rankFacts } from '../src/agent/prompt.js';
import type { MemoryFact, ToolContext } from '../src/types.js';

describe('shell allowlist', () => {
  it('allows read-only commands', () => {
    for (const command of ['pwd', 'ls -la', 'dir', 'Get-ChildItem', 'Get-Content notes.txt', 'git status', 'git log -5 --oneline', 'node -v', 'npm --version', 'echo hello world']) {
      expect(assessCommand(command).safe, command).toBe(true);
    }
  });

  it('requires approval for anything that can change the machine or leave the workspace', () => {
    for (const command of [
      'npm install',
      'git status; Remove-Item -Recurse .',
      'echo $(whoami)',
      'ls && rm -rf notes',
      'Remove-Item notes.txt',
      'curl https://example.com',
      'Get-Content C:\\Users\\Michael\\secrets.txt',
      'ls ../outside',
      'format C:',
    ]) {
      expect(assessCommand(command).safe, command).toBe(false);
    }
  });
});

describe('workspace files', () => {
  it('reads and writes inside the workspace and rejects escapes', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diddlerrr-'));
    fs.writeFileSync(path.join(root, 'notes.txt'), 'hello');
    expect(readFileInWorkspace(root, 'notes.txt')).toBe('hello');
    expect(listFiles(root, '.')).toContain('notes.txt');
    expect(writeFileInWorkspace(root, 'nested/out.txt', 'world')).toMatch(/Wrote/);
    expect(fs.readFileSync(path.join(root, 'nested/out.txt'), 'utf8')).toBe('world');
    expect(() => resolveInWorkspace(root, '../outside.txt')).toThrow(/outside/);
    expect(() => resolveInWorkspace(root, path.join(root, '..', 'outside.txt'))).toThrow(/outside/);
  });
});

describe('calculator', () => {
  it('evaluates arithmetic and rejects code', () => {
    expect(calculate('(18 * 4) + 2.5')).toBe(74.5);
    expect(calculate('-3 + 8')).toBe(5);
    expect(calculate('10 % 4')).toBe(2);
    expect(formatResult('2+2', 4)).toBe('2+2 = 4');
    expect(() => calculate('process.exit()')).toThrow(/Only numbers/);
    expect(() => calculate('1/0')).toThrow(/zero/);
  });
});

describe('cron', () => {
  it('accepts five fields and rejects anything else', () => {
    expect(validateCron('0 8 * * 1-5')).toBeNull();
    expect(validateCron('* * *')).toMatch(/5-field/);
    expect(validateCron('99 8 * * *')).toMatch(/not valid/);
  });
});

describe('web parsing', () => {
  it('unwraps DuckDuckGo result links and strips html', () => {
    const html = `
      <a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs&amp;rut=1">Example &amp; Docs</a>
      <a class="result__snippet" href="https://example.com/docs">Useful <b>docs</b></a>
    `;
    const hits = parseDuckDuckGo(html);
    expect(hits).toEqual([{ title: 'Example & Docs', url: 'https://example.com/docs', snippet: 'Useful docs' }]);
    expect(htmlToText('<title>Hi &amp; there</title><style>.x{}</style><p>Hello<br>world</p><script>alert(1)</script>')).toEqual({
      title: 'Hi & there',
      text: 'Hello\nworld',
    });
  });

  it('blocks loopback and metadata addresses', () => {
    expect(() => assertFetchableUrl('file:///etc/passwd')).toThrow(/http/);
    expect(() => assertFetchableUrl('http://127.0.0.1/secret')).toThrow(/blocked/);
    expect(() => assertFetchableUrl('http://169.254.169.254/latest')).toThrow(/blocked/);
    expect(assertFetchableUrl('https://example.com/a').hostname).toBe('example.com');
  });
});

describe('memory ranking', () => {
  const facts: MemoryFact[] = [
    { id: '1', content: 'Michael prefers short answers.', createdAt: 1, updatedAt: 1 },
    { id: '2', content: 'The workspace notes live in the exports folder.', createdAt: 2, updatedAt: 3 },
    { id: '3', content: 'Michael drinks tea in the morning.', createdAt: 3, updatedAt: 2 },
  ];

  it('injects facts that share words with the question', () => {
    const ranked = rankFacts(facts, 'Where are my notes?', 8);
    expect(ranked.map((fact) => fact.id)).toEqual(['2']);
  });

  it('falls back to recent facts when nothing matches', () => {
    expect(rankFacts(facts, 'zzzz', 8).map((fact) => fact.id)).toEqual(['1', '2', '3']);
  });
});

describe('approval gate', () => {
  const tools = createTools();
  const write = tools.find((tool) => tool.definition.function.name === 'write_file');
  const shell = tools.find((tool) => tool.definition.function.name === 'run_shell');
  if (!write || !shell) throw new Error('missing tools');

  it('does not write a file until the approval is accepted', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diddlerrr-gate-'));
    const target = path.join(root, 'notes.txt');
    const denied = await write.run({ path: 'notes.txt', content: 'nope' }, gateContext(root, async () => false));
    expect(denied.status).toBe('denied');
    expect(fs.existsSync(target)).toBe(false);

    let title = '';
    const approved = await write.run(
      { path: 'notes.txt', content: 'yes' },
      gateContext(root, async (input) => {
        title = input.title;
        expect(input.detail).toContain('notes.txt');
        expect(input.detail).toContain('yes');
        return true;
      }),
    );
    expect(title).toBe('Write file');
    expect(approved.status).toBe('ok');
    expect(fs.readFileSync(target, 'utf8')).toBe('yes');
  });

  it('does not write during an unattended routine', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diddlerrr-gate-'));
    const result = await write.run(
      { path: 'notes.txt', content: 'nope' },
      gateContext(root, async () => true, true),
    );
    expect(result.status).toBe('denied');
    expect(result.output).toMatch(/cannot run actions that need approval/);
    expect(fs.existsSync(path.join(root, 'notes.txt'))).toBe(false);
  });

  it('does not run a shell command until the approval is accepted', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diddlerrr-gate-'));
    const marker = path.join(root, 'marker.txt');
    const command = process.platform === 'win32' ? `Set-Content -Path "${marker}" -Value x` : `touch ${marker}`;
    const denied = await shell.run({ command }, gateContext(root, async (input) => {
      expect(input.title).toBe('Run shell command');
      expect(input.detail).toBe(command);
      return false;
    }));
    expect(denied.status).toBe('denied');
    expect(fs.existsSync(marker)).toBe(false);

    const approved = await shell.run({ command }, gateContext(root, async () => true));
    expect(approved.status).toBe('ok');
    expect(fs.existsSync(marker)).toBe(true);
  }, 30_000); // starts a real shell, which can take over 5 s on a busy Windows PC
});

function gateContext(root: string, requestApproval: ToolContext['requestApproval'], unattended = false): ToolContext {
  return {
    workspace: root,
    folders: [root],
    unattended,
    requestApproval,
    remember: () => 'saved',
    recall: () => 'none',
    createRoutine: () => 'created',
    listRoutines: () => 'none',
    deleteRoutine: () => 'deleted',
  };
}
