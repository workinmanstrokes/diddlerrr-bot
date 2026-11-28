import cron from 'node-cron';

export function validateCron(expression: string): string | null {
  const value = expression.trim();
  const fields = value.split(/\s+/);
  if (fields.length !== 5) return 'Use a 5-field cron expression: minute hour day month weekday.';
  if (!cron.validate(value)) return 'That cron expression is not valid.';
  return null;
}
