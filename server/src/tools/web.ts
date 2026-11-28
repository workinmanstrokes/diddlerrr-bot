export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

export function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, digits: string) => safeCodePoint(Number(digits)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function safeCodePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

export function parseDuckDuckGo(html: string): SearchHit[] {
  const results: SearchHit[] = [];
  const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const url = unwrapDuckDuckGo(decodeEntities(match[1] ?? ''));
    const title = decodeEntities((match[2] ?? '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!url || !title) continue;
    const after = html.slice(match.index, match.index + 1800);
    const snippetMatch =
      /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(after) ??
      /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:td|div)>/i.exec(after);
    const snippet = snippetMatch
      ? decodeEntities(snippetMatch[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
      : '';
    results.push({ title, url, snippet });
  }
  return results;
}

function unwrapDuckDuckGo(href: string): string {
  try {
    const url = new URL(href, 'https://duckduckgo.com');
    const target = url.searchParams.get('uddg');
    if (target) return target;
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      if (url.hostname.endsWith('duckduckgo.com') && url.pathname.startsWith('/l/')) return '';
      return url.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function htmlToText(html: string): { title: string; text: string } {
  const title = decodeEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/<[^>]+>/g, '')).trim();
  const text = decodeEntities(
    html
      .replace(/<head[\s\S]*?<\/head>/gi, ' ')
      .replace(/<title[\s\S]*?<\/title>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<\/(p|div|h\d|li|tr|br|section|article)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { title, text };
}

const BLOCKED_HOSTS = new Set(['localhost', 'metadata.google.internal', '0.0.0.0', '::1']);

export function assertFetchableUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('That is not a valid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https pages can be fetched.');
  if (url.username || url.password) throw new Error('URLs with a username or password are blocked.');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (BLOCKED_HOSTS.has(host) || host.endsWith('.localhost')) throw new Error('That address is blocked.');
  if (host === '::1' || host.startsWith('127.') || host === '169.254.169.254') throw new Error('That address is blocked.');
  return url;
}

export async function searchWeb(query: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const trimmed = query.trim();
  if (!trimmed) throw new Error('A search query is required.');
  const response = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(trimmed)}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      Accept: 'text/html',
    },
    signal: signal ?? AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Search failed (${response.status}).`);
  const html = await response.text();
  return parseDuckDuckGo(html).slice(0, 5);
}

export async function fetchPage(raw: string, signal?: AbortSignal): Promise<string> {
  let current = raw.trim();
  for (let hop = 0; hop < 4; hop += 1) {
    assertFetchableUrl(current);
    const response = await fetch(current, {
      redirect: 'manual',
      headers: {
        'User-Agent': 'DiddlerrrBot/1.0 (local personal assistant)',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: signal ?? AbortSignal.timeout(15_000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error('The page redirected without a destination.');
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok) throw new Error(`Page returned ${response.status}.`);
    const buffer = await response.arrayBuffer();
    const html = new TextDecoder().decode(buffer.slice(0, 500_000));
    const page = htmlToText(html);
    const body = page.text.slice(0, 12_000);
    return [`URL: ${current}`, page.title ? `Title: ${page.title}` : '', '', body || '(no text)'].filter((line, index) => index !== 1 || line).join('\n');
  }
  throw new Error('Too many redirects.');
}

export function formatHits(hits: SearchHit[]): string {
  if (!hits.length) return 'No results.';
  return hits
    .map((hit, index) => `${index + 1}. ${hit.title}\n   ${hit.url}${hit.snippet ? `\n   ${hit.snippet}` : ''}`)
    .join('\n\n');
}
