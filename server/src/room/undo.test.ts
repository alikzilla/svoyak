import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from '@svoyak/shared';
import { demoClassicPack } from '../packs/demo/classic.js';
import { createRoomState } from '../engine/createRoom.js';
import { RoomRuntime } from './RoomRuntime.js';
import { planUndoWrites, UNDO_DEPTH } from './undo.js';

function runtime(): RoomRuntime {
  const state = createRoomState({
    code: '1234',
    pack: demoClassicPack,
    settings: DEFAULT_SETTINGS,
    hostToken: 'host-token',
    now: 1000,
  });
  const room = new RoomRuntime(state, { persist: () => {}, joinUrlFor: () => 'url' });
  room.dispatch({ type: 'PLAYER_JOIN', playerId: 'p1', name: 'Вася', sessionToken: 't1', at: 2000 });
  return room;
}

describe('undo', () => {
  it('возвращает счёт к значению до правки', () => {
    const room = runtime();
    room.dispatch({ type: 'SET_SCORE', playerId: 'p1', score: 500 });
    expect(room.state.players[0]!.score).toBe(500);

    expect(room.undo()).toBe(true);
    expect(room.state.players[0]!.score).toBe(0);
  });

  it('возвращает кикнутого игрока', () => {
    const room = runtime();
    room.dispatch({ type: 'PLAYER_KICK', playerId: 'p1' });
    expect(room.state.players).toHaveLength(0);

    room.undo();
    expect(room.state.players).toHaveLength(1);
    expect(room.state.players[0]!.name).toBe('Вася');
  });

  it('на пустом стеке возвращает false и не меняет состояние', () => {
    const room = runtime();
    const before = JSON.stringify(room.state);
    expect(room.undo()).toBe(false);
    expect(JSON.stringify(room.state)).toBe(before);
  });

  it('вход игрока не попадает в стек отмены', () => {
    const room = runtime();
    expect(room.canUndo).toBe(false);
  });

  it('глубина стека ограничена пятьюдесятью снимками', () => {
    const room = runtime();
    for (let i = 1; i <= 60; i += 1) {
      room.dispatch({ type: 'SET_SCORE', playerId: 'p1', score: i * 10 });
    }
    let undone = 0;
    while (room.undo()) undone += 1;
    expect(undone).toBe(50);
  });

  it('отменённое действие сохраняется на диск', () => {
    const saves: number[] = [];
    const state = createRoomState({
      code: '1234',
      pack: demoClassicPack,
      settings: DEFAULT_SETTINGS,
      hostToken: 'host-token',
      now: 1000,
    });
    const room = new RoomRuntime(state, {
      persist: (next) => saves.push(next.players.length),
      joinUrlFor: () => 'url',
    });
    room.dispatch({ type: 'PLAYER_JOIN', playerId: 'p1', name: 'Вася', sessionToken: 't1', at: 2000 });
    room.dispatch({ type: 'PLAYER_KICK', playerId: 'p1' });
    room.undo();
    expect(saves.at(-1)).toBe(1);
  });
});

describe('снимок состояния', () => {
  it('не копирует пак, но копирует изменяемую часть', () => {
    const room = runtime();
    room.dispatch({ type: 'SET_SCORE', playerId: 'p1', score: 100 });
    const snapshot = room.snapshotForTest();
    room.dispatch({ type: 'SET_SCORE', playerId: 'p1', score: 200 });

    expect(snapshot.players[0]!.score).toBe(100);
    expect(snapshot.pack).toBe(room.state.pack);
  });
});

