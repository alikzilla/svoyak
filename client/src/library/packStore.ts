import { collectMediaRefs, validatePack, type Media, type Pack, type PackIssue } from '@svoyak/shared';
import { fetchPack, removePack, savePack, uploadMedia } from '../editor/api.js';
import {
  addLocalMedia,
  createLocalPackFolder,
  readLocalMedia,
  readLocalPack,
  removeLocalPack,
  writeLocalPack,
} from '../local/localPacks.js';
import { writeSvoyak } from '../local/svoyakFile.js';

export type PackLocation = 'cloud' | 'local';

/** Где лежит пак. `folder` — имя папки пака внутри папки библиотеки (только для local). */
export interface PackRef {
  location: PackLocation;
  id: string;
  folder?: string;
}

/** Одно хранилище паков для редактора: облако или папка на диске. */
export interface PackStore {
  location: PackLocation;
  load(ref: PackRef): Promise<Pack>;
  save(ref: PackRef, pack: Pack): Promise<{ pack: Pack; issues: PackIssue[] }>;
  addMedia(ref: PackRef, file: Blob, type: string): Promise<Media>;
  /** cloud — fetch(src); local — файл из `media/`. Нет файла — null. */
  readMedia(ref: PackRef, src: string): Promise<Blob | null>;
  remove(ref: PackRef): Promise<void>;
}

export const cloudPackStore: PackStore = {
  location: 'cloud',
  load: (ref) => fetchPack(ref.id),
  save: (_ref, pack) => savePack(pack),
  addMedia: (ref, file, type) => uploadMedia(ref.id, file, type),
  async readMedia(_ref, src) {
    try {
      const response = await fetch(src);
      return response.ok ? await response.blob() : null;
    } catch {
      return null;
    }
  },
  remove: (ref) => removePack(ref.id),
};

function folderOf(ref: PackRef): string {
  if (!ref.folder) throw new Error('Не указана папка локального пака');
  return ref.folder;
}

export function localPackStore(root: FileSystemDirectoryHandle): PackStore {
  return {
    location: 'local',
    load: async (ref) => readLocalPack(root, folderOf(ref)),
    async save(ref, incoming) {
      // Как в облаке: время правки ставит хранилище; проверка — без сервера.
      const pack: Pack = { ...incoming, updatedAt: Date.now() };
      await writeLocalPack(root, folderOf(ref), pack);
      return { pack, issues: validatePack(pack) };
    },
    addMedia: async (ref, file, type) => addLocalMedia(root, folderOf(ref), file, type),
    readMedia: async (ref, src) => readLocalMedia(root, folderOf(ref), src),
    remove: async (ref) => removeLocalPack(root, folderOf(ref)),
  };
}

const PRICES = [100, 200, 300, 400, 500];

/** Заготовка, как у облачного «Новый пак»: раунд с одной темой и финал — сразу есть что править. */
function blankPack(title: string, now = Date.now()): Pack {
  const id = crypto.randomUUID();
  return {
    id,
    title,
    createdAt: now,
    updatedAt: now,
    rounds: [
      {
        id: `${id}-r1`,
        title: 'Первый раунд',
        themes: [
          {
            id: `${id}-r1-t1`,
            title: 'Новая тема',
            questions: PRICES.map((price, index) => ({
              id: `${id}-r1-t1-q${index + 1}`,
              price,
              type: 'normal' as const,
              text: '',
              answer: '',
              altAnswers: [],
            })),
          },
        ],
      },
    ],
    final: {
      themes: [
        { id: `${id}-f1`, title: 'Финальная тема', question: { id: `${id}-f1-q`, text: '', answer: '', altAnswers: [] } },
      ],
    },
  };
}

/** Новый пак на устройстве: папка с `pack.json` внутри папки библиотеки. */
export async function createLocalPack(root: FileSystemDirectoryHandle, title: string): Promise<PackRef> {
  const pack = blankPack(title);
  const folder = await createLocalPackFolder(root, title);
  try {
    await writeLocalPack(root, folder, pack);
  } catch (error) {
    await removeLocalPack(root, folder).catch(() => undefined);
    throw error;
  }
  return { location: 'local', id: pack.id, folder };
}

/** Переносимый файл `.svoyak` для любого пака. Медиа, которых не нашлось
 *  (удалены, внешняя ссылка без доступа), остаются ссылками — их число в `missing`. */
export async function packFile(store: PackStore, ref: PackRef, pack: Pack): Promise<{ blob: Blob; missing: number }> {
  const media: Array<{ src: string; blob: Blob }> = [];
  let missing = 0;
  for (const src of collectMediaRefs(pack)) {
    const blob = await store.readMedia(ref, src);
    if (blob) media.push({ src, blob });
    else missing++;
  }
  return { blob: await writeSvoyak(pack, media), missing };
}
