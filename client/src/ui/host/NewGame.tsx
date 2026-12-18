import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import type {
  CreateRoomResult,
  GameMode,
  GameRecipe,
  GameSummary,
  ModifierPlan,
  PackSummary,
  RecipeResolution,
  RoomSettings,
} from '@svoyak/shared';
import { ask } from '../../net/socket.js';
import type { PackLoader } from '../../net/gameApi.js';
import { fetchGame, listGames } from '../../games/api.js';
import { missingHere, missingPackMessage, playableHere, resolveSavedRecipe } from '../../games/localGames.js';
import { ModifierPicker } from '../../games/ModifierPicker.js';
import {
  DEFAULT_PRESET,
  RULES_PRESETS,
  countThemes,
  fitSize,
  presetById,
  type PresetId,
} from '../../games/presets.js';
import { startUploads } from '../../local/useUploads.js';
import { saveSession } from '../../net/session.js';
import { Doodle, DoodleField, type DoodleName } from '../../design/Doodles.js';
import { SoundToggle } from '../SoundToggle.js';
import { pluralWord } from '../../history/plural.js';
import { CompositionView, SizeControls, questionsWord, roundsWord, themesWord, useComposer } from './GameSetup.js';
import { SettingsPanel } from './SettingsPanel.js';
import { useSetupPacks } from './useSetupPacks.js';

/**
 * Новая игра в два шага, в стиле главного меню: выбрал пак, выбрал правила,
 * нажал «Начать». Всё, что раньше было на экране сразу (размер, состав по
 * темам, тайминги, модификаторы), живёт под «Дополнительно» на втором шаге.
 */

type Step = 'pack' | 'rules';
type Source = { kind: 'packs' } | { kind: 'saved'; gameId: string };

const SHADOW = '6px 6px 0 #1a1a1a';
const SHADOW_SM = '3px 3px 0 #1a1a1a';

export function NewGame({ connected, closed }: { connected: boolean; closed: boolean }) {
  const setup = useSetupPacks();
  const [games, setGames] = useState<GameSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Сохранённые игры не критичны: при сбое просто не показываем их, но говорим об этом.
    void listGames()
      .then(setGames)
      .catch(() => {
        setGames([]);
        setError('Не удалось загрузить сохранённые игры — можно играть паком.');
      });
  }, []);

  const openFile = (file: File): Promise<string | null> =>
    setup.openFile(file).catch((cause: unknown) => {
      setError(cause instanceof Error ? `Не удалось открыть файл: ${cause.message}` : 'Не удалось открыть файл');
      return null;
    });

  const notices = (
    <>
      {closed && <SceneNotice tone="info">Прошлая комната закрыта. Соберите новую игру — код будет другой.</SceneNotice>}
      {setup.cloudError && (
        <SceneNotice>Не удалось загрузить паки из облака. Проверьте интернет и обновите страницу.</SceneNotice>
      )}
      {setup.folder.status === 'needs-permission' && (
        <SceneNotice
          tone="info"
          action={
            <button type="button" className="underline decoration-2 underline-offset-4" onClick={() => void setup.grantFolder()}>
              Открыть доступ
            </button>
          }
        >
          Паки с устройства лежат в папке «{setup.folder.name}» — браузер снова спрашивает доступ к ней.
        </SceneNotice>
      )}
      {setup.folderError && <SceneNotice tone="warn">{setup.folderError}</SceneNotice>}
      {error && <SceneNotice>{error}</SceneNotice>}
      {!connected && <SceneNotice tone="warn">Нет связи с сервером — подождите пару секунд.</SceneNotice>}
    </>
  );

  if (setup.packs === null) {
    return (
      <Scene step="pack">
        <div className="grid gap-4" aria-busy>
          {[0, 1, 2].map((row) => (
            <div key={row} className="bg-card/40 h-20 animate-pulse rounded-3xl" />
          ))}
        </div>
      </Scene>
    );
  }

  if (setup.packs.length === 0) {
    return (
      <Scene step="pack">
        {notices}
        <div className="ink-border bg-card text-ink on-paper grid justify-items-center gap-3 rounded-3xl p-6 text-center" style={{ boxShadow: SHADOW }}>
          <Doodle name="question" size={48} strokeWidth={5} />
          <h2 className="font-pop text-xl font-black">Паков пока нет</h2>
          <p className="font-body text-soft text-sm font-bold">
            Соберите пак в редакторе, импортируйте файл SIGame (.siq) или откройте файл пака, чтобы сыграть им без
            сохранения.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link to="/editor" className="ink-border bg-p5 font-body rounded-2xl px-4 py-2 font-bold" style={{ boxShadow: SHADOW_SM }}>
              Открыть редактор
            </Link>
            <OpenPackFile onFile={(file) => void openFile(file)} />
          </div>
        </div>
      </Scene>
    );
  }

  return (
    <Wizard
      packs={setup.packs}
      games={games}
      connected={connected}
      notices={notices}
      setup={setup}
      openFile={openFile}
      onError={setError}
    />
  );
}

