const TOKEN = /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9]{20,}|ghu_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,}|ghr_[A-Za-z0-9]{20,})\b/g;
const BEARER = /Bearer\s+[A-Za-z0-9._\-]{16,}/gi;
const ACCESS = /x-access-token:[^@\s]+/gi;

export function redactSecrets(value: string, secrets: string[] = []): string {
  let text = value.replace(TOKEN, '[redacted]').replace(BEARER, 'Bearer [redacted]').replace(ACCESS, 'x-access-token:[redacted]');
  for (const secret of secrets) {
    if (secret.length >= 8) text = text.split(secret).join('[redacted]');
  }
  return text;
}

export function redactUnknown(value: unknown, secrets: string[] = []): unknown {
  if (typeof value === 'string') return redactSecrets(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactUnknown(item, secrets));
  if (value && typeof value === 'object') {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) copy[key] = redactUnknown(item, secrets);
    return copy;
  }
  return value;
}
