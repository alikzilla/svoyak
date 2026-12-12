import { describe, it, expect } from 'vitest';
import { sharedRetry } from './sharedRetry.js';

describe('sharedRetry', () => {
  it('параллельные вызовы ждут один прогон', async () => {
    let runs = 0;
    const once = sharedRetry(async () => {
      runs += 1;
    });
    await Promise.all([once(), once(), once()]);
    await once();
    expect(runs).toBe(1);
  });

  it('после падения следующий вызов пробует заново', async () => {
    let runs = 0;
    const once = sharedRetry(async () => {
      runs += 1;
      if (runs === 1) throw new Error('объект перезапустился');
    });
    await expect(once()).rejects.toThrow('объект перезапустился');
    await expect(once()).resolves.toBeUndefined();
    await once();
    expect(runs).toBe(2);
  });
});
