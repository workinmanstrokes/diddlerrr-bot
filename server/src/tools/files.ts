import fs from 'node:fs';
import path from 'node:path';

export function resolveInWorkspace(workspace: string, input: string): string {
  const root = path.resolve(workspace);
  const target = path.resolve(root, input?.trim() ? input : '.');
  const relative = path.relative(root, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('That path is outside the workspace.');
  }
  const realRoot = fs.existsSync(root) ? fs.realpathSync(root) : root;
  let probe = target;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (fs.existsSync(probe)) {
    const real = fs.realpathSync(probe);
    const realRelative = path.relative(realRoot, real);
    if (realRelative === '..' || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) {
      throw new Error('That path is outside the workspace.');
    }
  }
  return target;
}

export function ensureWorkspace(workspace: string): void {
  fs.mkdirSync(path.resolve(workspace), { recursive: true });
}

export function listFiles(workspace: string, input: string): string {
  const dir = resolveInWorkspace(workspace, input || '.');
  if (!fs.existsSync(dir)) return 'That folder does not exist yet.';
  const stat = fs.statSync(dir);
  if (!stat.isDirectory()) return `${input || '.'} is a file, not a folder.`;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  if (!entries.length) return '(empty)';
  const lines = entries.slice(0, 200).map((entry) => {
    const full = path.join(dir, entry.name);
    let extra = '';
    if (entry.isFile()) {
      try {
        extra = `  ${fs.statSync(full).size} B`;
      } catch {
        extra = '';
      }
    }
    return `${entry.isDirectory() ? 'dir ' : 'file'}  ${entry.name}${extra}`;
  });
  if (entries.length > 200) lines.push(`…${entries.length - 200} more`);
  return lines.join('\n');
}

export function readFileInWorkspace(workspace: string, input: string): string {
  if (!input?.trim()) throw new Error('A path is required.');
  const file = resolveInWorkspace(workspace, input);
  if (!fs.existsSync(file)) throw new Error('File not found.');
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error('That path is a folder. Use list_files.');
  if (stat.size > 1_000_000) throw new Error('File is larger than 1 MB. Read a smaller file.');
  return fs.readFileSync(file, 'utf8');
}

export function writeFileInWorkspace(workspace: string, input: string, content: string): string {
  if (!input?.trim()) throw new Error('A path is required.');
  if (content.length > 200_000) throw new Error('Refusing to write more than 200000 characters.');
  const file = resolveInWorkspace(workspace, input);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return `Wrote ${content.length} characters to ${input}.`;
}
