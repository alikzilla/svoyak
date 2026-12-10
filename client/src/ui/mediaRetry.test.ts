import { describe, expect, it } from 'vitest';
import { retryDelay } from './mediaRetry.js';

describe('retryDelay', () => {
  it('первые 20 повторов — каждые 3 с', () => {
    for (let retries = 0; retries < 20; retries++) expect(retryDelay(retries)).toBe(3000);
  });

  it('потом — каждые 15 с, без конца', () => {
    expect(retryDelay(20)).toBe(15000);
    expect(retryDelay(21)).toBe(15000);
    expect(retryDelay(10_000)).toBe(15000);
  });
});
