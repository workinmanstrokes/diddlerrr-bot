import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const UNIX_PREFIXES = ['/bin', '/sbin', '/usr', '/etc', '/boot', '/proc', '/sys', '/dev', '/root', '/system', '/vendor', '/Library', '/private/etc'];

export function isSystemPath(input: string): boolean {
  const resolved = path.resolve(input);
  const home = path.resolve(os.homedir());
  if (isInside(home, resolved)) return false;
  if (resolved.includes(`${path.sep}com.termux${path.sep}files${path.sep}`)) return false;
  if (/^[a-z]:\\windows(\\|$)/i.test(resolved)) return true;
  if (/^[a-z]:\\program files( \(x86\))?(\\|$)/i.test(resolved)) return true;
  if (/^[a-z]:\\programdata(\\|$)/i.test(resolved)) return true;
  if (/^[a-z]:\\system volume information(\\|$)/i.test(resolved)) return true;
  if (resolved === '/data' || (resolved.startsWith('/data/') && !resolved.startsWith('/data/data/com.termux/files/'))) return true;
  for (const prefix of UNIX_PREFIXES) {
    if (resolved === prefix || resolved.startsWith(prefix + path.sep)) return true;
  }
  return false;
}

export function isInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

export function assertAllowedRoot(folder: string): string {
  const resolved = path.resolve(folder.trim());
  if (!folder.trim()) throw new Error('A folder path is required.');
  if (isSystemPath(resolved)) throw new Error('That folder is a system location. Pick a folder you own, such as Documents.');
  if (fs.existsSync(resolved)) {
    const real = fs.realpathSync(resolved);
    if (isSystemPath(real)) throw new Error('That folder is a link into a system location.');
  }
  return resolved;
}

export function resolveInFolders(folders: string[], input: string): string {
  const roots = folders.map((folder) => path.resolve(folder)).filter((folder) => !isSystemPath(folder));
  if (!roots.length) throw new Error('No allowed folders are set. Add Documents, Desktop, Downloads, or a custom folder in Settings.');
  const target = pickCandidate((input || '').trim(), roots);
  if (isSystemPath(target)) throw new Error('That path is in a system folder.');
  if (!roots.some((root) => isInside(root, target))) throw new Error('That path is outside the allowed folders.');
  assertRealpath(target, roots);
  return target;
}

function pickCandidate(raw: string, roots: string[]): string {
  if (!raw || raw === '.') {
    if (roots.length === 1) return roots[0] ?? '';
    throw new Error(`Say which folder. Allowed:\n${roots.join('\n')}`);
  }
  if (path.isAbsolute(raw) || /^[a-z]:[\\/]/i.test(raw)) return path.resolve(raw);
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  const head = parts[0] ?? '';
  const named = roots.filter((root) => path.basename(root).toLowerCase() === head.toLowerCase());
  if (named.length === 1) {
    const rest = parts.slice(1).join(path.sep);
    return path.resolve(named[0] ?? '', rest || '.');
  }
  if (roots.length === 1) return path.resolve(roots[0] ?? '', raw);
  const existing = roots.map((root) => path.resolve(root, raw)).filter((candidate) => fs.existsSync(candidate));
  if (existing.length === 1) return existing[0] ?? '';
  throw new Error(`Use a full path. Allowed folders:\n${roots.join('\n')}`);
}

function assertRealpath(target: string, roots: string[]): void {
  const realRoots = roots.map((root) => (fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root)));
  let probe = target;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) return;
    probe = parent;
  }
  const real = fs.realpathSync(probe);
  if (isSystemPath(real) || !realRoots.some((root) => isInside(root, real))) {
    throw new Error('That path escapes the allowed folders through a link.');
  }
}

export function folderPresets(): { id: string; label: string; path: string }[] {
  const home = os.homedir();
  const termux = Boolean(process.env.PREFIX?.includes('com.termux') || process.env.TERMUX_VERSION);
  if (termux) {
    const storage = path.join(home, 'storage');
    return [
      { id: 'documents', label: 'Documents', path: path.join(storage, 'documents') },
      { id: 'desktop', label: 'Shared storage', path: path.join(storage, 'shared') },
      { id: 'downloads', label: 'Downloads', path: path.join(storage, 'downloads') },
    ];
  }
  return [
    { id: 'documents', label: 'Documents', path: path.join(home, 'Documents') },
    { id: 'desktop', label: 'Desktop', path: path.join(home, 'Desktop') },
    { id: 'downloads', label: 'Downloads', path: path.join(home, 'Downloads') },
  ];
}
