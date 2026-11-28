const TOKEN_KEY = 'diddlerrr.token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

function headers(json = false): Headers {
  const result = new Headers();
  if (json) result.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) result.set('Authorization', `Bearer ${token}`);
  return result;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: headers(typeof init.body === 'string'),
  });
  if (response.status === 401 && !path.startsWith('/api/auth/login')) {
    setToken(null);
    window.dispatchEvent(new Event('diddlerrr-unauthorized'));
  }
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body as T;
}

export interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

export async function streamChat(
  payload: { conversationId?: string | null; content: string },
  onEvent: (event: SseEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify({
      content: payload.content,
      ...(payload.conversationId ? { conversationId: payload.conversationId } : {}),
    }),
    signal,
  });
  if (response.status === 401) {
    setToken(null);
    window.dispatchEvent(new Event('diddlerrr-unauthorized'));
  }
  if (!response.ok || !response.body) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Chat failed (${response.status})`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';
    for (const chunk of chunks) {
      const parsed = parseSse(chunk);
      if (parsed) onEvent(parsed);
    }
  }
  const tail = parseSse(buffer);
  if (tail) onEvent(tail);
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
