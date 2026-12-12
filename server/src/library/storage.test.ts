import { describe, it, expect } from 'vitest';
import { STORAGE_BUDGET_BYTES, TEMP_SPACE_TTL_MS } from '@svoyak/shared';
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

  describe('забытые временные пространства', () => {
    const HOUR = 60 * 60 * 1000;
    const setup = () => {
      let now = 1_000_000;
      const store = new MemoryStore();
      const ledger = new StorageLedger(store, () => now);
      return { store, ledger, advance: (ms: number) => (now += ms) };
    };

    it('через TTL + час резерв больше не занимает место и стирается', () => {
      const { store, ledger, advance } = setup();
      ledger.add('pack-a', 100, 'pack');
      ledger.reserve('tmp-lost', 900);
      advance(TEMP_SPACE_TTL_MS + HOUR - 1);
      expect(ledger.usage().usedBytes).toBe(1000);
      advance(2);
      expect(ledger.usage().usedBytes).toBe(100);
      expect(ledger.fits(STORAGE_BUDGET_BYTES - 100)).toBe(true);
      expect(store.get('spaces', 'tmp-lost')).toBeNull();
      expect(ledger.kindOf('tmp-lost')).toBeNull();
      // Облачные паки не стареют.
      advance(100 * TEMP_SPACE_TTL_MS);
      expect(ledger.usage().usedBytes).toBe(100);
    });

    it('срок считается от последней заливки: будильник пространства ставится по первой', () => {
      const { ledger, advance } = setup();
      ledger.reserve('tmp-a', 10);
      advance(20 * HOUR);
      expect(ledger.addTemp('tmp-a', 500)).toBe(true);
      advance(TEMP_SPACE_TTL_MS);
      expect(ledger.usage().usedBytes).toBe(500);
      advance(HOUR + 1);
      expect(ledger.usage().usedBytes).toBe(0);
    });

    it('запись без отметки времени считается новой с первого взгляда', () => {
      const { store, ledger, advance } = setup();
      store.put('spaces', 'tmp-old', { id: 'tmp-old', kind: 'temp', bytes: 0, reservedBytes: 700 });
      expect(ledger.usage().usedBytes).toBe(700);
      advance(TEMP_SPACE_TTL_MS);
      expect(ledger.usage().usedBytes).toBe(700);
      advance(HOUR + 1);
      expect(ledger.usage().usedBytes).toBe(0);
    });
  });
});
