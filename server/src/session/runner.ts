import fs from 'node:fs';
import path from 'node:path';

export const SESSION_READ_NAME = 'diddlerrr-session-read.txt';
export const SESSION_WRITE_NAME = 'diddlerrr-session-write.txt';
export const SESSION_READ_TEXT = 'diddlerrr session read ok';
export const SESSION_WRITE_TEXT = 'diddlerrr session write ok';

const DEFAULT_MODEL = 'qwen2.5:14b';
const DEFAULT_OLLAMA = 'http://localhost:11434';
const DEFAULT_BOT = 'http://127.0.0.1:8787';
const STEP_TIMEOUT_MS = 180_000;
const WRITE_TIMEOUT_MS = 360_000;

export interface SessionConfig {
  botUrl: string;
  ollamaUrl: string;
  model: string;
  autoApprove: boolean;
  logDir: string;
  help: boolean;
}

export interface SessionOptions extends SessionConfig {
  pin?: string;
  signal?: AbortSignal;
  log?: (line: string) => void;
  onWaiting?: (approval: { id: string; title: string; detail: string }) => void | Promise<void>;
  stepTimeoutMs?: number;
  writeTimeoutMs?: number;
}

export interface SessionToolCall {
  name: string;
  args: unknown;
  result: string;
  status: string;
}

export interface SessionStepLog {
  type: 'step';
  step: string;
  title: string;
  timestamp: string;
  latencyMs: number;
  tokens: { prompt: number; completion: number } | null;
  answer: string;
  toolCalls: SessionToolCall[];
  errors: string[];
}

export interface SessionReport {
  ok: boolean;
  jsonlPath: string;
  markdownPath: string;
  steps: SessionStepLog[];
}

interface PlannedStep {
  id: string;
  title: string;
  expectTool: string;
  prompt: string;
  timeoutMs: number;
}

interface PublicSettings {
  ollamaUrl: string;
  model: string;
  workspace: string;
}

interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

export function sessionHelp(): string {
  return [
    'Run a real Diddlerrr session against Ollama on this PC.',
    '',
    'Start Diddlerrr first (npm start) and leave http://127.0.0.1:8787 open.',
    'The write step waits there for Approve or Deny unless you pass --auto-approve.',
    'A waiting card expires after 3 minutes.',
    '',
    'Usage:',
    '  npm run session -- [options]',
    '',
    'Options:',
    `  --model <name>    Model. Default ${DEFAULT_MODEL}, or DIDDLERRR_MODEL.`,
    `  --ollama <url>    Ollama base URL. Default ${DEFAULT_OLLAMA}, or OLLAMA_URL.`,
    `  --bot <url>       Diddlerrr URL. Default ${DEFAULT_BOT}.`,
    '  --auto-approve    Approve cards from this script instead of the browser.',
    '  --log-dir <path>  Folder for the JSONL log and markdown summary. Default logs.',
    '  --help            Show this help.',
    '',
    'If a PIN is on, set DIDDLERRR_PIN for this terminal only.',
    '',
    'PowerShell:',
    '  fnm use 22',
    '  npm run session',
    '  npm run session -- --model qwen2.5:14b --ollama http://localhost:11434',
    '  npm run session -- --auto-approve',
  ].join('\n');
}

export function parseSessionArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): SessionConfig {
  const config: SessionConfig = {
    botUrl: cleanUrl(env.DIDDLERRR_BOT?.trim() || DEFAULT_BOT),
    ollamaUrl: cleanUrl(env.OLLAMA_URL?.trim() || DEFAULT_OLLAMA),
    model: env.DIDDLERRR_MODEL?.trim() || DEFAULT_MODEL,
    autoApprove: false,
    logDir: 'logs',
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    if (arg === '--help' || arg === '-h') {
      config.help = true;
      continue;
    }
    if (arg === '--auto-approve') {
      config.autoApprove = true;
      continue;
    }
    if (arg === '--model') {
      config.model = need(argv, (index += 1), '--model');
      continue;
    }
    if (arg === '--ollama') {
      config.ollamaUrl = cleanUrl(need(argv, (index += 1), '--ollama'));
      continue;
    }
    if (arg === '--bot') {
      config.botUrl = cleanUrl(need(argv, (index += 1), '--bot'));
      continue;
    }
    if (arg === '--log-dir') {
      config.logDir = need(argv, (index += 1), '--log-dir');
      continue;
    }
    throw new Error(`Unknown argument ${arg}. Run: npm run session -- --help`);
  }
  if (!config.help && !config.model) throw new Error('Pass a model name with --model.');
  return config;
}

