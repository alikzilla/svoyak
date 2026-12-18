import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import type { NearbyRoom } from '@svoyak/shared';
import { ServerStatus } from '../ui/ServerStatus.js';
import { SoundToggle } from '../ui/SoundToggle.js';
import { NearbyRooms } from '../ui/NearbyRooms.js';
import { Doodle, DoodleField, type DoodleName } from '../design/Doodles.js';
import { Avatar, colorForIndex } from '../design/Avatar.js';
import { useSession } from '../account/session.js';
import { useNearbyRooms } from '../net/nearby.js';
import { isMuted, setMuted, unlockAudio } from '../net/sounds.js';
import { setCalm, useCalm } from '../settings/calm.js';
import { useThemePref, type ThemePref } from '../workspace/theme.js';
import { plural } from '../history/plural.js';
import { AdSlot } from '../ads/AdSlot.js';
import { ADS, adsLive } from '../ads/config.js';
import { LegalLinks } from '../legal/LegalLinks.js';
import { setConsent, useConsent } from '../legal/consent.js';

type Panel = 'main' | 'play' | 'settings';

/**
 * Главное меню, как в настоящей игре: логотип, короткий столбик больших
 * кнопок и подменю «Играть» и «Настройки» прямо на месте. Подменю живёт в
 * адресе (`?menu=play`), поэтому «назад» в браузере и на телефоне работает.
 * Стрелки ↑↓ ходят по пунктам, Esc возвращает в главное меню.
 */
export default function Landing() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const raw = params.get('menu');
  const panel: Panel = raw === 'play' || raw === 'settings' ? raw : 'main';
  const nearby = useNearbyRooms();
  const menu = useRef<HTMLDivElement>(null);

  const open = (next: Exclude<Panel, 'main'>): void => setParams({ menu: next });
  // Подменю, открытое по прямой ссылке, назад ведёт на главное, а не прочь с сайта.
  const back = (): void => {
    if (window.history.state?.idx > 0) void navigate(-1);
    else setParams({}, { replace: true });
  };
  const join = (room: NearbyRoom): void => void navigate(`/join?code=${room.code}`);

  useEffect(() => focusFirst(menu.current), []);

  // Клавиши слушаем на всём окне: после смены панели фокус может быть где угодно.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && panel !== 'main') {
        event.preventDefault();
        back();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const items = [...(menu.current?.querySelectorAll<HTMLElement>('[data-menu-item]') ?? [])];
      if (items.length === 0) return;
      event.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = at === -1 ? (step === 1 ? 0 : items.length - 1) : (at + step + items.length) % items.length;
      items[next]?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="app-shell on-scene relative isolate flex flex-col items-center overflow-y-auto px-5 pt-4 pb-6 select-none">
      <DoodleField density="full" night />

      <TopBar />

      <main className="relative my-auto grid w-full max-w-md justify-items-center gap-7 py-6">
        <Logo small={panel !== 'main'} />

        <div ref={menu} className="grid w-full">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={panel}
              initial={{ opacity: 0, x: panel === 'main' ? -40 : 40 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: panel === 'main' ? 40 : -40 }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              className="grid w-full gap-4"
              onAnimationComplete={() => focusFirst(menu.current)}
            >
              {panel === 'main' && <MainPanel nearby={nearby ?? []} onOpen={open} onJoin={join} />}
              {panel === 'play' && <PlayPanel nearby={nearby} onJoin={join} onBack={back} />}
              {panel === 'settings' && <SettingsPanel onBack={back} />}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* Баннер — под меню, а не между пунктами: меню остаётся меню. */}
      <AdSlot placement="menu" className="relative mb-4 max-w-md" />

      <footer className="relative grid justify-items-center gap-2">
        <ServerStatus />
        <p className="font-body text-soft text-xs font-bold">↑ ↓ — выбрать · Enter — открыть · Esc — назад</p>
        <LegalLinks className="font-body text-xs font-bold opacity-80" />
      </footer>
    </div>
  );
}

/** Первый пункт панели получает фокус: с клавиатуры можно сразу жать Enter.
 *  На телефоне не трогаем — там фокус только рисует лишнюю рамку. */
