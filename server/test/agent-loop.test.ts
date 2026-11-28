import { describe, expect, it } from 'vitest';
import { runAgent } from '../src/agent/loop.js';
import type { NormalizedCall, OllamaChatRequest, OllamaClient, OllamaMessage, Tool, ToolContext } from '../src/types.js';

interface ScriptStep {
  content?: string;
  thinking?: string;
  toolCalls?: NormalizedCall[];
}

function scripted(steps: ScriptStep[]) {
  const seen: OllamaMessage[][] = [];
  let cursor = 0;
  const client: OllamaClient = {
    async chat(request: OllamaChatRequest) {
      seen.push(structuredClone(request.messages));
      const step = steps[cursor++] ?? { content: '' };
      if (step.thinking) request.onThinking?.(step.thinking);
      if (step.content) {
        for (let i = 0; i < step.content.length; i += 4) request.onToken?.(step.content.slice(i, i + 4));
      }
      return {
        content: step.content ?? '',
        thinking: step.thinking ?? '',
        toolCalls: step.toolCalls ?? [],
      };
    },
  };
  return { client, seen, calls: () => cursor };
}

function context(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    workspace: '/tmp/diddlerrr-workspace',
    unattended: false,
    async requestApproval() {
      return false;
    },
    remember: () => 'saved',
    recall: () => 'none',
    createRoutine: () => 'created',
    listRoutines: () => 'none',
    deleteRoutine: () => 'deleted',
    ...overrides,
  };
}

const echoTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'echo',
      description: 'Echo text',
      parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    },
  },
  async run(args) {
    return { output: `echo:${String(args.text ?? '')}`, status: 'ok' };
  },
};

describe('agent loop', () => {
  it('streams tokens and stops when the model has no tool calls', async () => {
    const { client, calls } = scripted([{ content: 'Hello Michael' }]);
    const events: string[] = [];
    const messages: OllamaMessage[] = [{ role: 'user', content: 'hi' }];
    const result = await runAgent({
      client,
      model: 'test-model',
      temperature: 0.2,
      messages,
      tools: [echoTool],
      maxSteps: 4,
      context: context(),
      onEvent: (event) => {
        if (event.type === 'token') events.push(event.text);
      },
    });
    expect(result).toEqual({ stopped: 'done', finalText: 'Hello Michael' });
    expect(events.join('')).toBe('Hello Michael');
    expect(calls()).toBe(1);
    expect(messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Hello Michael' });
  });

  it('runs a tool and feeds the result into the next model turn', async () => {
    const { client, seen, calls } = scripted([
      {
        content: 'Checking.',
        toolCalls: [{ id: 'call-1', name: 'echo', arguments: { text: 'yo' } }],
      },
      { content: 'It said yo.' },
    ]);
    const events: { type: string; status?: string; result?: string }[] = [];
    const messages: OllamaMessage[] = [{ role: 'user', content: 'echo yo' }];
    const result = await runAgent({
      client,
      model: 'test-model',
      temperature: 0.4,
      messages,
      tools: [echoTool],
      maxSteps: 4,
      context: context(),
      onEvent: (event) => events.push(event),
    });
    expect(result.stopped).toBe('done');
    expect(result.finalText).toBe('It said yo.');
    expect(calls()).toBe(2);
    expect(seen[1]?.some((message) => message.role === 'tool' && message.content === 'echo:yo')).toBe(true);
    expect(seen[1]?.some((message) => message.role === 'assistant' && message.tool_calls?.[0]?.function.name === 'echo')).toBe(true);
    expect(events.map((event) => event.type)).toEqual(['token', 'token', 'token', 'tool_start', 'tool_end', 'token', 'token', 'token']);
    expect(events.find((event) => event.type === 'tool_end')).toMatchObject({ result: 'echo:yo', status: 'ok' });
  });

  it('stops at the max step guard while the model keeps calling tools', async () => {
    const { client, calls } = scripted(
      Array.from({ length: 6 }, () => ({
        toolCalls: [{ id: 'again', name: 'echo', arguments: { text: 'loop' } }],
      })),
    );
    const notices: string[] = [];
    const result = await runAgent({
      client,
      model: 'test-model',
      temperature: 0,
      messages: [{ role: 'user', content: 'keep going' }],
      tools: [echoTool],
      maxSteps: 3,
      context: context(),
      onEvent: (event) => {
        if (event.type === 'notice') notices.push(event.text);
      },
    });
    expect(result.stopped).toBe('max_steps');
    expect(result.finalText.toLowerCase()).toContain('step limit');
    expect(calls()).toBe(3);
    expect(notices).toHaveLength(1);
  });

  it('reports an unknown tool and still lets the model finish', async () => {
    const { client } = scripted([
      { toolCalls: [{ id: 'nope', name: 'missing', arguments: {} }] },
      { content: 'I cannot do that.' },
    ]);
    const events: { type: string; result?: string; status?: string }[] = [];
    const result = await runAgent({
      client,
      model: 'test-model',
      temperature: 0,
      messages: [{ role: 'user', content: 'do a missing tool' }],
      tools: [echoTool],
      maxSteps: 4,
      context: context(),
      onEvent: (event) => events.push(event),
    });
    expect(result).toMatchObject({ stopped: 'done', finalText: 'I cannot do that.' });
    expect(events.find((event) => event.type === 'tool_end')).toMatchObject({
      status: 'error',
      result: 'Unknown tool "missing".',
    });
  });

  it('returns aborted when the model request is cancelled', async () => {
    const controller = new AbortController();
    const client: OllamaClient = {
      async chat() {
        controller.abort();
        const error = new Error('The operation was aborted');
        error.name = 'AbortError';
        throw error;
      },
    };
    const result = await runAgent({
      client,
      model: 'test-model',
      temperature: 0,
      messages: [{ role: 'user', content: 'stop' }],
      tools: [],
      maxSteps: 4,
      context: context(),
      signal: controller.signal,
    });
    expect(result.stopped).toBe('aborted');
  });

  it('continues after a tool asks for approval and is denied', async () => {
    const approvals: string[] = [];
    const danger: Tool = {
      definition: {
        type: 'function',
        function: {
          name: 'danger',
          description: 'Needs approval',
          parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
        },
      },
      async run(args, ctx) {
        const approved = await ctx.requestApproval({ title: 'Run shell command', detail: String(args.command) });
        if (!approved) return { output: 'Denied by Michael. Do not retry this action unless he asks again.', status: 'denied' };
        return { output: 'ran', status: 'ok' };
      },
    };
    const { client, seen } = scripted([
      { toolCalls: [{ id: 'd1', name: 'danger', arguments: { command: 'Remove-Item notes.txt' } }] },
      { content: 'I left the file alone.' },
    ]);
    const events: { type: string; status?: string }[] = [];
    const result = await runAgent({
      client,
      model: 'test-model',
      temperature: 0,
      messages: [{ role: 'user', content: 'delete my notes' }],
      tools: [danger],
      maxSteps: 4,
      context: context({
        async requestApproval(input) {
          approvals.push(input.detail);
          return false;
        },
      }),
      onEvent: (event) => events.push(event),
    });
    expect(approvals).toEqual(['Remove-Item notes.txt']);
    expect(result.finalText).toBe('I left the file alone.');
    expect(events.find((event) => event.type === 'tool_end')?.status).toBe('denied');
    expect(seen[1]?.some((message) => message.role === 'tool' && message.content.includes('Denied'))).toBe(true);
  });
});
