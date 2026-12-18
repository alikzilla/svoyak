import { motion } from 'framer-motion';
import type { NearbyRoom } from '@svoyak/shared';
import { Avatar, colorForIndex } from '../design/Avatar.js';
import { plural } from '../history/plural.js';

/**
 * Комнаты, открытые в той же Wi-Fi: гость жмёт на карточку и сразу вводит
 * имя, без кода. Пустой список не рисуем — подсказку решает экран.
 */
export function NearbyRooms({ rooms, onPick }: { rooms: NearbyRoom[]; onPick: (room: NearbyRoom) => void }) {
  if (rooms.length === 0) return null;
  return (
    <ul className="grid gap-3" aria-label="Игры рядом с вами">
      {rooms.map((room, index) => (
        <motion.li
          key={room.code}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 320, damping: 22 }}
        >
          <motion.button
            type="button"
            data-menu-item
            onClick={() => onPick(room)}
            whileHover={{ y: -3, boxShadow: '8px 9px 0 #1a1a1a' }}
            whileTap={{ x: 5, y: 5, boxShadow: '0px 0px 0 #1a1a1a' }}
            style={{ boxShadow: '5px 5px 0 #1a1a1a', rotate: index % 2 ? 0.6 : -0.6 }}
            className="ink-border bg-p4 text-ink flex w-full items-center gap-3 rounded-3xl px-4 py-3 text-left"
          >
            <Avatar seed={room.host} color={colorForIndex(index)} size={44} />
            <span className="grid min-w-0 flex-1">
              <span className="font-pop line-clamp-2 text-base leading-tight font-black sm:text-lg">{room.title}</span>
              <span className="font-body text-sm font-bold opacity-80">
                ведёт {room.host} · {room.players === 0 ? 'пока никого' : plural(room.players, ['игрок', 'игрока', 'игроков'])}
              </span>
            </span>
            <span className="font-hand shrink-0 text-2xl font-bold">
              <span className="hidden sm:inline">войти </span>→
            </span>
          </motion.button>
        </motion.li>
      ))}
    </ul>
  );
}
