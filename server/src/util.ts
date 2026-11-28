export function clip(text: string, max = 8000): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…(${text.length - max} more characters)`;
}

export function titleFrom(content: string): string {
  const line = content.trim().split('\n')[0] ?? 'New chat';
  const clean = line.replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim() || 'New chat';
  return clean.length > 56 ? `${clean.slice(0, 55).trimEnd()}…` : clean;
}

export function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || /aborted/i.test(error.message));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function trimHistory<T extends { role: string }>(messages: T[], max: number): T[] {
  if (messages.length <= max) return messages;
  let start = messages.length - max;
  while (start < messages.length && messages[start]?.role === 'tool') start += 1;
  return messages.slice(start);
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

export function argString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}
