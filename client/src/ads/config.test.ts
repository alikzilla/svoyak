import { describe, expect, it } from 'vitest';
import type { Phase } from '@svoyak/shared';
import { adAllowedInPhase, adsLive, adsTxt, gamePlacement, readAdsConfig } from './config.js';

describe('readAdsConfig', () => {
  it('без переменных рекламы нет', () => {
    const config = readAdsConfig({ DEV: false });
    expect(config.mode).toBeNull();
    expect(adsLive(config)).toBe(false);
  });

  it('в разработке показывает заглушки на всех местах', () => {
    const config = readAdsConfig({ DEV: true });
    expect(config.mode).toBe('preview');
    expect(adsLive(config)).toBe(false);
    expect(Object.keys(config.slots).sort()).toEqual(['break', 'lobby', 'menu']);
  });

  it('AdSense без издателя не включается', () => {
    expect(readAdsConfig({ VITE_ADS_NETWORK: 'adsense', VITE_AD_MENU: '123' }).mode).toBeNull();
    expect(readAdsConfig({ VITE_ADS_NETWORK: 'adsense', VITE_ADSENSE_CLIENT: 'pub-1', VITE_AD_MENU: '1' }).mode).toBeNull();
  });

  it('AdSense с издателем и блоками', () => {
    const config = readAdsConfig({
      VITE_ADS_NETWORK: 'AdSense',
      VITE_ADSENSE_CLIENT: 'ca-pub-1234567890',
      VITE_AD_MENU: ' 111 ',
      VITE_AD_BREAK: '333',
    });
    expect(config).toEqual({ mode: 'adsense', client: 'ca-pub-1234567890', slots: { menu: '111', break: '333' } });
    expect(adsLive(config)).toBe(true);
    expect(adsTxt(config)).toBe('google.com, pub-1234567890, DIRECT, f08c47fec0942fa0\n');
  });

  it('РСЯ: блоки R-A, ads.txt не нужен', () => {
    const config = readAdsConfig({ VITE_ADS_NETWORK: 'yandex', VITE_AD_LOBBY: 'R-A-1-2' });
    expect(config.mode).toBe('yandex');
    expect(config.slots).toEqual({ lobby: 'R-A-1-2' });
    expect(adsTxt(config)).toBeNull();
  });

  it('сеть без единого блока — рекламы нет', () => {
    expect(adsLive(readAdsConfig({ VITE_ADS_NETWORK: 'yandex' }))).toBe(false);
  });
});

describe('реклама в игре', () => {
  const quiet: Phase[] = [
    'game_intro',
    'round_intro',
    'picking',
    'announce',
    'modifier',
    'reading',
    'cat_transfer',
    'cat_answer',
    'auction_bidding',
    'auction_answer',
    'buzzer_open',
    'answering',
    'answer_reveal',
    'final_theme_removal',
    'final_bets',
    'final_answers',
    'final_reveal',
  ];

  it.each(quiet)('во время игры (%s) баннера нет', (phase) => {
    expect(adAllowedInPhase(phase)).toBe(false);
    expect(gamePlacement(phase)).toBeNull();
  });

  it('лобби, конец раунда и итоги — можно', () => {
    expect(gamePlacement('lobby')).toBe('lobby');
    expect(gamePlacement('round_end')).toBe('break');
    expect(gamePlacement('results')).toBe('break');
  });
});
