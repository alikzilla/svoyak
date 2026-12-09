import { describe, it, expect } from 'vitest';
import type { HistoryResponse } from '@svoyak/shared';
import { World } from '../testing/world.js';

// Сайт в памяти: запросы уходят прямо в обработчик API, без сети.
const world = new World();
const base = 'http://svoyak.test';
const fetch = world.fetch;


describe('GET /api/history', () => {
  it('пустая история — пустые списки', async () => {
    const body = (await (await fetch(`${base}/api/history`)).json()) as HistoryResponse;
    expect(body).toEqual({ evenings: [], fame: [] });
  });

  it('отдаёт вечера и зал славы', async () => {
    world.library.saveResult({
      id: '1-1111',
      code: '1111',
      packTitle: 'Алматы и Астана',
      startedAt: 1,
      finishedAt: 2,
      players: [
        { name: 'Аня', score: 900 },
        { name: 'Боря', score: 100 },
      ],
    });
    const body = (await (await fetch(`${base}/api/history`)).json()) as HistoryResponse;
    expect(body.evenings.map((evening) => evening.packTitle)).toEqual(['Алматы и Астана']);
    expect(body.fame[0]).toEqual({ name: 'Аня', games: 1, wins: 1, bestScore: 900 });
  });
});
