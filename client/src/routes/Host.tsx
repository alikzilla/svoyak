import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Copy, Play, Undo2 } from 'lucide-react';
import type { GameRecipe, PackSummary } from '@svoyak/shared';
import { ask } from '../net/socket.js';
import { cloudPackCache, fetchPacks } from '../net/gameApi.js';
import { CompositionView, PackChecklist, SizeControls, roundsWord, useComposer } from '../ui/host/GameSetup.js';
import { SettingsPanel } from '../ui/host/SettingsPanel.js';
import { NewGame } from '../ui/host/NewGame.js';
import { UploadProgress } from '../ui/host/UploadProgress.js';
import { useUploads, useUploadsState } from '../local/useUploads.js';
import { useStoredSession } from '../net/session.js';
import { useHostRoom } from '../net/useRoom.js';
import { useWakeLock } from '../net/wakeLock.js';
import { QrCode } from '../ui/QrCode.js';
import { PlayerLedger } from '../ui/PlayerLedger.js';
import { HostGame } from '../ui/host/HostGame.js';
import { closeRoom } from '../ui/host/closeRoom.js';
import { PageHeader, Shell } from '../workspace/Shell.js';
import { AdSlot } from '../ads/AdSlot.js';
import { ConfirmDelete, ConnectionStatus, Notice, SoundButton } from '../workspace/ui.js';

export default function Host() {
  const { view, connected, closed } = useHostRoom();
  // Ведущий с планшетом подолгу слушает ответы и не трогает экран.
  useWakeLock();
  // Заливка медиа паков с устройства живёт дольше экрана: докачка после
  // перезагрузки, остановка — только с закрытием комнаты.
  useUploads(view?.code ?? null, closed !== null);

  if (!view) return <NewGame connected={connected} closed={closed !== null} />;
  if (view.phase !== 'lobby') return <HostGame view={view} connected={connected} />;
  return <LobbyScreen view={view} connected={connected} />;
}

/* ── Лобби ────────────────────────────────────────────────────────────── */

function LobbyScreen({
  view,
  connected,
}: {
  view: NonNullable<ReturnType<typeof useHostRoom>['view']>;
  connected: boolean;
}) {
  const canStart = view.players.length > 0;
  const session = useStoredSession('host');
  const nearby = session?.code === view.code && session.mode === 'nearby' ? (session.nearby ?? false) : null;

  return (
    <Shell
      aside={
        <>
          <ConnectionStatus connected={connected} />
          <SoundButton />
        </>
      }
    >
      <PageHeader
        title={view.packTitle}
        description={
          nearby
            ? 'Комната открыта. Гости в этой Wi-Fi увидят её на главном экране, остальные войдут по QR-коду. Когда все в списке, начинайте.'
            : 'Комната открыта. Гости входят по QR-коду — когда все в списке, начинайте.'
        }
        actions={
          <>
            {view.canUndo && (
              <button type="button" onClick={() => void ask('host:undo')} className="ws-btn ws-btn-ghost">
                <Undo2 aria-hidden />
                Отменить
              </button>
            )}
            <ConfirmDelete
              size="md"
              label="Закрыть комнату"
              confirmLabel="Да, закрыть"
              onConfirm={() => void closeRoom()}
            />
            <button
              type="button"
              disabled={!canStart}
              title={canStart ? undefined : 'Нужен хотя бы один игрок'}
              onClick={() => void ask('host:startGame')}
              className="ws-btn ws-btn-primary ws-btn-lg"
            >
              <Play aria-hidden />
              Начать игру
            </button>
          </>
        }
      />

      {nearby === false && (
        <div className="mb-6">
          <Notice tone="info">
            Не получилось определить вашу Wi-Fi сеть, поэтому комнату не видно в списке «Рядом». Гости войдут по
            коду или QR, как в онлайн-игре.
          </Notice>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <JoinCard code={view.code} joinUrl={view.joinUrl} />

        <section className="ws-card">
          <header className="ws-card-head">
            <h2 className="ws-card-title">Игроки</h2>
            <span className="text-ws-faint num text-[0.8125rem]">{view.players.length}</span>
          </header>
          <PlayerLedger
            players={view.players}
            highlightId={view.controlPlayerId}
            onScoreChange={(playerId, score) => void ask('host:adjustScore', { playerId, score })}
            onKick={(playerId) => void ask('host:kick', { playerId })}
            onSetControl={(playerId) => void ask('host:setControl', { playerId })}
          />
        </section>
      </div>

      <div className="mt-6 grid gap-3">
        <UploadProgress />
        <LobbyRecipe view={view} />
        <details className="ws-card ws-disclosure">
          <summary className="px-5 py-4">
            <ChevronRight size={18} className="ws-chevron text-ws-faint" aria-hidden />
            <span className="ws-card-title">Темп</span>
            <span className="text-ws-faint ml-auto text-[0.8125rem]">меняется сразу</span>
          </summary>
          <div className="border-ws-line border-t p-4 sm:p-5">
            <SettingsPanel settings={view.settings} onChange={(patch) => void ask('host:updateSettings', patch)} />
          </div>
        </details>
        <AdSlot placement="lobby" tone="ws" />
      </div>
    </Shell>
  );
}

function JoinCard({ code, joinUrl }: { code: string; joinUrl: string }) {
  const [copied, setCopied] = useState(false);
  const urlField = useRef<HTMLInputElement>(null);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Буфер обмена недоступен (не https) — выделяем ссылку, чтобы скопировать руками.
      urlField.current?.select();
    }
  };

  return (
    <section className="ws-card" aria-label="Вход для игроков">
      <header className="ws-card-head">
        <h2 className="ws-card-title">Вход для игроков</h2>
      </header>
      <div className="grid justify-items-center gap-4 p-5">
        <div className="rounded-xl bg-white p-3 shadow-[0_0_0_1px_var(--ws-line)]">
          <QrCode value={joinUrl} size={200} dark="#16141f" light="#ffffff" />
        </div>
        <div className="grid justify-items-center gap-0.5">
          <span className="ws-label">Код комнаты</span>
          <span className="num text-[2.5rem] leading-none font-semibold tracking-[0.12em]">{code}</span>
        </div>
        <div className="flex w-full items-center gap-1.5">
          <input
            ref={urlField}
            readOnly
            value={joinUrl}
            aria-label="Ссылка для входа"
            onFocus={(event) => event.currentTarget.select()}
            className="ws-input text-ws-soft min-w-0 flex-1 text-[0.8125rem]"
          />
          <button
            type="button"
            onClick={() => void copy()}
            className="ws-btn ws-btn-icon"
            title="Скопировать ссылку"
            aria-label="Скопировать ссылку"
          >
            {copied ? <Check aria-hidden className="text-ws-yes-ink" /> : <Copy aria-hidden />}
          </button>
        </div>
      </div>
    </section>
  );
}