/* ── Мастер ────────────────────────────────────────────────────────────── */

function Wizard({
  packs,
  games,
  connected,
  notices,
  setup,
  openFile,
  onError,
}: {
  packs: PackSummary[];
  games: GameSummary[];
  connected: boolean;
  notices: ReactNode;
  setup: ReturnType<typeof useSetupPacks>;
  openFile: (file: File) => Promise<string | null>;
  onError: (message: string | null) => void;
}) {
  const [params] = useSearchParams();
  const { localIds, loadPack, planLocal } = setup;
  const [step, setStep] = useState<Step>('pack');
  const [mode, setMode] = useState<GameMode>(params.get('mode') === 'nearby' ? 'nearby' : 'online');
  const [source, setSource] = useState<Source>({ kind: 'packs' });
  const [mix, setMix] = useState(false);
  const [presetId, setPresetId] = useState<PresetId>(DEFAULT_PRESET);
  const preset = presetById(presetId);
  const [settings, setSettings] = useState<RoomSettings>(preset.settings);
  const [modifiers, setModifiers] = useState<ModifierPlan>(preset.modifiers);
  const [recipe, setRecipe] = useState<GameRecipe | null>(null);
  const [fitError, setFitError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [oversized, setOversized] = useState<string[]>([]);
  // Первый готовый пак уже отмечен: самый частый случай — один пак на вечер.
  const composer = useComposer(packs, setRecipe, loadPack, packs.filter((pack) => pack.playable).slice(0, 1).map((pack) => pack.id));
  const { selected, setRounds, setThemesPerRound, setFinalThemes } = composer;

  const savedGame = source.kind === 'saved' ? (games.find((game) => game.id === source.gameId) ?? null) : null;
  const titles = new Map(packs.map((pack) => [pack.id, pack.title]));

  // Пресет задаёт размер, а паки — сколько тем есть на самом деле: подгоняем.
  const selectedKey = selected.join('|');
  useEffect(() => {
    let alive = true;
    if (selected.length === 0) return;
    void Promise.all(selected.map((id) => loadPack(id)))
      .then((loaded) => {
        if (!alive) return;
        const size = fitSize(preset.size, countThemes(loaded));
        if (!size) {
          setFitError('В выбранных паках нет тем для игры — допишите пак в редакторе.');
          return;
        }
        setFitError(null);
        setRounds(size.rounds);
        setThemesPerRound(size.themesPerRound);
        setFinalThemes(size.finalThemes);
      })
      .catch((cause: unknown) => {
        if (alive) setFitError(cause instanceof Error ? cause.message : 'Не удалось открыть пак');
      });
    return () => {
      alive = false;
    };
    // selectedKey вместо selected: тот же выбор новым массивом не пересчитывает размер.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, presetId, loadPack, setRounds, setThemesPerRound, setFinalThemes]);

  const pickPreset = (id: PresetId): void => {
    const next = presetById(id);
    setPresetId(id);
    setSettings(next.settings);
    setModifiers(next.modifiers);
  };

  // Рецепт сохранённой игры нужен до создания комнаты: по нему считаются медиа с устройства.
  const [savedRecipe, setSavedRecipe] = useState<GameRecipe | null>(null);
  const savedId = source.kind === 'saved' ? source.gameId : null;
  useEffect(() => {
    let alive = true;
    setSavedRecipe(null);
    if (!savedId) return;
    void fetchGame(savedId)
      .then((game) => {
        if (alive) setSavedRecipe(game.recipe);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [savedId]);
  const activeRecipe = source.kind === 'saved' ? savedRecipe : recipe;

  // Файлы больше 50 МБ в облако не попадут — сказать об этом до создания комнаты.
  useEffect(() => {
    let alive = true;
    setOversized([]);
    if (!activeRecipe) return;
    void planLocal(activeRecipe)
      .then((plan) => {
        if (alive) setOversized(plan?.oversized ?? []);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [activeRecipe, planLocal]);

  const choosePack = (id: string): void => {
    setSource({ kind: 'packs' });
    if (mix) composer.togglePack(id);
    else composer.setSelected([id]);
  };

  const createRoom = async (): Promise<void> => {
    const payload = source.kind === 'saved' ? { gameId: source.gameId } : recipe ? { recipe } : null;
    if (!payload) return;
    setCreating(true);
    onError(null);
    let local: Awaited<ReturnType<typeof planLocal>> = null;
    const planned =
      source.kind === 'saved'
        ? (savedRecipe ?? (await fetchGame(source.gameId).then((game) => game.recipe).catch(() => null)))
        : recipe;
    if (planned) {
      try {
        local = await planLocal(planned);
      } catch (cause) {
        setCreating(false);
        onError(
          cause instanceof Error ? `Не удалось прочитать пак с устройства: ${cause.message}` : 'Не удалось прочитать пак с устройства',
        );
        return;
      }
    }
    const result = await ask<CreateRoomResult>('room:create', {
      ...payload,
      ...(source.kind === 'packs' && modifiers.perRound > 0 && modifiers.kinds.length > 0 ? { modifiers } : {}),
      settings,
      mode,
      ...(local ? { localPacks: local.localPacks, localMedia: local.localMedia } : {}),
    });
    setCreating(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    if (local) {
      startUploads({
        code: result.data.code,
        uploads: result.data.uploads ?? [],
        sources: local.sources,
        root: local.root,
        memory: local.memory,
      });
    }
    saveSession({
      role: 'host',
      code: result.data.code,
      token: result.data.hostToken,
      playerId: null,
      mode,
      ...(result.data.nearby !== undefined ? { nearby: result.data.nearby } : {}),
    });
  };

  const blocker = !connected
    ? 'Нет связи с сервером'
    : source.kind === 'saved'
      ? savedGame
        ? null
        : 'Выберите игру'
      : selected.length === 0
        ? 'Выберите пак'
        : (fitError ?? (composer.error ? 'Состав не собрался — загляните в «Дополнительно»' : recipe === null ? 'Собираем игру…' : null));

  const canGoOn = source.kind === 'saved' ? savedGame !== null : selected.length > 0;
  const chosenTitle =
    source.kind === 'saved'
      ? (savedGame?.title ?? 'Сохранённая игра')
      : selected.map((id) => titles.get(id) ?? 'Пак').join(' + ');

  return (
    <Scene step={step} onStep={canGoOn ? setStep : undefined}>
      {notices}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={step}
          initial={{ opacity: 0, x: step === 'pack' ? -40 : 40 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: step === 'pack' ? 40 : -40 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          className="grid gap-6"
        >
          {step === 'pack' ? (
            <>
              <StepTitle hint={mix ? 'Отметьте несколько — темы перемешаются' : 'Нажмите на пак, которым будете играть'}>
                Чем играем?
              </StepTitle>

              <ul className="grid gap-3 sm:grid-cols-2" aria-label="Паки">
                {packs.map((pack, index) => (
                  <li key={pack.id}>
                    <PackCard
                      pack={pack}
                      local={localIds.has(pack.id)}
                      checked={source.kind === 'packs' && selected.includes(pack.id)}
                      multi={mix}
                      tilt={index % 2 ? 0.5 : -0.5}
                      onPick={() => choosePack(pack.id)}
                    />
                  </li>
                ))}
              </ul>

              <div className="font-body flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm font-bold">
                <button
                  type="button"
                  onClick={() => {
                    const next = !mix;
                    setMix(next);
                    // Из режима смеси обратно — оставляем один пак, чтобы не играть «невидимой» смесью.
                    if (!next && selected.length > 1) composer.setSelected(selected.slice(0, 1));
                  }}
                  className="underline decoration-2 underline-offset-4 opacity-85 hover:opacity-100"
                >
                  {mix ? 'Играть одним паком' : 'Смешать несколько паков'}
                </button>
                <OpenPackFile
                  plain
                  onFile={(file) =>
                    void openFile(file).then((id) => {
                      if (id) choosePack(id);
                    })
                  }
                />
                <Link to="/editor" className="underline decoration-2 underline-offset-4 opacity-85 hover:opacity-100">
                  Редактор паков
                </Link>
              </div>

              {games.length > 0 && (
                <section className="grid gap-3">
                  <h3 className="font-pop text-center text-lg font-black">или сохранённая игра</h3>
                  <ul className="grid gap-3 sm:grid-cols-2">
                    {games.map((game) => {
                      const playable = playableHere(game, localIds);
                      const missing = missingHere(game, localIds);
                      return (
                        <li key={game.id}>
                          <ChoiceCard
                            icon="star"
                            title={game.title}
                            hint={`${game.roundsCount} ${roundsWord(game.roundsCount)} · ${game.themesCount} ${themesWord(game.themesCount)}`}
                            badge={
                              playable
                                ? undefined
                                : missing.length > 0
                                  ? missingPackMessage(missing, titles)
                                  : 'состав потерялся'
                            }
                            checked={source.kind === 'saved' && source.gameId === game.id}
                            disabled={!playable}
                            onPick={() => setSource({ kind: 'saved', gameId: game.id })}
                          />
                        </li>
                      );
                    })}
                  </ul>
                  <Link to="/games" className="font-body justify-self-center text-sm font-bold underline decoration-2 underline-offset-4 opacity-85 hover:opacity-100">
                    Управлять играми
                  </Link>
                </section>
              )}

              <BigButton tone="lime" disabled={!canGoOn} onClick={() => setStep('rules')}>
                Дальше →
              </BigButton>
            </>
          ) : (
            <>
              <StepTitle hint={chosenTitle}>Как играем?</StepTitle>

              <ModeSwitch value={mode} onChange={setMode} />

              <div className="grid gap-3" role="radiogroup" aria-label="Правила">
                {RULES_PRESETS.map((item, index) => (
                  <ChoiceCard
                    key={item.id}
                    radio
                    icon={PRESET_ICONS[item.id]}
                    tone={PRESET_TONES[item.id]}
                    title={item.title}
                    hint={item.hint}
                    details={source.kind === 'saved' ? undefined : item.details}
                    checked={presetId === item.id}
                    tilt={[-0.6, 0.5, -0.4][index] ?? 0}
                    onPick={() => pickPreset(item.id)}
                  />
                ))}
              </div>

              <p className="font-body text-center text-sm font-bold">
                {source.kind === 'saved' ? (
                  'Состав и сюрпризы — из сохранённой игры, правила — отсюда.'
                ) : composer.draft && !fitError ? (
                  <>
                    Получится: {composer.rounds} {roundsWord(composer.rounds)} по {composer.themesPerRound}{' '}
                    {themesWord(composer.themesPerRound)}, финал из {composer.finalThemes}{' '}
                    {pluralWord(composer.finalThemes, ['темы', 'тем', 'тем'])}
                    {source.kind === 'packs' && modifiers.perRound > 0 && modifiers.kinds.length > 0
                      ? `, сюрпризов в раунде: ${modifiers.perRound}`
                      : ''}
                  </>
                ) : (
                  (fitError ?? composer.error ?? 'Собираем игру…')
                )}
              </p>

              {oversized.length > 0 && (
                <SceneNotice tone="warn">Эти файлы больше 50 МБ и в игре не покажутся: {oversized.join(', ')}</SceneNotice>
              )}

              <BigButton tone="lime" disabled={creating || blocker !== null} onClick={() => void createRoom()}>
                {creating ? 'Создаём комнату…' : 'Начать'}
              </BigButton>
              <p className="font-body -mt-3 text-center text-sm font-bold opacity-85">
                {blocker ?? 'Дальше — код и QR для гостей'}
              </p>

              <Advanced>
                {source.kind === 'packs' ? (
                  <>
                    <AdvancedSection title="Размер игры">
                      <SizeControls
                        rounds={composer.rounds}
                        themesPerRound={composer.themesPerRound}
                        finalThemes={composer.finalThemes}
                        onRounds={composer.setRounds}
                        onThemesPerRound={composer.setThemesPerRound}
                        onFinalThemes={composer.setFinalThemes}
                      />
                    </AdvancedSection>
                    <AdvancedSection title="Состав" meta="можно заменить любую тему">
                      {composer.error ? (
                        <p className="text-ws-no-ink text-sm">{composer.error}</p>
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
                        <p className="text-ws-soft text-sm">Собираем состав…</p>
                      )}
                    </AdvancedSection>
                    <AdvancedSection title="Сюрпризы на поле" meta="клетки-модификаторы вместо вопросов">
                      <ModifierPicker plan={modifiers} onChange={setModifiers} />
                    </AdvancedSection>
                  </>
                ) : (
                  savedGame && (
                    <AdvancedSection title="Состав">
                      <SavedComposition gameId={savedGame.id} loadPack={loadPack} />
                    </AdvancedSection>
                  )
                )}
                <AdvancedSection title="Темп и очки" meta="можно поменять и в лобби">
                  <SettingsPanel settings={settings} onChange={(patch) => setSettings((current) => ({ ...current, ...patch }))} />
                </AdvancedSection>
              </Advanced>
            </>
          )}
        </motion.div>
      </AnimatePresence>
    </Scene>
  );
}

const PRESET_ICONS: Record<PresetId, DoodleName> = { classic: 'crown', quick: 'bolt', stakes: 'bag' };
const PRESET_TONES: Record<PresetId, Tone> = { classic: 'yellow', quick: 'teal', stakes: 'coral' };

/* ── Сцена и шапка ─────────────────────────────────────────────────────── */

const STEPS: Array<{ id: Step; label: string }> = [
  { id: 'pack', label: 'Пак' },
  { id: 'rules', label: 'Правила' },
];

function Scene({ step, onStep, children }: { step: Step; onStep?: ((step: Step) => void) | undefined; children: ReactNode }) {
  return (
    <div className="app-shell on-scene relative isolate flex flex-col items-center overflow-y-auto px-5 pt-4 pb-10">
      <DoodleField density="light" night />
      <div className="relative flex w-full max-w-5xl items-center justify-between gap-3">
        <Link
          to="/?menu=play"
          className="ink-border bg-card text-ink font-body rounded-full px-4 py-1.5 text-sm font-bold whitespace-nowrap"
          style={{ boxShadow: SHADOW_SM }}
        >
          ← Меню
        </Link>
        <ol className="font-body flex items-center gap-2 text-sm font-bold" aria-label="Шаги">
          {STEPS.map((item, index) => {
            const current = item.id === step;
            return (
              <li key={item.id} className="flex items-center gap-2">
                {index > 0 && <span aria-hidden className="bg-scene-ink/60 h-0.5 w-5 rounded" />}
                <button
                  type="button"
                  disabled={!onStep || current}
                  onClick={() => onStep?.(item.id)}
                  aria-current={current ? 'step' : undefined}
                  className={`ink-border flex items-center gap-1.5 rounded-full border-[3px] py-1 pr-3 pl-1 ${current ? 'bg-p4 text-ink' : 'bg-card/90 text-ink'}`}
                >
                  <span className="bg-ink text-card grid size-6 place-items-center rounded-full text-xs">{index + 1}</span>
                  <span className={current ? '' : 'hidden sm:inline'}>{item.label}</span>
                </button>
              </li>
            );
          })}
        </ol>
        <SoundToggle />
      </div>
      <main className="relative grid w-full max-w-2xl gap-6 py-8">{children}</main>
    </div>
  );
}

function StepTitle({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <header className="grid justify-items-center gap-1 text-center">
      <h1
        className="font-pop text-[clamp(2rem,8vw,3rem)] leading-none font-black"
        style={{ WebkitTextStroke: '5px #1a1a1a', paintOrder: 'stroke fill', color: '#fff6e9', rotate: '-1.5deg' }}
      >
        {children}
      </h1>
      {hint && <p className="font-body line-clamp-2 text-base font-bold">{hint}</p>}
    </header>
  );
}

/* ── Карточки выбора ──────────────────────────────────────────────────── */

const TONES = {
  lime: 'bg-p5',
  yellow: 'bg-p4',
  teal: 'bg-p3',
  coral: 'bg-p2',
  paper: 'bg-card',
} as const;
type Tone = keyof typeof TONES;

function ChoiceCard({
  title,
  hint,
  details,
  badge,
  icon,
  tone = 'paper',
  checked,
  disabled = false,
  radio = false,
  multi = false,
  tilt = 0,
  onPick,
}: {
  title: string;
  hint?: string;
  details?: string[] | undefined;
  badge?: ReactNode;
  icon: DoodleName;
  tone?: Tone;
  checked: boolean;
  disabled?: boolean;
  radio?: boolean;
  multi?: boolean;
  tilt?: number;
  onPick: () => void;
}) {
  // Невыбранная цветная карточка бледнеет, чтобы выбранная читалась сразу.
  const fill = checked ? (tone === 'paper' ? 'bg-p5' : TONES[tone]) : 'bg-card';
  return (
    <motion.button
      type="button"
      role={radio ? 'radio' : multi ? 'checkbox' : 'radio'}
      aria-checked={checked}
      disabled={disabled}
      onClick={onPick}
      whileHover={disabled ? {} : { y: -3, boxShadow: '9px 10px 0 #1a1a1a' }}
      whileTap={disabled ? {} : { x: 5, y: 5, boxShadow: '0px 0px 0 #1a1a1a' }}
      style={{ boxShadow: checked ? '8px 8px 0 #1a1a1a' : SHADOW, rotate: tilt }}
      transition={{ type: 'spring', stiffness: 600, damping: 22 }}
      className={`ink-border text-ink relative flex h-full w-full items-start gap-3 rounded-3xl px-4 py-3 text-left transition-colors ${fill} ${disabled ? 'opacity-60' : ''} ${checked ? 'border-[4px]' : ''}`}
    >
      <span className="ink-border bg-card grid size-11 shrink-0 place-items-center rounded-2xl border-[3px]">
        <Doodle name={checked ? 'check' : icon} size={26} strokeWidth={5} />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="font-pop line-clamp-2 text-lg leading-tight font-black">{title}</span>
        {hint && <span className="font-body text-sm font-bold opacity-80">{hint}</span>}
        {details && (
          <span className="font-body mt-1 flex flex-wrap gap-1.5 text-xs font-bold">
            {details.map((item) => (
              <span key={item} className="bg-card/70 rounded-full border-2 border-current/20 px-2 py-0.5">
                {item}
              </span>
            ))}
          </span>
        )}
        {badge && <span className="font-body text-no-ink mt-1 text-xs font-bold">{badge}</span>}
      </span>
    </motion.button>
  );
}

function PackCard({
  pack,
  local,
  checked,
  multi,
  tilt,
  onPick,
}: {
  pack: PackSummary;
  local: boolean;
  checked: boolean;
  multi: boolean;
  tilt: number;
  onPick: () => void;
}) {
  const hint = [
    `${pack.questionsCount} ${questionsWord(pack.questionsCount)}`,
    pack.author ? `автор ${pack.author}` : null,
    local ? 'на устройстве' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="grid h-full gap-1">
      <ChoiceCard
        icon="question"
        tone="lime"
        title={pack.title}
        hint={hint}
        checked={checked}
        disabled={!pack.playable}
        multi={multi}
        tilt={tilt}
        badge={pack.playable ? undefined : 'пак не дописан — играть им пока нельзя'}
        onPick={onPick}
      />
      {!pack.playable && (
        <Link
          to={local ? '/editor' : `/editor/${pack.id}`}
          className="font-body justify-self-end px-2 text-sm font-bold underline decoration-2 underline-offset-4"
        >
          Дописать
        </Link>
      )}
    </div>
  );
}

function ModeSwitch({ value, onChange }: { value: GameMode; onChange: (mode: GameMode) => void }) {
  const modes: Array<{ value: GameMode; title: string; hint: string; icon: DoodleName }> = [
    { value: 'nearby', title: 'В одной Wi-Fi', hint: 'гости увидят игру сами', icon: 'wifi' },
    { value: 'online', title: 'Онлайн', hint: 'по ссылке, коду или QR', icon: 'globe' },
  ];
  return (
    <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Где играем">
      {modes.map((mode) => {
        const on = value === mode.value;
        return (
          <button
            key={mode.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(mode.value)}
            className={`ink-border text-ink flex items-center gap-2 rounded-2xl border-[3px] px-3 py-2 text-left ${on ? 'bg-p3' : 'bg-card'}`}
            style={{ boxShadow: on ? '0 0 0 #1a1a1a' : SHADOW_SM, translate: on ? '3px 3px' : undefined }}
          >
            <Doodle name={mode.icon} size={24} strokeWidth={5} />
            <span className="grid min-w-0">
              <span className="font-pop text-sm leading-tight font-black sm:text-base">{mode.title}</span>
              <span className="font-body hidden text-xs font-bold opacity-80 sm:block">{mode.hint}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function BigButton({
  children,
  tone,
  disabled,
  onClick,
}: {
  children: ReactNode;
  tone: Tone;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <motion.button
      type="button"
      disabled={disabled}
      onClick={onClick}
      whileHover={disabled ? {} : { scale: 1.02, y: -3, boxShadow: '9px 10px 0 #1a1a1a' }}
      whileTap={disabled ? {} : { scale: 0.98, x: 5, y: 6, boxShadow: '0px 0px 0 #1a1a1a' }}
      style={{ boxShadow: SHADOW, rotate: -0.6 }}
      transition={{ type: 'spring', stiffness: 600, damping: 22 }}
      className={`ink-border text-ink font-pop w-full rounded-3xl px-5 py-4 text-3xl font-black ${TONES[tone]} disabled:opacity-60`}
    >
      {children}
    </motion.button>
  );
}

/* ── Дополнительно ─────────────────────────────────────────────────────── */

function Advanced({ children }: { children: ReactNode }) {
  return (
    <details className="group ink-border bg-card text-ink on-paper rounded-3xl" style={{ boxShadow: SHADOW }}>
      <summary className="flex list-none items-center gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <Doodle name="spiral" size={26} strokeWidth={5} />
        <span className="grid flex-1">
          <span className="font-pop text-lg font-black">Дополнительно</span>
          <span className="font-body text-soft text-sm font-bold">размер, темы, сюрпризы, таймеры и очки</span>
        </span>
        <span aria-hidden className="font-pop text-2xl transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      <div className="ws-embed grid gap-3 rounded-b-3xl border-t-[3px] border-[#1a1a1a] p-3 sm:p-4">{children}</div>
    </details>
  );
}

function AdvancedSection({ title, meta, children }: { title: string; meta?: string; children: ReactNode }) {
  return (
    <section className="ws-card">
      <header className="ws-card-head">
        <h2 className="ws-card-title">{title}</h2>
        {meta && <span className="text-ws-faint ml-auto text-[0.8125rem]">{meta}</span>}
      </header>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

function SavedComposition({ gameId, loadPack }: { gameId: string; loadPack: PackLoader }) {
  const [resolution, setResolution] = useState<RecipeResolution | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setResolution(null);
    setError(null);
    void fetchGame(gameId)
      .then((game) => resolveSavedRecipe(game.recipe, loadPack))
      .then((next) => {
        if (alive) setResolution(next);
      })
      .catch((cause: unknown) => {
        if (alive) setError(cause instanceof Error ? cause.message : 'Не удалось открыть состав');
      });
    return () => {
      alive = false;
    };
  }, [gameId, loadPack]);

  if (error) return <p className="text-ws-no-ink text-sm">{error}</p>;
  if (!resolution) return <p className="text-ws-soft text-sm">Загружаем состав…</p>;
  return <CompositionView rounds={resolution.rounds} final={resolution.final} />;
}

/* ── Мелочи ───────────────────────────────────────────────────────────── */

function SceneNotice({
  children,
  tone = 'error',
  action,
}: {
  children: ReactNode;
  tone?: 'error' | 'warn' | 'info';
  action?: ReactNode;
}) {
  const fill = tone === 'error' ? 'bg-p2' : tone === 'warn' ? 'bg-p4' : 'bg-card';
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`ink-border text-ink font-body flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl border-[3px] px-4 py-3 text-sm font-bold ${fill}`}
      style={{ boxShadow: SHADOW_SM }}
    >
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}

/** Сыграть паком из файла (.svoyak/.siq), не сохраняя его: для браузеров без папки с паками. */
function OpenPackFile({ onFile, plain = false }: { onFile: (file: File) => void; plain?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        title="Сыграть паком из файла .svoyak или .siq — только в этой игре, без сохранения"
        className={
          plain
            ? 'underline decoration-2 underline-offset-4 opacity-85 hover:opacity-100'
            : 'ink-border bg-card font-body rounded-2xl px-4 py-2 font-bold'
        }
        style={plain ? undefined : { boxShadow: SHADOW_SM }}
      >
        Открыть файл пака
      </button>
      <input
        ref={input}
        type="file"
        accept=".svoyak,.siq"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) onFile(file);
        }}
      />
    </>
  );
}
