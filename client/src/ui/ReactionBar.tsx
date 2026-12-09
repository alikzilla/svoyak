import { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { REACTION_MIN_INTERVAL_MS, REACTIONS, type Reaction } from '@svoyak/shared';
import { ask } from '../net/socket.js';

/** Ряд реакций на телефоне. Кнопка подпрыгивает на каждое нажатие, а на
 *  сервер уходят не чаще, чем он их пропускает: лишние он бы всё равно
 *  выбросил, но каждое сообщение съедает суточный лимит. */
export function ReactionBar() {
  const [last, setLast] = useState<{ emoji: Reaction; at: number } | null>(null);
  const sentAt = useRef(0);

  const react = (emoji: Reaction): void => {
    const now = Date.now();
    setLast({ emoji, at: now });
    if (now - sentAt.current < REACTION_MIN_INTERVAL_MS) return;
    sentAt.current = now;
    void ask('player:react', { emoji });
  };

  return (
    <div className="relative flex shrink-0 justify-center gap-1.5">
      {REACTIONS.map((emoji) => (
        <motion.button
          key={emoji}
          type="button"
          onClick={() => react(emoji)}
          aria-label={`реакция ${emoji}`}
          whileTap={{ scale: 0.9 }}
          className="ink-border bg-card grid size-11 place-items-center rounded-2xl text-2xl"
          style={{ boxShadow: '3px 3px 0 #1a1a1a' }}
        >
          {/* Ключ меняется с каждым нажатием — прыжок проигрывается заново. */}
          <motion.span
            key={last?.emoji === emoji ? last.at : 0}
            initial={last?.emoji === emoji ? { scale: 1.5 } : false}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 500, damping: 12 }}
          >
            {emoji}
          </motion.span>
        </motion.button>
      ))}
    </div>
  );
}
