import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { ACCOUNT_LIMITS } from '@svoyak/shared';
import { login, register, safeNext, useSession } from '../account/session.js';
import { Shell } from '../workspace/Shell.js';
import { Notice, Segmented } from '../workspace/ui.js';
import { LegalLinks } from '../legal/LegalLinks.js';

type Mode = 'login' | 'register';

/** Значок Google по их правилам: цветная «G» на белом. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.4 5.7c4.3-4 6.9-9.9 6.9-17.2z" />
      <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.8l7.9-6.2z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.2C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}

/** Яблоко Apple: одноцветное, по их правилам для кнопки «Войти с Apple». */
function AppleMark() {
  return (
    <svg width="16" height="18" viewBox="0 0 814 1000" aria-hidden fill="currentColor">
      <path d="M788 341c-6 4-108 62-108 190 0 149 131 201 135 203-1 3-21 72-69 142-43 62-88 123-156 123s-86-40-164-40c-77 0-104 41-167 41s-106-57-156-127C45 791 0 666 0 548c0-191 124-292 246-292 65 0 119 43 160 43 39 0 100-46 174-46 28 0 130 3 208 88zM554 159c31-36 52-87 52-137 0-7-1-14-2-20-50 2-109 33-145 75-28 32-54 83-54 134 0 8 1 15 2 18 3 1 9 2 14 2 45 0 101-30 133-72z" />
    </svg>
  );
}

/** Вход и регистрация ведущего. Игрокам сюда не нужно — им хватает кода комнаты. */
export default function Login() {
  const session = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [mode, setMode] = useState<Mode>(params.get('mode') === 'register' ? 'register' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(params.get('error'));
  const [busy, setBusy] = useState(false);

  if (session.status === 'loading') return null;
  if (session.status === 'ready' && session.user) return <Navigate to={next} replace />;

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'register') await register(email, password, name);
      else await login(email, password);
      navigate(next, { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не получилось');
    } finally {
      setBusy(false);
    }
  };

  const switchTo = (target: Mode): void => {
    setMode(target);
    setError(null);
  };

  return (
    <Shell>
      <div className="mx-auto grid w-full max-w-sm gap-5 py-10 sm:py-16">
        <div className="grid gap-2">
          <h1 className="text-2xl font-semibold">{mode === 'login' ? 'Вход для ведущего' : 'Регистрация ведущего'}</h1>
          <p className="ws-help">
            В аккаунте живут ваши паки, игры и история вечеров. Игрокам аккаунт не нужен: они входят по коду комнаты.
          </p>
        </div>

        <Segmented
          label="Вход или регистрация"
          value={mode}
          options={[
            { value: 'login', label: 'Вход' },
            { value: 'register', label: 'Регистрация' },
          ]}
          onChange={switchTo}
        />

        {session.status === 'offline' && (
          <Notice tone="error">Нет связи с сервером. Проверьте интернет и обновите страницу.</Notice>
        )}

        <form onSubmit={(event) => void submit(event)} className="ws-card grid gap-4 p-5">
          {mode === 'register' && (
            <label className="grid gap-1.5">
              <span className="ws-label">Имя</span>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
                maxLength={ACCOUNT_LIMITS.name[1]}
                required
                className="ws-input"
              />
            </label>
          )}
          <label className="grid gap-1.5">
            <span className="ws-label">Почта</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              autoFocus
              required
              className="ws-input"
            />
          </label>
          <label className="grid gap-1.5">
            <span className="ws-label">Пароль</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={mode === 'register' ? ACCOUNT_LIMITS.password[0] : undefined}
              required
              className="ws-input"
            />
            {mode === 'register' && (
              <span className="ws-help">Не короче {ACCOUNT_LIMITS.password[0]} символов.</span>
            )}
          </label>
          {error && <Notice tone="error">{error}</Notice>}
          <button type="submit" disabled={busy} className="ws-btn ws-btn-primary">
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            {mode === 'login' ? 'Войти' : 'Создать аккаунт'}
          </button>
        </form>

        {session.status === 'ready' && (session.google || session.apple) && (
          <div className="grid gap-2">
            {session.apple && (
              <a
                href={`/api/auth/apple?next=${encodeURIComponent(next)}`}
                className="ws-btn border-black bg-black text-white no-underline hover:bg-neutral-800"
              >
                <AppleMark />
                Войти с Apple
              </a>
            )}
            {session.google && (
              <a href={`/api/auth/google?next=${encodeURIComponent(next)}`} className="ws-btn no-underline">
                <GoogleMark />
                Продолжить с Google
              </a>
            )}
          </div>
        )}

        <p className="ws-help">
          Входя или создавая аккаунт, в том числе через Google или Apple, вы принимаете{' '}
          <Link to="/terms" className="underline">
            пользовательское соглашение
          </Link>{' '}
          и соглашаетесь на обработку данных по{' '}
          <Link to="/privacy" className="underline">
            политике конфиденциальности
          </Link>
          .
        </p>

        <Link to="/join" className="ws-help underline">
          Я игрок — войти в комнату по коду
        </Link>
        <LegalLinks className="ws-help" />
      </div>
    </Shell>
  );
}
