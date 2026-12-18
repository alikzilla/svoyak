import type { NearbyRoom, Phase } from '@svoyak/shared';

/** Запись о комнате в сети без числа игроков: его спрашиваем у самой комнаты. */
export type NearbyEntry = Omit<NearbyRoom, 'players'>;

export interface RoomSummary {
  phase: Phase;
  players: number;
  createdAt: number;
}

/** Код мог перейти к новой комнате из другой сети: сверяем время создания. */
const SAME_ROOM_MS = 60_000;

/**
 * Что показать гостям сети: комнаты, которые ещё ждут игроков в лобби,
 * свежие сверху. `gone` — записи о закрытых комнатах, их пора забыть.
 */
export function pickNearby(
  entries: NearbyEntry[],
  summaries: (RoomSummary | null)[],
): { rooms: NearbyRoom[]; gone: string[] } {
  const rooms: NearbyRoom[] = [];
  const gone: string[] = [];
  entries.forEach((entry, index) => {
    const summary = summaries[index];
    if (!summary || Math.abs(summary.createdAt - entry.createdAt) > SAME_ROOM_MS) gone.push(entry.code);
    else if (summary.phase === 'lobby') rooms.push({ ...entry, players: summary.players });
  });
  rooms.sort((a, b) => b.createdAt - a.createdAt);
  return { rooms, gone };
}
