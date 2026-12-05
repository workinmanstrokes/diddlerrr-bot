import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { ApprovalHub } from './approvals.js';
import { hashPin, hashToken, lockStatus, newToken, noteFailure, noteSuccess, verifyPin, assertPinShape } from './auth.js';
import { dataDir, publicSettings } from './config.js';
import type { AppDatabase } from './db.js';
import { createOllamaClient, pingOllama } from './agent/ollama.js';
import { executeTurn } from './agent/turn.js';
import { runRoutine } from './routines/run.js';
import { Scheduler } from './routines/scheduler.js';
import { assertAllowedRoot, folderPresets } from './files/sandbox.js';
import { githubUser } from './github/api.js';
import { clearGithubToken, readGithubToken, saveGithubToken } from './secrets.js';
import { ensureWorkspace } from './tools/files.js';
import { validateCron } from './tools/cron.js';
import type { OllamaClient } from './types.js';
import { HttpError, sleep, titleFrom } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface BuildAppOptions {
  db: AppDatabase;
  client?: OllamaClient;
  startScheduler?: boolean;
}

const settingsSchema = z.object({
  ollamaUrl: z.string().trim().url().max(300).optional(),
  model: z.string().trim().max(200).optional(),
  temperature: z.number().min(0).max(2).optional(),
  workspace: z.string().trim().min(1).max(500).optional(),
  allowedFolders: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  persona: z.string().max(8000).optional(),
  maxSteps: z.number().int().min(1).max(20).optional(),
});

