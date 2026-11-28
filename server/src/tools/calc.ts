export function calculate(expression: string): number {
  const source = expression.trim().replace(/\s+/g, '');
  if (!source) throw new Error('Expression is empty.');
  if (source.length > 200) throw new Error('Expression is too long.');
  if (!/^[0-9+\-*/%.()]+$/.test(source)) {
    throw new Error('Only numbers and + - * / % ( ) are allowed. % is modulo.');
  }

  let index = 0;
  const peek = () => source[index] ?? '';

  const parseExpression = (): number => {
    let left = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = source[index++] ?? '';
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseFactor();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = source[index++] ?? '';
      const right = parseFactor();
      if ((op === '/' || op === '%') && right === 0) throw new Error('Division by zero.');
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  };

  const parseFactor = (): number => {
    if (peek() === '+' || peek() === '-') {
      const op = source[index++] ?? '';
      const value = parseFactor();
      return op === '-' ? -value : value;
    }
    if (peek() === '(') {
      index += 1;
      const value = parseExpression();
      if (peek() !== ')') throw new Error('Missing ).');
      index += 1;
      return value;
    }
    const start = index;
    if (peek() === '.') index += 1;
    while (/[0-9.]/.test(peek())) index += 1;
    if (index === start) throw new Error('Expected a number.');
    const raw = source.slice(start, index);
    if ((raw.match(/\./g) ?? []).length > 1) throw new Error(`Invalid number "${raw}".`);
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error(`Invalid number "${raw}".`);
    return value;
  };

  const result = parseExpression();
  if (index !== source.length) throw new Error('Unexpected input at the end of the expression.');
  if (!Number.isFinite(result)) throw new Error('Result is not a finite number.');
  return result;
}

export function formatResult(expression: string, result: number): string {
  const rounded = Object.is(result, -0) ? 0 : result;
  const text = Number.isInteger(rounded) ? String(rounded) : String(Math.round(rounded * 1e12) / 1e12);
  return `${expression.trim()} = ${text}`;
}