function focusFirst(root: HTMLElement | null): void {
  if (!root || window.matchMedia('(pointer: coarse)').matches) return;
  if (root.contains(document.activeElement)) return;
  root.querySelector<HTMLElement>('[data-menu-item]')?.focus({ preventScroll: true });
}

/* ── Шапка: профиль слева, звук справа ─────────────────────────────────── */

function TopBar() {
  const session = useSession();
  const user = session.status === 'ready' ? session.user : null;

  return (
    <div className="relative flex w-full max-w-5xl items-center justify-between gap-3">
      {user ? (
        <Link
          to="/account"
          className="ink-border bg-card text-ink flex min-w-0 items-center gap-2 rounded-full py-1 pr-4 pl-1"
          style={{ boxShadow: '3px 3px 0 #1a1a1a' }}
        >
          <Avatar seed={user.name} color={colorForIndex(0)} size={34} />
          <span className="font-body truncate text-sm font-bold">{user.name}</span>
        </Link>
      ) : (
        <Link
          to="/login?next=%2F"
          className="ink-border bg-card text-ink font-body rounded-full px-4 py-1.5 text-sm font-bold"
          style={{ boxShadow: '3px 3px 0 #1a1a1a' }}
        >
          {session.status === 'loading' ? '…' : 'Войти'}
        </Link>
      )}
      <SoundToggle />
    </div>
  );
}

/* ── Логотип ───────────────────────────────────────────────────────────── */

