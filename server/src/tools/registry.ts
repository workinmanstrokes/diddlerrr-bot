import path from 'node:path';
import type { Tool, ToolContext, ToolResult } from '../types.js';
import { argString } from '../util.js';
import { calculate, formatResult } from './calc.js';
import { validateCron } from './cron.js';
import { ensureWorkspace, deletePath, deletePreview, listFiles, movePath, movePreview, readAllowedFile, searchFiles, writeFileAt, writePreview } from './files.js';
import { createGithubTools } from './github-tools.js';
import { assessCommand, gitPushRefusal, runShell } from './shell.js';
import { currentTime } from './time.js';
import { fetchPage, formatHits, searchWeb } from './web.js';

const denied = 'Denied by Michael. Do not retry this action unless he asks again.';
const skipped = 'Skipped. A scheduled routine cannot run actions that need approval. Ask Michael in the chat instead.';

async function gate(ctx: ToolContext, title: string, detail: string): Promise<ToolResult | null> {
  if (ctx.unattended) return { output: skipped, status: 'denied' };
  const approved = await ctx.requestApproval({ title, detail });
  if (!approved) return { output: denied, status: 'denied' };
  return null;
}

function foldersOf(ctx: ToolContext): string[] {
  return ctx.folders?.length ? ctx.folders : [ctx.workspace];
}

