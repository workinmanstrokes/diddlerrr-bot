import type { Part } from './types';

export interface ApprovalCardModel {
  id: string;
  status: 'pending' | 'approved' | 'denied';
  kicker: string;
  heading: string;
  hint: string;
  body: string;
  details: string;
}

export type ViewItem =
  | { kind: 'text'; key: string; index: number; text: string }
  | { kind: 'thinking'; key: string; index: number; text: string }
  | { kind: 'tool'; key: string; index: number; part: Extract<Part, { type: 'tool' }> }
  | { kind: 'approval'; key: string; index: number; card: ApprovalCardModel };

export function pairAwaitingTools(parts: Part[]): Map<number, number> {
  const tools = parts.flatMap((part, index) =>
    part.type === 'tool' && part.status === 'awaiting_approval' ? [{ index }] : [],
  );
  const used = new Set<number>();
  const pairs = new Map<number, number>();
  parts.forEach((part, index) => {
    if (part.type !== 'approval') return;
    const before = [...tools].reverse().find((item) => item.index < index && !used.has(item.index));
    const after = tools.find((item) => item.index > index && !used.has(item.index));
    const match = before ?? after;
    if (!match) return;
    used.add(match.index);
    pairs.set(index, match.index);
  });
  return pairs;
}

export function viewItems(parts: Part[]): ViewItem[] {
  const pairs = pairAwaitingTools(parts);
  const hidden = new Set(pairs.values());
  const items: ViewItem[] = [];
  parts.forEach((part, index) => {
    if (part.type === 'text') {
      items.push({ kind: 'text', key: `text-${index}`, index, text: part.text });
      return;
    }
    if (part.type === 'thinking') {
      items.push({ kind: 'thinking', key: `think-${index}`, index, text: part.text });
      return;
    }
    if (part.type === 'tool') {
      if (hidden.has(index)) return;
      items.push({ kind: 'tool', key: part.id || `tool-${index}`, index, part });
      return;
    }
    const toolIndex = pairs.get(index);
    const tool = toolIndex === undefined ? undefined : parts[toolIndex];
    const toolPart = tool && tool.type === 'tool' ? tool : undefined;
    items.push({ kind: 'approval', key: part.id, index, card: approvalCard(part, toolPart) });
  });
  return items;
}

export function pendingNotOnScreen<T extends { id: string }>(pending: T[], parts: Part[]): T[] {
  const shown = new Set(
    parts.filter((part): part is Extract<Part, { type: 'approval' }> => part.type === 'approval').map((part) => part.id),
  );
  return pending.filter((item) => !shown.has(item.id));
}

export function formatDetails(args: unknown): string {
  const record = recordOf(args);
  if (!Object.keys(record).length) return '';
  return JSON.stringify(record, null, 2);
}

export function isDiffText(text: string): boolean {
  return /^(?:New file |Delete |Move$|--- )/m.test(text) || text.includes('\n+++ ') || text.startsWith('+++ ');
}

export function toolSummary(name: string, args: unknown, label: string): string {
  const described = describeApproval({ title: label, detail: '', tool: { name, args } });
  if (name === 'run_shell') {
    const command = stringArg(args, 'command');
    if (!command) return 'Running a shell command';
    const one = command.replace(/\s+/g, ' ');
    return one.length > 80 ? `Run ${one.slice(0, 77)}…` : `Run ${one}`;
  }
  if (described.heading && described.heading !== described.kicker) return described.heading;
  return label;
}

export function describeApproval(input: {
  title: string;
  detail: string;
  tool?: { name: string; args: unknown };
}): { kicker: string; heading: string; hint: string } {
  const name = input.tool?.name;
  const args = input.tool?.args;
  if (name === 'write_file' || input.title === 'Write file') {
    const file = baseName(stringArg(args, 'path')) || fileFromDetail(input.detail);
    return {
      kicker: 'Write file',
      heading: file || 'Write a file',
      hint: 'Review the diff. Nothing is written until you approve.',
    };
  }
  if (name === 'run_shell' || input.title === 'Run shell command') {
    return {
      kicker: 'Shell',
      heading: 'Run this command',
      hint: 'Review the command. It does not run until you approve.',
    };
  }
  if (name === 'move_file' || input.title === 'Move file') {
    const from = baseName(stringArg(args, 'from'));
    const to = baseName(stringArg(args, 'to'));
    return {
      kicker: 'Move',
      heading: from && to ? `${from} → ${to}` : 'Move a file',
      hint: 'Review the move. Nothing is moved until you approve.',
    };
  }
  if (name === 'delete_file' || input.title === 'Delete') {
    return {
      kicker: 'Delete',
      heading: baseName(stringArg(args, 'path')) || fileFromDetail(input.detail) || 'Delete a file',
      hint: 'Review what will be removed. Nothing is deleted until you approve.',
    };
  }
  if (name === 'delete_routine' || input.title === 'Delete routine') {
    return {
      kicker: 'Delete routine',
      heading: stringArg(args, 'id') || input.detail.trim() || 'Delete a routine',
      hint: 'The routine stays until you approve.',
    };
  }
  if (name === 'github_merge_pull' || input.title === 'Merge pull request') {
    return {
      kicker: 'Merge',
      heading: 'Merge this pull request',
      hint: 'It is not merged until you approve. This does not force-push.',
    };
  }
  const title = input.title || 'Needs your approval';
  return {
    kicker: title,
    heading: title,
    hint: 'Nothing changes until you approve.',
  };
}

function approvalCard(part: Extract<Part, { type: 'approval' }>, tool?: Extract<Part, { type: 'tool' }>): ApprovalCardModel {
  const described = describeApproval({
    title: part.title,
    detail: part.detail,
    tool: tool ? { name: tool.name, args: tool.args } : undefined,
  });
  return {
    id: part.id,
    status: part.status,
    kicker: described.kicker,
    heading: described.heading,
    hint: described.hint,
    body: part.detail,
    details: tool ? formatDetails(tool.args) : '',
  };
}

function fileFromDetail(detail: string): string {
  const first = detail.split('\n')[0] ?? '';
  const named = first.match(/^(?:New file |--- |\+\+\+ |Delete file |Delete folder )(.+)$/);
  if (!named?.[1]) return '';
  return baseName(named[1].trim());
}

export function baseName(value: string): string {
  const trimmed = value.trim().replace(/[\\/]+$/, '');
  if (!trimmed) return '';
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] ?? trimmed;
}

function stringArg(args: unknown, key: string): string {
  const value = recordOf(args)[key];
  return typeof value === 'string' ? value.trim() : '';
}

function recordOf(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {};
  return args as Record<string, unknown>;
}
