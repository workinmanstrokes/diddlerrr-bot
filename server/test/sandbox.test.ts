import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { imageSize } from '../src/files/describe.js';
import { extractPdfText } from '../src/files/describe.js';
import { assertAllowedRoot, isSystemPath, resolveInFolders } from '../src/files/sandbox.js';
import { assertBranchName, explainRepoCreateError, parseRepo, planRepositoryCreate } from '../src/github/api.js';
import { redactSecrets } from '../src/redact.js';
import { openSecret, sealSecret } from '../src/secrets.js';
import { gitPushRefusal } from '../src/tools/shell.js';

describe('path sandbox', () => {
  it('blocks system folders and path escapes', () => {
    // '/etc' means C:\\etc on Windows, so each platform checks its own system folders.
    const system = process.platform === 'win32' ? ['C:\\Windows', 'C:\\Program Files\\Common Files'] : ['/etc', '/usr/bin'];
    for (const folder of system) expect(isSystemPath(folder)).toBe(true);
    expect(isSystemPath(os.homedir())).toBe(false);
    expect(() => assertAllowedRoot(system[0])).toThrow(/system/);

    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diddlerrr-sandbox-'));
    fs.writeFileSync(path.join(root, 'notes.txt'), 'hello');
    expect(resolveInFolders([root], 'notes.txt')).toBe(path.join(root, 'notes.txt'));
    expect(() => resolveInFolders([root], '../outside.txt')).toThrow(/outside|escapes|full path/i);
    expect(() => resolveInFolders([root], path.join(root, '..', 'outside.txt'))).toThrow(/outside|escapes/i);
  });

  it('rejects a symlink that points outside the allowed folder', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diddlerrr-link-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'diddlerrr-out-'));
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'nope');
    fs.symlinkSync(outside, path.join(root, 'linked'));
    expect(() => resolveInFolders([root], 'linked/secret.txt')).toThrow(/escapes|outside/i);
  });
});

describe('token redaction', () => {
  it('removes GitHub tokens and an exact saved secret', () => {
    const classic = 'ghp_' + 'a'.repeat(36);
    const fine = 'github_pat_' + 'b'.repeat(22);
    const text = `Authorization: Bearer ${classic}\n${fine}\nx-access-token:${classic}@github.com`;
    const redacted = redactSecrets(text, ['super-secret-value']);
    expect(redacted).not.toContain(classic);
    expect(redacted).not.toContain(fine);
    expect(redacted).toContain('[redacted]');
    expect(redactSecrets('note super-secret-value end', ['super-secret-value'])).toBe('note [redacted] end');
  });

  it('round-trips a token through the encrypted file format', () => {
    const key = Buffer.alloc(32, 7);
    const sealed = sealSecret('github_pat_exampletokenvalue123456', key);
    expect(sealed.includes(Buffer.from('github_pat_exampletokenvalue123456'))).toBe(false);
    expect(openSecret(sealed, key)).toBe('github_pat_exampletokenvalue123456');
  });
});

describe('github guards', () => {
  it('parses owner/repo and refuses the default branch and force-push', () => {
    expect(parseRepo('https://github.com/workinmanstrokes/diddlerrr-bot.git')).toEqual({
      owner: 'workinmanstrokes',
      repo: 'diddlerrr-bot',
    });
    expect(assertBranchName('feature/files', 'main')).toBe('feature/files');
    expect(() => assertBranchName('main', 'main')).toThrow(/default branch/);
    expect(gitPushRefusal('git push --force origin feature')).toMatch(/force-push/);
    expect(gitPushRefusal('git push origin main')).toMatch(/default branch/);
    expect(gitPushRefusal('git status')).toBeNull();
  });

  it('plans a private workinmanstrokes repo and explains a missing Administration permission', () => {
    const plan = planRepositoryCreate({ name: 'field-notes', description: 'Daily notes', readme: true });
    expect(plan.endpoint).toBe('/orgs/workinmanstrokes/repos');
    expect(plan.body).toMatchObject({ name: 'field-notes', private: true, auto_init: true, description: 'Daily notes' });
    expect(plan.summary).toContain('workinmanstrokes/field-notes');
    expect(plan.summary).not.toMatch(/ghp_|github_pat_|Bearer /);

    const userPlan = planRepositoryCreate({ name: 'scratch', org: 'user', visibility: 'public' });
    expect(userPlan.endpoint).toBe('/user/repos');
    expect(userPlan.body.private).toBe(false);
    expect(userPlan.body.auto_init).toBe(false);

    expect(() => planRepositoryCreate({ name: '../evil' })).toThrow(/not allowed/);
    const explained = explainRepoCreateError(403);
    expect(explained).toMatch(/Administration: Read and write/);
    expect(explained).toMatch(/resource owner/);
    expect(explainRepoCreateError(422)).toBeNull();
  });
});

describe('file descriptions', () => {
  it('reads a tiny PNG and a simple PDF', () => {
    const png = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    );
    expect(imageSize(png)).toEqual({ width: 1, height: 1 });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diddlerrr-pdf-'));
    const pdf = path.join(dir, 'note.pdf');
    fs.writeFileSync(pdf, '%PDF-1.1\n1 0 obj\n<< /Length 40 >>\nstream\nBT (Hello PDF) Tj ET\nendstream\nendobj\n');
    expect(extractPdfText(pdf)).toContain('Hello PDF');
  });
});
