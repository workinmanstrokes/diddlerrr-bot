import { randomUUID } from 'node:crypto';
import type { NormalizedCall, OllamaChatRequest, OllamaChatResponse, OllamaClient, OllamaToolCall } from '../types.js';
import { asRecord } from '../util.js';

interface OllamaChunk {
  message?: {
    role?: string;
    content?: string;
    thinking?: string;
    tool_calls?: OllamaToolCall[];
  };
  error?: string;
  done?: boolean;
  prompt_eval_count?: number;
  eval_count?: number;
}

export function createOllamaClient(getBaseUrl: () => string): OllamaClient {
  return {
    async chat(request: OllamaChatRequest): Promise<OllamaChatResponse> {
      const base = getBaseUrl().replace(/\/$/, '');
      let response: Response;
      try {
        response = await fetch(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: request.model,
            messages: request.messages,
            tools: request.tools,
            stream: true,
            think: false,
            keep_alive: '30m',
            options: { temperature: request.temperature },
          }),
          signal: request.signal,
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw new Error(`Can't reach Ollama at ${base}. Is it running?`);
      }
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 500);
        throw new Error(friendlyOllamaError(response.status, detail, request.model));
      }
      if (!response.body) throw new Error('Ollama returned an empty response.');

      let content = '';
      let thinking = '';
      let promptTokens: number | undefined;
      let completionTokens: number | undefined;
      const toolCalls: NormalizedCall[] = [];
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const consume = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let chunk: OllamaChunk;
        try {
          chunk = JSON.parse(trimmed) as OllamaChunk;
        } catch {
          return;
        }
        if (chunk.error) throw new Error(chunk.error);
        if (typeof chunk.prompt_eval_count === 'number') promptTokens = chunk.prompt_eval_count;
        if (typeof chunk.eval_count === 'number') completionTokens = chunk.eval_count;
        const message = chunk.message;
        if (message?.thinking) {
          thinking += message.thinking;
          request.onThinking?.(message.thinking);
        }
        if (message?.content) {
          content += message.content;
          request.onToken?.(message.content);
        }
        for (const call of message?.tool_calls ?? []) {
          const normalized = normalizeCall(call);
          if (normalized) toolCalls.push(normalized);
        }
      };

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) consume(line);
        }
        if (buffer.trim()) consume(buffer);
      } finally {
        reader.releaseLock();
      }

      return {
        content,
        thinking,
        toolCalls: dedupeCalls(toolCalls),
        ...(promptTokens !== undefined || completionTokens !== undefined
          ? { usage: { promptTokens: promptTokens ?? 0, completionTokens: completionTokens ?? 0 } }
          : {}),
      };
    },
    async listModels() {
      const base = getBaseUrl().replace(/\/$/, '');
      const response = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
      const body = (await response.json()) as { models?: { name: string; size?: number }[] };
      return body.models ?? [];
    },
  };
}

function normalizeCall(call: OllamaToolCall): NormalizedCall | null {
  const name = call.function?.name?.trim();
  if (!name) return null;
  const raw = call.function.arguments as unknown;
  let args: Record<string, unknown> = {};
  if (typeof raw === 'string') {
    try {
      args = asRecord(JSON.parse(raw));
    } catch {
      args = {};
    }
  } else {
    args = asRecord(raw);
  }
  return { id: randomUUID(), name, arguments: args };
}

function dedupeCalls(calls: NormalizedCall[]): NormalizedCall[] {
  const seen = new Set<string>();
  const unique: NormalizedCall[] = [];
  for (const call of calls) {
    const key = `${call.name}:${JSON.stringify(call.arguments)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(call);
  }
  return unique;
}

function friendlyOllamaError(status: number, detail: string, model: string): string {
  if (/not found/i.test(detail)) {
    return `Ollama does not have ${model}. Pull it with: ollama pull ${model}`;
  }
  if (/does not support tools/i.test(detail)) {
    return `${model} does not support tool calling. Try qwen2.5:14b, llama3.1:8b, or qwen2.5-coder.`;
  }
  return `Ollama error ${status}: ${detail || 'request failed'}`;
}

export async function pingOllama(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, '')}/api/tags`, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}
