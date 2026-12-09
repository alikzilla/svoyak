import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Check, FileArchive, FileJson, Library, Loader2, PackageOpen, Plus, Trash2, X } from 'lucide-react';
import { createPack, importPackFile, importSiqFile, type ImportEntry } from '../editor/api.js';
import { questionsWord, roundsWord, themesWord } from '../ui/host/GameSetup.js';
import { PageHeader, Shell } from '../workspace/Shell.js';
import { ConfirmDelete, EmptyState, Notice } from '../workspace/ui.js';
import { FolderBar, localPackPath } from './FolderBar.js';
import { cloudPackStore, localPackStore, type PackStore } from './packStore.js';
import { missingNotice, savePackAsFile } from './saveFile.js';
import { TransferDialog } from './TransferDialog.js';
import { useLibrary, type LibraryEntry } from './useLibrary.js';

const DATE = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });

const entryKey = (entry: LibraryEntry): string => `${entry.ref.location}:${entry.ref.folder ?? entry.ref.id}`;

/** Список паков: облачные (☁) и с этого устройства (💻) вместе. */
export function PackList() {
  const navigate = useNavigate();
  const library = useLibrary();
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [report, setReport] = useState<ImportEntry[] | null>(null);
  const [busy, setBusy] = useState<'create' | 'json' | 'siq' | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [siqProgress, setSiqProgress] = useState<{ done: number; total: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const siqInput = useRef<HTMLInputElement>(null);

  const root = library.folder.status === 'ready' && !library.folderError ? library.folder.handle : null;
  const storeFor = (entry: LibraryEntry): PackStore | null =>
    entry.ref.location === 'cloud' ? cloudPackStore : root && localPackStore(root);
  const takenIds = new Set(library.entries.map((entry) => entry.ref.id).filter(Boolean));

  const reload = (): void => void library.refresh();

  const create = (): void => {
    setBusy('create');
    void createPack('Новый пак')
      .then((pack) => navigate(`/editor/${pack.id}`))
      .catch((cause: unknown) => {
        setBusy(null);
        setError(cause instanceof Error ? cause.message : 'Не удалось создать пак');
      });
  };

  const saveFile = (entry: LibraryEntry): void => {
    const store = storeFor(entry);
    if (!store) return;
    const key = entryKey(entry);
    setSaving(key);
    setError(null);
    setInfo(null);
    void store
      .load(entry.ref)
      .then((pack) => savePackAsFile(store, entry.ref, pack))
      .then((missing) => setInfo(missing > 0 ? missingNotice(missing) : null))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Не удалось сохранить файл'))
      .finally(() => setSaving(null));
  };

  const remove = (entry: LibraryEntry): void => {
    const store = storeFor(entry);
    if (!store) return;
    void store
      .remove(entry.ref)
      .then(reload)
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Не удалось удалить пак'));
  };

  const actions = (
    <>
      <button type="button" disabled={busy !== null} onClick={() => fileInput.current?.click()} className="ws-btn">
        <FileJson aria-hidden />
        Импорт JSON
      </button>
      <button type="button" disabled={busy !== null} onClick={() => siqInput.current?.click()} className="ws-btn">
        {busy === 'siq' ? <Loader2 className="animate-spin" aria-hidden /> : <PackageOpen aria-hidden />}
        {busy !== 'siq'
          ? 'Импорт из SIGame'
          : siqProgress && siqProgress.total > 0
            ? `Загружаем файлы: ${siqProgress.done} из ${siqProgress.total}`
            : 'Разбираем архив…'}
      </button>
      <button type="button" disabled={busy !== null} onClick={create} className="ws-btn ws-btn-primary">
        <Plus aria-hidden />
        Новый пак
      </button>
      <input
        ref={siqInput}
        type="file"
        accept=".siq,application/zip"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          setBusy('siq');
          setError(null);
          setReport(null);
          setSiqProgress(null);
          void importSiqFile(file, (done, total) => setSiqProgress({ done, total }))
            .then((result) => {
              setReport(result.report);
              reload();
            })
            .catch((cause: unknown) =>
              setError(cause instanceof Error ? cause.message : 'Не удалось импортировать'),
            )
            .finally(() => {
              setBusy(null);
              setSiqProgress(null);
            });
        }}
      />
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          setBusy('json');
          void importPackFile(file)
            .then((pack) => navigate(`/editor/${pack.id}`))
            .catch((cause: unknown) => {
              setBusy(null);
              setError(cause instanceof Error ? cause.message : 'Не удалось импортировать');
            });
        }}
      />
    </>
  );

  const dismiss = (onClick: () => void) => (
    <button type="button" onClick={onClick} className="ws-btn ws-btn-ghost ws-btn-sm ws-btn-icon" aria-label="Скрыть">
      <X aria-hidden />
    </button>
  );

  return (
    <Shell>
      <PageHeader
        title="Паки"
        description="Вопросы для игр: раунды с темами и финал. Правки сохраняются сами."
        actions={actions}
      />

      <div className="mb-6 grid gap-3 empty:hidden">
        {!library.loading && (
          <FolderBar
            folder={library.folder}
            folderError={library.folderError}
            archives={library.archives}
            takenIds={takenIds}
            onChanged={library.refresh}
            onError={setError}
          />
        )}
        {library.cloudError && <Notice>Облачные паки не загрузились: {library.cloudError}</Notice>}
        {error && <Notice action={dismiss(() => setError(null))}>{error}</Notice>}
        {info && (
          <Notice tone="warn" action={dismiss(() => setInfo(null))}>
            {info}
          </Notice>
        )}
        {done && (
          <Notice tone="info" action={dismiss(() => setDone(null))}>
            {done}
          </Notice>
        )}
        {report && <ImportReport report={report} onClose={() => setReport(null)} />}
      </div>

      {library.loading ? (
        <div className="ws-card divide-ws-line divide-y" aria-busy>
          {[0, 1, 2].map((row) => (
            <div key={row} className="grid gap-2 px-5 py-4">
              <div className="bg-ws-sunken h-4 w-48 animate-pulse rounded" />
              <div className="bg-ws-sunken h-3 w-72 animate-pulse rounded" />
            </div>
          ))}
        </div>
      ) : library.entries.length === 0 ? (
        <EmptyState
          icon={<Library aria-hidden />}
          title="Паков пока нет"
          action={
            <button type="button" onClick={create} className="ws-btn ws-btn-primary">
              <Plus aria-hidden />
              Создать первый пак
            </button>
          }
        >
          Создайте пак с нуля или импортируйте готовый: файл SIGame (.siq) или JSON, скачанный из
          этого редактора.
        </EmptyState>
      ) : (
        <ul className="ws-card divide-ws-line divide-y overflow-hidden">
          {library.entries.map((entry) => (
            <PackRow
              key={entryKey(entry)}
              entry={entry}
              saving={saving === entryKey(entry)}
              onSaveFile={storeFor(entry) ? () => saveFile(entry) : undefined}
              onRemove={'summary' in entry && storeFor(entry) ? () => remove(entry) : undefined}
              transferRoot={root}
              onTransferred={(note) => {
                setError(null);
                setDone(note);
                reload();
              }}
            />
          ))}
        </ul>
      )}
    </Shell>
  );
}

