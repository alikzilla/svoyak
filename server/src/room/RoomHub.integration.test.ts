import { describe, it, expect } from 'vitest';
import type { ClientToServerEvents, HostView, PlayerView, Result } from '@svoyak/shared';
import { demoClassicPack } from '../packs/demo/classic.js';
import { World, type FakeClient } from '../testing/world.js';

// Весь сайт в памяти: API, библиотека и комнаты — как в Cloudflare, без сети.
const world = new World([demoClassicPack]);

type Client = FakeClient;

async function connect(): Promise<Client> {
  return world.connect();
}

const rooms = { get: (code: string) => world.get(code) };

/** Промис, который резолвится следующей присланной проекцией. */
function nextView<T>(socket: Client): Promise<T> {
  return new Promise((resolve) => socket.once('state:sync', (view) => resolve(view as T)));
}

/** Ждёт проекцию, удовлетворяющую условию. Проекций на одно действие может
 *  прилететь несколько, и «следующая» — не обязательно нужная. */
function viewWhere<T>(socket: Client, matches: (view: T) => boolean): Promise<T> {
  return new Promise((resolve) => {
    const listener = (view: unknown): void => {
      if (!matches(view as T)) return;
      socket.off('state:sync', listener);
      resolve(view as T);
    };
    socket.on('state:sync', listener);
  });
}

function emit<K extends keyof ClientToServerEvents, T>(
  socket: Client,
  event: K,
  payload?: Parameters<ClientToServerEvents[K]>[0],
): Promise<Result<T>> {
  return socket.ask<T>(event, payload);
}

