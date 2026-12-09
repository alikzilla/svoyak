import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, LockKeyhole } from 'lucide-react';
import { Shell } from '../workspace/Shell.js';
import { Notice } from '../workspace/ui.js';

type Status = 'checking' | 'open' | 'locked' | 'offline';

/**
 * Экраны ведущего на сайте в интернете закрыты паролем: редактор показывает
 * ответы, а комнату может создать только ведущий. Игрокам и общему экрану
 * пароль не нужен. Если пароль на сервере не задан (запуск дома), ворота
 * открыты сразу.
 */
export function HostGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('checking');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetch('/api/session')
      .then(async (response) => {
        const body = (await response.json()) as { required: boolean; authed: boolean };
        if (alive) setStatus(!body.required || body.authed ? 'open' : 'locked');
      })
      .catch(() => {
        if (alive) setStatus('offline');
      });
    return () => {
      alive = false;
    };
  }, []);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (response.ok) {
        setStatus('open');
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? 'Не удалось войти');
    } catch {
      setError('Нет связи с сервером');
    } finally {
      setBusy(false);
    }
  };

  if (status === 'open') return <>{children}</>;
  if (status === 'checking') return null;

  return (
    <Shell>
      <div className="mx-auto grid w-full max-w-sm gap-5 py-16">
        <div className="grid justify-items-start gap-2">
          <LockKeyhole size={28} aria-hidden className="text-ws-soft" />
          <h1 className="text-2xl font-semibold">Вход для ведущего</h1>
          <p className="ws-help">
            Паки, игры и создание комнат — только для ведущего. Игроки входят без пароля, по коду комнаты.
          </p>
        </div>

        {status === 'offline' ? (
          <Notice tone="error">Нет связи с сервером. Проверьте интернет и обновите страницу.</Notice>
        ) : (
          <form onSubmit={(event) => void submit(event)} className="ws-card grid gap-4 p-5">
            <label className="grid gap-1.5">
              <span className="ws-label">Пароль</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                autoFocus
                required
                className="ws-input"
              />
            </label>
            {error && <Notice tone="error">{error}</Notice>}
            <button type="submit" disabled={busy || password === ''} className="ws-btn ws-btn-primary">
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              Войти
            </button>
          </form>
        )}

        <Link to="/join" className="ws-help underline">
          Я игрок — войти в комнату по коду
        </Link>
      </div>
    </Shell>
  );
}