describe('отмена не трогает состав комнаты', () => {
  it('игрок, вошедший после снимка, не исчезает', () => {
    const room = runtime();
    room.dispatch({ type: 'SET_SCORE', playerId: 'p1', score: 500 });
    room.dispatch({ type: 'PLAYER_JOIN', playerId: 'p2', name: 'Петя', sessionToken: 't2', at: 3000 });

    room.undo();

    expect(room.state.players.map((player) => player.name)).toEqual(['Вася', 'Петя']);
    expect(room.state.players[0]?.score).toBe(0);
  });

  it('связь игроков не откатывается вместе с действием', () => {
    const room = runtime();
    room.dispatch({ type: 'PLAYER_DISCONNECT', playerId: 'p1' });
    room.dispatch({ type: 'SET_SCORE', playerId: 'p1', score: 700 });
    // Игрок вернулся уже после правки счёта.
    room.dispatch({ type: 'PLAYER_JOIN', playerId: 'p1', name: 'Вася', sessionToken: 't1', at: 4000 });

    room.undo();

    expect(room.state.players[0]?.score).toBe(0);
    expect(room.state.players[0]?.connected).toBe(true);
  });

  it('кикнутый игрок возвращается отменой', () => {
    const room = runtime();
    room.dispatch({ type: 'PLAYER_KICK', playerId: 'p1' });
    expect(room.state.players).toHaveLength(0);

    room.undo();
    expect(room.state.players.map((player) => player.name)).toEqual(['Вася']);
  });

  it('возвращает счёт и клетку, съеденную модификатором', () => {
    const firstTheme = demoClassicPack.rounds[0]?.themes[0];
    const firstQuestion = firstTheme?.questions[0];
    if (!firstTheme || !firstQuestion) throw new Error('Пак demo-classic неожиданно пуст');

    const state = createRoomState({
      code: '1234',
      pack: demoClassicPack,
      settings: DEFAULT_SETTINGS,
      hostToken: 'host-token',
      now: 1000,
      modifierCells: { [firstQuestion.id]: 'jackpot' },
    });
    const room = new RoomRuntime(state, { persist: () => {}, joinUrlFor: () => 'url' });
    room.dispatch({ type: 'PLAYER_JOIN', playerId: 'p1', name: 'Вася', sessionToken: 't1', at: 2000 });
    room.dispatch({ type: 'START_GAME', at: 3000 });
    room.dispatch({ type: 'CONTINUE', at: 3100 });
    room.dispatch({
      type: 'PICK_QUESTION',
      themeId: firstTheme.id,
      questionId: firstQuestion.id,
      at: 4000,
    });
    expect(room.state.players[0]!.score).toBe(2000);

    expect(room.undo()).toBe(true);
    expect(room.state.players[0]!.score).toBe(0);
    expect(room.state.phase).toBe('picking');
    const cell = room.state.board
      .find((theme) => theme.id === firstTheme.id)
      ?.cells.find((item) => item.questionId === firstQuestion.id);
    expect(cell?.played).toBe(false);
  });
});

describe('planUndoWrites — что дописать и стереть в хранилище стека отмен', () => {
  const snap = (): object => ({});

  it('новое действие: одна вставка, без удалений', () => {
    const [a, b, c] = [snap(), snap(), snap()];
    const saved = [{ ref: a, seq: 1 }, { ref: b, seq: 2 }];
    expect(planUndoWrites(saved, [a, b, c])).toEqual({ remove: [], add: [c], kept: saved });
  });

  it('стек упёрся в глубину и сдвинулся: стираем один старый снимок, а не весь стек', () => {
    const refs = Array.from({ length: UNDO_DEPTH + 1 }, snap);
    const saved = refs.slice(0, UNDO_DEPTH).map((ref, index) => ({ ref, seq: index + 1 }));
    const plan = planUndoWrites(saved, refs.slice(1));
    expect(plan.remove).toEqual([1]);
    expect(plan.add).toEqual([refs[UNDO_DEPTH]]);
    expect(plan.kept).toHaveLength(UNDO_DEPTH - 1);
  });

  it('отмена: стираем только верхний снимок', () => {
    const [a, b] = [snap(), snap()];
    expect(planUndoWrites([{ ref: a, seq: 1 }, { ref: b, seq: 2 }], [a])).toEqual({
      remove: [2],
      add: [],
      kept: [{ ref: a, seq: 1 }],
    });
  });

  it('стек очищен: стираем всё', () => {
    const [a, b] = [snap(), snap()];
    expect(planUndoWrites([{ ref: a, seq: 1 }, { ref: b, seq: 2 }], []).remove).toEqual([1, 2]);
  });
});
