/**
 * Runs before `node:sqlite` is imported.
 * Node prints an ExperimentalWarning the first time that built-in is loaded.
 * The API we use (DatabaseSync) has been in Node since 22.5; the warning is
 * Node's label, not a sign that the database will change out from under a chat.
 */
const emitWarning = process.emit.bind(process);

process.emit = ((event: string, warning?: { name?: string; message?: string }) => {
  if (
    event === 'warning' &&
    warning?.name === 'ExperimentalWarning' &&
    typeof warning.message === 'string' &&
    warning.message.includes('SQLite')
  ) {
    return false;
  }
  return emitWarning(event, warning as Error);
}) as typeof process.emit;

export function isSupportedNodeVersion(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map((part) => Number(part));
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return false;
  return major > 22 || (major === 22 && minor >= 5);
}

export function assertSupportedNode(): void {
  if (isSupportedNodeVersion(process.versions.node)) return;
  console.error('');
  console.error(`Diddlerrr needs Node.js 22.5 or newer. This machine is running Node.js ${process.versions.node}.`);
  console.error('The database is Node\'s built-in SQLite, which shipped in 22.5.');
  console.error('Nothing here is compiled, so Visual Studio and Python build tools are not required.');
  console.error('Install Node.js from https://nodejs.org and run this again.');
  console.error('');
  process.exit(1);
}

assertSupportedNode();