describe('сокет-слой', () => {
  it('ведущий создаёт комнату и получает код', async () => {
    const host = await connect();
    const result = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic' },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.code).toMatch(/^\d{6}$/);
    host.disconnect();
  });

  it('создание с несуществующим паком отклоняется', async () => {
    const host = await connect();
    const result = await emit(host, 'room:create', { packId: 'нет-такого' });
    expect(result).toEqual({ ok: false, error: 'Пак не найден' });
    host.disconnect();
  });

  it('игрок входит по коду и виден ведущему', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic' },
    );
    if (!created.ok) throw new Error('комната не создана');

    const hostView = viewWhere<HostView>(host, (view) => view.players.length > 0);
    const player = await connect();
    const joined = await emit<'room:join', { playerId: string; sessionToken: string }>(
      player,
      'room:join',
      { code: created.data.code, name: 'Вася' },
    );
    expect(joined.ok).toBe(true);

    const view = await hostView;
    expect(view.players.map((p) => p.name)).toEqual(['Вася']);
    host.disconnect();
    player.disconnect();
  });

  it('комнату нельзя создать на недоделанном паке', async () => {
    world.library.savePack({
        ...demoClassicPack,
        id: 'broken',
        rounds: [
          {
            id: 'r1',
            title: 'Раунд',
            themes: [
              {
                id: 't1',
                title: 'Тема',
                questions: [
                  { id: 'q1', price: 100, type: 'normal', text: 'Вопрос?', answer: '', altAnswers: [] },
                ],
              },
            ],
          },
        ],
      });

    const host = await connect();
    const result = await emit(host, 'room:create', { packId: 'broken' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('не готов');
    host.disconnect();
  });

  it('реакция игрока доходит до общего экрана, чужое и частое отбрасывается', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic' },
    );
    if (!created.ok) throw new Error('комната не создана');

    const board = await connect();
    await emit(board, 'room:watch', { code: created.data.code });

    const player = await connect();
    const joined = await emit<'room:join', { playerId: string; sessionToken: string }>(
      player,
      'room:join',
      { code: created.data.code, name: 'Катя' },
    );
    if (!joined.ok) throw new Error('игрок не вошёл');

    const received = new Promise((resolve) => board.once('reaction', resolve));
    expect(await emit(player, 'player:react', { emoji: '🔥' })).toEqual({ ok: true, data: null });
    expect(await received).toMatchObject({ playerId: joined.data.playerId, emoji: '🔥' });

    // Сразу вторая — слишком часто.
    expect((await emit(player, 'player:react', { emoji: '😂' })).ok).toBe(false);
    // Произвольный текст вместо реакции не проходит.
    const forged = { emoji: 'купите слона' } as unknown as { emoji: '🔥' };
    expect(await emit(player, 'player:react', forged)).toEqual({ ok: false, error: 'Такой реакции нет' });
    // Ведущий и общий экран не реагируют — это кнопка игрока.
    expect((await emit(board, 'player:react', { emoji: '🔥' })).ok).toBe(false);

    host.disconnect();
    board.disconnect();
    player.disconnect();
  });

  it('игрок не может выполнить действие ведущего', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic' },
    );
    if (!created.ok) throw new Error('комната не создана');

    const player = await connect();
    const joined = await emit<'room:join', { playerId: string; sessionToken: string }>(
      player,
      'room:join',
      { code: created.data.code, name: 'Петя' },
    );
    if (!joined.ok) throw new Error('игрок не вошёл');

    const attempt = await emit(player, 'host:adjustScore', {
      playerId: joined.data.playerId,
      score: 999999,
    });
    expect(attempt).toEqual({ ok: false, error: 'Это действие доступно только ведущему' });

    const room = rooms.get(created.data.code);
    expect(room?.state.players[0]?.score).toBe(0);
    host.disconnect();
    player.disconnect();
  });

  it('игрок возвращается по токену со своим счётом после обрыва связи', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic' },
    );
    if (!created.ok) throw new Error('комната не создана');
    const { code } = created.data;

    const player = await connect();
    const joined = await emit<'room:join', { playerId: string; sessionToken: string }>(
      player,
      'room:join',
      { code, name: 'Маша' },
    );
    if (!joined.ok) throw new Error('игрок не вошёл');

    await emit(host, 'host:adjustScore', { playerId: joined.data.playerId, score: 400 });
    player.disconnect();

    const again = await connect();
    // Подписка вешается до запроса: рассылка уходит сразу после подтверждения.
    const viewPromise = nextView<PlayerView>(again);
    const rejoin = await emit<'room:rejoin', { playerId: string | null; role: string }>(
      again,
      'room:rejoin',
      { code, token: joined.data.sessionToken, role: 'player' },
    );
    expect(rejoin.ok).toBe(true);

    const view = await viewPromise;
    expect(view.myScore).toBe(400);
    expect(view.meId).toBe(joined.data.playerId);
    host.disconnect();
    again.disconnect();
  });

  it('игрок не может судить и не может начать игру', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic' },
    );
    if (!created.ok) throw new Error('комната не создана');

    const player = await connect();
    const joined = await emit<'room:join', { playerId: string; sessionToken: string }>(
      player,
      'room:join',
      { code: created.data.code, name: 'Судья' },
    );
    if (!joined.ok) throw new Error('игрок не вошёл');

    const judged = await emit(player, 'host:judge', { verdict: 'correct' });
    expect(judged).toEqual({ ok: false, error: 'Это действие доступно только ведущему' });
    host.disconnect();
    player.disconnect();
  });

  it('нажатие игрока доходит до сервера и определяет отвечающего', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic', settings: { announceMs: 0 } },
    );
    if (!created.ok) throw new Error('комната не создана');
    const { code } = created.data;

    const player = await connect();
    const joined = await emit<'room:join', { playerId: string; sessionToken: string }>(
      player,
      'room:join',
      { code, name: 'Быстрый' },
    );
    if (!joined.ok) throw new Error('игрок не вошёл');

    await emit(host, 'host:startGame');
    await emit(host, 'host:continue'); // мимо заставки — сразу к табло
    await emit(host, 'host:pickQuestion', { themeId: 'r1-kino', questionId: 'r1-kino-q1' });
    await emit(host, 'host:openBuzzer');

    const buzzed = await emit(player, 'player:buzz', { reactionMs: 0 });
    expect(buzzed).toEqual({ ok: true, data: null });

    // Ждём закрытия окна сбора нажатий.
    await new Promise((resolve) => setTimeout(resolve, 400));
    const room = rooms.get(code);
    expect(room?.state.phase).toBe('answering');
    expect(room?.state.buzz.answeringPlayerId).toBe(joined.data.playerId);

    host.disconnect();
    player.disconnect();
  });

  it('верный ответ начисляет стоимость и передаёт право хода', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic', settings: { announceMs: 0 } },
    );
    if (!created.ok) throw new Error('комната не создана');
    const { code } = created.data;

    const player = await connect();
    const joined = await emit<'room:join', { playerId: string; sessionToken: string }>(
      player,
      'room:join',
      { code, name: 'Знаток' },
    );
    if (!joined.ok) throw new Error('игрок не вошёл');

    await emit(host, 'host:startGame');
    await emit(host, 'host:continue'); // мимо заставки — сразу к табло
    await emit(host, 'host:pickQuestion', { themeId: 'r1-kino', questionId: 'r1-kino-q3' });
    await emit(host, 'host:openBuzzer');
    await emit(player, 'player:buzz', { reactionMs: 0 });
    await new Promise((resolve) => setTimeout(resolve, 400));

    const judged = await emit(host, 'host:judge', { verdict: 'correct' });
    expect(judged).toEqual({ ok: true, data: null });

    const room = rooms.get(code);
    expect(room?.state.players[0]?.score).toBe(300);
    expect(room?.state.controlPlayerId).toBe(joined.data.playerId);
    expect(room?.state.phase).toBe('answer_reveal');

    host.disconnect();
    player.disconnect();
  });

  it('игрок не получает правильный ответ по сети до раскрытия', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic' },
    );
    if (!created.ok) throw new Error('комната не создана');

    const player = await connect();
    const views: string[] = [];
    player.on('state:sync', (view) => views.push(JSON.stringify(view)));
    await emit(player, 'room:join', { code: created.data.code, name: 'Слушатель' });

    await emit(host, 'host:startGame');
    await emit(host, 'host:continue'); // мимо заставки — сразу к табло
    await emit(host, 'host:pickQuestion', { themeId: 'r1-kino', questionId: 'r1-kino-q3' });
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(views.length).toBeGreaterThan(0);
    expect(views.join(' ')).not.toContain('Коппола');

    host.disconnect();
    player.disconnect();
  });

  it('комната просыпается из сохранённого со всеми очками', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic' },
    );
    if (!created.ok) throw new Error('комната не создана');
    const { code } = created.data;

    const player = await connect();
    const joined = await emit<'room:join', { playerId: string; sessionToken: string }>(
      player,
      'room:join',
      { code, name: 'Гриша' },
    );
    if (!joined.ok) throw new Error('игрок не вошёл');
    await emit(host, 'host:adjustScore', { playerId: joined.data.playerId, score: 800 });

    // Комната засыпает (Cloudflare выгружает её из памяти) и просыпается.
    const restored = world.restart(code);
    expect(restored?.players[0]).toMatchObject({ name: 'Гриша', score: 800 });
    host.disconnect();
    player.disconnect();
  });
});

