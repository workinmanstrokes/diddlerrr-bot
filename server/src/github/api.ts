import { redactSecrets } from '../redact.js';

export interface RepoRef {
  owner: string;
  repo: string;
}

export function parseRepo(input: string): RepoRef {
  const cleaned = input.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error('Use owner/repo.');
  if (!/^[\w.-]+$/.test(parts[0]) || !/^[\w.-]+$/.test(parts[1])) throw new Error('That repository name is not valid.');
  return { owner: parts[0], repo: parts[1] };
}

export function assertBranchName(name: string, defaultBranch?: string): string {
  const branch = name.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/.test(branch) || branch.includes('..') || branch.endsWith('/') || branch.includes('//')) {
    throw new Error('That branch name is not allowed.');
  }
  if (defaultBranch && branch === defaultBranch) {
    throw new Error(`Refusing to use the default branch (${defaultBranch}). Create a different branch.`);
  }
  return branch;
}

export async function github(token: string, apiPath: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(`https://api.github.com${apiPath}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'DiddlerrrBot',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  const safe = redactSecrets(text, [token]);
  if (!response.ok) throw new Error(`GitHub ${response.status}: ${safe.slice(0, 400)}`);
  return text ? (JSON.parse(text) as unknown) : null;
}

export async function githubUser(token: string): Promise<{ login: string }> {
  const user = (await github(token, '/user')) as { login?: string };
  if (!user.login) throw new Error('GitHub did not return an account.');
  return { login: user.login };
}
