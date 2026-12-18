import { describe, expect, it } from 'vitest';
import { CONSENT_VERSION, parseConsent } from './consent.js';

describe('parseConsent', () => {
  it('нет записи — человек ещё не выбирал', () => {
    expect(parseConsent(null)).toBeNull();
    expect(parseConsent('')).toBeNull();
  });

  it('читает выбор текущей версии', () => {
    const raw = JSON.stringify({ version: CONSENT_VERSION, ads: true, at: 5 });
    expect(parseConsent(raw)).toEqual({ version: CONSENT_VERSION, ads: true, at: 5 });
  });

  it('устаревшая версия политики спрашивает заново', () => {
    expect(parseConsent(JSON.stringify({ version: CONSENT_VERSION - 1, ads: true, at: 5 }))).toBeNull();
  });

  it('битая запись не считается согласием', () => {
    expect(parseConsent('{oops')).toBeNull();
    expect(parseConsent(JSON.stringify({ version: CONSENT_VERSION, ads: 'yes', at: 5 }))).toBeNull();
  });
});
