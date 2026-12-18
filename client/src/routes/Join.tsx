import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import type { JoinRoomResult } from '@svoyak/shared';
import { ask } from '../net/socket.js';
import { saveSession } from '../net/session.js';
import { Avatar, colorForIndex } from '../design/Avatar.js';
import { DoodleButton } from '../design/DoodleButton.js';
import { DoodleField } from '../design/Doodles.js';
import { RoughFrame } from '../design/rough.js';
import { useNearbyRooms } from '../net/nearby.js';
import { NearbyRooms } from '../ui/NearbyRooms.js';

export default function Join() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const codeFromLink = (params.get('code') ?? '').replace(/\D/g, '').slice(0, 6);

  const [code, setCode] = useState(codeFromLink);
  const [name, setName] = useState('');
  const [editingCode, setEditingCode] = useState(codeFromLink.length < 4);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  // Пока гость вводит код, рядом может найтись комната из той же Wi-Fi — тогда код не нужен.
  const nearby = useNearbyRooms(editingCode);

  // Код пришёл из QR — гостю остаётся только имя, открываем клавиатуру сразу.
  useEffect(() => {
    if (!editingCode) nameField.current?.focus();
  }, [editingCode]);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await ask<JoinRoomResult>('room:join', { code: code.trim(), name: name.trim() });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    saveSession({
      role: 'player',
      code: code.trim(),
      token: result.data.sessionToken,
      playerId: result.data.playerId,
      name: name.trim(),
    });
    void navigate('/play');
  };

  const ready = code.trim().length >= 4 && name.trim().length > 0;
  // Персонаж собирается из имени — показываем его сразу, ещё до входа.
  const preview = name.trim() === '' ? 'кто-то' : name.trim();

  return (
    <div className="screen-lock relative isolate flex flex-col overflow-y-auto overscroll-contain p-5 select-none">
      <DoodleField density="light" night />

      <form
        className="relative my-auto grid w-full max-w-sm min-w-0 gap-4 self-center"
        onSubmit={(event) => void submit(event)}
      >
        <div className="grid justify-items-center gap-2">
          {/* Лицо меняется прямо во время набора имени — персонаж собирается из него.
              На низком экране (горизонтальная ориентация, клавиатура) прячем: важнее кнопка. */}
          <div className="hidden [@media(min-height:560px)]:block">
            <Avatar seed={preview} color={colorForIndex(preview.length)} size={116} />
          </div>
          <h1
            className="font-pop text-3xl font-black [@media(min-height:560px)]:text-4xl"
            style={{ WebkitTextStroke: '3px #1a1a1a', paintOrder: 'stroke fill', color: '#fff6e9' }}
          >
            Свояк
          </h1>
        </div>

        {editingCode && nearby && nearby.length > 0 && (
          <section className="grid gap-2">
            <p className="font-body text-center text-sm font-bold">рядом с вами — нажмите, чтобы войти</p>
            <NearbyRooms
              rooms={nearby}
              onPick={(room) => {
                setCode(room.code);
                setEditingCode(false);
                setError(null);
              }}
            />
            <p className="font-body text-center text-sm font-bold opacity-80">или введите код</p>
          </section>
        )}

        {editingCode ? (
          <label className="font-body grid gap-1.5 text-sm font-bold">
            код комнаты
            <input
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              enterKeyHint="next"
              onKeyDown={(event) => {
                // «Далее» на клавиатуре ведёт к имени, а не отправляет полупустую форму.
                if (event.key === 'Enter' && name.trim() === '') {
                  event.preventDefault();
                  nameField.current?.focus();
                }
              }}
              autoComplete="off"
              autoFocus={code.length === 0}
              placeholder="123456"
              className="ink-border font-pop bg-card text-ink w-full min-w-0 rounded-2xl px-4 py-4 text-center text-4xl font-black tabular-nums"
              style={{ boxShadow: '5px 5px 0 #1a1a1a' }}
            />
          </label>
        ) : (
          <RoughFrame
            fill="var(--color-card)"
            seed={4}
            contentClassName="text-ink flex items-center justify-between gap-3 px-4 py-2"
          >
            <span className="font-body text-sm font-bold opacity-70">комната</span>
            <span className="font-pop text-2xl font-black tabular-nums">{code}</span>
            <button
              type="button"
              onClick={() => setEditingCode(true)}
              className="font-body text-sm font-bold underline underline-offset-4 opacity-70"
            >
              другая
            </button>
          </RoughFrame>
        )}

        <label className="font-body grid gap-1.5 text-sm font-bold">
          как вас звать
          <input
            ref={nameField}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={20}
            autoComplete="nickname"
            autoCapitalize="words"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder="Вася"
            className="ink-border font-pop bg-card text-ink w-full min-w-0 rounded-2xl px-4 py-4 text-center text-2xl font-black"
            style={{ boxShadow: '5px 5px 0 #1a1a1a' }}
          />
        </label>

        <AnimatePresence>
          {error && (
            <motion.p
              initial={{ x: -8, opacity: 0 }}
              animate={{ x: [8, -6, 4, 0], opacity: 1 }}
              exit={{ opacity: 0 }}
              role="alert"
              className="ink-border bg-no font-body rounded-2xl px-3 py-2 text-center font-bold text-white"
            >
              {error}
            </motion.p>
          )}
        </AnimatePresence>

        <DoodleButton
          tone="p5"
          size="lg"
          tilt={-1}
          idle={ready && !busy}
          disabled={!ready || busy}
          className="w-full"
          type="submit"
        >
          {busy ? 'заходим…' : 'Играть'}
        </DoodleButton>
        <p className="font-body text-center text-xs font-bold opacity-75">
          Входя в игру, вы принимаете{' '}
          <Link to="/terms" className="underline underline-offset-2">
            соглашение
          </Link>{' '}
          и{' '}
          <Link to="/privacy" className="underline underline-offset-2">
            политику конфиденциальности
          </Link>
          .
        </p>
      </form>
    </div>
  );
}
