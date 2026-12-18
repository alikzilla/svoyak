import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useSession } from '../account/session.js';
import { Shell } from '../workspace/Shell.js';
import { Notice } from '../workspace/ui.js';

/**
 * Экраны ведущего — только после входа в аккаунт: у каждого ведущего свои
 * паки и игры. Игрокам и общему экрану аккаунт не нужен.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const session = useSession();
  const location = useLocation();

  if (session.status === 'loading') return null;
  if (session.status === 'offline') {
    return (
      <Shell>
        <div className="mx-auto w-full max-w-sm py-16">
          <Notice tone="error">Нет связи с сервером. Проверьте интернет и обновите страницу.</Notice>
        </div>
      </Shell>
    );
  }
  if (!session.user) {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <>{children}</>;
}