describe('закрытие комнаты', () => {
  async function roomInGame() {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic' },
    );
    if (!created.ok) throw new Error('комната не создана');
    const { code } = created.data;
    const player = await connect();
    const joined = await emit<'room:join', { playerId: string; sessionToken: string }>(
      player,
      'room:join',
      { code, name: 'Зоя' },
    );
    if (!joined.ok) throw new Error('игрок не вошёл');
    const board = await connect();
    await emit(board, 'room:watch', { code });
    await emit(host, 'host:startGame');
    return { host, player, board, code };
  }

  const closedReason = (socket: Client): Promise<string> =>
    new Promise((resolve) => socket.once('room:closed', (payload) => resolve((payload as { reason: string }).reason)));

  it('ведущий закрывает комнату посреди игры — все узнают, что она закрыта', async () => {
    const { host, player, board, code } = await roomInGame();
    const toHost = closedReason(host);
    const toPlayer = closedReason(player);
    const toBoard = closedReason(board);

    const result = await emit(host, 'host:closeRoom');

    expect(result).toEqual({ ok: true, data: null });
    expect(await toHost).toBe('Ведущий закрыл комнату');
    expect(await toPlayer).toBe('Ведущий закрыл комнату');
    expect(await toBoard).toBe('Ведущий закрыл комнату');
    expect(rooms.get(code)).toBeUndefined();
    host.disconnect();
    player.disconnect();
    board.disconnect();
  });

  it('закрытая комната не просыпается снова', async () => {
    const { host, player, board, code } = await roomInGame();
    await emit(host, 'host:closeRoom');

    expect(world.saved(code)).toBeNull();
    expect(world.restart(code)).toBeUndefined();
    host.disconnect();
    player.disconnect();
    board.disconnect();
  });

  it('игрок закрыть комнату не может', async () => {
    const { host, player, board, code } = await roomInGame();
    const result = await emit(player, 'host:closeRoom');
    expect(result).toEqual({ ok: false, error: 'Это действие доступно только ведущему' });
    expect(rooms.get(code)).toBeDefined();
    host.disconnect();
    player.disconnect();
    board.disconnect();
  });
});

