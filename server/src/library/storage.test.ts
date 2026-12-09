import { describe, it, expect } from 'vitest';
import { STORAGE_BUDGET_BYTES } from '@svoyak/shared';
import { StorageLedger } from './storage.js';
import { MemoryStore } from './store.js';

describe('StorageLedger', () => {
  it('считает облачные медиа и временные резервы', () => {
    const ledger = new StorageLedger(new MemoryStore());
    ledger.add('pack-a', 300, 'pack');
    ledger.add('pack-a', 200, 'pack');
    ledger.reserve('tmp-x-1', 1000);
    ledger.add('tmp-x-1', 400, 'temp');
    expect(ledger.usage().usedBytes).toBe(500 + 1000);
    expect(ledger.kindOf('tmp-x-1')).toBe('temp');
    expect(ledger.kindOf('pack-a')).toBe('pack');
    expect(ledger.kindOf('нет')).toBeNull();
  });

  it('addTemp пишет только в живое временное пространство', () => {
    const ledger = new StorageLedger(new MemoryStore());
    ledger.reserve('tmp-a', 10);
    expect(ledger.addTemp('tmp-a', 400)).toBe(true);
    expect(ledger.usage().usedBytes).toBe(400);
    ledger.release('tmp-a');
    expect(ledger.addTemp('tmp-a', 400)).toBe(false);
    expect(ledger.has('tmp-a')).toBe(false);
    ledger.add('pack-a', 5, 'pack');
    expect(ledger.addTemp('pack-a', 400)).toBe(false);
    expect(ledger.usage().usedBytes).toBe(5);
  });

  it('release освобождает место', () => {
    const ledger = new StorageLedger(new MemoryStore());
    ledger.add('p', 500, 'pack');
    expect(ledger.has('p')).toBe(true);
    ledger.release('p');
    expect(ledger.usage().usedBytes).toBe(0);
    expect(ledger.has('p')).toBe(false);
  });

  it('fits сравнивает с бюджетом', () => {
    const ledger = new StorageLedger(new MemoryStore());
    ledger.add('p', STORAGE_BUDGET_BYTES - 10, 'pack');
    expect(ledger.fits(10)).toBe(true);
    expect(ledger.fits(11)).toBe(false);
  });
});