export async function decideApproval(botUrl: string, id: string, token: string | null, approved: boolean): Promise<void> {
  const headers = jsonHeaders(token);
  let lastStatus = 0;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const response = await fetch(joinUrl(botUrl, `/api/approvals/${id}`), {
      method: 'POST',
      headers,
      body: JSON.stringify({ approved }),
    });
    if (response.ok) return;
    lastStatus = response.status;
    if (response.status !== 404) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error || `Could not send the approval (${response.status}).`);
    }
    await delay(20);
  }
  throw new Error(`The approval was not waiting (${lastStatus}).`);
}

export async function runRealSession(options: SessionOptions): Promise<SessionReport> {
  const log = options.log ?? ((line: string) => console.log(line));
  const startedAt = new Date();
  const stamp = fileStamp(startedAt);
  const logDir = path.resolve(options.logDir);
  fs.mkdirSync(logDir, { recursive: true });
  const jsonlPath = path.join(logDir, `session-${stamp}.jsonl`);
  const markdownPath = path.join(logDir, `session-${stamp}.md`);
  const steps: SessionStepLog[] = [];
  let token: string | null = null;
  let restore: (() => Promise<void>) | null = null;

  const writeLogs = (routineName = '') => {
    const header = {
      type: 'session',
      startedAt: startedAt.toISOString(),
      model: options.model,
      ollamaUrl: options.ollamaUrl,
      botUrl: options.botUrl,
      autoApprove: options.autoApprove,
      routineName,
    };
    fs.writeFileSync(jsonlPath, `${JSON.stringify(header)}\n${steps.map((step) => JSON.stringify(step)).join('\n')}${steps.length ? '\n' : ''}`);
    fs.writeFileSync(markdownPath, renderMarkdown(header, steps));
  };

  try {
    await assertBot(options.botUrl);
    token = await login(options.botUrl, options.pin);
    const current = await requestJson<PublicSettings>(options.botUrl, '/api/settings', token);
    const previous = { model: current.model, ollamaUrl: current.ollamaUrl };
    restore = async () => {
      await requestJson(options.botUrl, '/api/settings', token, {
        method: 'PUT',
        body: JSON.stringify(previous),
      });
    };
    const updated = await requestJson<PublicSettings>(options.botUrl, '/api/settings', token, {
      method: 'PUT',
      body: JSON.stringify({ model: options.model, ollamaUrl: options.ollamaUrl }),
    });
    const health = await requestJson<{ ollama: boolean }>(options.botUrl, '/api/health', null);
    if (!health.ollama) {
      throw new Error(`Ollama is not reachable at ${options.ollamaUrl}. Start it, then: ollama pull ${options.model}`);
    }

    const workspace = updated.workspace;
    fs.mkdirSync(workspace, { recursive: true });
    const readPath = path.join(workspace, SESSION_READ_NAME);
    const writePath = path.join(workspace, SESSION_WRITE_NAME);
    fs.writeFileSync(readPath, SESSION_READ_TEXT, 'utf8');
    const routineName = `session-check-${Date.now()}`;
    const planned = planSteps({ readPath, writePath, routineName, options });
    let conversationId: string | null = null;
    let stop = '';

    log(`Session model ${options.model} at ${options.ollamaUrl}`);
    log(`Bot ${options.botUrl}`);
    log(options.autoApprove ? 'Write approval: this script will approve it.' : `Write approval: press Approve in ${options.botUrl}`);

    for (const step of planned) {
      if (stop || options.signal?.aborted) {
        steps.push(emptyStep(step, stop || 'Stopped.'));
        writeLogs(routineName);
        continue;
      }
      const record = await runStep({
        step,
        options,
        token,
        conversationId,
        log,
      });
      if (record.conversationId) conversationId = record.conversationId;
      steps.push(record.step);
      writeLogs(routineName);
      if (record.fatal) stop = record.fatal;
    }

    const ok = steps.every((step) => step.errors.length === 0) && !options.signal?.aborted;
    log(ok ? 'Session finished.' : 'Session finished with errors. See the log.');
    log(markdownPath);
    return { ok, jsonlPath, markdownPath, steps };
  } finally {
    if (restore) {
      await restore().catch((error: unknown) => {
        log(`Could not restore the previous model settings. ${error instanceof Error ? error.message : ''}`);
      });
    }
  }
}