describe('состав игры', () => {
  const recipeOf = (themeIds: string[][], finalIds: string[]) => ({
    rounds: themeIds.map((round) => round.map((themeId) => ({ packId: 'demo-classic', themeId }))),
    final: finalIds.map((themeId) => ({ packId: 'demo-classic', themeId })),
  });

  it('создаёт комнату по рецепту, а не по целому паку', async () => {
    const host = await connect();
    const hostView = nextView<HostView>(host);
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { recipe: recipeOf([['r1-kino', 'r2-history']], ['f-geo']) },
    );
    expect(created.ok).toBe(true);

    const view = await hostView;
    expect(view.board.map((theme) => theme.title)).toEqual(['Кино', 'История']);
    // Цены выровнены по сетке первого раунда, хотя «История» пришла из второго.
    expect(view.board[1]?.cells.map((cell) => cell.price)).toEqual([100, 200, 300, 400, 500]);
    host.disconnect();
  });

  it('рецепт с несуществующей темой отклоняется', async () => {
    const host = await connect();
    const result = await emit(host, 'room:create', {
      recipe: recipeOf([['нет-такой']], ['f-geo']),
    });
    expect(result.ok).toBe(false);
    host.disconnect();
  });

  it('ведущий меняет состав в лобби', async () => {
    const host = await connect();
    await emit(host, 'room:create', { recipe: recipeOf([['r1-kino']], ['f-geo']) });

    const hostView = viewWhere<HostView>(host, (view) => view.board.length === 2);
    const changed = await emit(host, 'host:setRecipe', {
      recipe: recipeOf([['r1-space', 'r1-food']], ['f-sport']),
    });

    expect(changed.ok).toBe(true);
    const view = await hostView;
    expect(view.board.map((theme) => theme.title)).toEqual(['Космос', 'Еда']);
    host.disconnect();
  });

  it('после старта состав менять нельзя', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { recipe: recipeOf([['r1-kino']], ['f-geo']) },
    );
    if (!created.ok) throw new Error('комната не создалась');
    const player = await connect();
    await emit(player, 'room:join', { code: created.data.code, name: 'Вася' });
    await emit(host, 'host:startGame');

    const changed = await emit(host, 'host:setRecipe', {
      recipe: recipeOf([['r1-space']], ['f-sport']),
    });

    expect(changed).toEqual({ ok: false, error: 'Состав можно менять только до начала игры' });
    host.disconnect();
    player.disconnect();
  });

  it('игрок состав менять не может', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { recipe: recipeOf([['r1-kino']], ['f-geo']) },
    );
    if (!created.ok) throw new Error('комната не создалась');
    const player = await connect();
    await emit(player, 'room:join', { code: created.data.code, name: 'Вася' });

    const changed = await emit(player, 'host:setRecipe', {
      recipe: recipeOf([['r1-space']], ['f-sport']),
    });

    expect(changed.ok).toBe(false);
    host.disconnect();
    player.disconnect();
  });

  it('создаёт комнату по сохранённой игре', async () => {
    const saveGame = world.library.saveGame.bind(world.library);
    const getPack = world.library.getPack;
    const pack = getPack('demo-classic');
    if (!pack) throw new Error('Для теста нужен пак demo-classic');
    const theme = pack.rounds[0]?.themes[0];
    const finalTheme = pack.final.themes[0];
    if (!theme || !finalTheme) throw new Error('Пак demo-classic неожиданно пуст');

    saveGame({
      id: 'game-test',
      title: 'Тестовая игра',
      createdAt: 1,
      updatedAt: 1,
      recipe: {
        rounds: [[{ packId: pack.id, themeId: theme.id }]],
        final: [{ packId: pack.id, themeId: finalTheme.id }],
      },
      modifiers: { perRound: 0, kinds: [] },
    });

    const host = await connect();
    try {
      const created = await emit<'room:create', { code: string; hostToken: string }>(
        host,
        'room:create',
        { gameId: 'game-test' },
      );
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error('комната не создалась');

      const room = rooms.get(created.data.code);
      expect(room?.state.pack.rounds).toHaveLength(1);
      expect(room?.state.board[0]?.title).toBe(theme.title);
    } finally {
      host.disconnect();
    }
  });

  it('отказывает по несуществующей игре', async () => {
    const host = await connect();
    try {
      const created = await emit(host, 'room:create', { gameId: 'game-нет' });
      expect(created.ok).toBe(false);
    } finally {
      host.disconnect();
    }
  });

  it('отказывает по игре с потерянной темой', async () => {
    const saveGame = world.library.saveGame.bind(world.library);

    saveGame({
      id: 'game-broken-ref',
      title: 'Игра с потерянной темой',
      createdAt: 1,
      updatedAt: 1,
      recipe: {
        rounds: [[{ packId: 'demo-classic', themeId: 'нет-такой-темы' }]],
        final: [{ packId: 'demo-classic', themeId: 'нет-такой-темы' }],
      },
      modifiers: { perRound: 0, kinds: [] },
    });

    const host = await connect();
    try {
      const created = await emit(host, 'room:create', { gameId: 'game-broken-ref' });
      expect(created.ok).toBe(false);
      if (!created.ok) {
        expect(created.error).toBe('В игре потерялись темы: откройте её и почините состав');
      }
    } finally {
      host.disconnect();
    }
  });

  it('раскладывает модификаторы из плана игры', async () => {
    const saveGame = world.library.saveGame.bind(world.library);
    const getPack = world.library.getPack;
    const pack = getPack('demo-classic');
    if (!pack) throw new Error('Для теста нужен пак demo-classic');
    const theme = pack.rounds[0]?.themes[0];
    const finalTheme = pack.final.themes[0];
    if (!theme || !finalTheme) throw new Error('Пак demo-classic неожиданно пуст');

    saveGame({
      id: 'game-mods',
      title: 'С модификаторами',
      createdAt: 1,
      updatedAt: 1,
      recipe: {
        rounds: [[{ packId: pack.id, themeId: theme.id }]],
        final: [{ packId: pack.id, themeId: finalTheme.id }],
      },
      modifiers: { perRound: 2, kinds: ['jackpot', 'nothing'] },
    });

    const host = await connect();
    try {
      const created = await emit<'room:create', { code: string; hostToken: string }>(
        host,
        'room:create',
        { gameId: 'game-mods' },
      );
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error('комната не создалась');
      const room = rooms.get(created.data.code);
      expect(Object.keys(room?.state.modifierCells ?? {})).toHaveLength(2);
      expect(room?.state.modifierPlan).toEqual({ perRound: 2, kinds: ['jackpot', 'nothing'] });
    } finally {
      host.disconnect();
    }
  });

  it('без плана модификаторов клетки не появляются', async () => {
    const host = await connect();
    try {
      const created = await emit<'room:create', { code: string; hostToken: string }>(
        host,
        'room:create',
        { packId: 'demo-classic' },
      );
      if (!created.ok) throw new Error('комната не создалась');
      const room = rooms.get(created.data.code);
      expect(room?.state.modifierCells).toEqual({});
    } finally {
      host.disconnect();
    }
  });

  it('пересборка состава в лобби пересчитывает модификаторы под новый пак, а не теряет их', async () => {
    const saveGame = world.library.saveGame.bind(world.library);

    saveGame({
      id: 'game-mods-rebuild',
      title: 'С модификаторами для пересборки',
      createdAt: 1,
      updatedAt: 1,
      recipe: recipeOf([['r1-kino']], ['f-geo']),
      modifiers: { perRound: 2, kinds: ['jackpot', 'nothing'] },
    });

    const host = await connect();
    try {
      const created = await emit<'room:create', { code: string; hostToken: string }>(
        host,
        'room:create',
        { gameId: 'game-mods-rebuild' },
      );
      if (!created.ok) throw new Error('комната не создалась');
      const before = rooms.get(created.data.code);
      expect(Object.keys(before?.state.modifierCells ?? {})).toHaveLength(2);

      // Старая карта клеток ключена по вопросам темы «Кино» — новая доска должна
      // получить свежую раскладку под свои идентификаторы вопросов, а не
      // унаследовать карту, ссылающуюся в никуда.
      const changed = await emit(host, 'host:setRecipe', {
        recipe: recipeOf([['r1-space', 'r1-food']], ['f-sport']),
      });
      expect(changed.ok).toBe(true);

      const after = rooms.get(created.data.code);
      expect(Object.keys(after?.state.modifierCells ?? {})).toHaveLength(2);
      const boardQuestionIds = new Set(
        after?.state.board.flatMap((theme) => theme.cells.map((cell) => cell.questionId)) ?? [],
      );
      for (const questionId of Object.keys(after?.state.modifierCells ?? {})) {
        expect(boardQuestionIds.has(questionId)).toBe(true);
      }
    } finally {
      host.disconnect();
    }
  });
});

