import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, type RoomState } from '@svoyak/shared';
import { demoClassicPack } from '../packs/demo/classic.js';
import { createRoomState } from './createRoom.js';
import { reduce } from './reducer.js';
import { adjustBuzzTime, graceWindowMs, JITTER_SLACK_MS } from './buzz.js';
import { skipIntro } from './testing.js';

const T0 = 100_000;

function readingState(): RoomState {
  let state = createRoomState({
    code: '1234',
    pack: demoClassicPack,
    settings: { ...DEFAULT_SETTINGS, announceMs: 0 },
    hostToken: 'h',
    now: 1000,
  });
  for (const [index, name] of ['Вася', 'Петя', 'Маша'].entries()) {
    state = reduce(state, {
      type: 'PLAYER_JOIN',
      playerId: `p${index + 1}`,
      name,
      sessionToken: `t${index + 1}`,
      at: 2000 + index,
    }).state;
  }
  state = skipIntro(reduce(state, { type: 'START_GAME', at: 3000 }).state);
  return reduce(state, {
    type: 'PICK_QUESTION',
    themeId: 'r1-kino',
    questionId: 'r1-kino-q3',
    at: T0,
  }).state;
}

const openState = (): RoomState =>
  reduce(readingState(), { type: 'OPEN_BUZZER', at: T0 + 3000 }).state;

/** Нажатие с уже приведённой к серверному времени меткой. */
const buzz = (state: RoomState, playerId: string, atServerTime: number, receivedAt: number) =>
  reduce(state, { type: 'BUZZ', playerId, atServerTime, receivedAt });

describe('adjustBuzzTime', () => {
  const OPEN = 10_000;

  it('честная реакция становится меткой: открытие плюс время реакции', () => {
    // Пинг 100 мс: кнопка загорелась через 50 мс, нажатие летело 50 мс.
    expect(adjustBuzzTime({ reactionMs: 300, openedAt: OPEN, receivedAt: OPEN + 400, rttMs: 100 })).toBe(
      OPEN + 300,
    );
  });

  it('медленный интернет не мешает: одинаковая реакция — одинаковая метка', () => {
    const wifi = adjustBuzzTime({ reactionMs: 250, openedAt: OPEN, receivedAt: OPEN + 260, rttMs: 10 });
    const lte = adjustBuzzTime({ reactionMs: 250, openedAt: OPEN, receivedAt: OPEN + 550, rttMs: 300 });
    expect(wifi).toBe(lte);
  });

  it('реакция не может быть дольше, чем прошло на сервере', () => {
    expect(adjustBuzzTime({ reactionMs: 5000, openedAt: OPEN, receivedAt: OPEN + 400, rttMs: 100 })).toBe(
      OPEN + 400,
    );
  });

  it('жулик с заниженной реакцией выигрывает не больше пинга и запаса', () => {
    // Нажал через 600 мс после открытия, а прислал «реакция 0».
    const receivedAt = OPEN + 600 + 50;
    const result = adjustBuzzTime({ reactionMs: 0, openedAt: OPEN, receivedAt, rttMs: 50 });
    expect(result).toBe(receivedAt - 50 - JITTER_SLACK_MS);
  });

  it('нажатие, когда кнопка на телефоне ещё не горела, — фальстарт', () => {
    expect(adjustBuzzTime({ reactionMs: null, openedAt: OPEN, receivedAt: OPEN + 80, rttMs: 100 })).toBe('early');
  });
});

describe('graceWindowMs', () => {
  it('в одной квартире остаётся минимальным', () => {
    expect(graceWindowMs([5, 8, 12])).toBe(150);
  });

  it('растягивается под самый медленный телефон', () => {
    expect(graceWindowMs([20, 280])).toBe(380);
  });

  it('не бывает бесконечным', () => {
    expect(graceWindowMs([5000])).toBe(600);
  });
});

