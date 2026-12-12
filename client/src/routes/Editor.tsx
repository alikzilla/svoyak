import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Download, FileArchive, Loader2 } from 'lucide-react';
import type { Pack } from '@svoyak/shared';
import { downloadPack } from '../editor/api.js';
import { PackEditor } from '../editor/PackEditor.js';
import { useAutosave, type SaveState } from '../editor/useAutosave.js';
import { EditingPackProvider } from '../library/EditingPack.js';
import { FolderBar } from '../library/FolderBar.js';
import { MediaUrlProvider } from '../library/MediaUrlContext.js';
import { PackList } from '../library/PackList.js';
import { cloudPackStore, localPackStore, type PackRef, type PackStore } from '../library/packStore.js';
import { missingNotice, savePackAsFile } from '../library/saveFile.js';
import { getFolderState, type FolderState } from '../local/folder.js';
import { pruneLocalMedia, readLocalMedia, readLocalPack } from '../local/localPacks.js';
import { Shell } from '../workspace/Shell.js';
import { Notice } from '../workspace/ui.js';

export default function Editor() {
  const { packId, folder } = useParams();
  if (folder !== undefined) return <LocalPackScreen folder={folder} />;
  return packId ? <CloudPackScreen packId={packId} /> : <PackList />;
}

const NO_FOLDER_IDS = new Set<string>();

const backLink = (
  <Link
    to="/editor"
    className="text-ws-soft hover:text-ws-fg inline-flex w-fit items-center gap-1.5 text-sm font-medium no-underline"
  >
    <ArrowLeft size={16} aria-hidden />
    Все паки
  </Link>
);

function CloudPackScreen({ packId }: { packId: string }) {
  const packRef = useMemo<PackRef>(() => ({ location: 'cloud', id: packId }), [packId]);
  return <PackScreen key={packId} store={cloudPackStore} packRef={packRef} />;
}

