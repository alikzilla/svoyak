import { useEffect, useId, useRef, useState } from 'react';
import { CloudUpload, HardDriveDownload, Loader2 } from 'lucide-react';
import { Notice, Segmented } from '../workspace/ui.js';
import {
  LeftoverCloudCopyError,
  retryOverLeftover,
  toCloud,
  toDevice,
  transferDeps,
  type TransferMode,
} from './transfer.js';

export type TransferDirection = 'toCloud' | 'toDevice';

const ALREADY_IN_CLOUD = 'Такой пак уже в облаке';

/**
 * Кнопка «В облако» / «На устройство» и окно переноса: «Перенести» удаляет
 * исходник только после того, как копия целиком на месте и проверена;
 * «Скопировать» исходник не трогает.
 */
export function TransferDialog({
  direction,
  title,
  source,
  root,
  onDone,
}: {
  direction: TransferDirection;
  /** Название пака — для текста окна. */
  title: string;
  /** Папка локального пака (`toCloud`) или id облачного (`toDevice`). */
  source: string;
  root: FileSystemDirectoryHandle;
  onDone: (note: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [mode, setMode] = useState<TransferMode>('move');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** В облаке осталась недоделанная копия от прерванного переноса. */
  const [leftover, setLeftover] = useState(false);

  // Закрытая посреди переноса вкладка оставила бы недоделанную копию.
  useEffect(() => {
    if (!running) return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      // Старые браузеры спрашивают, только если задан returnValue.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [running]);

  const toCloudSide = direction === 'toCloud';
  const where = toCloudSide ? 'в облако' : 'на устройство';
  const from = toCloudSide ? 'Папка на устройстве' : 'Пак в облаке';

  const open = (): void => {
    setMode('move');
    setError(null);
    setLeftover(false);
    setProgress(null);
    dialog.current?.showModal();
  };

  /** `overLeftover` — сначала удалить недоделанную копию в облаке, потом перенести. */
  const run = (chosen: TransferMode, overLeftover = false): void => {
    setMode(chosen);
    setRunning(true);
    setError(null);
    setLeftover(false);
    setProgress(null);
    const deps = transferDeps(root);
    const onProgress = (done: number, total: number): void => setProgress({ done, total });
    const task = !toCloudSide
      ? toDevice(deps, source, chosen, onProgress).then((result) => result.pack)
      : overLeftover
        ? retryOverLeftover(deps, source, onProgress)
        : toCloud(deps, source, chosen, onProgress);
    void task
      .then((pack) => {
        dialog.current?.close();
        onDone(`${chosen === 'move' ? 'Перенесён' : 'Скопирован'} ${where}: «${pack.title}»`);
      })
      .catch((cause: unknown) => {
        setLeftover(cause instanceof LeftoverCloudCopyError);
        setError(cause instanceof Error ? cause.message : 'Не удалось перенести пак');
      })
      .finally(() => setRunning(false));
  };

  const verb = mode === 'move' ? 'Перенести' : 'Скопировать';

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="ws-btn ws-btn-ghost ws-btn-sm"
        title={toCloudSide ? 'Перенести или скопировать пак в облако' : 'Перенести или скопировать пак в папку на устройстве'}
      >
        {toCloudSide ? <CloudUpload aria-hidden /> : <HardDriveDownload aria-hidden />}
        {toCloudSide ? 'В облако' : 'На устройство'}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="ws-dialog"
        // Пока идёт перенос, окно не закрывается: иначе не видно, чем он кончился.
        onCancel={(event) => {
          if (running) event.preventDefault();
        }}
      >
        <h2 id={titleId} className="text-[1.25rem] leading-tight font-semibold">
          «{title}» {where}
        </h2>
        <div className="text-ws-soft mt-3 grid gap-3">
          <Segmented
            label="Что сделать"
            value={mode}
            options={[
              { value: 'move', label: 'Перенести' },
              { value: 'copy', label: 'Скопировать' },
            ]}
            onChange={(next) => !running && setMode(next)}
          />
          <p className="text-sm">
            {mode === 'move'
              ? `${from} удалится, когда копия целиком окажется ${toCloudSide ? 'в облаке' : 'на устройстве'} и пройдёт проверку.`
              : `Появится «${title} (копия)», исходник останется на месте.`}
          </p>
          {running && (
            <p role="status" aria-live="polite" className="num flex items-center gap-2 text-sm font-medium">
              <Loader2 size={16} className="animate-spin" aria-hidden />
              {progress && progress.total > 0 ? `Файлы: ${progress.done} из ${progress.total}` : 'Готовим…'}
            </p>
          )}
          {error && (
            <Notice
              action={
                leftover ? (
                  <button type="button" onClick={() => run('move', true)} className="ws-btn ws-btn-sm">
                    Удалить недоделанную копию и повторить
                  </button>
                ) : mode === 'move' && error === ALREADY_IN_CLOUD ? (
                  <button type="button" onClick={() => run('copy')} className="ws-btn ws-btn-sm">
                    Скопировать
                  </button>
                ) : undefined
              }
            >
              {error}
            </Notice>
          )}
        </div>
        <form method="dialog" className="mt-6 flex flex-wrap justify-end gap-2">
          <button className="ws-btn" disabled={running}>
            {error ? 'Закрыть' : 'Отмена'}
          </button>
          <button type="button" disabled={running} onClick={() => run(mode)} className="ws-btn ws-btn-primary">
            {running ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {verb}
          </button>
        </form>
      </dialog>
    </>
  );
}
