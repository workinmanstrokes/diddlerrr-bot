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

export const DEFAULT_GITHUB_ORG = 'workinmanstrokes';

const REPO_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;

export interface RepoCreatePlan {
  endpoint: string;
  body: { name: string; description?: string; private: boolean; auto_init: boolean };
  summary: string;
}

export function planRepositoryCreate(input: {
  name: string;
  description?: string;
  private?: boolean;
  visibility?: string;
  readme?: boolean;
  org?: string;
}): RepoCreatePlan {
  const name = input.name.trim();
  if (!REPO_NAME.test(name)) throw new Error('That repository name is not allowed. Use letters, numbers, dots, hyphens, or underscores.');
  const orgRaw = (input.org ?? DEFAULT_GITHUB_ORG).trim() || DEFAULT_GITHUB_ORG;
  const asUser = /^(user|me)$/i.test(orgRaw);
  let isPrivate = input.private !== false;
  if (typeof input.visibility === 'string' && input.visibility.trim()) {
    const visibility = input.visibility.trim().toLowerCase();
    if (visibility !== 'private' && visibility !== 'public') throw new Error('Visibility must be private or public.');
    isPrivate = visibility !== 'public';
  }
  const description = input.description?.trim();
  const body = {
    name,
    ...(description ? { description } : {}),
    private: isPrivate,
    auto_init: Boolean(input.readme),
  };
  const kind = isPrivate ? 'private' : 'public';
  const readme = body.auto_init ? ' with a README' : '';
  if (asUser) {
    return {
      endpoint: '/user/repos',
      body,
      summary: `Create a ${kind} repository named ${name} under your GitHub account${readme}.`,
    };
  }
  if (!/^[\w.-]+$/.test(orgRaw)) throw new Error('That organization name is not valid.');
  return {
    endpoint: `/orgs/${orgRaw}/repos`,
    body,
    summary: `Create a ${kind} repository ${orgRaw}/${name}${readme}${description ? `\n${description}` : ''}.`,
  };
}

export function explainRepoCreateError(status: number): string | null {
  if (status !== 401 && status !== 403 && status !== 404) return null;
  return 'The token cannot create this repository. A fine-grained token needs Administration: Read and write for repositories. Creating it under an organization also needs that organization selected as the resource owner. Creating it under your user needs the resource owner set to your user.';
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
