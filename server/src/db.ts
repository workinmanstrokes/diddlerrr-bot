import './node-version.js';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { defaultSettings, safeFolders } from './config.js';
import type { Conversation, MemoryFact, Message, OllamaMessage, Part, Routine, Settings } from './types.js';

interface MessageRow {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  parts: string;
  created_at: number;
}

interface RoutineRow {
  id: string;
  name: string;
  cron: string;
  prompt: string;
  enabled: number;
  conversation_id: string | null;
  last_run_at: number | null;
  last_status: string | null;
  last_output: string | null;
  created_at: number;
}

export class AppDatabase {
  constructor(private readonly db: DatabaseSync) {}

  getSettings(): Settings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    const stored = new Map(rows.map((row) => [row.key, row.value]));
    const defaults = defaultSettings();
    const pick = (key: string, fallback: string) => stored.get(key) ?? fallback;
    const workspace = pick('workspace', defaults.workspace);
    let parsed: string[] = [];
    try {
      const value = JSON.parse(stored.get('allowedFolders') ?? '[]') as unknown;
      if (Array.isArray(value)) parsed = value.filter((item): item is string => typeof item === 'string');
    } catch {
      parsed = [];
    }
    const allowedFolders = safeFolders(parsed, workspace);
    return {
      ollamaUrl: pick('ollamaUrl', defaults.ollamaUrl).replace(/\/$/, ''),
      model: pick('model', defaults.model),
      temperature: Number(pick('temperature', String(defaults.temperature))),
      workspace: allowedFolders[0] ?? workspace,
      allowedFolders,
      persona: pick('persona', defaults.persona),
      maxSteps: Number(pick('maxSteps', String(defaults.maxSteps))),
      pinEnabled: stored.get('pinEnabled') === '1',
      pinHash: stored.get('pinHash') ?? '',
      githubLogin: stored.get('githubLogin') ?? '',
    };
  }

  updateSettings(patch: Partial<Settings>): Settings {
    const set = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    const write = (key: string, value: string) => set.run(key, value);
    if (patch.ollamaUrl !== undefined) write('ollamaUrl', patch.ollamaUrl.replace(/\/$/, ''));
    if (patch.model !== undefined) write('model', patch.model);
    if (patch.temperature !== undefined) write('temperature', String(patch.temperature));
    if (patch.workspace !== undefined) write('workspace', patch.workspace);
    if (patch.allowedFolders !== undefined) {
      const folders = safeFolders(patch.allowedFolders, patch.workspace ?? this.getSettings().workspace);
      write('allowedFolders', JSON.stringify(folders));
      write('workspace', folders[0] ?? '');
    }
    if (patch.persona !== undefined) write('persona', patch.persona);
    if (patch.githubLogin !== undefined) write('githubLogin', patch.githubLogin);
    if (patch.maxSteps !== undefined) write('maxSteps', String(patch.maxSteps));
    if (patch.pinEnabled !== undefined) write('pinEnabled', patch.pinEnabled ? '1' : '0');
    if (patch.pinHash !== undefined) write('pinHash', patch.pinHash);
    return this.getSettings();
  }

  createSession(tokenHash: string, expiresAt: number): void {
    this.db.prepare('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)').run(tokenHash, expiresAt);
  }

  sessionValid(tokenHash: string): boolean {
    const now = Date.now();
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    const row = this.db.prepare('SELECT token_hash FROM sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, now);
    return Boolean(row);
  }

  revokeSessions(): void {
    this.db.prepare('DELETE FROM sessions').run();
  }

  listConversations(): Conversation[] {
    const rows = this.db
      .prepare('SELECT id, title, created_at, updated_at FROM conversations ORDER BY updated_at DESC LIMIT 200')
      .all() as { id: string; title: string; created_at: number; updated_at: number }[];
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  getConversation(id: string): Conversation | null {
    const row = this.db
      .prepare('SELECT id, title, created_at, updated_at FROM conversations WHERE id = ?')
      .get(id) as { id: string; title: string; created_at: number; updated_at: number } | undefined;
    if (!row) return null;
    return { id: row.id, title: row.title, createdAt: row.created_at, updatedAt: row.updated_at };
  }

  createConversation(title: string): string {
    const id = randomUUID();
    const now = Date.now();
    this.db.prepare('INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, title, now, now);
    return id;
  }

  renameConversation(id: string, title: string): void {
    this.db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?').run(title, Date.now(), id);
  }

  touchConversation(id: string): void {
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), id);
  }

  deleteConversation(id: string): void {
    this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  }

  addMessage(conversationId: string, role: 'user' | 'assistant', parts: Part[]): Message {
    const message: Message = {
      id: randomUUID(),
      conversationId,
      role,
      parts,
      createdAt: Date.now(),
    };
    this.db
      .prepare('INSERT INTO messages (id, conversation_id, role, parts, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(message.id, conversationId, role, JSON.stringify(parts), message.createdAt);
    this.touchConversation(conversationId);
    return message;
  }

  listMessages(conversationId: string): Message[] {
    const rows = this.db
      .prepare('SELECT id, conversation_id, role, parts, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(conversationId) as unknown as MessageRow[];
    return rows.map((row) => ({
      id: row.id,
      conversationId: row.conversation_id,
      role: row.role,
      parts: JSON.parse(row.parts) as Part[],
      createdAt: row.created_at,
    }));
  }

  addLlmMessage(conversationId: string, message: OllamaMessage): void {
    const position = (this.db.prepare('SELECT COALESCE(MAX(position), 0) AS n FROM llm_messages WHERE conversation_id = ?').get(conversationId) as { n: number }).n + 1;
    this.db
      .prepare('INSERT INTO llm_messages (conversation_id, position, payload) VALUES (?, ?, ?)')
      .run(conversationId, position, JSON.stringify(message));
  }

  llmMessages(conversationId: string): OllamaMessage[] {
    const rows = this.db
      .prepare('SELECT payload FROM llm_messages WHERE conversation_id = ? ORDER BY position ASC')
      .all(conversationId) as { payload: string }[];
    return rows.map((row) => JSON.parse(row.payload) as OllamaMessage);
  }

  listFacts(): MemoryFact[] {
    const rows = this.db
      .prepare('SELECT id, content, created_at, updated_at FROM memory_facts ORDER BY updated_at DESC')
      .all() as { id: string; content: string; created_at: number; updated_at: number }[];
    return rows.map((row) => ({
      id: row.id,
      content: row.content,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  addFact(content: string): MemoryFact {
    const trimmed = content.trim();
    const existing = this.db
      .prepare('SELECT id FROM memory_facts WHERE lower(content) = lower(?)')
      .get(trimmed) as { id: string } | undefined;
    const now = Date.now();
    if (existing) {
      this.db.prepare('UPDATE memory_facts SET content = ?, updated_at = ? WHERE id = ?').run(trimmed, now, existing.id);
      return this.listFacts().find((fact) => fact.id === existing.id)!;
    }
    const fact: MemoryFact = { id: randomUUID(), content: trimmed, createdAt: now, updatedAt: now };
    this.db.prepare('INSERT INTO memory_facts (id, content, created_at, updated_at) VALUES (?, ?, ?, ?)').run(fact.id, fact.content, now, now);
    return fact;
  }

  deleteFact(id: string): void {
    this.db.prepare('DELETE FROM memory_facts WHERE id = ?').run(id);
  }

  listRoutines(): Routine[] {
    const rows = this.db.prepare('SELECT * FROM routines ORDER BY created_at DESC').all() as unknown as RoutineRow[];
    return rows.map(mapRoutine);
  }

  getRoutine(id: string): Routine | null {
    const row = this.db.prepare('SELECT * FROM routines WHERE id = ?').get(id) as RoutineRow | undefined;
    return row ? mapRoutine(row) : null;
  }

  createRoutine(input: { name: string; cron: string; prompt: string }): Routine {
    const now = Date.now();
    const routine: Routine = {
      id: randomUUID(),
      name: input.name.trim(),
      cron: input.cron.trim(),
      prompt: input.prompt.trim(),
      enabled: true,
      conversationId: null,
      lastRunAt: null,
      lastStatus: null,
      lastOutput: null,
      createdAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO routines (id, name, cron, prompt, enabled, conversation_id, last_run_at, last_status, last_output, created_at)
         VALUES (?, ?, ?, ?, 1, NULL, NULL, NULL, NULL, ?)`,
      )
      .run(routine.id, routine.name, routine.cron, routine.prompt, now);
    return routine;
  }

  updateRoutine(id: string, patch: Partial<Pick<Routine, 'name' | 'cron' | 'prompt' | 'enabled' | 'conversationId' | 'lastRunAt' | 'lastStatus' | 'lastOutput'>>): Routine | null {
    const current = this.getRoutine(id);
    if (!current) return null;
    const next = { ...current, ...patch };
    this.db
      .prepare(
        `UPDATE routines SET name = ?, cron = ?, prompt = ?, enabled = ?, conversation_id = ?, last_run_at = ?, last_status = ?, last_output = ? WHERE id = ?`,
      )
      .run(
        next.name,
        next.cron,
        next.prompt,
        next.enabled ? 1 : 0,
        next.conversationId,
        next.lastRunAt,
        next.lastStatus,
        next.lastOutput,
        id,
      );
    return this.getRoutine(id);
  }

  deleteRoutine(id: string): void {
    this.db.prepare('DELETE FROM routines WHERE id = ?').run(id);
  }

  close(): void {
    this.db.close();
  }
}

function mapRoutine(row: RoutineRow): Routine {
  return {
    id: row.id,
    name: row.name,
    cron: row.cron,
    prompt: row.prompt,
    enabled: row.enabled === 1,
    conversationId: row.conversation_id,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    lastOutput: row.last_output,
    createdAt: row.created_at,
  };
}

export function openDatabase(file: string): AppDatabase {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      parts TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS llm_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      payload TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memory_facts (
      id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS routines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cron TEXT NOT NULL,
      prompt TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      conversation_id TEXT,
      last_run_at INTEGER,
      last_status TEXT,
      last_output TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages (conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_llm_conversation ON llm_messages (conversation_id, position);
  `);
  return new AppDatabase(db);
}