describe('пауза на чтение', () => {
  /** Доводит комнату до момента перед выбором вопроса. */
  async function readyToPick(settings: Partial<import('@svoyak/shared').RoomSettings>) {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic', settings: { announceMs: 0, ...settings } },
    );
    if (!created.ok) throw new Error('комната не создалась');
    const player = await connect();
    await emit(player, 'room:join', { code: created.data.code, name: 'Алма' });
    await emit(host, 'host:startGame');
    await emit(host, 'host:continue'); // мимо заставки — сразу к табло
    return { host, player };
  }

  const pickFirst = (host: Client) =>
    emit(host, 'host:pickQuestion', { themeId: 'r1-kino', questionId: 'r1-kino-q1' });

  it('кнопка закрыта во время паузы и открывается сама после неё', async () => {
    const { host, player } = await readyToPick({ autoOpenBuzzer: true, readingMs: 400 });

    // Подписываемся до выбора: первая проекция с вопросом придёт сразу за ним.
    const duringPause = viewWhere<PlayerView>(player, (view) => view.question !== null);
    const afterPause = viewWhere<PlayerView>(
      player,
      (view) => view.prompt.kind === 'buzz' && view.prompt.open,
    );
    await pickFirst(host);

    expect((await duringPause).prompt).toMatchObject({ kind: 'buzz', open: false });
    expect((await afterPause).phase).toBe('buzzer_open');

    host.disconnect();
    player.disconnect();
  }, 10_000);

  it('с выключенным автостартом кнопка сама не открывается', async () => {
    const { host, player } = await readyToPick({ autoOpenBuzzer: false });

    const duringPause = viewWhere<PlayerView>(player, (view) => view.question !== null);
    const opened = Promise.race([
      viewWhere<PlayerView>(player, (view) => view.prompt.kind === 'buzz' && view.prompt.open).then(
        () => 'открылась',
      ),
      new Promise((resolve) => setTimeout(() => resolve('осталась закрытой'), 1200)),
    ]);
    await pickFirst(host);

    expect((await duringPause).prompt).toMatchObject({ kind: 'buzz', open: false });
    expect(await opened).toBe('осталась закрытой');

    host.disconnect();
    player.disconnect();
  }, 10_000);
});

