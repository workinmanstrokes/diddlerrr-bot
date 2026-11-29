export function unifiedDiff(before: string, after: string, name: string): string {
  if (before === after) return `${name}\nNo changes.`;
  if (!before) {
    const body = after.length > 4000 ? `${after.slice(0, 4000)}\n…` : after;
    return `New file ${name}\n\n${body}`;
  }
  const left = before.split('\n');
  const right = after.split('\n');
  const lines = [`--- ${name}`, `+++ ${name}`];
  let shown = 0;
  const limit = 80;
  const max = Math.max(left.length, right.length);
  for (let index = 0; index < max; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === b) continue;
    if (a !== undefined) {
      lines.push(`-${a}`);
      shown += 1;
    }
    if (b !== undefined) {
      lines.push(`+${b}`);
      shown += 1;
    }
    if (shown >= limit) {
      lines.push('…');
      break;
    }
  }
  return lines.join('\n');
}