async function runStep(input: {
  step: PlannedStep;
  options: SessionOptions;
  token: string | null;
  conversationId: string | null;
  log: (line: string) => void;
}): Promise<{ step: SessionStepLog; conversationId: string | null; fatal: string }> {
  const started = Date.now();
  const timestamp = new Date(started).toISOString();
  const collected: Collected = { answer: '', toolCalls: [], tokens: null, errors: [], conversationId: input.conversationId };
  try {
    await streamChat(input, collected);
  } catch (error) {
    const message = stepError(error, input.options.signal, input.step.timeoutMs);
    collected.errors.push(message);
    const fatal = input.options.signal?.aborted || isOffline(error) ? message : '';
    return { step: toLog(input.step, timestamp, Date.now() - started, collected), conversationId: collected.conversationId, fatal };
  }
  if (!collected.toolCalls.some((call) => call.name === input.step.expectTool)) {
    collected.errors.push(`Expected the ${input.step.expectTool} tool to run.`);
  }
  for (const call of collected.toolCalls) {
    if (call.status === 'denied') collected.errors.push(`${call.name} was denied.`);
    if (call.status === 'error') collected.errors.push(`${call.name} failed: ${call.result || 'no result'}`);
  }
  return {
    step: toLog(input.step, timestamp, Date.now() - started, collected),
    conversationId: collected.conversationId,
    fatal: '',
  };
}

interface Collected {
  answer: string;
  toolCalls: SessionToolCall[];
  tokens: { prompt: number; completion: number } | null;
  errors: string[];
  conversationId: string | null;
}

interface DoneMessage {
  parts?: { type?: string; text?: string; name?: string; args?: unknown; result?: string; status?: string }[];
}

