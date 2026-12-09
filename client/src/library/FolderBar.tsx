import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderOpen, HardDrive, Loader2, PackageOpen, Plus, Unlock } from 'lucide-react';
import { grantAccess, pickFolder, type FolderState } from '../local/folder.js';
import { unpackArchive } from '../local/unpack.js';
import { Notice } from '../workspace/ui.js';
import { createLocalPack } from './packStore.js';

export const localPackPath = (folder: string): string => `/editor/local/${encodeURIComponent(folder)}`;

/** Папка с паками на этом устройстве: выбрать, открыть доступ, завести пак, распаковать архив. */
export function FolderBar({
  folder,
  folderError,
  archives,
  takenIds,
  onChanged,
  onError,
}: {
  folder: FolderState;
  folderError: string | null;
  archives: string[];
  /** id всех паков в списке — распакованный пак с таким id получит новый. */
  takenIds: Set<string>;
  onChanged: () => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<{ archive: string; list: string[] } | null>(null);

  const run = async (key: string, action: () => Promise<void>, failure: string): Promise<void> => {
    setBusy(key);
    onError(null);
    try {
      await action();
    } catch (cause) {
      onError(cause instanceof Error ? `${failure}: ${cause.message}` : failure);
    } finally {
      setBusy(null);
    }
  };

  const choose = (): Promise<void> =>
    run('pick', async () => {
      await pickFolder();
      await onChanged();
    }, 'Не удалось выбрать папку');

  if (folder.status === 'unsupported') {
    return (
      <Notice tone="info">
        Паки на этом устройстве открываются в Chrome или Edge на компьютере. Облачные паки работают и здесь.
      </Notice>
    );
  }

  const pickButton = (label: string, primary = false) => (
    <button
      type="button"
      disabled={busy !== null}
      onClick={() => void choose()}
      className={`ws-btn ws-btn-sm ${primary ? 'ws-btn-primary' : ''}`}
    >
      {busy === 'pick' ? <Loader2 className="animate-spin" aria-hidden /> : <FolderOpen aria-hidden />}
      {label}
    </button>
  );

  let status: string;
  let actions: ReactNode;
  if (folder.status === 'none') {
    status = 'Паки можно хранить файлами на диске — выберите для них папку, например «Документы/Свояк».';
    actions = pickButton('Выбрать папку…', true);
  } else if (folder.status === 'needs-permission') {
    status = `Папка «${folder.name}». Браузер спрашивает разрешение заново при каждом визите.`;
    actions = (
      <>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() =>
            void run('grant', async () => {
              await grantAccess();
              await onChanged();
            }, 'Не удалось открыть доступ')
          }
          className="ws-btn ws-btn-sm ws-btn-primary"
        >
          {busy === 'grant' ? <Loader2 className="animate-spin" aria-hidden /> : <Unlock aria-hidden />}
          Открыть доступ к папке
        </button>
        {pickButton('Выбрать папку…')}
      </>
    );
  } else {
    const root = folder.handle;
    status = folderError ?? (root.name ? `Папка «${root.name}»` : 'Папка выбрана');
    actions = folderError ? (
      pickButton('Выбрать папку…', true)
    ) : (
      <>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() =>
            void run('create', async () => {
              const ref = await createLocalPack(root, 'Новый пак');
              navigate(localPackPath(ref.folder ?? ''));
            }, 'Не удалось создать пак')
          }
          className="ws-btn ws-btn-sm"
        >
          {busy === 'create' ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
          Новый пак на устройстве
        </button>
        {pickButton('Выбрать папку…')}
      </>
    );
  }

  return (
    <section className="ws-card">
      <header className="ws-card-head flex-wrap gap-y-2">
        <h2 className="ws-card-title flex items-center gap-2">
          <HardDrive size={16} aria-hidden />
          На этом устройстве
        </h2>
        <span className={`min-w-0 flex-1 basis-56 text-[0.8125rem] ${folderError ? 'text-ws-warn-ink font-medium' : 'text-ws-soft'}`}>
          {status}
        </span>
        <span className="flex flex-wrap items-center gap-2">{actions}</span>
      </header>

      {folder.status === 'ready' && !folderError && archives.length > 0 && (
        <ul className="divide-ws-line divide-y">
          {archives.map((name) => (
            <li key={name} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              <PackageOpen size={16} className="text-ws-faint" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
              <span className="ws-badge">архив</span>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  void run(`unpack:${name}`, async () => {
                    const result = await unpackArchive(folder.handle, name, takenIds);
                    setWarnings(result.warnings.length > 0 ? { archive: name, list: result.warnings } : null);
                    await onChanged();
                  }, `Не удалось распаковать «${name}»`)
                }
                className="ws-btn ws-btn-sm"
              >
                {busy === `unpack:${name}` && <Loader2 className="animate-spin" aria-hidden />}
                Распаковать
              </button>
            </li>
          ))}
        </ul>
      )}

      {warnings && (
        <div className="border-ws-line border-t px-5 py-3">
          <p className="text-ws-warn-ink text-[0.8125rem] font-semibold">«{warnings.archive}» распакован с предупреждениями:</p>
          <ul className="text-ws-soft mt-1 grid max-h-40 gap-0.5 overflow-y-auto text-[0.8125rem]">
            {warnings.list.map((line, index) => (
              <li key={`${index}-${line}`}>{line}</li>
            ))}
          </ul>
          <button type="button" onClick={() => setWarnings(null)} className="ws-btn ws-btn-ghost ws-btn-sm mt-2">
            Скрыть
          </button>
        </div>
      )}
    </section>
  );
}
