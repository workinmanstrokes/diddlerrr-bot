import { parseSessionArgs, runRealSession, sessionHelp } from './runner.js';

const parsed = parseSessionArgs(process.argv.slice(2));
if (parsed.help) {
  console.log(sessionHelp());
  process.exit(0);
}

const controller = new AbortController();
const stop = () => controller.abort();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

try {
  const report = await runRealSession({
    ...parsed,
    pin: process.env.DIDDLERRR_PIN?.trim() || undefined,
    signal: controller.signal,
  });
  console.log(`\n${report.jsonlPath}\n${report.markdownPath}`);
  if (!report.ok) {
    console.error('The session finished with errors. The log has the details.');
    process.exit(1);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
