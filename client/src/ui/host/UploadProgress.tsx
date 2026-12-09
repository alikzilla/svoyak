import { useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, FolderOpen, Loader2, RefreshCw, Unlock } from 'lucide-react';
import { uploadActions, useUploadsState, type UploadsState } from '../../local/useUploads.js';
import { Notice } from '../../workspace/ui.js';

const fileName = (url: string): string => decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));

/** Что мешает заливке и что с этим сделать. null — ничего не мешает. */
function UploadAlerts({ uploads }: { uploads: UploadsState }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const act = (action: () => Promise<void>): void => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };

  const items: ReactNode[] = [];
  const { status, needs, phase, message } = uploads;

  if (phase === 'stopped') {
    items.push(
      <Notice key="stopped" tone="info">
        Заливка медиа остановлена: {message}
      </Notice>,
    );
  } else if (phase === 'error') {
    items.push(
      <Notice
        key="error"
        action={
          <button type="button" className="ws-btn ws-btn-sm" onClick={uploadActions.retry}>
            Повторить
          </button>
        }
      >
        Не удалось проверить, что уже залито: {message}
      </Notice>,
    );
  } else if (message) {
    items.push(<Notice key="message">{message}</Notice>);
  }

  if (phase === 'waiting' && needs) {
    items.push(
      <Notice key="needs" tone="warn">
        <div className="grid gap-2">
          <p>Страница перезагрузилась — чтобы долить медиа в облако, нужны файлы паков.</p>
          <div className="flex flex-wrap gap-2">
            {needs.permission !== null && (
              <button
                type="button"
                disabled={busy}
                className="ws-btn ws-btn-sm ws-btn-primary"
                onClick={() => act(uploadActions.grantFolder)}
              >
                <Unlock aria-hidden />
                Открыть доступ к папке «{needs.permission}»
              </button>
            )}
            {needs.files.map((source) => (
              <button
                key={source.packId}
                type="button"
                disabled={busy}
                className="ws-btn ws-btn-sm"
                onClick={() => fileInput.current?.click()}
              >
                <FolderOpen aria-hidden />
                Открыть файл пака «{source.title ?? source.packId}» снова
              </button>
            ))}
            <button type="button" disabled={busy} className="ws-btn ws-btn-sm ws-btn-ghost" onClick={uploadActions.skipMissing}>
              Продолжить без них
            </button>
          </div>
          {needs.noFolder && (
            <p className="text-[0.8125rem]">
              Папку с паками в этом браузере не найти — выберите её в разделе «Паки» и нажмите «Повторить».
            </p>
          )}
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".svoyak,.siq"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) act(() => uploadActions.openPackFile(file));
          }}
        />
      </Notice>,
    );
  }

  if (status && status.failed.length > 0 && phase !== 'running' && phase !== 'checking') {
    items.push(
      <Notice
        key="failed"
        action={
          phase === 'stopped' ? undefined : (
            <button type="button" className="ws-btn ws-btn-sm" onClick={uploadActions.retry}>
              <RefreshCw aria-hidden />
              Повторить
            </button>
          )
        }
      >
        не загрузились: {status.failed.map(fileName).join(', ')}
      </Notice>,
    );
  }

  return items.length > 0 ? <div className="grid gap-2">{items}</div> : null;
}

function Bar({ done, total }: { done: number; total: number }) {
  const share = total === 0 ? 1 : done / total;
  return (
    <div
      className="bg-ws-sunken h-1.5 overflow-hidden rounded-full"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-label="Заливка медиа"
    >
      <div className="bg-ws-accent h-full rounded-full transition-[width]" style={{ width: `${share * 100}%` }} />
    </div>
  );
}

/**
 * Заливка медиа паков с устройства: «Медиа: 120 из 300», что не залилось и что
 * сделать, если страница перезагрузилась. `card` — для лобби, `chip` — счётчик
 * в верхней полосе игры, `alerts` — только то, что требует внимания.
 */
export function UploadProgress({ mode = 'card' }: { mode?: 'card' | 'chip' | 'alerts' }) {
  const uploads = useUploadsState();
  const { status, phase } = uploads;
  if (!uploads.local || !status) return null;
  if (status.total === 0 && phase !== 'stopped') return null;

  const active = phase === 'running' || phase === 'checking';
  const complete = status.done === status.total;
  const counter = `Медиа: ${status.done} из ${status.total}`;

  if (mode === 'chip') {
    return (
      <span
        className={`ws-badge num ${complete ? 'ws-badge-yes' : status.failed.length > 0 || phase === 'waiting' ? 'ws-badge-warn' : ''}`}
        title={complete ? 'Все медиа в облаке' : 'Медиа паков с устройства заливаются в облако'}
      >
        {active && <Loader2 size={12} className="animate-spin" aria-hidden />}
        {counter}
      </span>
    );
  }

  if (mode === 'alerts') return <UploadAlerts uploads={uploads} />;

  return (
    <section className="ws-card" aria-label="Медиа паков с устройства">
      <header className="ws-card-head">
        <h2 className="ws-card-title">Медиа с устройства</h2>
        <span className="text-ws-soft num ml-auto flex items-center gap-1.5 text-[0.8125rem]">
          {active && <Loader2 size={14} className="animate-spin" aria-hidden />}
          {complete && <CheckCircle2 size={14} className="text-ws-yes-ink" aria-hidden />}
          {counter}
        </span>
      </header>
      <div className="grid gap-3 p-4 sm:p-5">
        <Bar done={status.done} total={status.total} />
        <p className="text-ws-faint text-[0.8125rem] empty:hidden">
          {complete
            ? 'Все картинки, звуки и видео в облаке — табло и телефоны их покажут.'
            : phase === 'checking'
              ? 'Проверяем, что уже в облаке…'
              : phase === 'running'
                ? 'Заливаются в порядке игры: сначала первый раунд. Закроете вкладку — докачаем, когда вернётесь в комнату.'
                : null}
        </p>
        <UploadAlerts uploads={uploads} />
      </div>
    </section>
  );
}