describe('пауза во время вопроса', () => {
  it('кнопка гаснет, таймер ждёт даже после вердикта на паузе, а потом всё идёт дальше', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(host, 'room:create', {
      packId: 'demo-classic',
      settings: { announceMs: 0, readingMs: 0, buzzReopenMinMs: 300, buzzOpenMs: 300 },
    });
    if (!created.ok) throw new Error('комната не создалась');
    const code = created.data.code;
    const [first, second] = [await connect(), await connect()];
    await emit(first, 'room:join', { code, name: 'Алма' });
    await emit(second, 'room:join', { code, name: 'Боря' });
    await emit(host, 'host:startGame');
    await emit(host, 'host:continue');
    await emit(host, 'host:pickQuestion', { themeId: 'r1-kino', questionId: 'r1-kino-q1' });
    const answering = viewWhere<PlayerView>(first, (view) => view.phase === 'answering');
    await emit(first, 'player:buzz', { reactionMs: 50 });
    await answering;

    await emit(host, 'host:pause', { paused: true });
    const reopened = viewWhere<PlayerView>(second, (view) => view.phase === 'buzzer_open');
    await emit(host, 'host:judge', { verdict: 'wrong' });
    expect((await reopened).prompt).toMatchObject({ kind: 'buzz', open: false });

    // Дольше бюджета на нажатие: без заморозки вопрос успел бы сгореть.
    await new Promise((resolve) => setTimeout(resolve, 500));
    await emit(second, 'player:buzz', { reactionMs: 50 });
    expect(world.room(code)?.phase).toBe('buzzer_open');
    expect(world.room(code)?.buzz.candidates).toEqual([]);

    const lit = viewWhere<PlayerView>(second, (view) => view.prompt.kind === 'buzz' && view.prompt.open);
    await emit(host, 'host:pause', { paused: false });
    await lit;
    const mine = viewWhere<PlayerView>(second, (view) => view.phase === 'answering');
    await emit(second, 'player:buzz', { reactionMs: 50 });
    expect((await mine).players.find((player) => player.isAnswering)?.name).toBe('Боря');

    for (const client of [host, first, second]) client.disconnect();
  }, 10_000);
});

