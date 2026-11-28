import type { Part } from './types';

export interface LiveState {
  parts: Part[];
  text: string;
  thinking: string;
}

export function emptyLive(): LiveState {
  return { parts: [], text: '', thinking: '' };
}

export function visibleParts(live: LiveState): Part[] {
  const parts = [...live.parts];
  if (live.thinking) parts.push({ type: 'thinking', text: live.thinking });
  if (live.text) parts.push({ type: 'text', text: live.text });
  return parts;
}

function commit(live: LiveState): Part[] {
  return visibleParts(live);
}

export function applyLive(live: LiveState, event: string, data: Record<string, unknown>): LiveState {
  if (event === 'token') return { ...live, text: live.text + String(data.text ?? '') };
  if (event === 'thinking') return { ...live, thinking: live.thinking + String(data.text ?? '') };
  if (event === 'notice') return { ...live, text: `${live.text}\n\n${String(data.text ?? '')}` };
  if (event === 'tool_start') {
    return {
      thinking: '',
      text: '',
      parts: [
        ...commit(live),
        {
          type: 'tool',
          id: String(data.id),
          name: String(data.name),
          args: data.args,
          result: '',
          status: 'running',
        },
      ],
    };
  }
  if (event === 'tool_end') {
    const status = data.status === 'error' || data.status === 'denied' ? data.status : 'ok';
    return {
      ...live,
      parts: live.parts.map((part) =>
        part.type === 'tool' && part.id === data.id
          ? { ...part, result: String(data.result ?? ''), status, args: data.args ?? part.args }
          : part,
      ),
    };
  }
  if (event === 'approval') {
    return {
      thinking: '',
      text: '',
      parts: [
        ...commit(live).map((part) =>
          part.type === 'tool' && (part.status === 'running' || part.status === 'awaiting_approval')
            ? { ...part, status: 'awaiting_approval' as const }
            : part,
        ),
        {
          type: 'approval',
          id: String(data.id),
          title: String(data.title ?? 'Approval'),
          detail: String(data.detail ?? ''),
          status: 'pending',
        },
      ],
    };
  }
  if (event === 'approval_result') {
    return {
      ...live,
      parts: live.parts.map((part) =>
        part.type === 'approval' && part.id === data.id
          ? { ...part, status: data.status === 'approved' ? 'approved' : 'denied' }
          : part,
      ),
    };
  }
  return live;
}
