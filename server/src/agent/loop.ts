import { redactSecrets, redactUnknown } from '../redact.js';
import type { AgentEvent, NormalizedCall, OllamaClient, OllamaMessage, Tool, ToolContext } from '../types.js';
import { clip, isAbort } from '../util.js';

export interface AgentRunInput {
  client: OllamaClient;
  model: string;
  temperature: number;
  messages: OllamaMessage[];
  tools: Tool[];
  maxSteps: number;
  context: ToolContext;
  onEvent?: (event: AgentEvent) => void;
  signal?: AbortSignal;
}

export interface AgentRunResult {
  stopped: 'done' | 'max_steps' | 'aborted';
  finalText: string;
}

const STEP_LIMIT_NOTE = '\n\nI stopped here because I hit the step limit. Ask me to continue if you want me to keep going.';

export async function runAgent(input: AgentRunInput): Promise<AgentRunResult> {
  const definitions = input.tools.map((tool) => tool.definition);
  const byName = new Map(input.tools.map((tool) => [tool.definition.function.name, tool]));
  let finalText = '';

  for (let step = 1; step <= input.maxSteps; step += 1) {
    if (input.signal?.aborted) return { stopped: 'aborted', finalText };
    let response;
    try {
      response = await input.client.chat({
        model: input.model,
        messages: input.messages,
        tools: definitions,
        temperature: input.temperature,
        signal: input.signal,
        onToken: (text) => input.onEvent?.({ type: 'token', text }),
        onThinking: (text) => input.onEvent?.({ type: 'thinking', text }),
      });
    } catch (error) {
      if (isAbort(error) || input.signal?.aborted) return { stopped: 'aborted', finalText };
      throw error;
    }

    if (response.usage) {
      input.onEvent?.({
        type: 'usage',
        promptTokens: response.usage.promptTokens,
        completionTokens: response.usage.completionTokens,
      });
    }

    if (response.toolCalls.length === 0) {
      finalText = response.content;
      input.messages.push({
        role: 'assistant',
        content: response.content,
        ...(response.thinking ? { thinking: response.thinking } : {}),
      });
      return { stopped: 'done', finalText };
    }

    input.messages.push({
      role: 'assistant',
      content: response.content,
      ...(response.thinking ? { thinking: response.thinking } : {}),
      tool_calls: response.toolCalls.map((call) => ({
        type: 'function' as const,
        function: { name: call.name, arguments: call.arguments },
      })),
    });

    for (const call of response.toolCalls) {
      const outcome = await executeCall(call, byName, input.context, input.onEvent, input.signal);
      if (outcome.kind === 'aborted') return { stopped: 'aborted', finalText };
      input.messages.push({
        role: 'tool',
        tool_name: call.name,
        content: redactSecrets(outcome.output),
      });
    }
  }

  finalText = `${finalText}${STEP_LIMIT_NOTE}`.trim();
  input.onEvent?.({ type: 'notice', text: STEP_LIMIT_NOTE.trim() });
  input.messages.push({ role: 'assistant', content: STEP_LIMIT_NOTE.trim() });
  return { stopped: 'max_steps', finalText };
}

async function executeCall(
  call: NormalizedCall,
  byName: Map<string, Tool>,
  context: ToolContext,
  onEvent: ((event: AgentEvent) => void) | undefined,
  signal: AbortSignal | undefined,
): Promise<{ kind: 'aborted' } | { kind: 'output'; output: string }> {
  onEvent?.({ type: 'tool_start', id: call.id, name: call.name, args: redactUnknown(call.arguments) });
  const tool = byName.get(call.name);
  if (!tool) {
    const output = `Unknown tool "${call.name}".`;
    onEvent?.({ type: 'tool_end', id: call.id, name: call.name, args: call.arguments, result: output, status: 'error' });
    return { kind: 'output', output };
  }
  try {
    if (signal?.aborted) return { kind: 'aborted' };
    const result = await tool.run(call.arguments, context);
    const output = redactSecrets(clip(result.output));
    onEvent?.({
      type: 'tool_end',
      id: call.id,
      name: call.name,
      args: redactUnknown(call.arguments),
      result: output,
      status: result.status,
    });
    return { kind: 'output', output };
  } catch (error) {
    if (isAbort(error) || signal?.aborted) return { kind: 'aborted' };
    const output = redactSecrets(error instanceof Error ? error.message : 'Tool failed.');
    onEvent?.({ type: 'tool_end', id: call.id, name: call.name, args: redactUnknown(call.arguments), result: output, status: 'error' });
    return { kind: 'output', output };
  }
}