describe('нажатия с разным интернетом', () => {
  it('быстрая реакция на медленном 4G побеждает медленную реакцию по Wi-Fi', () => {
    const OPEN = T0 + 3000;
    let state = openState();
    // Вася по Wi-Fi (пинг 10): реакция 400 мс, нажатие дошло на 410-й мс.
    const vasya = adjustBuzzTime({ reactionMs: 400, openedAt: OPEN, receivedAt: OPEN + 410, rttMs: 10 });
    // Петя на 4G (пинг 300): реакция 300 мс, но дошло только на 600-й мс.
    const petya = adjustBuzzTime({ reactionMs: 300, openedAt: OPEN, receivedAt: OPEN + 600, rttMs: 300 });
    if (vasya === 'early' || petya === 'early') throw new Error('не фальстарт');

    const grace = graceWindowMs([10, 300]);
    state = reduce(state, { type: 'BUZZ', playerId: 'p1', atServerTime: vasya, receivedAt: OPEN + 410, graceMs: grace })
      .state;
    // Окно сбора открылось на Васе и ещё ждёт Петю.
    expect(state.buzz.graceClosesAt).toBe(vasya + grace);
    state = buzz(state, 'p2', petya, OPEN + 600).state;
    state = reduce(state, { type: 'BUZZ_WINDOW_CLOSED', at: vasya + grace }).state;
    expect(state.buzz.answeringPlayerId).toBe('p2');
  });

  it('нажатие до открытия, дошедшее после, блокирует, а не выигрывает', () => {
    const OPEN = T0 + 3000;
    const result = reduce(openState(), {
      type: 'BUZZ',
      playerId: 'p2',
      atServerTime: OPEN + 40,
      receivedAt: OPEN + 40,
      early: true,
    });
    expect(result.state.buzz.candidates).toHaveLength(0);
    expect(result.state.buzz.lockedUntil['p2']).toBe(OPEN + 40 + DEFAULT_SETTINGS.falseStartLockMs);
  });

  it('после неверного ответа реакция считается от повторного открытия', () => {
    let state = openState();
    state = buzz(state, 'p1', T0 + 3100, T0 + 3100).state;
    state = reduce(state, { type: 'BUZZ_WINDOW_CLOSED', at: T0 + 3250 }).state;
    state = reduce(state, { type: 'JUDGE', verdict: 'wrong', at: T0 + 9000 }).state;
    expect(state.phase).toBe('buzzer_open');
    expect(state.buzz.openedAt).toBe(T0 + 9000);
  });
});

describe('открытие кнопки', () => {
  it('ведущий открывает кнопку и с этого момента идёт общий бюджет времени', () => {
    const result = reduce(readingState(), { type: 'OPEN_BUZZER', at: T0 + 3000 });
    expect(result.state.phase).toBe('buzzer_open');
    expect(result.state.buzz.openedAt).toBe(T0 + 3000);
    expect(result.state.buzz.closesAt).toBe(T0 + 3000 + DEFAULT_SETTINGS.buzzOpenMs);
    expect(result.effects).toContainEqual({ type: 'sound', sound: 'buzz_open' });
  });
});

describe('фальстарт', () => {
  it('нажатие до открытия блокирует нажавшего', () => {
    const state = buzz(readingState(), 'p2', T0 + 500, T0 + 500).state;
    expect(state.buzz.lockedUntil['p2']).toBe(T0 + 500 + DEFAULT_SETTINGS.falseStartLockMs);
    expect(state.phase).toBe('reading');
  });

  it('блокирует только нажавшего', () => {
    const state = buzz(readingState(), 'p2', T0 + 500, T0 + 500).state;
    expect(state.buzz.lockedUntil['p3']).toBeUndefined();
  });

  it('заблокированный не попадает в кандидаты, пока идёт блокировка', () => {
    // Фальстарт под самое открытие: блокировка заведомо переживает открытие кнопки.
    let state = buzz(readingState(), 'p2', T0 + 2000, T0 + 2000).state;
    state = reduce(state, { type: 'OPEN_BUZZER', at: T0 + 3000 }).state;
    expect(state.buzz.lockedUntil['p2']).toBe(T0 + 2000 + DEFAULT_SETTINGS.falseStartLockMs);

    state = buzz(state, 'p2', T0 + 3100, T0 + 3100).state;
    expect(state.buzz.candidates).toHaveLength(0);
  });

  it('пока один заблокирован, остальные жмут и выигрывают', () => {
    let state = buzz(readingState(), 'p2', T0 + 2000, T0 + 2000).state;
    state = reduce(state, { type: 'OPEN_BUZZER', at: T0 + 3000 }).state;
    state = buzz(state, 'p2', T0 + 3100, T0 + 3100).state;
    state = buzz(state, 'p3', T0 + 3200, T0 + 3200).state;
    state = reduce(state, { type: 'BUZZ_WINDOW_CLOSED', at: T0 + 3350 }).state;
    expect(state.buzz.answeringPlayerId).toBe('p3');
  });

  it('после истечения блокировки нажатие снова считается', () => {
    let state = buzz(readingState(), 'p2', T0 + 2000, T0 + 2000).state;
    state = reduce(state, { type: 'OPEN_BUZZER', at: T0 + 3000 }).state;
    const afterLock = T0 + 2000 + DEFAULT_SETTINGS.falseStartLockMs + 1;
    state = buzz(state, 'p2', afterLock, afterLock).state;
    expect(state.buzz.candidates.map((candidate) => candidate.playerId)).toEqual(['p2']);
  });
});

