import { useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import confetti from 'canvas-confetti';
import type { PlayerPublic, PlayerView } from '@svoyak/shared';
import { usePlayerRoom } from '../net/useRoom.js';
import { useWakeLock } from '../net/wakeLock.js';
import { useClock } from '../net/useClock.js';
import { useBuzzerReaction } from '../net/reaction.js';
import { loadSession } from '../net/session.js';
import { ask } from '../net/socket.js';
import { unlockAudio } from '../net/sounds.js';
import { Avatar, colorForIndex } from '../design/Avatar.js';
import { BigBuzzer, type BuzzerState } from '../design/BigBuzzer.js';
import { DoodleButton } from '../design/DoodleButton.js';
import { DoodleField } from '../design/Doodles.js';
import { RoughFrame } from '../design/rough.js';
import { QuestionMedia } from '../ui/QuestionMedia.js';
import { SoundToggle } from '../ui/SoundToggle.js';
import { CatPick } from '../ui/CatPick.js';
import { SwapPick } from '../ui/SwapPick.js';
import { BidPanel } from '../ui/BidPanel.js';
import { FinalPlayer } from '../ui/FinalPlayer.js';
import { ModifierScene } from '../ui/scenes/ModifierScene.js';
import { ReactionBar } from '../ui/ReactionBar.js';
import { ActivationGate } from '../ui/ActivationGate.js';
import { AdSlot } from '../ads/AdSlot.js';
import { gamePlacement } from '../ads/config.js';

/** Подписи ожидания: пустой экран не должен быть немым. */
const WAIT_HINT: Partial<Record<string, string>> = {
  lobby: 'Ждём остальных',
  game_intro: 'Смотрите на экран',
  round_intro: 'Смотрите на экран',
  picking: 'Выбирают вопрос',
  announce: 'Приготовьтесь — сейчас вопрос',
  reading: 'Слушайте вопрос',
  answering: 'Кто-то отвечает',
  answer_reveal: 'Раскрывают ответ',
  modifier: 'Клетка с сюрпризом',
  cat_transfer: 'Кота кому-то передают',
  cat_answer: 'Отвечает тот, кому достался кот',
  auction_bidding: 'Идут торги',
  auction_answer: 'Отвечает победитель торгов',
  final_theme_removal: 'Убирают темы финала',
  final_bets: 'Все ставят',
  final_answers: 'Все пишут ответы',
  final_reveal: 'Вскрывают ответы',
  round_end: 'Раунд сыгран',
  results: 'Игра окончена',
};

/** Цвет всей сцены под фазу: состояние должно читаться с вытянутой руки. */
function sceneColor(view: PlayerView, myColor: string): string {
  if (view.prompt.kind === 'buzz' && view.prompt.lockedUntil !== null) return '#7a1f2b';
  if (view.prompt.kind === 'buzz' && view.prompt.open) return '#14663a';
  if (view.players.some((player) => player.isAnswering && player.id === view.meId)) return myColor;
  if (view.phase === 'results') return '#2c1c5e';
  return '#4a3aa8';
}

export default function Play() {
  const navigate = useNavigate();
  const { view, connected, closed, toast } = usePlayerRoom();
  // Пока отвечают другие, телефон лежит без дела — экран не должен гаснуть.
  useWakeLock();
  // Часы синхронизируем и на телефоне: по ним сервер мерит пинг до игрока.
  useClock();
  const reaction = useBuzzerReaction(
    view?.prompt.kind === 'buzz' &&
      view.prompt.open &&
      view.prompt.lockedUntil === null &&
      !view.players.some((player) => player.isAnswering),
  );

  useEffect(() => {
    if (!loadSession('player')) void navigate('/join');
  }, [navigate]);

  const myIndex = useMemo(
    () => (view ? view.players.findIndex((player) => player.id === view.meId) : -1),
    [view],
  );
  const myColor = colorForIndex(Math.max(0, myIndex));

  const myScore = view?.myScore ?? 0;
  const previousScore = useRef<number | null>(null);
  useEffect(() => {
    if (!view) return;
    // Первое состояние — не событие: иначе вход в комнату салютовал бы сам себе.
    if (previousScore.current === null) {
      previousScore.current = myScore;
      return;
    }
    if (myScore > previousScore.current) {
      void confetti({
        particleCount: 70,
        spread: 70,
        origin: { y: 0.7 },
        colors: [myColor, '#fff6e9', '#1a1a1a'],
      });
    }
    previousScore.current = myScore;
  }, [myScore, myColor, view]);

  if (closed) {
    return (
      <div className="screen-lock grid place-items-center gap-5 p-6 text-center">
        <p className="font-pop text-2xl font-black">{closed}</p>
        <DoodleButton tone="p1" onClick={() => void navigate('/join')}>
          Войти заново
        </DoodleButton>
      </div>
    );
  }

  if (!view) {
    return (
      <div className="screen-lock grid place-items-center p-6">
        <motion.p
          animate={{ y: [0, -10, 0] }}
          transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
          className="font-pop text-xl font-black"
        >
          {connected ? 'заходим в комнату…' : 'ищем сервер…'}
        </motion.p>
      </div>
    );
  }

  const me = view.players.find((player) => player.id === view.meId);
  const others = view.players.filter((player) => player.id !== view.meId);
  const answering = view.players.find((player) => player.isAnswering);
  const iAnswer = answering?.id === view.meId;

  const buzzerState: BuzzerState =
    view.prompt.kind !== 'buzz'
      ? 'closed'
      : view.prompt.lockedUntil !== null
        ? 'locked'
        : iAnswer
          ? 'mine'
          : answering
            ? 'taken'
            : view.prompt.open
              ? 'open'
              : 'closed';

  const buzz = (): void => {
    unlockAudio();
    void ask('player:buzz', { reactionMs: reaction() });
  };

  return (
    <motion.div
      className="screen-lock relative isolate flex flex-col gap-2 p-3 select-none"
      onPointerDown={unlockAudio}
      animate={{ backgroundColor: sceneColor(view, myColor) }}
      transition={{ duration: 0.45 }}
      style={{ color: '#f6f1ff' }}
    >
      <DoodleField density="light" night />
      <ActivationGate />

      <header className="relative flex shrink-0 items-center gap-3">
        <Avatar seed={me?.name ?? 'игрок'} color={myColor} size={44} mood={iAnswer ? 'answering' : 'idle'} />
        <span className="font-pop min-w-0 flex-1 truncate text-lg font-black">{me?.name}</span>
        <SoundToggle />
        <span
          className="font-pop text-3xl font-black tabular-nums"
          style={{ WebkitTextStroke: '2.5px #1a1a1a', paintOrder: 'stroke fill' }}
        >
          {myScore}
        </span>
      </header>

      {view.question && (
        <RoughFrame
          fill="var(--color-card)"
          seed={11}
          // Картинке нужно место: без неё вопрос занимает четверть экрана, с ней — треть.
          className={`relative shrink-0 overflow-y-auto ${
            view.question.media ? 'max-h-[34dvh]' : 'max-h-[26dvh]'
          }`}
          contentClassName="text-ink px-4 py-3 text-center"
        >
          {view.phase === 'announce' ? (
            // Пока объявляют, тема и цена — главное на экране, а не подпись.
            <>
              <p className="font-pop text-xl leading-tight font-black text-pretty">
                {view.question.themeTitle}
              </p>
              <p className="font-pop text-p1 mt-1 text-4xl font-black tabular-nums">
                {view.question.price}
              </p>
            </>
          ) : (
            <>
              <p className="font-body text-ink/60 text-xs font-bold">
                {view.question.themeTitle} · <span className="tabular-nums">{view.question.price}</span>
              </p>
              <p className="font-body mt-1 text-lg leading-snug font-bold text-pretty">
                {view.question.hidden ? 'вопрос ещё не читали' : view.question.text}
              </p>
            </>
          )}
          {view.question.media && (
            <div className="mt-2">
              <QuestionMedia
                media={view.question.media}
                variant="player"
                alt={view.question.text}
              />
            </div>
          )}
          {view.question.revealedAnswer && (
            <p className="font-pop text-yes-ink mt-2 text-xl font-black">{view.question.revealedAnswer}</p>
          )}
        </RoughFrame>
      )}

      <main className="relative flex min-h-[38dvh] flex-1 flex-col">
        {view.prompt.kind === 'buzz' ? (
          <BigBuzzer
            state={buzzerState}
            lockedUntil={view.prompt.lockedUntil}
            opensAt={view.timer?.kind === 'reading' ? view.timer.endsAt : null}
            armed={view.prompt.kind === 'buzz'}
            openForAll={view.prompt.kind === 'buzz' && view.prompt.open}
            answeringName={answering?.name ?? null}
            color={myColor}
            onBuzz={buzz}
          />
        ) : view.prompt.kind === 'cat_pick' ? (
          <CatPick
            theme={view.cat?.theme ?? ''}
            price={view.cat?.price ?? 0}
            candidates={view.prompt.candidates}
            canKeep={view.prompt.canKeep}
            onPick={(playerId) => void ask('player:catTransfer', { toPlayerId: playerId })}
          />
        ) : view.prompt.kind === 'auction_bid' ? (
          <BidPanel
            currentBid={view.prompt.currentBid}
            minBid={view.prompt.minBid}
            maxBid={view.prompt.maxBid}
            canPass={view.prompt.canPass}
            onBid={(amount) => void ask('player:bid', { amount })}
          />
        ) : view.prompt.kind === 'modifier_swap' ? (
          <SwapPick
            candidates={view.prompt.candidates}
            onPick={(targetPlayerId) => void ask('player:modifierTarget', { targetPlayerId })}
          />
        ) : view.prompt.kind === 'final_remove_theme' ||
          view.prompt.kind === 'final_bet' ||
          view.prompt.kind === 'final_answer' ? (
          <FinalPlayer
            view={view}
            prompt={view.prompt}
            onRemoveTheme={(themeId) => void ask('player:finalRemoveTheme', { themeId })}
            onBet={(bet) => void ask('player:finalBet', { bet })}
            onAnswer={(answer) => void ask('player:finalAnswer', { answer })}
          />
        ) : (
          <WaitScreen view={view} answering={answering ?? null} />
        )}
      </main>

      {view.phase === 'modifier' && view.modifier && view.prompt.kind !== 'modifier_swap' && (
        <div className="px-4">
          <ModifierScene modifier={view.modifier} players={view.players} />
        </div>
      )}

      <AnimatePresence>
        {toast && Date.now() - toast.at < 4000 && (
          <motion.p
            initial={{ y: 30, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 30, opacity: 0 }}
            className={`ink-border font-body relative shrink-0 rounded-2xl px-3 py-2 text-center font-bold ${
              toast.tone === 'info' ? 'bg-card text-ink' : 'bg-no text-white'
            }`}
          >
            {toast.text}
          </motion.p>
        )}
      </AnimatePresence>

      {/* Реакции — пока телефону нечего делать: под кнопкой ответа их легко задеть. */}
      {(view.prompt.kind === 'wait' || view.prompt.kind === 'your_turn') && <ReactionBar />}

      <ul className="relative hidden shrink-0 gap-2 overflow-x-auto pb-1 [@media(min-height:600px)]:flex">
        {others.map((player) => (
          <OtherPlayer key={player.id} player={player} players={view.players} />
        ))}
      </ul>

      {!connected && (
        <p className="font-body relative shrink-0 text-center text-sm font-bold">
          связь потеряна, возвращаемся…
        </p>
      )}
    </motion.div>
  );
}

function WaitScreen({ view, answering }: { view: PlayerView; answering: PlayerPublic | null }) {
  const myTurn = view.prompt.kind === 'your_turn';
  // Нажавший первым видит себя не в третьем лице: ему нужно знать, что пора говорить.
  const iAnswer = answering?.id === view.meId;
  const hint = myTurn
    ? 'Ваш ход'
    : iAnswer
      ? 'Вы отвечаете!'
      : answering
        ? `отвечает ${answering.name}`
        : (WAIT_HINT[view.phase] ?? 'идёт игра');
  const placement = gamePlacement(view.phase);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
      <motion.div
        animate={{ y: [0, -14, 0], rotate: [-3, 3, -3] }}
        transition={{ duration: 2.6, repeat: Infinity, ease: 'easeInOut' }}
      >
        <Avatar
          seed={view.code}
          color={myTurn || iAnswer ? '#93d93a' : '#ffc53d'}
          size={96}
          mood={iAnswer ? 'answering' : 'idle'}
        />
      </motion.div>
      <p className="font-pop text-3xl font-black text-pretty">{hint}</p>
      {myTurn && (
        <p className="font-body max-w-xs text-lg font-bold text-pretty">
          Назовите ведущему тему и цену вслух
        </p>
      )}
      {iAnswer && (
        <p className="font-body max-w-xs text-lg font-bold text-pretty">
          Говорите ответ вслух — ведущий слушает
        </p>
      )}
      {/* Реклама — только в лобби и между раундами, никогда во время вопроса. */}
      {placement && <AdSlot placement={placement} className="mt-2 max-w-sm" />}
    </div>
  );
}

function OtherPlayer({ player, players }: { player: PlayerPublic; players: PlayerPublic[] }) {
  const color = colorForIndex(players.findIndex((candidate) => candidate.id === player.id));

  return (
    <li
      className={`ink-border flex shrink-0 items-center gap-2 rounded-2xl px-2 py-1 ${
        player.connected ? 'bg-card' : 'bg-card/50'
      }`}
      style={{ boxShadow: '3px 3px 0 #1a1a1a' }}
    >
      <Avatar
        seed={player.name}
        color={color}
        size={30}
        mood={player.isAnswering ? 'answering' : 'idle'}
      />
      <span className="font-body text-ink max-w-20 truncate text-sm font-bold">{player.name}</span>
      <span className="font-pop text-ink text-sm font-black tabular-nums">{player.score}</span>
    </li>
  );
}
