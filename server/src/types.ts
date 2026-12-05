export interface Settings {
  ollamaUrl: string;
  model: string;
  temperature: number;
  workspace: string;
  allowedFolders: string[];
  persona: string;
  maxSteps: number;
  pinEnabled: boolean;
  pinHash: string;
  githubLogin: string;
}

export type PublicSettings = Omit<Settings, 'pinHash'>;

export type ToolStatus = 'ok' | 'error' | 'denied';

export type Part =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | {
      type: 'tool';
      id: string;
      name: string;
      args: unknown;
      result: string;
      status: ToolStatus;
    }
  | {
      type: 'approval';
      id: string;
      title: string;
      detail: string;
      status: 'pending' | 'approved' | 'denied';
    };

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface Message {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  parts: Part[];
  createdAt: number;
}

export interface MemoryFact {
  id: string;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface Routine {
  id: string;
  name: string;
  cron: string;
  prompt: string;
  enabled: boolean;
  conversationId: string | null;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastOutput: string | null;
  createdAt: number;
}

export interface OllamaToolCall {
  type: 'function';
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  thinking?: string;
  tool_calls?: OllamaToolCall[];
  tool_name?: string;
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required?: string[];
    };
  };
}

export interface NormalizedCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolResult {
  output: string;
  status: ToolStatus;
}

export interface ApprovalRequest {
  title: string;
  detail: string;
}

export interface ToolContext {
  workspace: string;
  folders?: string[];
  readGithubToken?: () => Promise<string | null>;
  unattended: boolean;
  signal?: AbortSignal;
  requestApproval: (input: ApprovalRequest) => Promise<boolean>;
  remember: (fact: string) => string;
  recall: (query: string) => string;
  createRoutine: (input: { name: string; cron: string; prompt: string }) => string;
  listRoutines: () => string;
  deleteRoutine: (idOrName: string) => string;
}

export interface Tool {
  definition: ToolDefinition;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
}

export type AgentEvent =
  | { type: 'thinking'; text: string }
  | { type: 'token'; text: string }
  | { type: 'tool_start'; id: string; name: string; args: unknown }
  | { type: 'tool_end'; id: string; name: string; args: unknown; result: string; status: ToolStatus }
  | { type: 'notice'; text: string }
  | { type: 'usage'; promptTokens: number; completionTokens: number };

export interface OllamaChatRequest {
  model: string;
  messages: OllamaMessage[];
  tools: ToolDefinition[];
  temperature: number;
  signal?: AbortSignal;
  onToken?: (text: string) => void;
  onThinking?: (text: string) => void;
}

export interface OllamaChatResponse {
  content: string;
  thinking: string;
  toolCalls: NormalizedCall[];
  usage?: { promptTokens: number; completionTokens: number };
}

export interface OllamaClient {
  chat: (request: OllamaChatRequest) => Promise<OllamaChatResponse>;
  listModels?: () => Promise<{ name: string; size?: number }[]>;
}