describe('честная кнопка при разном интернете', () => {
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Замер связи: сервер отвечает на пинг, телефон возвращает метку через `delayMs`. */
  async function measure(socket: Client, delayMs: number): Promise<void> {
    for (let i = 0; i < 2; i++) {
      const pong = (await socket.ask('clock:ping', { t0: 1 })) as unknown as { probe: string };
      await pause(delayMs);
      socket.emit('clock:probe', { probe: pong.probe });
    }
  }

  it('отвечает тот, кто нажал быстрее на своём экране, а не тот, у кого интернет быстрее', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(host, 'room:create', {
      packId: 'demo-classic',
      settings: { announceMs: 0 },
    });
    if (!created.ok) throw new Error('комната не создалась');
    const { code } = created.data;
    const near = await connect();
    const far = await connect();
    const nearJoined = await emit<'room:join', { playerId: string }>(near, 'room:join', { code, name: 'Рядом' });
    const farJoined = await emit<'room:join', { playerId: string }>(far, 'room:join', { code, name: 'Далеко' });
    if (!nearJoined.ok || !farJoined.ok) throw new Error('игроки не вошли');

    await measure(near, 0);
    await measure(far, 200);

    await emit(host, 'host:startGame');
    await emit(host, 'host:continue');
    await emit(host, 'host:pickQuestion', { themeId: 'r1-kino', questionId: 'r1-kino-q1' });
    await emit(host, 'host:openBuzzer');

    // «Рядом» нажал через 80 мс, и его нажатие дошло сразу.
    await pause(80);
    await emit(near, 'player:buzz', { reactionMs: 80 });
    // «Далеко» нажал через 30 мс, но из-за медленной связи сервер узнал об этом позже.
    await pause(70);
    await emit(far, 'player:buzz', { reactionMs: 30 });

    await pause(700);
    expect(world.room(code)?.buzz.answeringPlayerId).toBe(farJoined.data.playerId);
    host.disconnect();
    near.disconnect();
    far.disconnect();
  }, 10_000);

  it('приписать себе мгновенное нажатие при быстрой связи не выйдет', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(host, 'room:create', {
      packId: 'demo-classic',
      settings: { announceMs: 0 },
    });
    if (!created.ok) throw new Error('комната не создалась');
    const { code } = created.data;
    const cheater = await connect();
    const honest = await connect();
    const cheaterJoined = await emit<'room:join', { playerId: string }>(cheater, 'room:join', { code, name: 'Хитрый' });
    const honestJoined = await emit<'room:join', { playerId: string }>(honest, 'room:join', { code, name: 'Честный' });
    if (!cheaterJoined.ok || !honestJoined.ok) throw new Error('игроки не вошли');

    await measure(cheater, 0);
    await measure(honest, 0);

    await emit(host, 'host:startGame');
    await emit(host, 'host:continue');
    await emit(host, 'host:pickQuestion', { themeId: 'r1-kino', questionId: 'r1-kino-q1' });
    await emit(host, 'host:openBuzzer');

    await pause(60);
    await emit(honest, 'player:buzz', { reactionMs: 60 });
    // Связь у «Хитрого» быстрая, а нажатие пришло через 200 мс с подписью «0 мс».
    await pause(140);
    await emit(cheater, 'player:buzz', { reactionMs: 0 });

    await pause(700);
    expect(world.room(code)?.buzz.answeringPlayerId).toBe(honestJoined.data.playerId);
    host.disconnect();
    cheater.disconnect();
    honest.disconnect();
  }, 10_000);
});

