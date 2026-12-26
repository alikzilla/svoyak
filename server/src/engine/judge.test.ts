import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, type RoomSettings, type RoomState } from '@svoyak/shared';
import { demoClassicPack } from '../packs/demo/classic.js';
import { createRoomState } from './createRoom.js';
import { reduce } from './reducer.js';
import { skipIntro } from './testing.js';

const T0 = 100_000;
const score = (state: RoomState, playerId: string): number =>
  state.players.find((player) => player.id === playerId)?.score ?? 0;

/** Комната, где на вопрос за 300 нажал и отвечает Петя. */
function answering(settings: Partial<RoomSettings> = {}): RoomState {
  let state = createRoomState({
    code: '1234',
    pack: demoClassicPack,
    settings: { ...DEFAULT_SETTINGS, announceMs: 0, ...settings },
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
  state = reduce(state, {
    type: 'PICK_QUESTION',
    themeId: 'r1-kino',
    questionId: 'r1-kino-q3',
    at: T0,
  }).state;
  state = reduce(state, { type: 'OPEN_BUZZER', at: T0 + 3000 }).state;
  state = reduce(state, {
    type: 'BUZZ',
    playerId: 'p2',
    atServerTime: T0 + 3100,
    receivedAt: T0 + 3100,
  }).state;
  return reduce(state, { type: 'BUZZ_WINDOW_CLOSED', at: T0 + 3250 }).state;
}

describe('верный ответ', () => {
  it('добавляет стоимость и передаёт право хода ответившему', () => {
    const state = reduce(answering(), { type: 'JUDGE', verdict: 'correct', at: T0 + 5000 }).state;
    expect(score(state, 'p2')).toBe(300);
    expect(state.controlPlayerId).toBe('p2');
  });

  it('сначала показывает ответ, а не возвращает сразу к выбору', () => {
    const state = reduce(answering(), { type: 'JUDGE', verdict: 'correct', at: T0 + 5000 }).state;
    expect(state.phase).toBe('answer_reveal');
    expect(state.active?.answerRevealed).toBe(true);
  });

  it('счёт и право хода применяются до показа ответа', () => {
    const state = reduce(answering(), { type: 'JUDGE', verdict: 'correct', at: T0 + 5000 }).state;
    expect(state.phase).toBe('answer_reveal');
    expect(score(state, 'p2')).toBe(300);
    expect(state.controlPlayerId).toBe('p2');
  });

  it('играет звук верного ответа', () => {
    const result = reduce(answering(), { type: 'JUDGE', verdict: 'correct', at: T0 + 5000 });
    expect(result.effects).toContainEqual({ type: 'sound', sound: 'correct' });
  });
});

describe('неверный ответ', () => {
  it('снимает стоимость, когда штраф включён', () => {
    const state = reduce(answering(), { type: 'JUDGE', verdict: 'wrong', at: T0 + 5000 }).state;
    expect(score(state, 'p2')).toBe(-300);
  });

  it('при выключенном штрафе счёт не меняется', () => {
    const state = reduce(answering({ penaltyOnWrong: false }), {
      type: 'JUDGE',
      verdict: 'wrong',
      at: T0 + 5000,
    }).state;
    expect(score(state, 'p2')).toBe(0);
  });

  it('при запрете минуса счёт не опускается ниже нуля', () => {
    const state = reduce(answering({ allowNegative: false }), {
      type: 'JUDGE',
      verdict: 'wrong',
      at: T0 + 5000,
    }).state;
    expect(score(state, 'p2')).toBe(0);
  });

  it('не передаёт право хода', () => {
    const state = reduce(answering(), { type: 'JUDGE', verdict: 'wrong', at: T0 + 5000 }).state;
    expect(state.controlPlayerId).toBe('p1');
  });

  it('снова открывает кнопку остальным на остаток времени', () => {
    const result = reduce(answering(), { type: 'JUDGE', verdict: 'wrong', at: T0 + 5000 });
    expect(result.state.phase).toBe('buzzer_open');
    expect(result.state.buzz.answeringPlayerId).toBeNull();

    const remaining = (result.state.buzz.closesAt ?? 0) - (T0 + 5000);
    expect(result.effects).toContainEqual({
      type: 'setTimer',
      kind: 'buzz',
      durationMs: remaining,
      onExpire: { type: 'TIMER_EXPIRED', kind: 'buzz', at: result.state.buzz.closesAt },
    });
  });

  it('ответивший неверно больше не может жать на этот вопрос', () => {
    let state = reduce(answering(), { type: 'JUDGE', verdict: 'wrong', at: T0 + 5000 }).state;
    expect(state.active?.spentPlayerIds).toContain('p2');

    state = reduce(state, {
      type: 'BUZZ',
      playerId: 'p2',
      atServerTime: T0 + 5100,
      receivedAt: T0 + 5100,
    }).state;
    expect(state.buzz.candidates).toHaveLength(0);
  });

  it('время устного ответа не съедает бюджет кнопки', () => {
    const state = answering();
    const closesAt = state.buzz.closesAt ?? 0;
    // Нажал почти в конце окна и говорил дольше, чем остаток бюджета.
    const lateVerdict = closesAt + 6000;

    const result = reduce(state, { type: 'JUDGE', verdict: 'wrong', at: lateVerdict });

    expect(result.state.phase).toBe('buzzer_open');
    expect(result.state.buzz.closesAt).toBeGreaterThan(lateVerdict);
  });

  it('остальным достаётся не меньше минимального окна на нажатие', () => {
    const state = answering();
    const closesAt = state.buzz.closesAt ?? 0;
    const lateVerdict = closesAt + 6000;

    const result = reduce(state, { type: 'JUDGE', verdict: 'wrong', at: lateVerdict });
    const reopenedFor = (result.state.buzz.closesAt ?? 0) - lateVerdict;

    expect(reopenedFor).toBeGreaterThanOrEqual(DEFAULT_SETTINGS.buzzReopenMinMs);
  });

  it('вопрос держится, пока хоть кто-то ещё может ответить', () => {
    let state = answering();
    // Петя ответил неверно — остаются Вася и Маша.
    state = reduce(state, { type: 'JUDGE', verdict: 'wrong', at: T0 + 20_000 }).state;
    expect(state.phase).toBe('buzzer_open');

    // Жмёт и ошибается Вася.
    state = reduce(state, {
      type: 'BUZZ',
      playerId: 'p1',
      atServerTime: T0 + 20_100,
      receivedAt: T0 + 20_100,
    }).state;
    state = reduce(state, { type: 'BUZZ_WINDOW_CLOSED', at: T0 + 20_250 }).state;
    state = reduce(state, { type: 'JUDGE', verdict: 'wrong', at: T0 + 25_000 }).state;
    expect(state.phase).toBe('buzzer_open');

    // Последней ошибается Маша — теперь отвечать некому.
    state = reduce(state, {
      type: 'BUZZ',
      playerId: 'p3',
      atServerTime: T0 + 25_100,
      receivedAt: T0 + 25_100,
    }).state;
    state = reduce(state, { type: 'BUZZ_WINDOW_CLOSED', at: T0 + 25_250 }).state;
    state = reduce(state, { type: 'JUDGE', verdict: 'wrong', at: T0 + 30_000 }).state;

    expect(state.phase).toBe('answer_reveal');
    expect(state.active?.answerRevealed).toBe(true);
  });

  it('каждый ошибившийся теряет ровно стоимость вопроса', () => {
    let state = answering();
    state = reduce(state, { type: 'JUDGE', verdict: 'wrong', at: T0 + 20_000 }).state;
    state = reduce(state, {
      type: 'BUZZ',
      playerId: 'p1',
      atServerTime: T0 + 20_100,
      receivedAt: T0 + 20_100,
    }).state;
    state = reduce(state, { type: 'BUZZ_WINDOW_CLOSED', at: T0 + 20_250 }).state;
    state = reduce(state, { type: 'JUDGE', verdict: 'wrong', at: T0 + 25_000 }).state;

    expect(score(state, 'p2')).toBe(-300);
    expect(score(state, 'p1')).toBe(-300);
  });

  it('когда отвечать больше некому, раскрывается ответ', () => {
    let state = answering();
    state = { ...state, active: state.active ? { ...state.active, spentPlayerIds: ['p1', 'p3'] } : null };
    const result = reduce(state, { type: 'JUDGE', verdict: 'wrong', at: T0 + 5000 });
    expect(result.state.phase).toBe('answer_reveal');
    expect(result.state.active?.answerRevealed).toBe(true);
  });


});

describe('ручные действия ведущего', () => {
  it('снятый вопрос не меняет счёт и раскрывает ответ', () => {
    const state = reduce(answering(), { type: 'SKIP_QUESTION', at: T0 + 5000 }).state;
    expect(score(state, 'p2')).toBe(0);
    expect(state.phase).toBe('answer_reveal');
    expect(state.active?.answerRevealed).toBe(true);
  });

  it('раскрытие ответа доступно ведущему в любой момент вопроса', () => {
    const state = reduce(answering(), { type: 'REVEAL_ANSWER', at: T0 + 5000 }).state;
    expect(state.active?.answerRevealed).toBe(true);
  });

  it('«дать ещё время» продлевает окно на нажатие', () => {
    const state = reduce(answering(), { type: 'JUDGE', verdict: 'wrong', at: T0 + 5000 }).state;
    expect(state.phase).toBe('buzzer_open');

    const result = reduce(state, { type: 'EXTEND_TIME', at: T0 + 6000 });
    expect(result.effects).toContainEqual({
      type: 'setTimer',
      kind: 'buzz',
      durationMs: 5000,
      onExpire: { type: 'TIMER_EXPIRED', kind: 'buzz', at: T0 + 11_000 },
    });
  });

  it('во время устного ответа таймера нет — ведущий не ограничен', () => {
    const result = reduce(answering(), { type: 'EXTEND_TIME', at: T0 + 5000 });
    expect(result.error).toBeDefined();
  });
});

describe('сцена с ответом', () => {
  it('заводит таймер на показ ответа', () => {
    const result = reduce(answering(), { type: 'JUDGE', verdict: 'correct', at: T0 + 5000 });
    expect(result.effects).toContainEqual({
      type: 'setTimer',
      kind: 'reveal',
      durationMs: DEFAULT_SETTINGS.answerRevealMs,
      onExpire: {
        type: 'TIMER_EXPIRED',
        kind: 'reveal',
        at: T0 + 5000 + DEFAULT_SETTINGS.answerRevealMs,
      },
    });
  });

  it('по истечении таймера возвращает к выбору вопроса', () => {
    const state = reduce(answering(), { type: 'JUDGE', verdict: 'correct', at: T0 + 5000 }).state;
    expect(state.phase).toBe('answer_reveal');
    const after = reduce(state, {
      type: 'TIMER_EXPIRED',
      kind: 'reveal',
      at: T0 + 5000 + DEFAULT_SETTINGS.answerRevealMs,
    }).state;

    expect(after.phase).toBe('picking');
    expect(after.active).toBeNull();
  });

  it('при нулевой настройке таймера нет — сцену закрывает ведущий', () => {
    const result = reduce(answering({ answerRevealMs: 0 }), {
      type: 'JUDGE',
      verdict: 'correct',
      at: T0 + 5000,
    });

    expect(result.state.phase).toBe('answer_reveal');
    expect(result.effects).toContainEqual({ type: 'clearTimer' });
    expect(result.effects.some((effect) => effect.type === 'setTimer')).toBe(false);
  });

  it('ведущий закрывает сцену раньше таймера', () => {
    const state = reduce(answering(), { type: 'JUDGE', verdict: 'correct', at: T0 + 5000 }).state;
    expect(state.phase).toBe('answer_reveal');
    const after = reduce(state, { type: 'CONTINUE', at: T0 + 6000 }).state;

    expect(after.phase).toBe('picking');
    expect(after.active).toBeNull();
  });

  it('снятый вопрос тоже держит сцену под таймером', () => {
    const result = reduce(answering(), { type: 'SKIP_QUESTION', at: T0 + 5000 });
    expect(result.effects).toContainEqual({
      type: 'setTimer',
      kind: 'reveal',
      durationMs: DEFAULT_SETTINGS.answerRevealMs,
      onExpire: {
        type: 'TIMER_EXPIRED',
        kind: 'reveal',
        at: T0 + 5000 + DEFAULT_SETTINGS.answerRevealMs,
      },
    });
  });
});

describe('второй вердикт подряд', () => {
  /** Вопрос играет один Петя, как у кота в мешке и на аукционе. */
  function solo(phase: 'cat_answer' | 'auction_answer'): RoomState {
    const state = answering();
    return {
      ...state,
      phase,
      active: { ...state.active!, soloPlayerId: 'p2' },
      buzz: { ...state.buzz, answeringPlayerId: null },
    };
  }

  for (const phase of ['cat_answer', 'auction_answer'] as const) {
    it(`двойное «Верно» не удваивает очки: ${phase}`, () => {
      const once = reduce(solo(phase), { type: 'JUDGE', verdict: 'correct', at: T0 + 5000 }).state;
      const twice = reduce(once, { type: 'JUDGE', verdict: 'correct', at: T0 + 5100 });
      expect(score(once, 'p2')).toBe(300);
      expect(twice.error).toBeDefined();
      expect(score(twice.state, 'p2')).toBe(300);
    });

    it(`двойное «Неверно» не удваивает штраф: ${phase}`, () => {
      const once = reduce(solo(phase), { type: 'JUDGE', verdict: 'wrong', at: T0 + 5000 }).state;
      const twice = reduce(once, { type: 'JUDGE', verdict: 'wrong', at: T0 + 5100 });
      expect(score(once, 'p2')).toBe(-300);
      expect(score(twice.state, 'p2')).toBe(-300);
    });
  }
});