type LobbyView = NonNullable<ReturnType<typeof useHostRoom>['view']>;

/**
 * Состав можно поменять, пока игроки сходятся: после старта поздно. Кроме игр
 * с паками с устройства: в облако залиты медиа только выбранных тем, новая
 * тема того же пака пришла бы без картинок.
 */
function LobbyRecipe({ view }: { view: LobbyView }) {
  const uploads = useUploadsState();
  if (uploads.local && uploads.code === view.code) return <LockedRecipe view={view} />;
  return <EditableRecipe />;
}

function LockedRecipe({ view }: { view: LobbyView }) {
  return (
    <section className="ws-card" aria-label="Состав игры">
      <header className="ws-card-head">
        <h2 className="ws-card-title">Состав</h2>
        <span className="text-ws-faint num ml-auto text-[0.8125rem]">
          {view.roundsTotal} {roundsWord(view.roundsTotal)}
        </span>
      </header>
      <div className="grid gap-2 p-4 sm:p-5">
        <p className="text-ws-soft text-sm">
          В игре есть паки с устройства — состав выбирается при создании комнаты.
        </p>
        {view.board.length > 0 && (
          <p className="text-sm">
            <span className="font-medium">{view.roundTitle || 'Первый раунд'}:</span>{' '}
            {view.board.map((theme) => theme.title).join(' · ')}
          </p>
        )}
      </div>
    </section>
  );
}

function EditableRecipe() {
  const [packs, setPacks] = useState<PackSummary[] | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open || packs) return;
    void fetchPacks()
      .then(setPacks)
      .catch(() => setPacks([]));
  }, [open, packs]);

  return (
    <details
      className="ws-card ws-disclosure"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="px-5 py-4">
        <ChevronRight size={18} className="ws-chevron text-ws-faint" aria-hidden />
        <span className="ws-card-title">Изменить состав</span>
        <span className="text-ws-faint ml-auto text-[0.8125rem]">до начала игры</span>
      </summary>
      <div className="border-ws-line border-t p-4 sm:p-5">
        {packs === null ? (
          <p className="text-ws-soft text-sm">Загружаем паки…</p>
        ) : packs.length === 0 ? (
          <p className="text-ws-soft text-sm">Паков не нашлось.</p>
        ) : (
          <LobbyComposer packs={packs} onApplied={() => setOpen(false)} />
        )}
      </div>
    </details>
  );
}

function LobbyComposer({ packs, onApplied }: { packs: PackSummary[]; onApplied: () => void }) {
  const [draft, setDraft] = useState<GameRecipe | null>(null);
  const handleRecipe = useCallback((next: GameRecipe | null) => setDraft(next), []);
  const loadPack = useMemo(() => cloudPackCache(), []);
  const composer = useComposer(packs, handleRecipe, loadPack);

  return (
    <div className="grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="grid gap-5">
        <PackChecklist packs={packs} selected={composer.selected} onToggle={composer.togglePack} />
        <SizeControls
          rounds={composer.rounds}
          themesPerRound={composer.themesPerRound}
          finalThemes={composer.finalThemes}
          onRounds={composer.setRounds}
          onThemesPerRound={composer.setThemesPerRound}
          onFinalThemes={composer.setFinalThemes}
        />
      </div>
      <div className="grid gap-4">
        {composer.error ? (
          <Notice>{composer.error}</Notice>
        ) : composer.draft ? (
          <CompositionView
            rounds={composer.draft.rounds}
            final={composer.draft.final}
            onReplace={composer.replaceTheme}
            canReplace={composer.draft.pool.length > 0}
            onReshuffle={composer.reshuffle}
            busy={composer.busy}
          />
        ) : (
          <p className="text-ws-soft text-sm">Отметьте паки — состав появится здесь.</p>
        )}
        <button
          type="button"
          disabled={draft === null}
          onClick={() => {
            if (draft) void ask('host:setRecipe', { recipe: draft });
            onApplied();
          }}
          className="ws-btn ws-btn-primary justify-self-start"
        >
          Применить состав
        </button>
      </div>
    </div>
  );
}
