import type { MemoryFact } from '../types.js';

const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'you', 'your', 'from', 'have', 'what', 'when', 'where', 'which',
  'about', 'into', 'just', 'like', 'will', 'would', 'could', 'should', 'them', 'they', 'then', 'than', 'are',
  'was', 'were', 'been', 'being', 'has', 'had', 'not', 'but', 'can', 'how', 'why', 'who', 'its', 'it', 'a', 'an',
  'of', 'to', 'in', 'on', 'at', 'or', 'is', 'be', 'do', 'did', 'my', 'me', 'we', 'our',
]);

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2 && !STOPWORDS.has(word));
}

export function rankFacts(facts: MemoryFact[], query: string, limit = 8): MemoryFact[] {
  const queryTokens = new Set(tokens(query));
  const ranked = facts.map((fact) => {
    const factTokens = tokens(fact.content);
    let score = 0;
    for (const token of factTokens) {
      if (queryTokens.has(token)) score += 1;
    }
    return { fact, score };
  });
  const matched = ranked
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.fact.updatedAt - a.fact.updatedAt)
    .slice(0, limit)
    .map((item) => item.fact);
  if (matched.length) return matched;
  return facts.slice(0, Math.min(4, limit));
}

export function buildSystemPrompt(input: {
  persona: string;
  workspace: string;
  facts: string[];
  now: string;
}): string {
  const facts = input.facts.length ? input.facts.map((fact) => `- ${fact}`).join('\n') : '- (none yet)';
  return [
    'You are Diddlerrr, Michael\'s personal AI assistant. You run locally on his PC through Ollama. Nothing you do is sent to a cloud model.',
    input.persona.trim(),
    `Workspace folder. This is the only place you may read or write files:\n${input.workspace}`,
    `Current local time: ${input.now}`,
    [
      'Tools are real. Use them instead of inventing file contents, command output, search results, schedules, or the time.',
      'Read-only shell commands on the allowlist run immediately. Anything else, file writes, and routine deletions wait for Michael to approve them in the chat.',
      'Do not claim an action succeeded until the tool result says so.',
      'If an action is denied, accept it and offer a safer alternative.',
      'When you learn a durable preference or fact, call remember. Keep each fact to one sentence.',
      'For a scheduled task, create a routine with a 5-field cron expression: minute hour day-of-month month day-of-week.',
    ].join('\n'),
    `Memory facts:\n${facts}`,
  ].join('\n\n');
}