function LocationMark({ location }: { location: 'cloud' | 'local' }) {
  return location === 'cloud' ? (
    <span className="ws-badge" title="Пак в облаке">
      <span aria-hidden>☁</span> облако
    </span>
  ) : (
    <span className="ws-badge" title="Пак в папке на этом устройстве">
      <span aria-hidden>💻</span> на устройстве
    </span>
  );
}

function PackRow({
  entry,
  saving,
  onSaveFile,
  onRemove,
  transferRoot,
  onTransferred,
}: {
  entry: LibraryEntry;
  saving: boolean;
  onSaveFile?: () => void;
  onRemove?: () => void;
  /** Папка библиотеки: без неё переносить некуда и неоткуда. */
  transferRoot: FileSystemDirectoryHandle | null;
  onTransferred: (note: string) => void;
}) {
  if ('broken' in entry) {
    return (
      <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
        <div className="grid min-w-0 flex-1 basis-64 gap-1">
          <span className="text-ws-soft truncate text-[1rem] font-semibold">{entry.ref.folder}</span>
          <span className="text-ws-faint text-[0.8125rem]">Не открывается: {entry.broken}</span>
        </div>
        <span className="flex items-center gap-2">
          <LocationMark location={entry.ref.location} />
          <span className="ws-badge ws-badge-no">
            <AlertCircle aria-hidden />
            сломан
          </span>
        </span>
      </li>
    );
  }

  const { summary, ref } = entry;
  const href = ref.location === 'cloud' ? `/editor/${ref.id}` : localPackPath(ref.folder ?? '');
  return (
    <li className="group hover:bg-ws-hover relative flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors">
      <div className="grid min-w-0 flex-1 basis-64 gap-1">
        <Link
          to={href}
          className="truncate text-[1rem] font-semibold no-underline after:absolute after:inset-0 hover:underline"
        >
          {summary.title}
        </Link>
        <span className="text-ws-faint num text-[0.8125rem]">
          {summary.roundsCount} {roundsWord(summary.roundsCount)} · {summary.questionsCount}{' '}
          {questionsWord(summary.questionsCount)} · финал из {summary.finalThemesCount}{' '}
          {themesWord(summary.finalThemesCount)} · изменён {DATE.format(summary.updatedAt)}
        </span>
      </div>
      <span className="flex items-center gap-2">
        <LocationMark location={ref.location} />
        {summary.source === 'siq' && <span className="ws-badge">из SIGame</span>}
        {summary.playable ? (
          <span className="ws-badge ws-badge-yes">
            <Check aria-hidden />
            готов к игре
          </span>
        ) : (
          <span className="ws-badge ws-badge-warn">
            <AlertCircle aria-hidden />
            есть ошибки
          </span>
        )}
      </span>
      {/* Над ссылкой-подложкой, чтобы кнопки ловили клик сами. */}
      <span className="relative z-10 flex items-center gap-1.5">
        {onSaveFile && (
          <button
            type="button"
            disabled={saving}
            onClick={onSaveFile}
            className="ws-btn ws-btn-ghost ws-btn-sm"
            title="Скачать пак одним файлом .svoyak"
          >
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : <FileArchive aria-hidden />}
            Сохранить файлом
          </button>
        )}
        {transferRoot && (
          <TransferDialog
            direction={ref.location === 'cloud' ? 'toDevice' : 'toCloud'}
            title={summary.title}
            source={ref.location === 'cloud' ? ref.id : (ref.folder ?? '')}
            root={transferRoot}
            onDone={onTransferred}
          />
        )}
        {onRemove && (
          <ConfirmDelete icon={<Trash2 aria-hidden />} title={`Удалить пак «${summary.title}»`} onConfirm={onRemove} />
        )}
      </span>
    </li>
  );
}

function ImportReport({ report, onClose }: { report: ImportEntry[]; onClose: () => void }) {
  const warnings = report.filter((entry) => entry.level === 'warning').length;
  return (
    <section className="ws-card">
      <header className="ws-card-head">
        <h2 className="ws-card-title">Отчёт импорта</h2>
        {warnings > 0 && <span className="ws-badge ws-badge-warn num">предупреждений: {warnings}</span>}
        <button type="button" onClick={onClose} className="ws-btn ws-btn-ghost ws-btn-sm ml-auto">
          Скрыть
        </button>
      </header>
      <ul className="grid max-h-56 gap-1 overflow-y-auto px-5 py-3 text-sm">
        {report.map((entry, index) => (
          <li
            key={`${entry.message}-${index}`}
            className={entry.level === 'warning' ? 'text-ws-warn-ink font-medium' : 'text-ws-soft'}
          >
            {entry.message}
          </li>
        ))}
      </ul>
      <p className="text-ws-faint border-ws-line border-t px-5 py-3 text-[0.8125rem]">
        Всё, что не перенеслось, перечислено здесь — поправьте эти вопросы руками.
      </p>
    </section>
  );
}
