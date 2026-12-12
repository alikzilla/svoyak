import { describe, it, expect } from 'vitest';
import type { Game, GameResult, Pack } from '@svoyak/shared';
import { demoClassicPack } from '../packs/demo/classic.js';
import { Library, summarizeGame } from './Library.js';
import { MemoryStore } from './store.js';

/** Пак с одной темой: для проверки ссылок содержимое вопросов не важно. */
const pack = (id: string, themeIds: string[]): Pack => ({
  id,
  title: `Пак ${id}`,
  createdAt: 1,
  updatedAt: 1,
  rounds: [
    {
      id: `${id}-r1`,
      title: 'Первый раунд',
      themes: themeIds.map((themeId) => ({ id: themeId, title: themeId, questions: [] })),
    },
  ],
  final: { themes: [{ id: `${id}-f1`, title: 'Финал', question: { id: `${id}-fq`, text: 'т', answer: 'о', altAnswers: [] } }] },
});

const packs: Record<string, Pack> = { alpha: pack('alpha', ['t1', 't2']) };
const lookup = (id: string): Pack | null => packs[id] ?? null;

const game = (over: Partial<Game> = {}): Game => ({
  id: 'g1',
  title: 'Вечеринка',
  createdAt: 10,
  updatedAt: 10,
  recipe: {
    rounds: [[{ packId: 'alpha', themeId: 't1' }, { packId: 'alpha', themeId: 't2' }]],
    final: [{ packId: 'alpha', themeId: 'alpha-f1' }],
  },
  modifiers: { perRound: 2, kinds: ['flip', 'jackpot'] },
  ...over,
});

describe('игры в библиотеке', () => {
  const library = new Library(new MemoryStore());
  library.savePack(packs['alpha']!);

  it('сохранённая игра читается обратно', () => {
    library.saveGame(game());
    expect(library.getGame('g1')?.title).toBe('Вечеринка');
  });

  it('не выпускает идентификатор за пределы папки', () => {
    expect(library.getGame('../packs/demo-classic')).toBeNull();
  });

  it('удалённая игра больше не читается', () => {
    library.saveGame(game({ id: 'g2' }));
    library.deleteGame('g2');
    expect(library.getGame('g2')).toBeNull();
  });

  it('считает состав для карточки', () => {
    const summary = summarizeGame(game(), lookup);
    expect(summary.roundsCount).toBe(1);
    expect(summary.themesCount).toBe(2);
    expect(summary.finalThemesCount).toBe(1);
    expect(summary.modifiersPerRound).toBe(2);
    expect(summary.missingRefs).toBe(0);
    expect(summary.playable).toBe(true);
  });

  it('замечает ссылку на удалённый пак', () => {
    const broken = game({
      recipe: {
        rounds: [[{ packId: 'omega', themeId: 't1' }]],
        final: [{ packId: 'alpha', themeId: 'alpha-f1' }],
      },
    });
    const summary = summarizeGame(broken, lookup);
    expect(summary.missingRefs).toBe(1);
    expect(summary.playable).toBe(false);
  });

  it('называет паки, которых не нашлось, — по одному разу', () => {
    const broken = game({
      recipe: {
        rounds: [[{ packId: 'loc-1', themeId: 'a' }, { packId: 'loc-1', themeId: 'b' }]],
        final: [{ packId: 'alpha', themeId: 'alpha-f1' }],
      },
    });
    const summary = summarizeGame(broken, lookup);
    expect(summary.missingPackIds).toEqual(['loc-1']);
    expect(summary.playable).toBe(false);
    expect(summarizeGame(game(), lookup).missingPackIds).toEqual([]);
  });

  it('замечает ссылку на вырезанную тему', () => {
    const broken = game({
      recipe: {
        rounds: [[{ packId: 'alpha', themeId: 'no-such-theme' }]],
        final: [{ packId: 'alpha', themeId: 'alpha-f1' }],
      },
    });
    expect(summarizeGame(broken, lookup).missingRefs).toBe(1);
  });

  it('список отдаёт карточки всех сохранённых игр', () => {
    library.saveGame(game({ id: 'g3', title: 'Корпоратив' }));
    const titles = library.listGames().map((item) => item.title);
    expect(titles).toContain('Корпоратив');
  });
});

const result = (id: string, finishedAt: number, score = 100): GameResult => ({
  id,
  code: id,
  packTitle: 'Пак',
  startedAt: 1,
  finishedAt,
  players: [{ name: 'Аня', score }],
});

describe('история игр', () => {
  it('сохраняет итоги и отдаёт их от новых к старым', () => {
    const library = new Library(new MemoryStore());
    library.saveResult(result('old', 10));
    library.saveResult(result('new', 20));
    expect(library.history().evenings.map((entry) => entry.id)).toEqual(['new', 'old']);
  });

  it('повторная запись той же игры обновляет счёт, но не время окончания', () => {
    const library = new Library(new MemoryStore());
    library.saveResult(result('again', 30, 100));
    library.saveResult(result('again', 99, 700));
    const saved = library.history().evenings.find((entry) => entry.id === 'again');
    expect(saved?.finishedAt).toBe(30);
    expect(saved?.players[0]?.score).toBe(700);
  });
});

describe('стартовые паки', () => {
  it('кладутся в пустую библиотеку один раз', () => {
    const library = new Library(new MemoryStore());
    expect(library.seed([demoClassicPack])).toBe(1);
    expect(library.getPack(demoClassicPack.id)?.title).toBe(demoClassicPack.title);
  });

  it('удалённый стартовый пак не возвращается сам', () => {
    const library = new Library(new MemoryStore());
    library.seed([demoClassicPack]);
    library.deletePack(demoClassicPack.id);
    expect(library.seed([demoClassicPack])).toBe(0);
    expect(library.getPack(demoClassicPack.id)).toBeNull();
  });

  it('идентификатор с обходом каталога не читается', () => {
    const library = new Library(new MemoryStore());
    expect(library.getPack('../secret')).toBeNull();
  });
});

describe('Library: журнал места', () => {
  it('needsBackfill называет паки без записи в журнале', () => {
    const library = new Library(new MemoryStore());
    library.savePack(pack('a', ['t']));
    library.savePack(pack('b', ['t']));
    library.recordMedia('a', 10);
    expect(library.needsBackfill()).toEqual(['b']);
    library.recordMedia('b', 0);
    expect(library.needsBackfill()).toEqual([]);
  });
});
