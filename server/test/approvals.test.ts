import { describe, expect, it } from 'vitest';
import { ApprovalHub } from '../src/approvals.js';

describe('approval hub', () => {
  it('lists a waiting card and forgets it after a decision', async () => {
    const hub = new ApprovalHub();
    const pending = hub.wait('card-1', undefined, 5_000, { title: 'Write file', detail: 'New file notes.txt' });
    expect(hub.list()).toEqual([{ id: 'card-1', title: 'Write file', detail: 'New file notes.txt' }]);
    expect(hub.decide('card-1', true)).toBe(true);
    expect(hub.decide('card-1', true)).toBe(false);
    await expect(pending).resolves.toBe(true);
    expect(hub.list()).toEqual([]);
  });

  it('denies when the wait times out or the caller aborts', async () => {
    const hub = new ApprovalHub();
    await expect(hub.wait('card-2', undefined, 15, { title: 'Run shell command', detail: 'rm notes' })).resolves.toBe(false);
    expect(hub.list()).toEqual([]);

    const controller = new AbortController();
    const aborted = hub.wait('card-3', controller.signal, 5_000, { title: 'Delete', detail: 'notes.txt' });
    controller.abort();
    await expect(aborted).resolves.toBe(false);
    expect(hub.decide('card-3', true)).toBe(false);
  });
});