describe('окно сбора нажатий', () => {
  it('первое нажатие открывает окно, а не назначает отвечающего сразу', () => {
    const result = buzz(openState(), 'p2', T0 + 3100, T0 + 3100);
    expect(result.state.buzz.answeringPlayerId).toBeNull();
    expect(result.state.buzz.graceClosesAt).toBe(T0 + 3100 + DEFAULT_SETTINGS.buzzGraceMs);
    expect(result.effects).toContainEqual({
      type: 'setTimer',
      kind: 'buzz',
      durationMs: DEFAULT_SETTINGS.buzzGraceMs,
      onExpire: { type: 'BUZZ_WINDOW_CLOSED', at: T0 + 3100 + DEFAULT_SETTINGS.buzzGraceMs },
    });
  });

  it('побеждает минимальная метка, а не первый пришедший пакет', () => {
    let state = openState();
    // Петя нажал позже, но его пакет пришёл первым.
    state = buzz(state, 'p2', T0 + 3120, T0 + 3130).state;
    state = buzz(state, 'p3', T0 + 3100, T0 + 3160).state;
    state = reduce(state, { type: 'BUZZ_WINDOW_CLOSED', at: T0 + 3270 }).state;

    expect(state.buzz.answeringPlayerId).toBe('p3');
    expect(state.phase).toBe('answering');
  });

  it('повторное нажатие того же игрока не создаёт второго кандидата', () => {
    let state = openState();
    state = buzz(state, 'p2', T0 + 3100, T0 + 3100).state;
    state = buzz(state, 'p2', T0 + 3110, T0 + 3110).state;
    expect(state.buzz.candidates).toHaveLength(1);
  });

  it('назначение отвечающего играет звук и снимает таймер: ждём вердикт ведущего', () => {
    let state = openState();
    state = buzz(state, 'p2', T0 + 3100, T0 + 3100).state;
    const result = reduce(state, { type: 'BUZZ_WINDOW_CLOSED', at: T0 + 3250 });

    expect(result.effects).toContainEqual({ type: 'sound', sound: 'buzz_hit' });
    expect(result.effects).toContainEqual({ type: 'clearTimer' });
    expect(result.effects.some((effect) => effect.type === 'setTimer')).toBe(false);
  });

  it('уже отвечавший на этот вопрос нажать не может', () => {
    let state = openState();
    state = {
      ...state,
      active: state.active ? { ...state.active, spentPlayerIds: ['p2'] } : null,
    };
    state = buzz(state, 'p2', T0 + 3100, T0 + 3100).state;
    expect(state.buzz.candidates).toHaveLength(0);
  });

  it('если время кнопки вышло и никто не нажал, ответ раскрывается', () => {
    const result = reduce(openState(), {
      type: 'TIMER_EXPIRED',
      kind: 'buzz',
      at: T0 + 3000 + DEFAULT_SETTINGS.buzzOpenMs,
    });
    expect(result.state.phase).toBe('answer_reveal');
    expect(result.state.active?.answerRevealed).toBe(true);
    expect(result.effects).toContainEqual({ type: 'sound', sound: 'time_up' });
  });

  it('право хода после пустого вопроса остаётся у прежнего игрока', () => {
    const result = reduce(openState(), {
      type: 'TIMER_EXPIRED',
      kind: 'buzz',
      at: T0 + 3000 + DEFAULT_SETTINGS.buzzOpenMs,
    });
    expect(result.state.controlPlayerId).toBe('p1');
  });
});

describe('пауза', () => {
  const pause = (state: RoomState, paused: boolean, at: number): RoomState =>
    reduce(state, { type: 'PAUSE', paused, at }).state;

  it('нажатие на паузе не засчитывается', () => {
    const state = buzz(pause(openState(), true, T0 + 3200), 'p1', T0 + 3300, T0 + 3300).state;
    expect(state.buzz.candidates).toEqual([]);
  });

  it('нажатие на паузе до открытия кнопки — не фальстарт', () => {
    const state = buzz(pause(readingState(), true, T0 + 100), 'p1', T0 + 200, T0 + 200).state;
    expect(state.buzz.lockedUntil).toEqual({});
  });

  it('после паузы кнопка снова работает', () => {
    const resumed = pause(pause(openState(), true, T0 + 3200), false, T0 + 60_000);
    const state = buzz(resumed, 'p1', T0 + 60_300, T0 + 60_300).state;
    expect(state.buzz.candidates.map((candidate) => candidate.playerId)).toEqual(['p1']);
  });

  it('реакция считается от конца паузы, а бюджет времени сдвигается на её длину', () => {
    const open = openState();
    const closesAt = open.buzz.closesAt!;
    // Таймер ведёт RoomRuntime; здесь он такой, каким его оставляет пауза на 200-й мс.
    const paused: RoomState = {
      ...pause(open, true, T0 + 3200),
      timer: { kind: 'buzz', endsAt: closesAt, totalMs: 8000, remainingMs: closesAt - (T0 + 3200) },
    };
    const resumed = pause(paused, false, T0 + 63_200);
    expect(resumed.buzz.openedAt).toBe(T0 + 63_200);
    expect(resumed.buzz.closesAt).toBe(closesAt + 60_000);
  });
});