async function streamChat(input: {
  step: PlannedStep;
  options: SessionOptions;
  token: string | null;
  conversationId: string | null;
  log: (line: string) => void;
}, collected: Collected): Promise<void> {
  const timeout = AbortSignal.timeout(input.step.timeoutMs);
  const signal = input.options.signal ? AbortSignal.any([input.options.signal, timeout]) : timeout;
  const response = await fetch(joinUrl(input.options.botUrl, '/api/chat'), {
    method: 'POST',
    headers: jsonHeaders(input.token),
    body: JSON.stringify({
      content: input.step.prompt,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    }),
    signal,
  });
  if (response.status === 401) throw new Error('This bot has a PIN. Set DIDDLERRR_PIN and run the session again.');
  if (!response.ok || !response.body) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Chat failed (${response.status}).`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const liveTools = new Map<string, SessionToolCall>();
  let streamed = '';
  const finished: { message: DoneMessage | null } = { message: null };

  const take = async (event: SseEvent) => {
    if (event.event === 'ready') {
      const id = event.data.conversationId;
      if (typeof id === 'string' && id) collected.conversationId = id;
      return;
    }
    if (event.event === 'usage') {
      const prompt = numberValue(event.data.promptTokens);
      const completion = numberValue(event.data.completionTokens);
      if (!collected.tokens) collected.tokens = { prompt: 0, completion: 0 };
      collected.tokens.prompt += prompt;
      collected.tokens.completion += completion;
      return;
    }
    if (event.event === 'token') {
      streamed += String(event.data.text ?? '');
      return;
    }
    if (event.event === 'tool_start') {
      const id = String(event.data.id ?? liveTools.size);
      liveTools.set(id, { name: String(event.data.name ?? ''), args: event.data.args ?? {}, result: '', status: 'running' });
      return;
    }
    if (event.event === 'tool_end') {
      const id = String(event.data.id ?? '');
      const current = liveTools.get(id) ?? { name: String(event.data.name ?? ''), args: event.data.args ?? {}, result: '', status: 'ok' };
      current.result = String(event.data.result ?? '');
      current.status = String(event.data.status ?? 'ok');
      if (event.data.args !== undefined) current.args = event.data.args;
      liveTools.set(id, current);
      return;
    }
    if (event.event === 'approval') {
      const approval = {
        id: String(event.data.id ?? ''),
        title: String(event.data.title ?? 'Approval'),
        detail: String(event.data.detail ?? ''),
      };
      if (input.options.autoApprove) {
        input.log(`Auto-approving "${approval.title}".`);
        await input.options.onWaiting?.(approval);
        await decideApproval(input.options.botUrl, approval.id, input.token, true);
      } else {
        input.log(
          [
            '',
            'Waiting for you to approve this in the Diddlerrr window.',
            approval.title,
            approval.detail,
            `Open ${input.options.botUrl} and press Approve or Deny.`,
            'The card expires after 3 minutes.',
            '',
          ].join('\n'),
        );
        await input.options.onWaiting?.(approval);
      }
      return;
    }
    if (event.event === 'error') collected.errors.push(String(event.data.message ?? 'Chat failed.'));
    if (event.event === 'done') {
      const message = event.data.message;
      if (message && typeof message === 'object') finished.message = message as DoneMessage;
    }
  };

  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';
    for (const block of blocks) {
      const event = parseSse(block);
      if (event) await take(event);
    }
  }
  const tail = parseSse(buffer);
  if (tail) await take(tail);

  const parts = finished.message?.parts ?? [];
  const savedTools = parts.filter((part) => part.type === 'tool' && part.name);
  collected.toolCalls = savedTools.length
    ? savedTools.map((part) => ({
        name: part.name ?? '',
        args: part.args ?? {},
        result: part.result ?? '',
        status: part.status ?? 'ok',
      }))
    : [...liveTools.values()];
  const text = parts
    .filter((part) => part.type === 'text' && part.text)
    .map((part) => part.text ?? '')
    .join('\n')
    .trim();
  collected.answer = text || streamed.trim();
}

function planSteps(input: {
  readPath: string;
  writePath: string;
  routineName: string;
  options: SessionOptions;
}): PlannedStep[] {
  const writeTimeout = input.options.writeTimeoutMs ?? WRITE_TIMEOUT_MS;
  const stepTimeout = input.options.stepTimeoutMs ?? STEP_TIMEOUT_MS;
  return [
    {
      id: 'ask_time',
      title: 'Ask the time',
      expectTool: 'get_time',
      timeoutMs: stepTimeout,
      prompt: ['What time is it on this PC?', 'Call the get_time tool and answer with the time it returns.', 'Do not call any other tool.'].join('\n'),
    },
    {
      id: 'read_file',
      title: 'Read a file',
      expectTool: 'read_file',
      timeoutMs: stepTimeout,
      prompt: [
        'Call the read_file tool and quote the file contents in your answer.',
        'Do not write, delete, or run a shell command.',
        `Path: ${input.readPath}`,
      ].join('\n'),
    },
    {
      id: 'write_file',
      title: 'Write a file',
      expectTool: 'write_file',
      timeoutMs: writeTimeout,
      prompt: [
        'Call the write_file tool with this path and content. Do not use the shell.',
        `Path: ${input.writePath}`,
        'Content:',
        '<<<',
        SESSION_WRITE_TEXT,
        '>>>',
      ].join('\n'),
    },
    {
      id: 'create_routine',
      title: 'Create a routine',
      expectTool: 'create_routine',
      timeoutMs: stepTimeout,
      prompt: [
        'Call the create_routine tool with these fields. Do not delete it afterwards.',
        `Name: ${input.routineName}`,
        'Cron: 0 0 1 1 *',
        'Prompt: Reply with ok',
      ].join('\n'),
    },
  ];
}

function toLog(step: PlannedStep, timestamp: string, latencyMs: number, collected: Collected): SessionStepLog {
  return {
    type: 'step',
    step: step.id,
    title: step.title,
    timestamp,
    latencyMs,
    tokens: collected.tokens,
    answer: collected.answer,
    toolCalls: collected.toolCalls,
    errors: collected.errors,
  };
}

function emptyStep(step: PlannedStep, error: string): SessionStepLog {
  return {
    type: 'step',
    step: step.id,
    title: step.title,
    timestamp: new Date().toISOString(),
    latencyMs: 0,
    tokens: null,
    answer: '',
    toolCalls: [],
    errors: [error],
  };
}

function renderMarkdown(
  header: { startedAt: string; model: string; ollamaUrl: string; botUrl: string; autoApprove: boolean; routineName: string },
  steps: SessionStepLog[],
): string {
  const lines = [
    '# Diddlerrr session',
    '',
    `Started ${header.startedAt}.`,
    `Model \`${header.model}\` at \`${header.ollamaUrl}\`. Bot \`${header.botUrl}\`.`,
    header.autoApprove ? 'Approvals were sent by this script.' : 'Approvals waited for the Diddlerrr window.',
    header.routineName ? `Routine name \`${header.routineName}\`.` : '',
    '',
    '| Step | Latency | Tokens | Tools | Result |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const step of steps) {
    const tools = step.toolCalls.map((call) => call.name).filter(Boolean).join(', ') || 'none';
    const result = step.errors.length ? 'error' : 'ok';
    lines.push(`| ${cell(step.title)} | ${formatLatency(step.latencyMs)} | ${formatTokens(step.tokens)} | ${cell(tools)} | ${result} |`);
  }
  lines.push('');
  for (const step of steps) {
    lines.push(`## ${step.title}`, '');
    lines.push(step.answer || '(no answer)', '');
    if (step.toolCalls.length) {
      lines.push('Tools:');
      for (const call of step.toolCalls) lines.push(`- ${call.name} (${call.status})`);
      lines.push('');
    }
    if (step.errors.length) {
      lines.push('Errors:');
      for (const error of step.errors) lines.push(`- ${error}`);
      lines.push('');
    }
  }
  return `${lines.filter((line, index, all) => line !== '' || all[index - 1] !== '').join('\n').trim()}\n`;
}

