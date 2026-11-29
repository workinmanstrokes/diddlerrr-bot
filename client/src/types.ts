export interface Settings {
  ollamaUrl: string;
  model: string;
  temperature: number;
  workspace: string;
  allowedFolders: string[];
  githubLogin: string;
  persona: string;
  maxSteps: number;
  pinEnabled: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export type ToolStatus = 'ok' | 'error' | 'denied' | 'running' | 'awaiting_approval';

export type Part =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool'; id: string; name: string; args: unknown; result: string; status: ToolStatus }
  | { type: 'approval'; id: string; title: string; detail: string; status: 'pending' | 'approved' | 'denied' };

export interface ChatMessage {
  id: string;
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

export interface OllamaModel {
  name: string;
  size?: number;
}

export type View = 'chat' | 'memory' | 'routines' | 'settings';
