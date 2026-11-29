import fs from 'node:fs';
import path from 'node:path';
import { unifiedDiff } from '../files/diff.js';
import { describeFile } from '../files/describe.js';
import { resolveInFolders } from '../files/sandbox.js';

export function resolveInWorkspace(workspace: string, input: string): string {
  return resolveInFolders([workspace], input);
}

export function ensureWorkspace(workspace: string): void {
  fs.mkdirSync(path.resolve(workspace), { recursive: true });
}

export function listFiles(workspaceOrFolders: string | string[], input: string): string {
  const folders = Array.isArray(workspaceOrFolders) ? workspaceOrFolders : [workspaceOrFolders];
  const raw = (input || '').trim();
  if ((!raw || raw === '.') && folders.length > 1) {
    return folders
      .map((folder) => {
        if (!fs.existsSync(folder)) return `${folder}\n(missing)`;
        const names = fs.readdirSync(folder).slice(0, 30);
        return `${folder}\n${names.join('\n') || '(empty)'}`;
      })
      .join('\n\n');
  }
  const dir = resolveInFolders(folders, raw || '.');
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

export function readAllowedFile(folders: string[], input: string): string {
  if (!input?.trim()) throw new Error('A path is required.');
  const file = resolveInFolders(folders, input);
  if (!fs.existsSync(file)) throw new Error('File not found.');
  return describeFile(file);
}

export function readFileInWorkspace(workspace: string, input: string): string {
  return readAllowedFile([workspace], input);
}

export function writeFileAt(file: string, content: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return `Wrote ${content.length} characters to ${file}.`;
}

export function writePreview(folders: string[], input: string, content: string): { file: string; preview: string } {
  if (!input?.trim()) throw new Error('A path is required.');
  if (content.length > 200_000) throw new Error('Refusing to write more than 200000 characters.');
  const file = resolveInFolders(folders, input);
  const before = fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file, 'utf8') : '';
  return { file, preview: unifiedDiff(before, content, file) };
}

export function writeFileInWorkspace(workspace: string, input: string, content: string): string {
  const { file } = writePreview([workspace], input, content);
  return writeFileAt(file, content);
}

export function searchFiles(folders: string[], query: string): string {
  const needle = query.trim().toLowerCase();
  if (!needle) throw new Error('A search query is required.');
  const hits: string[] = [];
  for (const folder of folders) {
    if (!fs.existsSync(folder)) continue;
    walk(folder, folder, needle, hits);
    if (hits.length >= 40) break;
  }
  return hits.length ? hits.join('\n') : 'No matching files.';
}

function walk(root: string, dir: string, needle: string, hits: string[]): void {
  if (hits.length >= 40) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (hits.length >= 40) return;
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    const rel = path.relative(root, full);
    if (entry.name.toLowerCase().includes(needle) || rel.toLowerCase().includes(needle)) hits.push(full);
    if (entry.isDirectory()) walk(root, full, needle, hits);
    else if (entry.isFile() && hits.length < 40) {
      try {
        const stat = fs.statSync(full);
        if (stat.size > 200_000) continue;
        const text = fs.readFileSync(full, 'utf8');
        if (text.toLowerCase().includes(needle) && !hits.includes(full)) hits.push(`${full}  (content)`);
      } catch {
        /* binary or unreadable */
      }
    }
  }
}

export function movePreview(folders: string[], from: string, to: string): string {
  const source = resolveInFolders(folders, from);
  const dest = resolveInFolders(folders, to);
  if (source === dest) throw new Error('Those are the same path.');
  if (!fs.existsSync(source)) throw new Error('Nothing to move at that path.');
  return `Move\n${source}\n→ ${dest}`;
}

export function movePath(folders: string[], from: string, to: string): string {
  const preview = movePreview(folders, from, to);
  const source = resolveInFolders(folders, from);
  const dest = resolveInFolders(folders, to);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(source, dest);
  return preview.replace('Move', 'Moved');
}

export function deletePreview(folders: string[], input: string): string {
  const target = resolveInFolders(folders, input);
  if (!fs.existsSync(target)) throw new Error('Nothing to delete at that path.');
  if (folders.some((folder) => path.resolve(folder) === target)) {
    throw new Error('Refusing to delete an entire allowed folder. Delete something inside it.');
  }
  const stat = fs.statSync(target);
  if (stat.isDirectory()) {
    const names = fs.readdirSync(target).slice(0, 20);
    return `Delete folder ${target}\n${names.join('\n') || '(empty)'}`;
  }
  const head = stat.size < 20_000 ? fs.readFileSync(target, 'utf8').split('\n').slice(0, 30).join('\n') : `${stat.size} bytes`;
  return `Delete file ${target}\n\n${head}`;
}

export function deletePath(folders: string[], input: string): string {
  const preview = deletePreview(folders, input);
  const target = resolveInFolders(folders, input);
  fs.rmSync(target, { recursive: true, force: false });
  return preview.replace('Delete', 'Deleted');
}
