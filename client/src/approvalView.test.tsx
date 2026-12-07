import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { pendingNotOnScreen, viewItems } from './approvalView';
import { MessageBody } from './components/MessageBody';
import { applyLive, emptyLive, visibleParts } from './live';
import type { Part } from './types';

const writeArgs = {
  path: 'C:/Users/Michael/Diddlerrr/notes.txt',
  content: 'Buy oat milk',
};

const writeDetail = ['--- C:/Users/Michael/Diddlerrr/notes.txt', '+++ C:/Users/Michael/Diddlerrr/notes.txt', '-Buy milk', '+Buy oat milk'].join('\n');

describe('approval card', () => {
  it('keeps the approval id and folds the waiting tool into one card', () => {
    let live = emptyLive();
    live = applyLive(live, 'tool_start', { id: 'tool-1', name: 'write_file', args: writeArgs });
    live = applyLive(live, 'approval', { id: 'approval-1', title: 'Write file', detail: writeDetail });
    const parts = visibleParts(live);
    expect(parts.map((part) => part.type)).toEqual(['tool', 'approval']);

    const items = viewItems(parts);
    expect(items.map((item) => item.kind)).toEqual(['approval']);
    const card = items[0];
    if (!card || card.kind !== 'approval') throw new Error('expected one approval card');
    expect(card.card.id).toBe('approval-1');
    expect(card.card.heading).toBe('notes.txt');
    expect(card.card.body).toBe(writeDetail);
    expect(card.card.body).not.toContain('"content"');
    expect(card.card.details).toContain('"content"');

    const html = renderToStaticMarkup(<MessageBody parts={parts} onDecide={() => undefined} />);
    const detailsAt = html.indexOf('<details');
    expect(html.match(/data-approval-card/g)).toHaveLength(1);
    expect(html).toContain('data-approval-id="approval-1"');
    expect(html).not.toContain('data-approval-id="tool-1"');
    expect(html).not.toContain('tool-card');
    expect(html).not.toContain('activity-chip');
    expect(html).toContain('>Deny<');
    expect(html).toContain('>Approve<');
    expect(html.match(/Waiting for you/g)).toHaveLength(1);
    expect(html).toContain('Nothing is written until you approve.');
    expect(html).toContain('+Buy oat milk');
    expect(detailsAt).toBeGreaterThan(0);
    expect(html.slice(0, detailsAt)).not.toContain('&quot;content&quot;');
    expect(html.slice(detailsAt)).toContain('&quot;content&quot;');
    expect(html).not.toContain('<details open');
  });

  it('shows a shell command without the raw argument object', () => {
    let live = emptyLive();
    live = applyLive(live, 'tool_start', { id: 'tool-2', name: 'run_shell', args: { command: 'Remove-Item notes.txt' } });
    live = applyLive(live, 'approval', { id: 'approval-2', title: 'Run shell command', detail: 'Remove-Item notes.txt' });
    const html = renderToStaticMarkup(<MessageBody parts={visibleParts(live)} />);
    const detailsAt = html.indexOf('<details');
    expect(html.match(/data-approval-card/g)).toHaveLength(1);
    expect(html).not.toContain('tool-card');
    expect(html).toContain('Run this command');
    expect(html).toContain('It does not run until you approve.');
    expect(html.slice(0, detailsAt)).toContain('Remove-Item notes.txt');
    expect(html.slice(0, detailsAt)).not.toContain('&quot;command&quot;');
    expect(html.slice(detailsAt)).toContain('&quot;command&quot;');
    expect(html).not.toContain('<details open');
  });

  it('leaves a finished read as its own tool card', () => {
    const parts: Part[] = [
      { type: 'tool', id: 'read-1', name: 'read_file', args: { path: 'notes.txt' }, result: 'hello', status: 'ok' },
    ];
    expect(viewItems(parts).map((item) => item.kind)).toEqual(['tool']);
  });

  it('does not offer buttons after the card is denied', () => {
    const parts: Part[] = [
      { type: 'approval', id: 'approval-3', title: 'Write file', detail: 'New file notes.txt\n\nhello', status: 'denied' },
    ];
    const html = renderToStaticMarkup(<MessageBody parts={parts} />);
    expect(html).not.toContain('>Approve<');
    expect(html).not.toContain('>Deny<');
    expect(html).toContain('Denied');
    expect(html).toContain('You denied this.');
  });

  it('hides a pending card that the live transcript already shows', () => {
    const parts: Part[] = [
      { type: 'approval', id: 'approval-1', title: 'Write file', detail: 'diff', status: 'pending' },
    ];
    const pending = [
      { id: 'approval-1', title: 'Write file', detail: 'diff' },
      { id: 'approval-9', title: 'Run shell command', detail: 'pwd' },
    ];
    expect(pendingNotOnScreen(pending, parts).map((item) => item.id)).toEqual(['approval-9']);
  });
});
