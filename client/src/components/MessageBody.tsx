import { useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { isDiffText, pairAwaitingTools, toolSummary, viewItems, type ApprovalCardModel } from '../approvalView';
import type { Part } from '../types';

const LABELS: Record<string, string> = {
  list_files: 'List files',
  read_file: 'Read file',
  write_file: 'Write file',
  run_shell: 'Shell',
  web_search: 'Web search',
  fetch_page: 'Fetch page',
  remember: 'Remember',
  recall: 'Recall',
  create_routine: 'Create routine',
  list_routines: 'List routines',
  delete_routine: 'Delete routine',
  calculate: 'Calculate',
  get_time: 'Time',
  search_files: 'Search files',
  move_file: 'Move',
  delete_file: 'Delete',
  github_list_repos: 'GitHub repos',
  github_read_file: 'GitHub file',
  github_list_tree: 'GitHub tree',
  github_search_code: 'GitHub search',
  github_list_issues: 'Issues',
  github_read_issue: 'Issue',
  github_list_pulls: 'Pull requests',
  github_read_pull: 'Pull request',
  github_create_branch: 'Branch',
  github_commit_files: 'Commit',
  github_create_repo: 'New repo',
  github_open_pull: 'Open PR',
  github_comment: 'Comment',
  github_merge_pull: 'Merge',
  git_clone_or_pull: 'Git',
};

const markdownComponents: Components = {
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  },
  pre({ children }) {
    return <CodeBlock>{children}</CodeBlock>;
  },
};

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="codeblock">
      <button
        type="button"
        className="code-copy"
        onClick={(event) => {
          const pre = event.currentTarget.parentElement?.querySelector('pre');
          void navigator.clipboard.writeText(pre?.innerText ?? '').then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
      <pre>{children}</pre>
    </div>
  );
}

function statusLabel(status: string): string {
  if (status === 'running') return 'Running';
  if (status === 'awaiting_approval') return 'Waiting for you';
  if (status === 'ok') return 'Done';
  if (status === 'denied') return 'Denied';
  if (status === 'error') return 'Failed';
  if (status === 'approved') return 'Approved';
  if (status === 'pending') return 'Waiting for you';
  return status;
}

export function MessageBody({
  parts,
  live,
  onDecide,
}: {
  parts: Part[];
  live?: boolean;
  onDecide?: (id: string, approved: boolean) => void;
}) {
  const lastText = [...parts].reverse().findIndex((part) => part.type === 'text');
  const lastTextIndex = lastText === -1 ? -1 : parts.length - 1 - lastText;
  const hidden = new Set(pairAwaitingTools(parts).values());
  const tools = parts.filter(
    (part, index): part is Extract<Part, { type: 'tool' }> => part.type === 'tool' && !hidden.has(index),
  );
  const items = viewItems(parts);
  const waiting = parts.some((part) => part.type === 'approval' && part.status === 'pending');
  return (
    <div className="parts">
      {tools.length ? (
        <div className="activity" aria-label="Tool activity">
          {tools.map((tool) => (
            <span key={tool.id} className={`activity-chip status-${tool.status}`}>
              {LABELS[tool.name] ?? tool.name}
            </span>
          ))}
        </div>
      ) : null}
      {items.map((item) => {
        if (item.kind === 'text') {
          const caret = live && item.index === lastTextIndex;
          return (
            <div key={item.key} className={caret ? 'md caret' : 'md'}>
              <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]} components={markdownComponents}>
                {item.text || (caret ? ' ' : '')}
              </ReactMarkdown>
            </div>
          );
        }
        if (item.kind === 'thinking') return <Thinking key={item.key} text={item.text} />;
        if (item.kind === 'tool') return <ToolCard key={item.key} part={item.part} />;
        return <ApprovalCard key={item.key} card={item.card} onDecide={onDecide} />;
      })}
      {live && !waiting && !parts.some((part) => part.type === 'text') ? <div className="md caret waiting"> </div> : null}
    </div>
  );
}

function Thinking({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="tool-card thinking">
      <button type="button" className="tool-head" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span>Thinking</span>
        <span className="status faint">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open ? <pre className="tool-body">{text}</pre> : null}
    </div>
  );
}

function ToolCard({ part }: { part: Extract<Part, { type: 'tool' }> }) {
  const [open, setOpen] = useState(part.status === 'error');
  const details = formatToolDetails(part.args);
  const summary = toolSummary(part.name, part.args, LABELS[part.name] ?? part.name);
  const waiting = part.status === 'running' || part.status === 'awaiting_approval';
  return (
    <div className={`tool-card status-${part.status}`}>
      <button type="button" className="tool-head" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span className="tool-name">{LABELS[part.name] ?? part.name}</span>
        <span className={`status status-${part.status}`}>{statusLabel(part.status)}</span>
        <span className="chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {!open && waiting ? <p className="approval-hint">{summary}</p> : null}
      {open ? (
        <div className="tool-body">
          {part.result ? <pre>{part.result}</pre> : <p className="hint">Waiting for the result.</p>}
          {details ? (
            <details className="approval-details">
              <summary>Details</summary>
              <pre className="approval-raw">{details}</pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function formatToolDetails(args: unknown): string {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return '';
  if (!Object.keys(args).length) return '';
  return JSON.stringify(args, null, 2);
}

function ApprovalCard({
  card,
  onDecide,
}: {
  card: ApprovalCardModel;
  onDecide?: (id: string, approved: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const pending = card.status === 'pending';
  return (
    <div className={`approval status-${card.status}`} data-approval-card="true" data-approval-id={card.id}>
      <div className="approval-top">
        <div className="approval-id">
          {card.kicker !== card.heading ? <span className="approval-kicker">{card.kicker}</span> : null}
          <strong>{card.heading}</strong>
        </div>
        <span className={`status status-${card.status}`}>{statusLabel(card.status)}</span>
      </div>
      {pending ? <p className="approval-hint">{card.hint}</p> : null}
      <ApprovalBody text={card.body} />
      {card.details ? (
        <details className="approval-details">
          <summary>Details</summary>
          <pre className="approval-raw">{card.details}</pre>
        </details>
      ) : null}
      {pending ? (
        <div className="approval-actions">
          <button
            type="button"
            className="btn"
            data-decision="deny"
            aria-label={`Deny ${card.heading}`}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              onDecide?.(card.id, false);
            }}
          >
            Deny
          </button>
          <button
            type="button"
            className="btn primary"
            data-decision="approve"
            aria-label={`Approve ${card.heading}`}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              onDecide?.(card.id, true);
            }}
          >
            Approve
          </button>
        </div>
      ) : null}
      {card.status === 'denied' ? <p className="hint">You denied this.</p> : null}
    </div>
  );
}

function ApprovalBody({ text }: { text: string }) {
  if (!text.trim()) return null;
  if (!isDiffText(text)) return <pre className="approval-body">{text}</pre>;
  const lines = text.split('\n');
  return (
    <pre className="approval-body">
      {lines.map((line, index) => (
        <span key={`${index}-${line.slice(0, 12)}`} className={diffClass(line)}>
          {line}
          {index < lines.length - 1 ? '\n' : ''}
        </span>
      ))}
    </pre>
  );
}

function diffClass(line: string): string | undefined {
  if (
    line.startsWith('+++') ||
    line.startsWith('---') ||
    line.startsWith('New file ') ||
    line.startsWith('Delete ') ||
    line === 'Move' ||
    line.startsWith('→')
  ) {
    return 'diff-meta';
  }
  if (line.startsWith('+')) return 'diff-add';
  if (line.startsWith('-')) return 'diff-del';
  return undefined;
}