const routineSchema = z.object({
  name: z.string().trim().min(1).max(80),
  cron: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(8000),
  enabled: z.boolean().optional(),
});

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const db = options.db;
  const approvals = new ApprovalHub();
  const ollama = options.client ?? createOllamaClient(() => db.getSettings().ollamaUrl);
  const scheduler = new Scheduler(
    () => db.listRoutines(),
    async (id) => {
      await runRoutine(db, ollama, scheduler, id);
    },
  );
  if (options.startScheduler !== false) scheduler.start();

  const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024 });

  app.setErrorHandler((error, _request, reply) => {
    if (reply.sent) return;
    if (error instanceof HttpError) {
      reply.code(error.status).send({ error: error.message });
      return;
    }
    if (error instanceof z.ZodError) {
      reply.code(400).send({ error: error.issues.map((issue) => issue.message).join(' ') });
      return;
    }
    console.error(error);
    reply.code(500).send({ error: 'Internal error' });
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    return payload;
  });

  app.addHook('preHandler', async (request, reply) => {
    const url = request.url.split('?')[0] ?? '';
    if (!url.startsWith('/api/')) return;
    if (url === '/api/health' || url === '/api/auth/status' || url === '/api/auth/login') return;
    const settings = db.getSettings();
    if (!settings.pinEnabled) return;
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (!token || !db.sessionValid(hashToken(token))) {
      return reply.code(401).send({ error: 'PIN required' });
    }
  });

  app.get('/api/health', async () => {
    const settings = db.getSettings();
    return {
      ok: true,
      ollama: await pingOllama(settings.ollamaUrl),
      model: settings.model,
    };
  });

  app.get('/api/auth/status', async (request) => {
    const settings = db.getSettings();
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    const authenticated = !settings.pinEnabled || Boolean(token && db.sessionValid(hashToken(token)));
    return { pinRequired: settings.pinEnabled, authenticated };
  });

  app.post('/api/auth/login', async (request) => {
    const body = z.object({ pin: z.string() }).parse(request.body);
    const settings = db.getSettings();
    if (!settings.pinEnabled) return { token: '', required: false };
    const lock = lockStatus();
    if (lock.locked) throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil(lock.retryIn / 1000)}s.`);
    const ok = await verifyPin(body.pin, settings.pinHash);
    if (!ok) {
      noteFailure();
      await sleep(350);
      throw new HttpError(401, 'Wrong PIN.');
    }
    noteSuccess();
    const token = issueToken(db);
    return { token, required: true };
  });

  app.post('/api/auth/logout', async (request) => {
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (token) db.revokeSessions();
    return { ok: true };
  });

  app.post('/api/auth/pin', async (request) => {
    const body = z.object({ pin: z.string(), currentPin: z.string().optional() }).parse(request.body);
    const settings = db.getSettings();
    const pin = assertPinShape(body.pin);
    if (settings.pinEnabled) {
      const current = body.currentPin ?? '';
      if (!(await verifyPin(current, settings.pinHash))) throw new HttpError(401, 'Current PIN is wrong.');
    }
    db.updateSettings({ pinEnabled: true, pinHash: await hashPin(pin) });
    db.revokeSessions();
    return { token: issueToken(db) };
  });

  app.post('/api/auth/pin/disable', async (request) => {
    const body = z.object({ currentPin: z.string() }).parse(request.body ?? {});
    const settings = db.getSettings();
    if (!settings.pinEnabled) return { ok: true };
    if (!(await verifyPin(body.currentPin, settings.pinHash))) throw new HttpError(401, 'Current PIN is wrong.');
    db.updateSettings({ pinEnabled: false, pinHash: '' });
    db.revokeSessions();
    return { ok: true };
  });

  app.get('/api/folders/presets', async () => ({ presets: folderPresets() }));

  app.get('/api/github', async () => {
    const token = await readGithubToken();
    const file = path.join(dataDir(), 'github.token');
    return {
      configured: Boolean(token),
      login: db.getSettings().githubLogin,
      storage: token ? (fs.existsSync(file) ? 'file' : 'keychain') : null,
    };
  });

  app.put('/api/github', async (request) => {
    const body = z.object({ token: z.string().trim().min(8).max(300) }).parse(request.body);
    const storage = await saveGithubToken(body.token);
    let login = '';
    try {
      login = (await githubUser(body.token)).login;
      db.updateSettings({ githubLogin: login });
    } catch {
      db.updateSettings({ githubLogin: '' });
    }
    return { configured: true, storage, login };
  });

  app.delete('/api/github', async () => {
    await clearGithubToken();
    db.updateSettings({ githubLogin: '' });
    return { configured: false, login: '', storage: null };
  });

  app.post('/api/github/test', async () => {
    const token = await readGithubToken();
    if (!token) throw new HttpError(400, 'Save a token first.');
    try {
      const user = await githubUser(token);
      db.updateSettings({ githubLogin: user.login });
      return { ok: true, login: user.login };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'GitHub rejected the token.' };
    }
  });

  app.get('/api/settings', async () => publicSettings(db.getSettings()));

  app.put('/api/settings', async (request) => {
    const patch = settingsSchema.parse(request.body);
    if (patch.ollamaUrl && !/^https?:\/\//i.test(patch.ollamaUrl)) {
      throw new HttpError(400, 'Ollama URL must start with http:// or https://');
    }
    if (patch.allowedFolders) {
      try {
        patch.allowedFolders = patch.allowedFolders.map((folder) => assertAllowedRoot(folder));
        for (const folder of patch.allowedFolders) ensureWorkspace(folder);
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : 'Could not use that folder.');
      }
    } else if (patch.workspace) {
      try {
        const folder = assertAllowedRoot(patch.workspace);
        ensureWorkspace(folder);
        patch.workspace = folder;
        patch.allowedFolders = [folder];
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : 'Could not create that workspace folder.');
      }
    }
    return publicSettings(db.updateSettings(patch));
  });

  app.get('/api/models', async () => {
    const settings = db.getSettings();
    try {
      const models = ollama.listModels
        ? await ollama.listModels()
        : await createOllamaClient(() => settings.ollamaUrl).listModels!();
      return { ok: true, models };
    } catch (error) {
      const raw = error instanceof Error ? error.message : '';
      const offline = /fetch failed|ECONNREFUSED|ENOTFOUND|timed out|TimeoutError|network/i.test(raw);
      const message = offline ? `Can't reach Ollama at ${settings.ollamaUrl}.` : raw || 'Could not reach Ollama.';
      return { ok: false, models: [], error: message };
    }
  });

  app.get('/api/conversations', async () => db.listConversations());

  app.post('/api/conversations', async (request) => {
    const body = z.object({ title: z.string().trim().min(1).max(80).optional() }).parse(request.body ?? {});
    const id = db.createConversation(body.title || 'New chat');
    return db.getConversation(id);
  });

  app.get('/api/conversations/:id', async (request) => {
    const { id } = request.params as { id: string };
    const conversation = db.getConversation(id);
    if (!conversation) throw new HttpError(404, 'Conversation not found.');
    return { conversation, messages: db.listMessages(id) };
  });

  app.patch('/api/conversations/:id', async (request) => {
    const { id } = request.params as { id: string };
    const body = z.object({ title: z.string().trim().min(1).max(80) }).parse(request.body);
    if (!db.getConversation(id)) throw new HttpError(404, 'Conversation not found.');
    db.renameConversation(id, body.title);
    return db.getConversation(id);
  });

  app.delete('/api/conversations/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    db.deleteConversation(id);
    return reply.code(204).send();
  });

  app.get('/api/memory', async () => db.listFacts());

  app.post('/api/memory', async (request) => {
    const body = z.object({ content: z.string().trim().min(1).max(500) }).parse(request.body);
    return db.addFact(body.content);
  });

  app.delete('/api/memory/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    db.deleteFact(id);
    return reply.code(204).send();
  });

  app.get('/api/routines', async () => db.listRoutines());

  app.post('/api/routines', async (request) => {
    const body = routineSchema.parse(request.body);
    const problem = validateCron(body.cron);
    if (problem) throw new HttpError(400, problem);
    const routine = db.createRoutine(body);
    if (body.enabled === false) db.updateRoutine(routine.id, { enabled: false });
    scheduler.reload();
    return db.getRoutine(routine.id);
  });

  app.patch('/api/routines/:id', async (request) => {
    const { id } = request.params as { id: string };
    const body = routineSchema.partial().parse(request.body);
    if (body.cron) {
      const problem = validateCron(body.cron);
      if (problem) throw new HttpError(400, problem);
    }
    const updated = db.updateRoutine(id, body);
    if (!updated) throw new HttpError(404, 'Routine not found.');
    scheduler.reload();
    return updated;
  });

  app.delete('/api/routines/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    db.deleteRoutine(id);
    scheduler.reload();
    return reply.code(204).send();
  });

  app.post('/api/routines/:id/run', async (request) => {
    const { id } = request.params as { id: string };
    if (!db.getRoutine(id)) throw new HttpError(404, 'Routine not found.');
    void runRoutine(db, ollama, scheduler, id);
    return { started: true };
  });

  app.get('/api/approvals/pending', async () => approvals.list());

  app.post('/api/approvals/:id', async (request) => {
    const { id } = request.params as { id: string };
    const body = z.object({ approved: z.boolean() }).parse(request.body);
    const found = approvals.decide(id, body.approved);
    if (!found) throw new HttpError(404, 'That approval expired.');
    return { ok: true };
  });

  app.post('/api/chat', async (request, reply) => {
    const body = z.object({
      conversationId: z.string().optional(),
      content: z.string().trim().min(1).max(16_000),
    }).parse(request.body);

    let conversationId = body.conversationId;
    if (conversationId) {
      if (!db.getConversation(conversationId)) throw new HttpError(404, 'Conversation not found.');
    } else {
      conversationId = db.createConversation(titleFrom(body.content));
    }

    const userMessage = db.addMessage(conversationId, 'user', [{ type: 'text', text: body.content }]);
    const controller = new AbortController();
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (event: string, data: unknown) => {
      try {
        if (reply.raw.destroyed || reply.raw.writableEnded) return;
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        controller.abort();
      }
    };
    let finished = false;
    const onClose = () => {
      if (!finished) controller.abort();
    };
    reply.raw.on('close', onClose);
    send('ready', { conversationId, userMessage });

    try {
      const result = await executeTurn({
        db,
        ollama,
        scheduler,
        conversationId,
        content: body.content,
        unattended: false,
        signal: controller.signal,
        approvals,
        onEvent: (event) => send(event.type, event),
        onApproval: (approval) => send('approval', approval),
      });
      if (result.error) send('error', { message: result.error });
      send('done', { message: result.message });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Chat failed.';
      send('error', { message });
      send('done', { message: null });
    } finally {
      finished = true;
      reply.raw.off('close', onClose);
      if (!reply.raw.writableEnded) reply.raw.end();
    }
  });

  const dist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: dist,
      prefix: '/',
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html')) res.header('Cache-Control', 'no-cache');
      },
    });
  }

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      reply.code(404).send({ error: 'Not found' });
      return;
    }
    const index = path.join(dist, 'index.html');
    if (fs.existsSync(index)) {
      reply.type('text/html').send(fs.readFileSync(index));
      return;
    }
    reply.code(404).send({ error: 'UI is not built. Run npm start.' });
  });

  app.addHook('onClose', async () => {
    scheduler.stop();
  });

  return app;
}

function issueToken(db: AppDatabase): string {
  const token = newToken();
  db.createSession(hashToken(token), Date.now() + 30 * 24 * 60 * 60 * 1000);
  return token;
}
