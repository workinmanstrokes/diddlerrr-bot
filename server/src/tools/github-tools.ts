import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { assertBranchName, explainRepoCreateError, github, parseRepo, planRepositoryCreate } from '../github/api.js';
import { redactSecrets } from '../redact.js';
import type { Tool, ToolContext, ToolResult } from '../types.js';
import { argString } from '../util.js';
import { resolveInFolders } from '../files/sandbox.js';

const denied = 'Denied by Michael. Do not retry this action unless he asks again.';

async function tokenOf(ctx: ToolContext): Promise<string> {
  const token = (await ctx.readGithubToken?.()) ?? '';
  if (!token) throw new Error('No GitHub token is saved. Add a fine-grained personal access token in Settings.');
  return token;
}

function safe(text: string, token: string): string {
  return redactSecrets(text, [token]);
}

async function gate(ctx: ToolContext, title: string, detail: string): Promise<ToolResult | null> {
  if (ctx.unattended) return { output: 'Skipped. A scheduled routine cannot approve GitHub writes.', status: 'denied' };
  const approved = await ctx.requestApproval({ title, detail });
  if (!approved) return { output: denied, status: 'denied' };
  return null;
}

export function createGithubTools(): Tool[] {
  return [
    tool('github_list_repos', 'List GitHub repositories the saved token can see.', {}, async (_args, ctx) => {
      const token = await tokenOf(ctx);
      const repos = (await github(token, '/user/repos?per_page=30&sort=updated&affiliation=owner,collaborator,organization_member')) as Array<{ full_name?: string; private?: boolean; default_branch?: string }>;
      const lines = (repos ?? []).map((repo) => `${repo.full_name}  ${repo.private ? 'private' : 'public'}  default ${repo.default_branch}`);
      return lines.join('\n') || 'No repositories.';
    }),
    tool('github_read_file', 'Read a file from a GitHub repository.', {
      repo: { type: 'string', description: 'owner/repo' },
      path: { type: 'string', description: 'File path in the repo' },
      ref: { type: 'string', description: 'Optional branch, tag, or commit' },
    }, async (args, ctx) => {
      const token = await tokenOf(ctx);
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const filePath = argString(args, 'path').replace(/^\/+/, '');
      const ref = argString(args, 'ref');
      const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
      const body = (await github(token, `/repos/${owner}/${repo}/contents/${encodePath(filePath)}${query}`)) as { content?: string; encoding?: string; type?: string };
      if (body.type !== 'file' || !body.content) return 'That path is not a file.';
      const text = Buffer.from(body.content, 'base64').toString('utf8');
      return safe(text.slice(0, 12_000), token);
    }, ['repo', 'path']),
    tool('github_list_tree', 'List files in a GitHub repository tree.', {
      repo: { type: 'string' },
      ref: { type: 'string', description: 'Branch or commit. Defaults to the default branch.' },
    }, async (args, ctx) => {
      const token = await tokenOf(ctx);
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const ref = argString(args, 'ref') || 'HEAD';
      const tree = (await github(token, `/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`)) as { tree?: Array<{ path?: string; type?: string }>; truncated?: boolean };
      const lines = (tree.tree ?? []).filter((item) => item.type === 'blob').slice(0, 200).map((item) => item.path ?? '');
      return `${lines.join('\n')}${tree.truncated ? '\n…truncated' : ''}` || '(empty)';
    }, ['repo']),
    tool('github_search_code', 'Search code in a repository.', {
      repo: { type: 'string' },
      query: { type: 'string' },
    }, async (args, ctx) => {
      const token = await tokenOf(ctx);
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const q = `${argString(args, 'query')} repo:${owner}/${repo}`;
      const result = (await github(token, `/search/code?q=${encodeURIComponent(q)}&per_page=10`)) as { items?: Array<{ path?: string; html_url?: string }> };
      return (result.items ?? []).map((item) => `${item.path}\n${item.html_url}`).join('\n\n') || 'No matches.';
    }, ['repo', 'query']),
    tool('github_list_issues', 'List open issues in a repository. Pull requests are omitted.', {
      repo: { type: 'string' },
    }, async (args, ctx) => {
      const token = await tokenOf(ctx);
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const issues = (await github(token, `/repos/${owner}/${repo}/issues?state=open&per_page=20`)) as Array<{ number?: number; title?: string; pull_request?: unknown }>;
      return issues.filter((issue) => !issue.pull_request).map((issue) => `#${issue.number} ${issue.title}`).join('\n') || 'No open issues.';
    }, ['repo']),
    tool('github_read_issue', 'Read an issue, including the first comments.', {
      repo: { type: 'string' },
      number: { type: 'number' },
    }, async (args, ctx) => readThread(ctx, args, 'issues'), ['repo', 'number']),
    tool('github_list_pulls', 'List open pull requests.', {
      repo: { type: 'string' },
    }, async (args, ctx) => {
      const token = await tokenOf(ctx);
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const pulls = (await github(token, `/repos/${owner}/${repo}/pulls?state=open&per_page=20`)) as Array<{ number?: number; title?: string; head?: { ref?: string }; base?: { ref?: string } }>;
      return pulls.map((pull) => `#${pull.number} ${pull.title}  ${pull.head?.ref} → ${pull.base?.ref}`).join('\n') || 'No open pull requests.';
    }, ['repo']),
    tool('github_read_pull', 'Read a pull request.', {
      repo: { type: 'string' },
      number: { type: 'number' },
    }, async (args, ctx) => readThread(ctx, args, 'pulls'), ['repo', 'number']),
    tool('github_create_branch', 'Create a branch from the default branch. Never the default branch itself.', {
      repo: { type: 'string' },
      branch: { type: 'string' },
    }, async (args, ctx) => {
      const token = await tokenOf(ctx);
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const meta = (await github(token, `/repos/${owner}/${repo}`)) as { default_branch?: string };
      const branch = assertBranchName(argString(args, 'branch'), meta.default_branch);
      const head = (await github(token, `/repos/${owner}/${repo}/git/ref/heads/${refPath(meta.default_branch || 'main')}`)) as { object?: { sha?: string } };
      await github(token, `/repos/${owner}/${repo}/git/refs`, {
        method: 'POST',
        body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: head.object?.sha }),
      });
      return `Created ${branch} from ${meta.default_branch}.`;
    }, ['repo', 'branch']),
    tool('github_commit_files', 'Commit files on a branch that is not the default branch. Never force-pushes.', {
      repo: { type: 'string' },
      branch: { type: 'string' },
      message: { type: 'string' },
      files: { type: 'array', description: 'Objects with path and content.', items: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } } } },
    }, async (args, ctx) => {
      const token = await tokenOf(ctx);
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const meta = (await github(token, `/repos/${owner}/${repo}`)) as { default_branch?: string };
      const branch = assertBranchName(argString(args, 'branch'), meta.default_branch);
      const files = Array.isArray(args.files) ? args.files : [];
      if (!files.length) throw new Error('Include at least one file.');
      const ref = (await github(token, `/repos/${owner}/${repo}/git/ref/heads/${refPath(branch)}`)) as { object?: { sha?: string } };
      const commit = (await github(token, `/repos/${owner}/${repo}/git/commits/${ref.object?.sha}`)) as { tree?: { sha?: string } };
      const treeItems = [];
      for (const file of files) {
        const record = file as { path?: string; content?: string };
        if (!record.path || record.content === undefined) throw new Error('Each file needs a path and content.');
        const blob = (await github(token, `/repos/${owner}/${repo}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({ content: record.content, encoding: 'utf-8' }),
        })) as { sha?: string };
        treeItems.push({ path: record.path.replace(/^\/+/, ''), mode: '100644', type: 'blob', sha: blob.sha });
      }
      const tree = (await github(token, `/repos/${owner}/${repo}/git/trees`, {
        method: 'POST',
        body: JSON.stringify({ base_tree: commit.tree?.sha, tree: treeItems }),
      })) as { sha?: string };
      const next = (await github(token, `/repos/${owner}/${repo}/git/commits`, {
        method: 'POST',
        body: JSON.stringify({ message: argString(args, 'message') || 'Update from Diddlerrr', tree: tree.sha, parents: [ref.object?.sha] }),
      })) as { sha?: string };
      await github(token, `/repos/${owner}/${repo}/git/refs/heads/${refPath(branch)}`, {
        method: 'PATCH',
        body: JSON.stringify({ sha: next.sha, force: false }),
      });
      return `Committed ${treeItems.length} file(s) to ${branch}.`;
    }, ['repo', 'branch', 'message', 'files']),
    tool('github_open_pull', 'Open a pull request. The head branch cannot be the default branch.', {
      repo: { type: 'string' },
      title: { type: 'string' },
      head: { type: 'string', description: 'Branch with the changes' },
      base: { type: 'string', description: 'Optional base branch. Defaults to the repository default.' },
      body: { type: 'string' },
    }, async (args, ctx) => {
      const token = await tokenOf(ctx);
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const meta = (await github(token, `/repos/${owner}/${repo}`)) as { default_branch?: string };
      const head = assertBranchName(argString(args, 'head'), meta.default_branch);
      const base = argString(args, 'base') || meta.default_branch || 'main';
      const pull = (await github(token, `/repos/${owner}/${repo}/pulls`, {
        method: 'POST',
        body: JSON.stringify({ title: argString(args, 'title'), head, base, body: argString(args, 'body') }),
      })) as { html_url?: string; number?: number };
      return `Opened pull request #${pull.number}: ${pull.html_url}`;
    }, ['repo', 'title', 'head']),
    tool('github_comment', 'Comment on an issue or pull request.', {
      repo: { type: 'string' },
      number: { type: 'number' },
      body: { type: 'string' },
    }, async (args, ctx) => {
      const token = await tokenOf(ctx);
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const number = Number(args.number);
      await github(token, `/repos/${owner}/${repo}/issues/${number}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: argString(args, 'body') }),
      });
      return `Commented on #${number}.`;
    }, ['repo', 'number', 'body']),
    tool('github_merge_pull', 'Merge a pull request. This always waits for an in-app approval. It never force-pushes.', {
      repo: { type: 'string' },
      number: { type: 'number' },
    }, async (args, ctx) => {
      const token = await tokenOf(ctx);
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const number = Number(args.number);
      const pull = (await github(token, `/repos/${owner}/${repo}/pulls/${number}`)) as { title?: string; base?: { ref?: string }; head?: { ref?: string } };
      const blocked = await gate(ctx, 'Merge pull request', `#${number} ${pull.title ?? ''}\n${pull.head?.ref} → ${pull.base?.ref}\nThis merges on GitHub. It does not force-push.`);
      if (blocked) return blocked;
      await github(token, `/repos/${owner}/${repo}/pulls/${number}/merge`, {
        method: 'PUT',
        body: JSON.stringify({ merge_method: 'merge' }),
      });
      return `Merged #${number}.`;
    }, ['repo', 'number']),
    tool('github_create_repo', 'Create a new GitHub repository. Defaults to a private repository under the workinmanstrokes organization. Pass org "user" to create it on the signed-in account. Always waits for approval. Never shows the token.', {
      name: { type: 'string', description: 'Repository name.' },
      description: { type: 'string', description: 'Optional description.' },
      private: { type: 'boolean', description: 'Defaults to true.' },
      visibility: { type: 'string', description: 'private or public. Defaults to private.' },
      readme: { type: 'boolean', description: 'Start the repository with a README.' },
      org: { type: 'string', description: 'Organization. Defaults to workinmanstrokes. Use user for the signed-in account.' },
    }, async (args, ctx) => {
      const plan = planRepositoryCreate({
        name: argString(args, 'name'),
        description: argString(args, 'description'),
        private: typeof args.private === 'boolean' ? args.private : undefined,
        visibility: argString(args, 'visibility'),
        readme: args.readme === true,
        org: argString(args, 'org') || undefined,
      });
      const token = await tokenOf(ctx);
      const blocked = await gate(ctx, 'Create repository', plan.summary);
      if (blocked) return blocked;
      try {
        const created = (await github(token, plan.endpoint, {
          method: 'POST',
          body: JSON.stringify(plan.body),
        })) as { full_name?: string; html_url?: string };
        return `Created ${created.full_name}: ${created.html_url}`;
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        const status = Number(/^GitHub (\d+)/.exec(message)?.[1] ?? 0);
        const explained = explainRepoCreateError(status);
        throw new Error(explained ?? message);
      }
    }, ['name']),
    tool('git_clone_or_pull', 'Clone a GitHub repository into an allowed folder, or pull an existing clone there. Waits for approval. The token is not shown.', {
      repo: { type: 'string' },
      path: { type: 'string', description: 'Destination folder inside an allowed folder.' },
      action: { type: 'string', description: 'clone or pull' },
    }, async (args, ctx) => {
      const action = argString(args, 'action') || 'clone';
      const { owner, repo } = parseRepo(argString(args, 'repo'));
      const folders = ctx.folders?.length ? ctx.folders : [ctx.workspace];
      const dest = resolveInFolders(folders, argString(args, 'path'));
      const shown = action === 'pull' ? `git pull --ff-only in ${dest}` : `git clone https://github.com/${owner}/${repo}.git ${dest}`;
      const blocked = await gate(ctx, action === 'pull' ? 'Pull repository' : 'Clone repository', shown);
      if (blocked) return blocked;
      const token = (await ctx.readGithubToken?.()) ?? '';
      if (action === 'pull') {
        await git(dest, ['pull', '--ff-only'], token);
        return `Pulled ${owner}/${repo} in ${dest}.`;
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      await git(path.dirname(dest), ['clone', '--', `https://github.com/${owner}/${repo}.git`, dest], token);
      return `Cloned ${owner}/${repo} into ${dest}.`;
    }, ['repo', 'path']),
  ];
}

async function readThread(ctx: ToolContext, args: Record<string, unknown>, kind: 'issues' | 'pulls'): Promise<string> {
  const token = await tokenOf(ctx);
  const { owner, repo } = parseRepo(argString(args, 'repo'));
  const number = Number(args.number);
  const item = (await github(token, `/repos/${owner}/${repo}/${kind}/${number}`)) as { title?: string; body?: string; state?: string };
  const comments = (await github(token, `/repos/${owner}/${repo}/issues/${number}/comments?per_page=10`)) as Array<{ user?: { login?: string }; body?: string }>;
  const thread = (comments ?? []).map((comment) => `${comment.user?.login}: ${comment.body ?? ''}`).join('\n\n');
  return safe(`#${number} ${item.title} (${item.state})\n\n${item.body ?? ''}\n\n${thread}`.slice(0, 12_000), token);
}

function git(cwd: string, args: string[], token: string): Promise<void> {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  if (token) {
    env.GIT_CONFIG_COUNT = '1';
    env.GIT_CONFIG_KEY_0 = 'http.extraheader';
    env.GIT_CONFIG_VALUE_0 = `Authorization: Bearer ${token}`;
  }
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, windowsHide: true, env });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.on('error', (error) => reject(error));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(redactSecrets(out, token ? [token] : []).slice(0, 500) || `git exited ${code}`));
    });
  });
}

function refPath(branch: string): string {
  return branch.split('/').map(encodeURIComponent).join('/');
}

function encodePath(filePath: string): string {
  return filePath.split('/').map(encodeURIComponent).join('/');
}

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<string | ToolResult>,
  required?: string[],
): Tool {
  return {
    definition: {
      type: 'function',
      function: {
        name,
        description,
        parameters: { type: 'object', properties, ...(required?.length ? { required } : {}) },
      },
    },
    async run(args, ctx) {
      try {
        const result = await run(args, ctx);
        if (typeof result === 'string') return { output: result, status: 'ok' };
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'GitHub request failed.';
        return { output: message, status: 'error' };
      }
    },
  };
}
