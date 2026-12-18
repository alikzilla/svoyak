import { lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import './design/fonts.js';
import './index.css';
import { RouteError } from './ui/RouteError.js';
import { AuthGate } from './ui/AuthGate.js';
import { applyCalm, readCalm, useCalm } from './settings/calm.js';
import { CookieBanner } from './legal/CookieBanner.js';

// Каждый экран — свой чанк: телефон игрока не качает редактор, перетаскивание
// и стиль-гид, которые ему никогда не понадобятся.
const Landing = lazy(() => import('./routes/Landing.js'));
const Host = lazy(() => import('./routes/Host.js'));
const Join = lazy(() => import('./routes/Join.js'));
const Play = lazy(() => import('./routes/Play.js'));
const Board = lazy(() => import('./routes/Board.js'));
const Editor = lazy(() => import('./routes/Editor.js'));
const Games = lazy(() => import('./routes/Games.js'));
const Style = lazy(() => import('./routes/Style.js'));
const History = lazy(() => import('./routes/History.js'));
const Login = lazy(() => import('./routes/Login.js'));
const Account = lazy(() => import('./routes/Account.js'));
const Legal = lazy(() => import('./routes/Legal.js'));

/** Пока чанк экрана грузится, виден фон страницы — без мигающих заглушек. */
const page = (screen: ReactNode): ReactNode => <Suspense fallback={null}>{screen}</Suspense>;
/** Экран ведущего: только после входа в аккаунт. */
const hostPage = (screen: ReactNode): ReactNode => page(<AuthGate>{screen}</AuthGate>);

const router = createBrowserRouter([
  {
    // Общая граница ошибок: упавший экран и неизвестный адрес показывают
    // понятную страницу, а не белый лист.
    errorElement: <RouteError />,
    // Баннер cookies — поверх любого экрана, кроме игровых (см. CookieBanner).
    element: (
      <>
        <Outlet />
        <CookieBanner />
      </>
    ),
    children: [
      { path: '/', element: page(<Landing />) },
      { path: '/host', element: hostPage(<Host />) },
      { path: '/join', element: page(<Join />) },
      { path: '/play', element: page(<Play />) },
      { path: '/board', element: page(<Board />) },
      { path: '/editor', element: hostPage(<Editor />) },
      { path: '/editor/local/:folder', element: hostPage(<Editor />) },
      { path: '/editor/:packId', element: hostPage(<Editor />) },
      { path: '/games', element: hostPage(<Games />) },
      { path: '/style', element: page(<Style />) },
      { path: '/history', element: hostPage(<History />) },
      { path: '/login', element: page(<Login />) },
      { path: '/account', element: hostPage(<Account />) },
      { path: '/privacy', element: page(<Legal doc="privacy" />) },
      { path: '/terms', element: page(<Legal doc="terms" />) },
      { path: '/cookies', element: page(<Legal doc="cookies" />) },
      { path: '/contacts', element: page(<Legal doc="contacts" />) },
    ],
  },
]);

/** Спокойный режим из настроек гасит пружины framer-motion на всех экранах. */
function App() {
  const calm = useCalm();
  return (
    <MotionConfig reducedMotion={calm ? 'always' : 'user'}>
      <RouterProvider router={router} />
    </MotionConfig>
  );
}

applyCalm(readCalm());

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Не найден корневой элемент #root');

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
