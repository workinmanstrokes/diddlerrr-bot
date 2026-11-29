import path from 'node:path';
import { DEFAULT_HOST, DEFAULT_PORT, dataDir } from './config.js';
import { openDatabase } from './db.js';
import { buildApp } from './app.js';
import { printBanner } from './banner.js';
import { pingOllama } from './agent/ollama.js';
import { ensureWorkspace } from './tools/files.js';

const port = DEFAULT_PORT;
const host = DEFAULT_HOST;
const db = openDatabase(path.join(dataDir(), 'diddlerrr.db'));
const settings = db.getSettings();

for (const folder of settings.allowedFolders) {
  try {
    ensureWorkspace(folder);
  } catch (error) {
    console.error(`Could not create ${folder}`);
    console.error(error instanceof Error ? error.message : error);
  }
}

const app = await buildApp({ db });

try {
  await app.listen({ port, host });
} catch (error) {
  console.error(`Could not listen on ${host}:${port}.`);
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const ollamaUp = await pingOllama(settings.ollamaUrl);
printBanner({
  port,
  model: settings.model,
  workspace: settings.allowedFolders.join(', '),
  ollamaUrl: settings.ollamaUrl,
  ollamaUp,
});

const shutdown = async () => {
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