describe('фальстарт глазами игрока', () => {
  it('одно раннее нажатие даёт ровно одну блокировку, а не две подряд', async () => {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic', settings: { announceMs: 0, autoOpenBuzzer: true, readingMs: 700 } },
    );
    if (!created.ok) throw new Error('комната не создалась');
    const player = await connect();
    await emit(player, 'room:join', { code: created.data.code, name: 'Алма' });
    await emit(host, 'host:startGame');
    await emit(host, 'host:continue'); // мимо заставки — сразу к табло

    // Собираем всё, что видит экран игрока за время вопроса.
    const locks: Array<number | null> = [];
    player.on('state:sync', (view) => {
      const prompt = (view as PlayerView).prompt;
      if (prompt.kind === 'buzz') locks.push(prompt.lockedUntil);
    });

    await emit(host, 'host:pickQuestion', { themeId: 'r1-kino', questionId: 'r1-kino-q1' });
    // Жмём под самое открытие — случай, в котором наказание задваивалось.
    await new Promise((resolve) => setTimeout(resolve, 450));
    await emit(player, 'player:buzz', { reactionMs: 0 });
    // Ждём открытия кнопки и ещё немного проекций после него.
    await new Promise((resolve) => setTimeout(resolve, 700));

    const distinct = [...new Set(locks.filter((lock): lock is number => lock !== null))];
    expect(distinct).toHaveLength(1);

    host.disconnect();
    player.disconnect();
  }, 10_000);
});

describe('кривые запросы не роняют сервер', () => {
  /** Сырая отправка мимо типов: так шлёт сломанный или чужой клиент. */
  const raw = (socket: Client): ((event: string, ...args: unknown[]) => void) =>
    socket.emit.bind(socket) as unknown as (event: string, ...args: unknown[]) => void;

  /** Сервер жив, если отвечает на пинг часов. */
  const alive = (socket: Client): Promise<boolean> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 1000);
      socket.emit('clock:ping', { t0: 1 }, () => {
        clearTimeout(timer);
        resolve(true);
      });
    });

  async function roomWithHost(): Promise<{ host: Client; code: string }> {
    const host = await connect();
    const created = await emit<'room:create', { code: string; hostToken: string }>(
      host,
      'room:create',
      { packId: 'demo-classic' },
    );
    if (!created.ok) throw new Error('комната не создана');
    return { host, code: created.data.code };
  }

  it('имя не строкой — отказ, а не падение', async () => {
    const { host, code } = await roomWithHost();
    const player = await connect();
    const result = await new Promise<Result<unknown>>((resolve) =>
      raw(player)('room:join', { code, name: 42 }, resolve),
    );
    expect(result.ok).toBe(false);
    expect(await alive(host)).toBe(true);
    host.disconnect();
    player.disconnect();
  });

  it('запрос без колбэка подтверждения не роняет сервер', async () => {
    const { host, code } = await roomWithHost();
    const player = await connect();
    raw(player)('room:join', { code, name: 'Без колбэка' });
    raw(player)('room:leave');
    expect(await alive(host)).toBe(true);
    host.disconnect();
    player.disconnect();
  });

  it('нажатие с меткой не числом отклоняется', async () => {
    const { host, code } = await roomWithHost();
    const player = await connect();
    await emit(player, 'room:join', { code, name: 'Тимур' });
    const result = await new Promise<Result<unknown>>((resolve) =>
      raw(player)('player:buzz', { reactionMs: 'сейчас' }, resolve),
    );
    expect(result.ok).toBe(false);
    expect(await alive(host)).toBe(true);
    host.disconnect();
    player.disconnect();
  });

  it('настройки с чужим ключом или не тем типом не принимаются', async () => {
    const host = await connect();
    const created = await new Promise<Result<unknown>>((resolve) =>
      raw(host)('room:create', { packId: 'demo-classic', settings: { buzzOpenMs: 'долго' } }, resolve),
    );
    expect(created.ok).toBe(false);

    const { host: owner } = await roomWithHost();
    const patched = await new Promise<Result<unknown>>((resolve) =>
      raw(owner)('host:updateSettings', { buzzOpenMs: -5 }, resolve),
    );
    expect(patched.ok).toBe(false);
    const unknownKey = await new Promise<Result<unknown>>((resolve) =>
      raw(owner)('host:updateSettings', { hostToken: 'взлом' }, resolve),
    );
    expect(unknownKey.ok).toBe(false);
    host.disconnect();
    owner.disconnect();
  });

  it('вместо объекта — null, и сервер всё равно жив', async () => {
    const { host } = await roomWithHost();
    const stranger = await connect();
    const result = await new Promise<Result<unknown>>((resolve) =>
      raw(stranger)('room:join', null, resolve),
    );
    expect(result.ok).toBe(false);
    expect(await alive(host)).toBe(true);
    host.disconnect();
    stranger.disconnect();
  });
});
