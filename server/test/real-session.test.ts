/**
 * Michael still has to run this on his Windows PC against Ollama
 * (http://localhost:11434, model qwen2.5:14b). These tests use a mock.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import {
  SESSION_READ_NAME,
  SESSION_READ_TEXT,
  SESSION_WRITE_NAME,
  SESSION_WRITE_TEXT,
  decideApproval,
  parseSessionArgs,
  runRealSession,
  type SessionReport,
} from '../src/session/runner.js';
import type { Routine } from '../src/types.js';

describe('session arguments', () => {
  it('defaults to qwen2.5:14b on localhost and lets flags override them', () => {
    expect(parseSessionArgs([], {})).toMatchObject({
      model: 'qwen2.5:14b',
      ollamaUrl: 'http://localhost:11434',
      botUrl: 'http://127.0.0.1:8787',
      autoApprove: false,
    });
    expect(
      parseSessionArgs(['--model', 'llama3.1:8b', '--ollama', 'http://127.0.0.1:11434/', '--auto-approve'], {}),
    ).toMatchObject({
      model: 'llama3.1:8b',
      ollamaUrl: 'http://127.0.0.1:11434',
      autoApprove: true,
    });
    expect(parseSessionArgs([], { OLLAMA_URL: 'http://10.0.0.8:11434', DIDDLERRR_MODEL: 'qwen2.5-coder:7b' })).toMatchObject({
      model: 'qwen2.5-coder:7b',
      ollamaUrl: 'http://10.0.0.8:11434',
    });
  });
});

describe('real session against a mocked Ollama', () => {
  it('runs time, read, write, and a routine, and records tokens', async () => {
    const report = await runMocked({ autoApprove: true });
    expect(report.ok).toBe(true);
    expect(report.steps.map((step) => step.step)).toEqual(['ask_time', 'read_file', 'write_file', 'create_routine']);
    for (const step of report.steps) {
      expect(step.errors, step.title).toEqual([]);
      expect(step.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(step.latencyMs).toBeGreaterThanOrEqual(0);
      expect(step.tokens).toEqual({ prompt: 54, completion: 21 });
      expect(step.answer.length).toBeGreaterThan(0);
    }
    expect(report.steps[0]?.toolCalls.map((call) => call.name)).toEqual(['get_time']);
    expect(report.steps[0]?.toolCalls[0]?.result).toContain('ISO');
    expect(report.steps[1]?.toolCalls[0]?.result).toContain(SESSION_READ_TEXT);
    expect(report.steps[2]?.toolCalls[0]?.status).toBe('ok');
    expect(report.steps[3]?.toolCalls[0]?.name).toBe('create_routine');
    expect(report.writeText).toBe(SESSION_WRITE_TEXT);
    expect(report.routines.some((routine) => routine.name.startsWith('session-check-') && routine.cron === '0 0 1 1 *')).toBe(true);

    const lines = report.jsonl.trim().split('\n').map((line) => JSON.parse(line) as { type: string });
    expect(lines.map((line) => line.type)).toEqual(['session', 'step', 'step', 'step', 'step']);
    expect(report.markdown).toContain('Ask the time');
    expect(report.markdown).toContain('54 + 21');
    expect(report.markdown).toContain('Create a routine');
    expect(report.readText).toBe(SESSION_READ_TEXT);
  }, 30_000);

  it('waits until an approval is posted the way the Approve button does', async () => {
    let sawWrite = false;
    const report = await runMocked({
      autoApprove: false,
      async during(ctx) {
        const card = await waitForPending(ctx.botUrl);
        expect(card.title).toBe('Write file');
        expect(card.detail).toContain(SESSION_WRITE_TEXT);
        expect(fs.existsSync(path.join(ctx.workspace, SESSION_WRITE_NAME))).toBe(false);
        sawWrite = true;
        await decideApproval(ctx.botUrl, card.id, null, true);
      },
    });
    expect(sawWrite).toBe(true);
    expect(report.ok).toBe(true);
    expect(report.writeText).toBe(SESSION_WRITE_TEXT);
    expect(report.steps.find((step) => step.step === 'write_file')?.errors).toEqual([]);
  }, 30_000);
});

interface MockReport extends SessionReport {
  writeText: string | null;
  readText: string;
  routines: Routine[];
  jsonl: string;
  markdown: string;
}

async function runMocked(input: {
  autoApprove: boolean;
  during?: (ctx: { botUrl: string; workspace: string }) => Promise<void>;
}): Promise<MockReport> {
  const ollama = await startMockOllama();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diddlerrr-session-'));
  const workspace = path.join(dir, 'workspace');
  fs.mkdirSync(workspace);
  const db = openDatabase(path.join(dir, 'bot.db'));
  db.updateSettings({
    model: 'qwen2.5:14b',
    ollamaUrl: ollama.url,
    workspace,
    allowedFolders: [workspace],
    temperature: 0,
  });
  const app = await buildApp({ db, startScheduler: false });
  const controller = new AbortController();
  let pending: Promise<SessionReport> | null = null;
  try {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('The test bot did not bind a port.');
    const botUrl = `http://127.0.0.1:${address.port}`;
    pending = runRealSession({
      botUrl,
      ollamaUrl: ollama.url,
      model: 'qwen2.5:14b',
      autoApprove: input.autoApprove,
      logDir: path.join(dir, 'logs'),
      help: false,
      log: () => undefined,
      signal: controller.signal,
    });
    if (input.during) await input.during({ botUrl, workspace });
    const report = await pending;
    const routines = (await fetch(`${botUrl}/api/routines`).then((response) => response.json())) as Routine[];
    const writePath = path.join(workspace, SESSION_WRITE_NAME);
    return {
      ...report,
      writeText: fs.existsSync(writePath) ? fs.readFileSync(writePath, 'utf8') : null,
      readText: fs.readFileSync(path.join(workspace, SESSION_READ_NAME), 'utf8'),
      routines,
      jsonl: fs.readFileSync(report.jsonlPath, 'utf8'),
      markdown: fs.readFileSync(report.markdownPath, 'utf8'),
    };
  } finally {
    controller.abort();
    if (pending) await pending.catch(() => undefined);
    await app.close();
    db.close();
    await ollama.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function waitForPending(botUrl: string): Promise<{ id: string; title: string; detail: string }> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await fetch(`${botUrl}/api/approvals/pending`);
    const rows = (await response.json()) as { id: string; title: string; detail: string }[];
    const card = rows[0];
    if (card) return card;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('The write approval never showed up.');
}

function startMockOllama(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(async (request, response) => {
    if (request.method === 'GET' && request.url?.startsWith('/api/tags')) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ models: [{ name: 'qwen2.5:14b' }] }));
      return;
    }
    if (request.method === 'POST' && request.url?.startsWith('/api/chat')) {
      const raw = await readBody(request);
      const body = JSON.parse(raw) as { messages?: { role?: string; content?: string; tool_name?: string }[] };
      response.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      response.end(scriptReply(body.messages ?? []));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('The mock Ollama did not bind a port.');
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((done, reject) => server.close((error) => (error ? reject(error) : done()))),
      });
    });
  });
}

function scriptReply(messages: { role?: string; content?: string; tool_name?: string }[]): string {
  const last = messages[messages.length - 1];
  if (last?.role === 'tool') return speech(`Finished ${last.tool_name ?? 'tool'}. ${last.content ?? ''}`);
  const user = [...messages].reverse().find((message) => message.role === 'user');
  const text = user?.content ?? '';
  if (text.includes('get_time')) return toolCall('get_time', {});
  if (text.includes('read_file')) return toolCall('read_file', { path: field(text, 'Path') });
  if (text.includes('write_file')) return toolCall('write_file', { path: field(text, 'Path'), content: between(text) });
  if (text.includes('create_routine')) {
    return toolCall('create_routine', { name: field(text, 'Name'), cron: field(text, 'Cron'), prompt: field(text, 'Prompt') });
  }
  return speech('No tool called.');
}

function toolCall(name: string, args: Record<string, unknown>): string {
  const call = JSON.stringify({
    message: { role: 'assistant', content: '', tool_calls: [{ type: 'function', function: { name, arguments: args } }] },
    done: false,
  });
  const done = JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 24, eval_count: 12 });
  return `${call}\n${done}\n`;
}

function speech(text: string): string {
  const first = JSON.stringify({ message: { role: 'assistant', content: text }, done: false });
  const done = JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 30, eval_count: 9 });
  return `${first}\n${done}\n`;
}

function field(text: string, label: string): string {
  return text.match(new RegExp(`^${label}:\\s*(.+)$`, 'm'))?.[1]?.trim() ?? '';
}

function between(text: string): string {
  const start = text.indexOf('<<<');
  const end = text.lastIndexOf('>>>');
  if (start < 0 || end < start) return '';
  return text.slice(start + 3, end).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
}

function readBody(request: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}