/** Пак из папки на диске: сначала нужна сама папка и разрешение на неё. */
function LocalPackScreen({ folder }: { folder: string }) {
  const [state, setState] = useState<FolderState | null>(null);
  const refresh = useCallback(async () => setState(await getFolderState()), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const root = state?.status === 'ready' ? state.handle : null;
  const store = useMemo(() => (root ? localPackStore(root) : null), [root]);
  const packRef = useMemo<PackRef>(() => ({ location: 'local', id: '', folder }), [folder]);
  const resolve = useCallback(
    async (src: string): Promise<string | null> => {
      if (!root) return null;
      if (!src.startsWith('media/')) return src; // внешняя ссылка — как есть
      const file = await readLocalMedia(root, folder, src);
      return file ? URL.createObjectURL(file) : null;
    },
    [root, folder],
  );
  // Удалённые из пака медиа подчищаем при уходе — по тому, что записано на диск.
  const onLeave = useCallback(
    (saved: Promise<void>) => {
      if (!root) return;
      void saved
        .then(() => readLocalPack(root, folder))
        .then((pack) => pruneLocalMedia(root, folder, pack))
        .catch(() => undefined);
    },
    [root, folder],
  );

  if (!state) return <LoadingScreen />;
  if (!store) {
    return (
      <Shell>
        <div className="grid gap-4">
          {backLink}
          <p className="text-ws-soft text-sm">Пак «{folder}» лежит в папке на этом устройстве.</p>
          <FolderBar
            folder={state}
            folderError={null}
            archives={[]}
            takenIds={NO_FOLDER_IDS}
            onChanged={refresh}
            onError={() => undefined}
          />
        </div>
      </Shell>
    );
  }
  return (
    <MediaUrlProvider resolve={resolve}>
      <PackScreen key={folder} store={store} packRef={packRef} onLeave={onLeave} />
    </MediaUrlProvider>
  );
}

function LoadingScreen() {
  return (
    <Shell>
      <div className="grid gap-4" aria-busy>
        {backLink}
        <div className="bg-ws-sunken h-9 w-80 animate-pulse rounded-lg" />
        <div className="ws-card h-64 animate-pulse" />
      </div>
    </Shell>
  );
}

/* ── Один пак ─────────────────────────────────────────────────────────── */

function PackScreen({
  store,
  packRef,
  onLeave,
}: {
  store: PackStore;
  packRef: PackRef;
  /** При уходе из редактора; `saved` — когда допишутся все сохранения. */
  onLeave?: (saved: Promise<void>) => void;
}) {
  const [pack, setPack] = useState<Pack | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fileState, setFileState] = useState<{ busy: boolean; note: string | null }>({ busy: false, note: null });
  // Сохранения идут по очереди: более старое не перепишет более новое.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const save = useCallback(
    (next: Pack) => {
      const result = queue.current.then(() => store.save(packRef, next));
      queue.current = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
    [store, packRef],
  );
  const { state, issues, error, saveNow } = useAutosave(pack, save);
  const ref = useMemo<PackRef>(() => ({ ...packRef, id: pack?.id ?? packRef.id }), [packRef, pack?.id]);

  useEffect(() => {
    void store
      .load(packRef)
      .then(setPack)
      .catch((cause: unknown) =>
        setLoadError(
          cause instanceof Error && cause.name === 'NotFoundError'
            ? 'Пак не найден: возможно, его папку переименовали или удалили.'
            : cause instanceof Error
              ? cause.message
              : 'Пак не найден',
        ),
      );
  }, [store, packRef]);

  const leave = useRef(onLeave);
  leave.current = onLeave;
  useEffect(
    () => () => {
      // После очистки autosave: её последнее сохранение уже в очереди.
      queueMicrotask(() => leave.current?.(queue.current));
    },
    [],
  );

  const saveFile = (current: Pack): void => {
    setFileState({ busy: true, note: null });
    void savePackAsFile(store, ref, current)
      .then((missing) => setFileState({ busy: false, note: missing > 0 ? missingNotice(missing) : null }))
      .catch((cause: unknown) =>
        setFileState({ busy: false, note: cause instanceof Error ? cause.message : 'Не удалось сохранить файл' }),
      );
  };

  if (loadError) {
    return (
      <Shell>
        <div className="grid gap-4">
          {backLink}
          <Notice>{loadError}</Notice>
        </div>
      </Shell>
    );
  }

  if (!pack) return <LoadingScreen />;

  return (
    <EditingPackProvider store={store} packRef={ref}>
      <Shell aside={<SaveStatus state={state} error={error} onRetry={saveNow} />}>
        <div className="mb-6 grid gap-3">
          <span className="flex flex-wrap items-center gap-3">
            {backLink}
            <span className="ws-badge">
              {store.location === 'cloud' ? (
                <>
                  <span aria-hidden>☁</span> облако
                </>
              ) : (
                <>
                  <span aria-hidden>💻</span> на устройстве · {packRef.folder}
                </>
              )}
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="min-w-56 flex-1">
              <span className="sr-only">Название пака</span>
              <input
                className="ws-input-bare text-[1.625rem] leading-tight font-semibold tracking-tight"
                value={pack.title}
                placeholder="Название пака"
                onChange={(event) => setPack({ ...pack, title: event.target.value })}
              />
            </label>
            <button type="button" disabled={fileState.busy} onClick={() => saveFile(pack)} className="ws-btn">
              {fileState.busy ? <Loader2 className="animate-spin" aria-hidden /> : <FileArchive aria-hidden />}
              Сохранить файлом
            </button>
            {store.location === 'cloud' && (
              <button type="button" onClick={() => downloadPack(pack)} className="ws-btn">
                <Download aria-hidden />
                Скачать JSON
              </button>
            )}
          </div>
          {fileState.note && (
            <Notice tone="warn" action={
              <button type="button" onClick={() => setFileState({ busy: false, note: null })} className="ws-btn ws-btn-ghost ws-btn-sm">
                Скрыть
              </button>
            }>
              {fileState.note}
            </Notice>
          )}
        </div>

        <PackEditor pack={pack} issues={issues} onChange={setPack} />
      </Shell>
    </EditingPackProvider>
  );
}

function SaveStatus({ state, error, onRetry }: { state: SaveState; error: string | null; onRetry: () => void }) {
  if (state === 'error') {
    return (
      <span className="flex items-center gap-2">
        <span role="status" className="text-ws-no-ink text-[0.8125rem] font-medium" title={error ?? undefined}>
          Не сохранилось
        </span>
        <button type="button" onClick={onRetry} className="ws-btn ws-btn-sm">
          Повторить
        </button>
      </span>
    );
  }
  return (
    <span role="status" aria-live="polite" className="text-ws-faint flex items-center gap-1.5 text-[0.8125rem]">
      {state === 'saving' && (
        <>
          <Loader2 size={14} className="animate-spin" aria-hidden />
          Сохраняем…
        </>
      )}
      {state === 'saved' && (
        <>
          <Check size={14} className="text-ws-yes-ink" aria-hidden />
          Сохранено
        </>
      )}
      {state === 'idle' && <span className="hidden sm:inline">Правки сохраняются сами</span>}
    </span>
  );
}