export function createTools(): Tool[] {
  return [
    {
      definition: fn(
        'list_files',
        'List files and folders in an allowed folder. Use a full path, or a path relative to the only allowed folder.',
        { path: { type: 'string', description: 'Folder to list. Full path inside an allowed folder.' } },
      ),
      async run(args, ctx) {
        return { output: listFiles(foldersOf(ctx), argString(args, 'path') || '.'), status: 'ok' };
      },
    },
    {
      definition: fn(
        'read_file',
        'Read a file in an allowed folder. Text is returned as text. PDFs return extracted text. Images return type and dimensions. No approval.',
        { path: { type: 'string', description: 'File path inside an allowed folder.' } },
        ['path'],
      ),
      async run(args, ctx) {
        return { output: readAllowedFile(foldersOf(ctx), argString(args, 'path')), status: 'ok' };
      },
    },
    {
      definition: fn(
        'search_files',
        'Search allowed folders by file name and by text content.',
        { query: { type: 'string', description: 'Name or text to find.' } },
        ['query'],
      ),
      async run(args, ctx) {
        return { output: searchFiles(foldersOf(ctx), argString(args, 'query')), status: 'ok' };
      },
    },
    {
      definition: fn(
        'write_file',
        'Write a text file inside an allowed folder. Shows a diff and waits for approval.',
        {
          path: { type: 'string', description: 'File path inside an allowed folder.' },
          content: { type: 'string', description: 'Full file contents to write.' },
        },
        ['path', 'content'],
      ),
      async run(args, ctx) {
        const content = typeof args.content === 'string' ? args.content : '';
        const planned = writePreview(foldersOf(ctx), argString(args, 'path'), content);
        const blocked = await gate(ctx, 'Write file', planned.preview);
        if (blocked) return blocked;
        ensureWorkspace(path.dirname(planned.file));
        return { output: writeFileAt(planned.file, content), status: 'ok' };
      },
    },
    {
      definition: fn(
        'move_file',
        'Move or rename a file inside the allowed folders. Waits for approval.',
        {
          from: { type: 'string' },
          to: { type: 'string' },
        },
        ['from', 'to'],
      ),
      async run(args, ctx) {
        const detail = movePreview(foldersOf(ctx), argString(args, 'from'), argString(args, 'to'));
        const blocked = await gate(ctx, 'Move file', detail);
        if (blocked) return blocked;
        return { output: movePath(foldersOf(ctx), argString(args, 'from'), argString(args, 'to')), status: 'ok' };
      },
    },
    {
      definition: fn(
        'delete_file',
        'Delete a file or folder inside an allowed folder, but not the allowed folder itself. Waits for approval.',
        { path: { type: 'string' } },
        ['path'],
      ),
      async run(args, ctx) {
        const detail = deletePreview(foldersOf(ctx), argString(args, 'path'));
        const blocked = await gate(ctx, 'Delete', detail);
        if (blocked) return blocked;
        return { output: deletePath(foldersOf(ctx), argString(args, 'path')), status: 'ok' };
      },
    },
    {
      definition: fn(
        'run_shell',
        'Run a shell command in the workspace. On Windows this is PowerShell. Read-only commands on the allowlist run immediately. Everything else waits for approval.',
        { command: { type: 'string', description: 'The command to run. Do not chain commands with ; or &&.' } },
        ['command'],
      ),
      async run(args, ctx) {
        const command = argString(args, 'command');
        const refusal = gitPushRefusal(command);
        if (refusal) return { output: refusal, status: 'denied' };
        const assessment = assessCommand(command);
        if (!assessment.safe) {
          const blocked = await gate(ctx, 'Run shell command', command);
          if (blocked) return blocked;
        }
        ensureWorkspace(ctx.workspace);
        const result = await runShell(command, ctx.workspace, ctx.signal);
        const output = result.output || '(no output)';
        return {
          output: `exit ${result.code ?? '?'}\n${output}`,
          status: result.code === 0 ? 'ok' : 'error',
        };
      },
    },
    {
      definition: fn(
        'web_search',
        'Search the public web with DuckDuckGo. No API key. Returns titles, URLs, and snippets.',
        { query: { type: 'string', description: 'Search query.' } },
        ['query'],
      ),
      async run(args, ctx) {
        const hits = await searchWeb(argString(args, 'query'), ctx.signal);
        return { output: formatHits(hits), status: 'ok' };
      },
    },
    {
      definition: fn(
        'fetch_page',
        'Fetch a public http(s) page and return its title and readable text.',
        { url: { type: 'string', description: 'Absolute http or https URL.' } },
        ['url'],
      ),
      async run(args, ctx) {
        return { output: await fetchPage(argString(args, 'url'), ctx.signal), status: 'ok' };
      },
    },
    {
      definition: fn(
        'remember',
        'Save a short durable fact about Michael for later conversations.',
        { fact: { type: 'string', description: 'One sentence fact or preference.' } },
        ['fact'],
      ),
      async run(args, ctx) {
        return { output: ctx.remember(argString(args, 'fact')), status: 'ok' };
      },
    },
    {
      definition: fn(
        'recall',
        'Search saved memory facts.',
        { query: { type: 'string', description: 'What to look for.' } },
        ['query'],
      ),
      async run(args, ctx) {
        return { output: ctx.recall(argString(args, 'query')), status: 'ok' };
      },
    },
    {
      definition: fn(
        'create_routine',
        'Create a scheduled routine. It runs the saved prompt on a 5-field cron schedule and posts the result into a chat.',
        {
          name: { type: 'string', description: 'Short name.' },
          cron: { type: 'string', description: '5-field cron: minute hour day month weekday. Example: 0 8 * * 1-5' },
          prompt: { type: 'string', description: 'What Diddlerrr should do each time the routine runs.' },
        },
        ['name', 'cron', 'prompt'],
      ),
      async run(args, ctx) {
        const cronExpr = argString(args, 'cron');
        const problem = validateCron(cronExpr);
        if (problem) return { output: problem, status: 'error' };
        return {
          output: ctx.createRoutine({
            name: argString(args, 'name'),
            cron: cronExpr,
            prompt: argString(args, 'prompt'),
          }),
          status: 'ok',
        };
      },
    },
    {
      definition: fn('list_routines', 'List saved routines, their cron schedules, and the last result.', {}),
      async run(_args, ctx) {
        return { output: ctx.listRoutines(), status: 'ok' };
      },
    },
    {
      definition: fn(
        'delete_routine',
        'Delete a routine by id or name. This waits for approval.',
        { id: { type: 'string', description: 'Routine id or exact name.' } },
        ['id'],
      ),
      async run(args, ctx) {
        const id = argString(args, 'id');
        const blocked = await gate(ctx, 'Delete routine', id);
        if (blocked) return blocked;
        return { output: ctx.deleteRoutine(id), status: 'ok' };
      },
    },
    {
      definition: fn(
        'calculate',
        'Evaluate a math expression. Supports + - * / % and parentheses. % is modulo, not percent.',
        { expression: { type: 'string', description: 'Example: (18 * 4) + 2.5' } },
        ['expression'],
      ),
      async run(args) {
        const expression = argString(args, 'expression');
        return { output: formatResult(expression, calculate(expression)), status: 'ok' };
      },
    },
    {
      definition: fn(
        'get_time',
        'Get the current date and time. Optional IANA timezone, otherwise the PC timezone.',
        { timezone: { type: 'string', description: 'Optional IANA timezone such as America/Los_Angeles.' } },
      ),
      async run(args) {
        return { output: currentTime(argString(args, 'timezone')), status: 'ok' };
      },
    },
    ...createGithubTools(),
  ];
}

function fn(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required?: string[],
): Tool['definition'] {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: {
        type: 'object',
        properties,
        ...(required?.length ? { required } : {}),
      },
    },
  };
}