function formatTokens(tokens: { prompt: number; completion: number } | null): string {
  if (!tokens) return 'n/a';
  return `${tokens.prompt} + ${tokens.completion}`;
}

function formatLatency(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

function cell(value: string): string {
  return value.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
}

async function assertBot(botUrl: string): Promise<void> {
  try {
    const response = await fetch(joinUrl(botUrl, '/api/health'), { signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error(`status ${response.status}`);
  } catch {
    throw new Error(
      `Diddlerrr is not running at ${botUrl}. Start it in another terminal with \`fnm use 22\` then \`npm start\`, and leave ${DEFAULT_BOT} open.`,
    );
  }
}

async function login(botUrl: string, pin: string | undefined): Promise<string | null> {
  if (!pin) return null;
  const response = await fetch(joinUrl(botUrl, '/api/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  const body = (await response.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!response.ok || !body.token) throw new Error(body.error || 'The PIN was rejected.');
  return body.token;
}

async function requestJson<T>(botUrl: string, pathname: string, token: string | null, init: RequestInit = {}): Promise<T> {
  const response = await fetch(joinUrl(botUrl, pathname), {
    ...init,
    headers: jsonHeaders(token, typeof init.body === 'string'),
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (response.status === 401) throw new Error('This bot has a PIN. Set DIDDLERRR_PIN and run the session again.');
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
  return body as T;
}

function jsonHeaders(token: string | null, json = true): Headers {
  const headers = new Headers();
  if (json) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

function parseSse(chunk: string): SseEvent | null {
  if (!chunk.trim()) return null;
  let event = 'message';
  const data: string[] = [];
  for (const line of chunk.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trim());
  }
  if (!data.length) return null;
  return { event, data: JSON.parse(data.join('\n')) as Record<string, unknown> };
}

function stepError(error: unknown, signal: AbortSignal | undefined, timeoutMs: number): string {
  if (signal?.aborted) return 'Stopped.';
  if (error instanceof Error && error.name === 'TimeoutError') return `Timed out after ${Math.round(timeoutMs / 1000)}s.`;
  if (error instanceof Error && error.name === 'AbortError') return 'Stopped.';
  return error instanceof Error ? error.message : 'The step failed.';
}

function isOffline(error: unknown): boolean {
  return error instanceof Error && /not running|ECONNREFUSED|fetch failed/i.test(error.message);
}

function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function need(argv: string[], index: number, flag: string): string {
  const value = argv[index];
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}.`);
  return value;
}

function cleanUrl(value: string): string {
  return value.trim().replace(/\/$/, '');
}

function joinUrl(base: string, pathname: string): string {
  return `${cleanUrl(base)}${pathname}`;
}

function fileStamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
