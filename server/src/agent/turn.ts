import { randomUUID } from 'node:crypto';
import type { AppDatabase } from '../db.js';
import type { ApprovalHub } from '../approvals.js';
import type { Scheduler } from '../routines/scheduler.js';
import { rankFacts, buildSystemPrompt } from './prompt.js';
import { runAgent } from './loop.js';
import { createTools } from '../tools/registry.js';
import { currentTime } from '../tools/time.js';
import { validateCron } from '../tools/cron.js';
import type { Message, OllamaClient, OllamaMessage, Part, ToolContext } from '../types.js';
import { redactSecrets } from '../redact.js';
import { readGithubToken } from '../secrets.js';
import { clip, isAbort, trimHistory } from '../util.js';

export interface TurnInput {
  db: AppDatabase;
  ollama: OllamaClient;
  scheduler: Scheduler;
  conversationId: string;
  content: string;
  unattended: boolean;
  signal?: AbortSignal;
  approvals?: ApprovalHub;
  onEvent?: (event: { type: string; [key: string]: unknown }) => void;
  onApproval?: (approval: { id: string; title: string; detail: string }) => void;
}

export interface TurnResult {
  message: Message | null;
  aborted: boolean;
  error?: string;
}

export async function executeTurn(input: TurnInput): Promise<TurnResult> {
  const settings = input.db.getSettings();
  if (!settings.model) {
    const message = input.db.addMessage(input.conversationId, 'assistant', [
      { type: 'text', text: 'Pick a model in Settings before I can answer. qwen2.5:14b, llama3.1:8b, and qwen2.5-coder are the ones I work best with.' },
    ]);
    return { message, aborted: false, error: 'No model selected.' };
  }

  const facts = rankFacts(input.db.listFacts(), input.content, 8);
  const system = buildSystemPrompt({
    persona: settings.persona,
    workspace: settings.workspace,
    folders: settings.allowedFolders,
    facts: facts.map((fact) => fact.content),
    now: safeNow(),
  });
  const history = trimHistory(input.db.llmMessages(input.conversationId), 40);
  const messages: OllamaMessage[] = [
    { role: 'system', content: system },
    ...history,
    { role: 'user', content: input.content },
  ];
  input.db.addLlmMessage(input.conversationId, { role: 'user', content: input.content });
  const producedFrom = messages.length;

  const parts: Part[] = [];
  let text = '';
  let thinking = '';
  const flushText = () => {
    if (thinking) {
      parts.push({ type: 'thinking', text: thinking });
      thinking = '';
    }
    if (text) {
      const last = parts[parts.length - 1];
      if (last?.type === 'text') last.text += text;
      else parts.push({ type: 'text', text });
      text = '';
    }
  };

  const context: ToolContext = {
    workspace: settings.workspace,
    folders: settings.allowedFolders,
    readGithubToken,
    unattended: input.unattended,
    signal: input.signal,
    async requestApproval(request) {
      if (input.unattended || !input.approvals) return false;
      flushText();
      const id = randomUUID();
      const detail = redactSecrets(request.detail);
      parts.push({ type: 'approval', id, title: request.title, detail, status: 'pending' });
      const pending = input.approvals.wait(id, input.signal, undefined, { title: request.title, detail });
      input.onApproval?.({ id, title: request.title, detail });
      const approved = await pending;
      const part = parts.find((item) => item.type === 'approval' && item.id === id);
      if (part && part.type === 'approval') part.status = approved ? 'approved' : 'denied';
      input.onEvent?.({ type: 'approval_result', id, status: approved ? 'approved' : 'denied' });
      return approved;
    },
    remember(fact) {
      const clean = fact.trim();
      if (!clean) return 'Nothing to remember.';
      if (clean.length > 500) return 'Keep the fact under 500 characters.';
      const saved = input.db.addFact(clean);
      return `Remembered: ${saved.content}`;
    },
    recall(query) {
      const matches = rankFacts(input.db.listFacts(), query, 8);
      if (!matches.length) return 'No matching facts.';
      return matches.map((fact) => `- ${fact.content}`).join('\n');
    },
    createRoutine(routine) {
      const problem = validateCron(routine.cron);
      if (problem) return problem;
      if (!routine.name.trim() || !routine.prompt.trim()) return 'A routine needs a name and a prompt.';
      const saved = input.db.createRoutine(routine);
      input.scheduler.reload();
      return `Created routine "${saved.name}" (${saved.cron}), id ${saved.id}.`;
    },
    listRoutines() {
      const routines = input.db.listRoutines();
      if (!routines.length) return 'No routines yet.';
      return routines
        .map((routine) => {
          const last = routine.lastStatus ? ` last ${routine.lastStatus}` : '';
          return `- ${routine.name} [${routine.id}] ${routine.cron} ${routine.enabled ? 'on' : 'off'}${last}`;
        })
        .join('\n');
    },
    deleteRoutine(idOrName) {
      const routines = input.db.listRoutines();
      const found = routines.find((routine) => routine.id === idOrName || routine.name.toLowerCase() === idOrName.toLowerCase());
      if (!found) return `No routine named "${idOrName}".`;
      input.db.deleteRoutine(found.id);
      input.scheduler.reload();
      return `Deleted routine "${found.name}".`;
    },
  };

  try {
    const result = await runAgent({
      client: input.ollama,
      model: settings.model,
      temperature: settings.temperature,
      messages,
      tools: createTools(),
      maxSteps: clampSteps(settings.maxSteps),
      context,
      signal: input.signal,
      onEvent: (event) => {
        if (event.type === 'token') text += event.text;
        else if (event.type === 'thinking') thinking += event.text;
        else if (event.type === 'notice') text += `\n\n${event.text}`;
        else if (event.type === 'tool_start') flushText();
        else if (event.type === 'tool_end') {
          flushText();
          parts.push({
            type: 'tool',
            id: event.id,
            name: event.name,
            args: event.args,
            result: event.result,
            status: event.status,
          });
        }
        input.onEvent?.(event);
      },
    });

    flushText();
    if (result.stopped === 'aborted') {
      if (!parts.length) return { message: null, aborted: true };
      const message = input.db.addMessage(input.conversationId, 'assistant', parts);
      persistProduced(input.db, input.conversationId, messages.slice(producedFrom));
      return { message, aborted: true };
    }
    if (!parts.length) parts.push({ type: 'text', text: 'I do not have anything to add to that.' });
    const message = input.db.addMessage(input.conversationId, 'assistant', parts);
    persistProduced(input.db, input.conversationId, messages.slice(producedFrom));
    return { message, aborted: false };
  } catch (error) {
    if (isAbort(error)) {
      flushText();
      const message = parts.length ? input.db.addMessage(input.conversationId, 'assistant', parts) : null;
      return { message, aborted: true };
    }
    const detail = error instanceof Error ? error.message : 'Something went wrong.';
    flushText();
    parts.push({ type: 'text', text: detail });
    const message = input.db.addMessage(input.conversationId, 'assistant', parts);
    input.db.addLlmMessage(input.conversationId, { role: 'assistant', content: detail });
    return { message, aborted: false, error: detail };
  }
}

function persistProduced(db: AppDatabase, conversationId: string, messages: OllamaMessage[]): void {
  for (const message of messages) {
    if (message.role === 'tool') message.content = clip(message.content);
    db.addLlmMessage(conversationId, message);
  }
}

function clampSteps(value: number): number {
  if (!Number.isFinite(value)) return 8;
  return Math.min(20, Math.max(1, Math.round(value)));
}

function safeNow(): string {
  try {
    return currentTime();
  } catch {
    return new Date().toISOString();
  }
}
