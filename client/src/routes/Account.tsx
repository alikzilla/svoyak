import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, LogOut } from 'lucide-react';
import { claimLegacy, logout, useSession } from '../account/session.js';
import { PageHeader, Shell } from '../workspace/Shell.js';
import { Notice } from '../workspace/ui.js';

const METHOD_LABEL = { password: 'почта и пароль', google: 'Google', apple: 'Apple' } as const;

/** Профиль ведущего: кто вошёл, выход и перенос библиотеки времён пароля ведущего. */
export default function Account() {
  const session = useSession();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [claimed, setClaimed] = useState(false);
  const [busy, setBusy] = useState(false);

  if (session.status !== 'ready' || !session.user) return null;
  const { user } = session;

  const claim = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await claimLegacy(password);
      setClaimed(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не получилось');
    } finally {
      setBusy(false);
    }
  };

  const signOut = async (): Promise<void> => {
    await logout().catch(() => undefined);
    navigate('/', { replace: true });
  };

  return (
    <Shell>
      <PageHeader
        title="Профиль"
        actions={
          <button type="button" onClick={() => void signOut()} className="ws-btn">
            <LogOut aria-hidden />
            Выйти
          </button>
        }
      />
      <div className="grid max-w-xl gap-6">
        <dl className="ws-card grid gap-3 p-5 sm:grid-cols-[10rem_1fr]">
          <dt className="ws-label">Имя</dt>
          <dd>{user.name}</dd>
          <dt className="ws-label">Почта</dt>
          <dd>{user.email}</dd>
          <dt className="ws-label">Вход</dt>
          <dd>{user.methods.map((method) => METHOD_LABEL[method]).join(', ')}</dd>
        </dl>

        {claimed && <Notice tone="info">Готово: старые паки, игры и история теперь в вашем аккаунте.</Notice>}

        {session.legacyAvailable && !claimed && (
          <form onSubmit={(event) => void claim(event)} className="ws-card grid gap-4 p-5">
            <div className="grid gap-1">
              <h2 className="text-lg font-semibold">Забрать старую библиотеку</h2>
              <p className="ws-help">
                До аккаунтов паки и игры на этом сайте были общими и закрывались паролем ведущего. Введите тот пароль,
                и они переедут в ваш аккаунт. Это можно сделать один раз; паки, созданные в аккаунте до переноса,
                останутся в прежней библиотеке и будут не видны.
              </p>
            </div>
            <label className="grid gap-1.5">
              <span className="ws-label">Старый пароль ведущего</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="off"
                required
                className="ws-input"
              />
            </label>
            {error && <Notice tone="error">{error}</Notice>}
            <button type="submit" disabled={busy || password === ''} className="ws-btn ws-btn-primary justify-self-start">
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              Перенести
            </button>
          </form>
        )}
      </div>
    </Shell>
  );
}