function Logo({ small }: { small: boolean }) {
  return (
    <motion.header layout className="grid justify-items-center gap-2" transition={{ type: 'spring', stiffness: 300, damping: 28 }}>
      <AnimatePresence initial={false}>
        {!small && (
          <motion.div
            className="flex gap-1"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
          >
            {['Аня', 'Боря', 'Вера'].map((name, index) => (
              <motion.div
                key={name}
                animate={{ y: [0, -8, 0] }}
                transition={{ duration: 2.2, repeat: Infinity, delay: index * 0.3, ease: 'easeInOut' }}
              >
                <Avatar seed={name} color={colorForIndex(index)} size={60} />
              </motion.div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      <motion.h1
        layout
        initial={{ scale: 0.6, rotate: -10, opacity: 0 }}
        animate={{ scale: small ? 0.62 : 1, rotate: -2, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 13 }}
        className="font-pop text-[clamp(3.25rem,13vw,6rem)] leading-none font-black"
        style={{ WebkitTextStroke: '6px #1a1a1a', paintOrder: 'stroke fill', color: '#fff6e9' }}
      >
        Свояк
      </motion.h1>
      {!small && <p className="font-body text-lg font-bold">Своя игра для своей компании</p>}
    </motion.header>
  );
}

/* ── Пункты меню ───────────────────────────────────────────────────────── */

const TONE = {
  lime: 'bg-p5',
  yellow: 'bg-p4',
  teal: 'bg-p3',
  coral: 'bg-p2',
  paper: 'bg-card',
} as const;

interface MenuItemProps {
  title: string;
  hint?: string;
  icon?: DoodleName;
  tone?: keyof typeof TONE;
  big?: boolean;
  to?: string;
  onClick?: () => void;
  tilt?: number;
}

const MotionLink = motion.create(Link);

/** Большая кнопка меню. Наведённый или выбранный стрелками пункт отмечает стрелка-каракуля. */
function MenuItem({ title, hint, icon, tone = 'paper', big = false, to, onClick, tilt = 0 }: MenuItemProps) {
  const body: ReactNode = (
    <>
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 -left-11 hidden -translate-x-2 -translate-y-1/2 -scale-x-100 rotate-[200deg] opacity-0 transition duration-200 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100 sm:block"
      >
        <Doodle name="arrow" size={40} color="#ffc53d" strokeWidth={6} />
      </span>
      {icon && (
        <span className="ink-border bg-card grid size-12 shrink-0 place-items-center rounded-2xl border-[3px]">
          <Doodle name={icon} size={30} strokeWidth={5} />
        </span>
      )}
      <span className="grid min-w-0 flex-1 text-left">
        <span className={`font-pop block font-black ${big ? 'text-3xl' : 'text-xl'}`}>{title}</span>
        {hint && <span className="font-body block text-sm font-bold opacity-80">{hint}</span>}
      </span>
    </>
  );
  const className = `group ink-border text-ink relative flex w-full items-center gap-4 rounded-3xl ${big ? 'px-5 py-5' : 'px-4 py-3'} ${TONE[tone]}`;
  const motionProps = {
    whileHover: { scale: 1.02, y: -3, boxShadow: '9px 10px 0 #1a1a1a' },
    whileTap: { scale: 0.98, x: 5, y: 6, boxShadow: '0px 0px 0 #1a1a1a' },
    style: { boxShadow: '6px 6px 0 #1a1a1a', rotate: tilt },
    transition: { type: 'spring' as const, stiffness: 600, damping: 22 },
  };

  if (to) {
    return (
      <MotionLink to={to} data-menu-item className={className} {...motionProps}>
        {body}
      </MotionLink>
    );
  }
  return (
    <motion.button type="button" data-menu-item onClick={onClick} className={className} {...motionProps}>
      {body}
    </motion.button>
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button
      type="button"
      data-menu-item
      onClick={onBack}
      className="font-body justify-self-center rounded-full px-4 py-2 text-base font-bold underline decoration-2 underline-offset-4 opacity-85 hover:opacity-100"
    >
      ← назад
    </button>
  );
}

function PanelTitle({ children }: { children: ReactNode }) {
  return (
    <h2
      className="font-pop text-center text-2xl font-black"
      style={{ WebkitTextStroke: '3px #1a1a1a', paintOrder: 'stroke fill', color: '#fff6e9' }}
    >
      {children}
    </h2>
  );
}

/* ── Главное ───────────────────────────────────────────────────────────── */

function MainPanel({
  nearby,
  onOpen,
  onJoin,
}: {
  nearby: NearbyRoom[];
  onOpen: (panel: Exclude<Panel, 'main'>) => void;
  onJoin: (room: NearbyRoom) => void;
}) {
  const [first] = nearby;
  return (
    <>
      {/* Комната в этой же Wi-Fi — самое важное на экране гостя. */}
      <AnimatePresence>
        {first && (
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="grid gap-2"
          >
            <p className="font-body text-center text-sm font-bold">
              {nearby.length === 1 ? 'В вашей Wi-Fi открыта игра' : `В вашей Wi-Fi ${plural(nearby.length, ['игра', 'игры', 'игр'])}`}
            </p>
            {nearby.length === 1 ? (
              <NearbyRooms rooms={[first]} onPick={onJoin} />
            ) : (
              <MenuItem title="Выбрать игру рядом" tone="yellow" icon="star" onClick={() => onOpen('play')} />
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <nav className="grid gap-4" aria-label="Главное меню">
        <MenuItem title="Играть" hint="создать игру или войти в чужую" icon="bolt" tone="lime" big tilt={-1} onClick={() => onOpen('play')} />
        <MenuItem title="Мои паки" hint="вопросы, редактор и вечера" icon="question" tone="yellow" to="/editor" tilt={0.6} />
        <MenuItem title="Профиль" hint="аккаунт и способ входа" icon="crown" tone="teal" to="/account" tilt={-0.4} />
        <MenuItem title="Настройки" hint="звук, анимации, тема" icon="spiral" tone="paper" tilt={0.5} onClick={() => onOpen('settings')} />
      </nav>

      <div className="font-body flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm font-bold">
        <Link to="/board" className="underline decoration-2 underline-offset-4 opacity-85 hover:opacity-100">
          Экран для телевизора
        </Link>
        <Link to="/history" className="underline decoration-2 underline-offset-4 opacity-85 hover:opacity-100">
          Зал славы
        </Link>
      </div>
    </>
  );
}

/* ── Играть ────────────────────────────────────────────────────────────── */

function PlayPanel({
  nearby,
  onJoin,
  onBack,
}: {
  nearby: NearbyRoom[] | null;
  onJoin: (room: NearbyRoom) => void;
  onBack: () => void;
}) {
  return (
    <>
      {nearby && nearby.length > 0 && (
        <section className="grid gap-3">
          <PanelTitle>Рядом с вами</PanelTitle>
          <NearbyRooms rooms={nearby} onPick={onJoin} />
        </section>
      )}

      <section className="grid gap-4">
        <PanelTitle>Новая игра</PanelTitle>
        <MenuItem
          title="В одной Wi-Fi"
          hint="все в комнате: гости увидят игру у себя сами"
          icon="wifi"
          tone="lime"
          to="/host?mode=nearby"
          tilt={-0.8}
        />
        <MenuItem
          title="Онлайн"
          hint="гости где угодно: по ссылке, коду или QR"
          icon="globe"
          tone="coral"
          to="/host?mode=online"
          tilt={0.6}
        />
      </section>

      <section className="grid gap-4">
        <PanelTitle>Уже позвали?</PanelTitle>
        <MenuItem title="Войти по коду" hint="шесть цифр с экрана ведущего" icon="check" tone="yellow" to="/join" tilt={-0.5} />
      </section>

      <BackButton onBack={onBack} />
    </>
  );
}

/* ── Настройки ─────────────────────────────────────────────────────────── */

function SettingsPanel({ onBack }: { onBack: () => void }) {
  const [muted, setMutedState] = useState(isMuted);
  const calm = useCalm();
  const [theme, setTheme] = useThemePref();
  const consent = useConsent();

  return (
    <>
      <PanelTitle>Настройки</PanelTitle>
      <div
        className="ink-border bg-card text-ink on-paper grid gap-1 rounded-3xl p-3"
        style={{ boxShadow: '6px 6px 0 #1a1a1a' }}
      >
        <SettingRow
          title="Звук"
          hint="кнопка, верно, мимо и фанфары"
          on={!muted}
          onToggle={() => {
            const next = !muted;
            setMuted(next);
            setMutedState(next);
            if (!next) unlockAudio();
          }}
        />
        <SettingRow
          title="Анимации"
          hint="выключите для слабого ноутбука или трансляции"
          on={!calm}
          onToggle={() => setCalm(!calm)}
        />
        {adsLive(ADS) && (
          <SettingRow
            title="Рекламные cookies"
            hint="баннеры, которые оплачивают сервер"
            on={consent?.ads === true}
            onToggle={() => setConsent(consent?.ads !== true)}
          />
        )}
        <div className="grid gap-2 rounded-2xl px-3 py-3">
          <span className="grid">
            <span className="font-pop text-lg font-black">Тема ведущего</span>
            <span className="font-body text-soft text-sm font-bold">экраны с паками и пультом игры</span>
          </span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Тема ведущего">
            {(
              [
                ['light', 'Светлая'],
                ['dark', 'Тёмная'],
                ['system', 'Как в системе'],
              ] as Array<[ThemePref, string]>
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={theme === value}
                data-menu-item
                onClick={() => setTheme(value)}
                className={`ink-border font-body rounded-xl border-[3px] px-3 py-1.5 text-sm font-bold ${theme === value ? 'bg-p3' : 'bg-paper'}`}
                style={{ boxShadow: theme === value ? '0 0 0 #1a1a1a' : '3px 3px 0 #1a1a1a' }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <BackButton onBack={onBack} />
    </>
  );
}

function SettingRow({ title, hint, on, onToggle }: { title: string; hint: string; on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-menu-item
      onClick={onToggle}
      className="flex items-center gap-4 rounded-2xl px-3 py-3 text-left hover:bg-black/5"
    >
      <span className="grid min-w-0 flex-1">
        <span className="font-pop text-lg font-black">{title}</span>
        <span className="font-body text-soft text-sm font-bold">{hint}</span>
      </span>
      <span
        aria-hidden
        className={`ink-border relative h-8 w-14 shrink-0 rounded-full border-[3px] transition-colors ${on ? 'bg-yes' : 'bg-paper'}`}
      >
        <span
          className={`ink-border bg-card absolute top-0.5 size-5 rounded-full border-[3px] transition-[left] ${on ? 'left-[1.6rem]' : 'left-0.5'}`}
        />
      </span>
    </button>
  );
}
