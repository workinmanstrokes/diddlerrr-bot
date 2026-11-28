import { describe, expect, it } from 'vitest';
import { isSupportedNodeVersion } from '../src/node-version.js';

describe('Node version', () => {
  it('requires 22.5 or newer, which is when built-in SQLite arrived', () => {
    expect(isSupportedNodeVersion('22.4.0')).toBe(false);
    expect(isSupportedNodeVersion('22.5.0')).toBe(true);
    expect(isSupportedNodeVersion('22.23.4')).toBe(true);
    expect(isSupportedNodeVersion('26.13.0')).toBe(true);
    expect(isSupportedNodeVersion('20.18.0')).toBe(false);
    expect(isSupportedNodeVersion('not-a-version')).toBe(false);
  });
});
