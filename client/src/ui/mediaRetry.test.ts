import { describe, expect, it } from 'vitest';
import { retriesMedia, retryDelay } from './mediaRetry.js';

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

describe('retriesMedia', () => {
  it('повторяет только файлы временного пространства: они заливаются уже во время игры', () => {
    expect(retriesMedia('/uploads/tmp-0a1b-2c3d/5e6f.jpg')).toBe(true);
  });

  it('облачный пак, «не попавший» файл и внешний адрес — без повторов', () => {
    expect(retriesMedia('/uploads/pack-1/5e6f.jpg')).toBe(false);
    expect(retriesMedia('/uploads/missing/big.mp4')).toBe(false);
    expect(retriesMedia('/demo/a.jpg')).toBe(false);
    expect(retriesMedia('https://ex.com/a.jpg')).toBe(false);
  });
});
