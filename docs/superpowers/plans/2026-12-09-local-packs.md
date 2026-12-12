# Локальные паки и перенос — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Паки живут либо в папке на диске ноутбука, либо в облаке Cloudflare; переносятся кнопками в обе стороны; локальный пак играется, а его медиа на время игры заливаются во временное облачное пространство и стираются после.

**Architecture:** Сервер (Worker + Durable Objects) получает учёт занятого места, создание облачного пака целиком и временные медиа-пространства комнат. Клиент получает слой папки (File System Access API) с форматом «папка-пак», переносимый zip `.svoyak`, общий список паков, редактор поверх двух хранилищ, перенос и заливку медиа при создании комнаты. Сборка игры из тем (`compose`) переезжает в `shared`, чтобы клиент собирал состав из локальных и облачных паков сам.

**Tech Stack:** TypeScript, React 19, Vite, Cloudflare Workers + SQLite Durable Objects, vitest (environment `node`), fflate (уже в клиенте), File System Access API (Chrome/Edge).

**Spec:** `docs/superpowers/specs/2026-12-09-local-packs-design.md`

## Global Constraints

- Весь интерфейс — по-русски; стиль — по `DESIGN.md` (классы `ws-*` рабочего стола ведущего).
- Файл медиа — до 50 МБ: `MAX_MEDIA_BYTES = 50 * 1024 * 1024` (`server/src/http/api.ts`), хранится кусками по 2 МБ.
- Одно временное медиа-пространство — до `TEMP_SPACE_MAX_BYTES = 900_000_000` байт (предел объекта на бесплатном тарифе — 1 ГБ).
- Учётный потолок облака: `STORAGE_BUDGET_BYTES = 4_500_000_000` (из 5 ГБ на всё; 0,5 ГБ — запас на библиотеку, комнаты и служебные данные SQLite).
- Временное пространство стирается при закрытии/истечении комнаты (`ROOM_MAX_AGE_MS` = 24 ч) и само — через `TEMP_SPACE_TTL_MS = 25 * 60 * 60 * 1000`.
- `pack.id` сохраняется при «Перенести» и при распаковке без конфликта; «Скопировать» и конфликт — новый id (`crypto.randomUUID()` без дефисов не нужен: `isSafeId` пропускает дефисы) и суффикс названия `" (копия)"` только для «Скопировать».
- Локальный `pack.json`: тот же `Pack` плюс `format: 1`; медиа — `src: "media/<файл>"`.
- Папка библиотеки — только Chrome/Edge. В остальных браузерах: «Открыть файл пака» (`.svoyak`/`.siq`) — только сыграть; редактирование локальных паков там не предлагается.
- Пишем на диск только через `createWritable()` (атомарная замена при `close()`).
- Новые зависимости не добавляем; IndexedDB — своим крошечным помощником.
- Без ролей: всё под паролем ведущего, как сейчас.

## Review Focus

1. **Разрешение на папку отозвано** (новая вкладка, браузер вернул `prompt`) — список показывает «Открыть доступ к папке», а не пустую библиотеку и не ошибку. → тест в Task 5.
2. **Папка-пак повреждена** (нет `pack.json`, битый JSON, удалён файл из `media/`) — пак в списке помечен «повреждён»/«нет файла», остальные паки видны, игра не создаётся с битым медиа без предупреждения. → тесты в Task 5 и Task 9.
3. **Обрыв посреди переноса или облако заполнено** — исходник цел, недоделанная копия убрана. → тесты в Task 8.
4. **Названия паков с символами, запрещёнными в именах папок** (`/ \ : * ? " < > |`), и два пака с одним названием — папки не конфликтуют. → тест в Task 5.
5. **Медиа облачного пака ссылаются на чужую папку** (`/uploads/<другой id>/…`, так бывает после импорта JSON) **или на внешний URL** — перенос на устройство забирает файл/оставляет URL как есть. → тест в Task 8.

---

### Task 1: Сборка игры — в `shared`

Клиенту нужна та же сборка состава, что и серверу, чтобы смешивать локальные паки с облачными.

**Files:**
- Create: `shared/src/compose.ts` (содержимое `server/src/packs/compose.ts` без изменений)
- Move: `server/src/packs/compose.test.ts` → `shared/src/compose.test.ts` (импорты демо-паков оставить через относительный путь на `server/src/packs/demo/*` или перенести нужные фикстуры в тест)
- Modify: `shared/src/index.ts` — экспорт `compose.ts`
- Delete: `server/src/packs/compose.ts`
- Modify: `server/src/library/Library.ts:17` — импорт из `@svoyak/shared`

**Interfaces:**
- Produces: из `@svoyak/shared`: `PackLookup`, `buildPackFromRecipe(recipe, lookup, now?)`, `listThemeOptions`, `listFinalOptions`, `resolveRecipe(recipe, lookup): RecipeResolution`, `draftRecipe(request, lookup): ComposeResponse` — сигнатуры как сейчас.

- [ ] **Step 1:** Перенести файл и тест, поправить импорты.
- [ ] **Step 2:** Run: `npm run typecheck && npm test` — Expected: всё зелёное, число тестов не изменилось (507).
- [ ] **Step 3:** Commit: `refactor(compose): сборка игры переехала в shared`

---

### Task 2: Учёт места в облаке

Worker не может спросить Cloudflare, сколько занято, — библиотека ведёт счёт сама.

**Files:**
- Create: `server/src/library/storage.ts`
- Test: `server/src/library/storage.test.ts`
- Modify: `server/src/library/Library.ts` (делегирует в `StorageLedger`), `server/src/worker/LibraryObject.ts` (RPC-методы), `server/src/worker/MediaObject.ts` (`store` возвращает размер; новый метод `totalBytes()`; `deleteAll` без изменений), `server/src/worker/index.ts` (`media.put` возвращает байты), `server/src/http/api.ts` (`MediaPort.put` → `Promise<number>`; проверка места до записи; `GET /api/storage`)
- Modify: `shared/src/events.ts` — тип `StorageUsage`

**Interfaces:**
- Produces:
  - `shared`: `interface StorageUsage { usedBytes: number; budgetBytes: number }`, константы `STORAGE_BUDGET_BYTES`, `TEMP_SPACE_MAX_BYTES`, `TEMP_SPACE_TTL_MS` в `shared/src/storage.ts` (экспорт из index).
  - `server/src/library/storage.ts`: `class StorageLedger { constructor(store: DocStore); add(spaceId: string, bytes: number, kind: 'pack' | 'temp'): void; release(spaceId: string): void; usage(): StorageUsage; fits(bytes: number): boolean; has(spaceId: string): boolean; kindOf(spaceId: string): 'pack' | 'temp' | null; reserve(spaceId: string, bytes: number): void }` — `reserve` заводит запись `kind: 'temp'`; хранит документы в таблице `'spaces'` (`DocStore`): `{ id, kind, bytes, reservedBytes, createdAt }`. `usage().usedBytes` = Σ max(bytes, reservedBytes).
  - `LibraryPort` получает: `storageUsage(): Awaitable<StorageUsage>`, `recordMedia(spaceId: string, bytes: number): Awaitable<void>`, `releaseSpace(spaceId: string): Awaitable<void>`, `spaceKind(spaceId: string): Awaitable<'pack' | 'temp' | null>`, `reserveSpace(spaceId: string, bytes: number): Awaitable<void>`, `fitsStorage(bytes: number): Awaitable<boolean>`.
  - `MediaPort.put(...)` → `Promise<number>` (записанные байты); `MediaPort.totalBytes(spaceId): Promise<number>`.
  - `GET /api/storage` → `StorageUsage` (под паролем).
  - Медиа-роут пака: если `Content-Length` известен и `!fitsStorage(length)` → `413 'В облаке нет места: нужно N МБ, свободно M МБ'`.
- `Table` в `server/src/library/store.ts` расширяется значением `'spaces'`.

- [ ] **Step 1: Write the failing tests** — `storage.test.ts` на `StorageLedger` поверх `MemoryStore` (как в `Library.test.ts`):

```ts
it('считает облачные медиа и временные резервы', () => {
  const ledger = new StorageLedger(new MemoryStore());
  ledger.add('pack-a', 300, 'pack');
  ledger.add('pack-a', 200, 'pack');
  ledger.reserve('tmp-x-1', 1000);
  ledger.add('tmp-x-1', 400, 'temp');
  expect(ledger.usage().usedBytes).toBe(500 + 1000); // резерв больше залитого
  expect(ledger.kindOf('tmp-x-1')).toBe('temp');
});
it('release освобождает место', () => { /* add 500, release, usedBytes === 0, has === false */ });
it('fits сравнивает с бюджетом', () => {
  const ledger = new StorageLedger(new MemoryStore());
  ledger.add('p', STORAGE_BUDGET_BYTES - 10, 'pack');
  expect(ledger.fits(10)).toBe(true);
  expect(ledger.fits(11)).toBe(false);
});
```

И в `server/src/http/packs.api.test.ts` (мир из `server/src/testing/world.ts`): загрузка медиа при заполненном бюджете → `413`, текст содержит `'В облаке нет места'`; удаление пака вызывает `releaseSpace(packId)` (видно по `GET /api/storage`).

- [ ] **Step 2:** Run: `npx vitest run server/src/library/storage.test.ts server/src/http/packs.api.test.ts` — Expected: FAIL (`StorageLedger` не определён).
- [ ] **Step 3:** Реализовать `StorageLedger`, порты и роуты. После успешного `media.put` — `recordMedia(packId, bytes)`; после `media.deleteAll(packId)` — `releaseSpace(packId)`. Обновить `server/src/testing/world.ts`, чтобы фальшивый `MediaPort` возвращал размер.
- [ ] **Step 4: Досчитать уже лежащие медиа.** `LibraryObject` при первом обращении (метка `'meta' / 'ledgerBackfilled'`) для каждого облачного пака без записи в журнале спрашивает `mediaOf(env, id).totalBytes()` и записывает `add(id, n, 'pack')`. Делается в worker-слое (`LibraryObject`), т.к. нужен доступ к `env.MEDIA`; в `Library` — только метод `needsBackfill(): string[]`. Тест на `needsBackfill`.
- [ ] **Step 5:** Run: `npm test && npm run typecheck` — Expected: PASS.
- [ ] **Step 6:** Commit: `feat(storage): учёт занятого места в облаке и отказ при нехватке`

---

### Task 3: Создать облачный пак целиком

Нужен переносу «В облако»: пак приходит с готовым `id`.

**Files:**
- Modify: `server/src/http/api.ts` (`packsRoute`)
- Test: `server/src/http/packs.api.test.ts`

**Interfaces:**
- Produces: `POST /api/packs/import` с телом `{ pack: Pack }` → `201 { pack }`; `409 { error: 'Такой пак уже в облаке' }`, если `getPack(pack.id)` есть; `400`, если `!isSafeId(pack.id)` или нет `rounds`/`final`. `createdAt` — из пака, `updatedAt` — `Date.now()`. Медиа при этом не трогаются (их клиент заливает отдельно через существующий `PUT /api/packs/:id/media` и потом сохраняет пак `PUT /api/packs/:id`).

- [ ] **Step 1: Failing tests** — `import keeps id`, `import 409 on existing id`, `import 400 on unsafe id ('../x')`.
- [ ] **Step 2:** Run: `npx vitest run server/src/http/packs.api.test.ts` — Expected: FAIL (404).
- [ ] **Step 3:** Реализовать ветку `id === 'import' && method === 'POST'` до проверки `isSafeId(id)`.
- [ ] **Step 4:** Run тот же тест — PASS.
- [ ] **Step 5:** Commit: `feat(packs): создание облачного пака целиком, с его id`

---

### Task 4: Комната с локальными паками и временные медиа

**Files:**
- Create: `server/src/rooms/localMedia.ts` (чистые функции: раскладка файлов по пространствам, переписывание `src`)
- Test: `server/src/rooms/localMedia.test.ts`, `server/src/http/rooms.api.test.ts` (новый, на `handleApi` + `world.ts`)
- Modify: `shared/src/events.ts` (`CreateRoomPayload`, `CreateRoomResult`), `server/src/io/payloads.ts` (валидация новых полей), `server/src/library/Library.ts` (`resolveSetup(request, extra?: Pack[])` — `lookup = id => extra.find(p => p.id === id) ?? this.getPack(id)`; то же в `summarizeGame`-проверке внутри), `server/src/http/api.ts` (роут комнат и загрузок), `server/src/worker/index.ts` (`rooms.create` передаёт пространства; роутинг `/api/uploads/*` идёт через `handleApi`), `server/src/worker/RoomObject.ts` (хранит `tempSpaces` в `meta`, стирает их в `erase()` и `expire()`), `server/src/worker/MediaObject.ts` (будильник самоуничтожения и `list()`)

**Interfaces:**
- Consumes: `LibraryPort` из Task 2: `fitsStorage`, `reserveSpace`, `recordMedia`, `releaseSpace`, `spaceKind`, `storageUsage`.
- Produces:
  - `shared`:
    ```ts
    interface LocalMediaFile { packId: string; file: string; bytes: number }
    interface CreateRoomPayload { /* как было */ localPacks?: Pack[]; localMedia?: LocalMediaFile[] }
    interface UploadTarget { packId: string; file: string; url: string }   // url = `/api/uploads/<spaceId>/<file>`
    interface CreateRoomResult { code: string; hostToken: string; uploads?: UploadTarget[] }
    ```
    `localPacks[*]` приходят с `src: "media/<файл>"`; `localMedia` — только файлы тем, вошедших в игру, и только ≤ `MAX_MEDIA_BYTES` (более крупные клиент не присылает).
  - `server/src/rooms/localMedia.ts`:
    - `planSpaces(files: LocalMediaFile[], makeId: () => string): Array<{ spaceId: string; files: LocalMediaFile[]; bytes: number }>` — по порядку, новый space, когда следующий файл не влезает в `TEMP_SPACE_MAX_BYTES`.
    - `rewriteLocalPacks(packs: Pack[], placement: Map<string /* `${packId}/${file}` */, string /* spaceId */>): Pack[]` — `media/<f>` → `/uploads/<spaceId>/<f>`; ссылка на файл, которого нет в `placement` (не вошёл в игру или слишком большой), → `/uploads/missing/<f>` (табло покажет «нет файла», см. Task 9b).
  - `POST /api/rooms` с `localPacks`: проверить `fitsStorage(Σ bytes)` → иначе `413 'Для игры нужно N МБ в облаке, свободно M МБ'`; `planSpaces` (id: `tmp-${crypto.randomUUID()}`), `reserveSpace(spaceId, bytes)` для каждого пространства; `rewriteLocalPacks`; `resolveSetup(request, rewrittenLocalPacks)`; `rooms.create({ ..., tempSpaces })`; ответ с `uploads`. Если создание комнаты упало — `releaseSpace` каждого.
  - `PUT /api/uploads/:spaceId/:file` (под паролем): `spaceKind(spaceId) === 'temp'`, имя по `/^[\w.-]{1,120}$/`, тип из `MEDIA_TYPES`; пишет `media.put(spaceId, file, type, body)`, затем `recordMedia(spaceId, bytes)`. Медиа отдаются существующим `/uploads/<spaceId>/<file>` в `worker/index.ts` без изменений.
  - `GET /api/uploads/:spaceId` → `{ files: string[] }` (для докачки после перезагрузки).
  - `RoomObject`: `CreateRoomRequest.tempSpaces?: string[]`; в `erase()` для каждого — `mediaOf(env, id).deleteAll()` и `libraryOf(env).releaseSpace(id)`.
  - `MediaObject`: при первой записи — `setAlarm(now + TEMP_SPACE_TTL_MS)`, если имя объекта начинается с `tmp-` (имя передать заголовком `x-space-id` в `PUT`, т.к. DO не знает своё имя); `alarm()` → `deleteAll()` и `releaseSpace`. `list(): string[]`.

- [ ] **Step 1: Failing tests** — `localMedia.test.ts`:

```ts
it('раскладывает файлы по пространствам до 900 МБ', () => {
  const mb = 1_000_000;
  const files = [400, 400, 300, 50].map((n, i) => ({ packId: 'p', file: `f${i}.jpg`, bytes: n * mb }));
  let n = 0;
  const spaces = planSpaces(files, () => `tmp-${++n}`);
  expect(spaces.map((s) => s.files.map((f) => f.file))).toEqual([['f0.jpg', 'f1.jpg'], ['f2.jpg', 'f3.jpg']]);
});
it('переписывает media/ на пространство, остальное — на missing', () => {
  // пак с двумя медиа: одно в placement, другое нет
  // ожидаем '/uploads/tmp-1/a.jpg' и '/uploads/missing/b.mp4'; внешний 'https://…' не трогается
});
```

  `rooms.api.test.ts`: комната из одного локального пака отдаёт `uploads` с url вида `/api/uploads/tmp-…/a.jpg`; при нехватке места — `413` и ни одной записи `temp` в журнале; `PUT /api/uploads/<не temp>/x.jpg` → `404`; рецепт, смешивающий облачный и локальный пак, собирается.
- [ ] **Step 2:** Run: `npx vitest run server/src/rooms server/src/http/rooms.api.test.ts` — Expected: FAIL.
- [ ] **Step 3:** Реализовать `localMedia.ts`, payload-валидацию (`isValidPayload('room:create', …)` пропускает `localPacks` массивом объектов с `id`/`rounds`/`final`, `localMedia` массивом `{packId,file,bytes}` с `bytes` ≤ `MAX_MEDIA_BYTES`), роуты, `Library.resolveSetup(request, extra)`.
- [ ] **Step 4:** Реализовать уборку в `RoomObject` и будильник в `MediaObject`. Проверка — Step 7 (живой прогон), юнит-тестов на DO нет.
- [ ] **Step 5:** Run: `npm test && npm run typecheck` — PASS.
- [ ] **Step 6:** Commit: `feat(rooms): игра локальным паком — временные медиа в облаке`
- [ ] **Step 7: Проверка на `wrangler dev`.** `npm start`, затем скриптом (как `load.mjs` из сессии): войти, создать комнату с `localPacks` из одного пака с одним файлом, залить файл по `uploads[0].url`, `GET /uploads/<space>/<file>` → 200; `host:closeRoom` → тот же GET → 404, `GET /api/storage` → `usedBytes` вернулся к исходному.

---

### Task 5: Папка с паками на диске

**Files:**
- Create: `client/src/local/idb.ts` (хранение одной ручки папки), `client/src/local/folder.ts`, `client/src/local/localPacks.ts`, `client/src/local/folderName.ts`
- Create (тестовое): `client/src/local/testing/memoryFs.ts` — `FileSystemDirectoryHandle`-подобный объект в памяти (поддерживает `getDirectoryHandle({create})`, `getFileHandle({create})`, `removeEntry({recursive})`, `entries()`, `queryPermission`/`requestPermission`, `createWritable()` с записью в буфер и подменой при `close()`)
- Test: `client/src/local/localPacks.test.ts`, `client/src/local/folderName.test.ts`

**Interfaces:**
- Produces:
  - `folder.ts`: `type FolderState = { status: 'unsupported' } | { status: 'none' } | { status: 'needs-permission'; name: string } | { status: 'ready'; handle: FileSystemDirectoryHandle }`; `getFolderState(): Promise<FolderState>`; `pickFolder(): Promise<FolderState>` (`showDirectoryPicker({ mode: 'readwrite' })`, сохраняет в IndexedDB); `grantAccess(): Promise<FolderState>` (`requestPermission({ mode: 'readwrite' })`, вызывается из клика); `forgetFolder(): Promise<void>`. В `import.meta.env.DEV` — `window.__svoyakUseFolder(handle)` для e2e (OPFS-ручка в headless Chromium).
  - `localPacks.ts` (все функции принимают `root: FileSystemDirectoryHandle`):
    - `type LocalPackEntry = { folder: string; status: 'ok'; pack: Pack; summary: PackSummary } | { folder: string; status: 'broken'; reason: string }`
    - `listLocalPacks(root): Promise<{ packs: LocalPackEntry[]; archives: string[] /* .svoyak и .siq в корне */ }>`
    - `readLocalPack(root, folder): Promise<Pack>`
    - `writeLocalPack(root, folder, pack): Promise<void>` — `pack.json` с `format: 1`, через `createWritable`
    - `createLocalPackFolder(root, title): Promise<string>` — имя из `folderNameFor(title, existing)`
    - `addLocalMedia(root, folder, file: Blob, type: string): Promise<Media>` — имя `${crypto.randomUUID()}${ext}` по той же таблице расширений, что `MEDIA_TYPES` (вынести таблицу в `shared/src/media.ts`, использовать и на сервере); `src: 'media/<имя>'`
    - `readLocalMedia(root, folder, src): Promise<File | null>`
    - `listLocalMedia(root, folder): Promise<Array<{ name: string; bytes: number }>>`
    - `removeLocalPack(root, folder): Promise<void>`
    - `pruneLocalMedia(root, folder, pack): Promise<number>` — удалить файлы `media/`, на которые пак не ссылается (`collectMediaRefs` вынести в `shared`)
  - `folderName.ts`: `folderNameFor(title: string, taken: Set<string>): string` — заменить `/ \ : * ? " < > |` и управляющие символы на `-`, обрезать до 80 символов, пустое → `Пак`; при занятости — `Название (2)`, `(3)`…
  - `summarizePack` вынести из `server/src/library/Library.ts` в `shared/src/packSummary.ts` (сервер импортирует оттуда).

- [ ] **Step 1: Failing tests** (`memoryFs`):

```ts
it('folderNameFor чистит запрещённые символы и разводит одинаковые названия', () => {
  expect(folderNameFor('Кино: 90/е?', new Set())).toBe('Кино- 90-е-');
  expect(folderNameFor('Коваль', new Set(['Коваль']))).toBe('Коваль (2)');
});
it('пишет и читает пак, медиа — в media/', async () => { /* write → read → deepEqual; addLocalMedia → src начинается с 'media/' и readLocalMedia вернул File того же размера */ });
it('битый pack.json и папка без pack.json — broken, остальные паки видны', async () => {
  // три папки: нормальная, с '{oops', без pack.json → statuses ['ok','broken','broken'] в любом порядке
});
it('архивы в корне попадают в archives', async () => { /* 'a.siq', 'b.svoyak', 'c.txt' → ['a.siq','b.svoyak'] */ });
it('getFolderState: сохранённая ручка без разрешения → needs-permission', async () => {
  // memoryFs с queryPermission → 'prompt'; idb подменить in-memory реализацией через параметр/модульный сеттер
});
it('оборванная запись не портит pack.json', async () => {
  // createWritable → write → abort() без close() → readLocalPack возвращает прежний пак
});
```

- [ ] **Step 2:** Run: `npx vitest run client/src/local` — Expected: FAIL.
- [ ] **Step 3:** Реализовать модули. Типы File System Access, которых нет в `lib.dom` проекта, — объявить в `client/src/local/fs.d.ts` (только используемые члены).
- [ ] **Step 4:** Run: `npx vitest run client/src/local && npm run typecheck` — PASS.
- [ ] **Step 5:** Commit: `feat(local): папка с паками на диске`

---

### Task 6: Файл `.svoyak` и распаковка архивов в папку

**Files:**
- Create: `client/src/local/svoyakFile.ts`, `client/src/local/unpack.ts`
- Modify: `client/src/editor/siq/readSiq.ts` (отдаёт `{ pack, files: Map<src, {bytes, type}>, report }` как сейчас — переиспользуем), `client/src/editor/api.ts` (`importSiqFile` остаётся для облака)
- Test: `client/src/local/svoyakFile.test.ts`, `client/src/local/unpack.test.ts`

**Interfaces:**
- Consumes: Task 5 (`createLocalPackFolder`, `writeLocalPack`, `addLocalMedia`-подобная запись с заданным именем — добавить `writeLocalMediaAs(root, folder, name, blob)`).
- Produces:
  - `svoyakFile.ts`: `writeSvoyak(pack: Pack, media: Array<{ src: string; blob: Blob }>): Promise<Blob>` — zip: `pack.json` (`src` переписаны на `media/<имя>`), `media/<имя>`; `readSvoyak(bytes: Uint8Array): { pack: Pack; files: Map<string /* 'media/x' */, Uint8Array> }`; `.svoyak` без `pack.json` или с `format` > 1 → `Error('Это не пак Свояка или он из более новой версии')`.
  - `unpack.ts`: `unpackArchive(root, name: string, takenIds: Set<string>): Promise<{ folder: string; pack: Pack; warnings: string[] }>` — `.svoyak` через `readSvoyak`, `.siq` через `readSiq`; `id` из архива, если его нет в `takenIds` (локальные + облачные), иначе `crypto.randomUUID()`; файлы > `MAX_MEDIA_BYTES` пишутся, но дают warning `«<имя>» больше 50 МБ — в игре не покажется`; исходный архив не удаляется.
  - `MAX_MEDIA_BYTES` вынести в `shared/src/media.ts` (сервер импортирует оттуда).

- [ ] **Step 1: Failing tests:** круговой `writeSvoyak` → `readSvoyak` сохраняет пак и байты; конфликт id → новый id, без конфликта — тот же; файл 51 МБ (заглушка `Uint8Array(51 * 1024 * 1024)`) → warning с `'больше 50 МБ'`; мусорный zip → ошибка с текстом выше.
- [ ] **Step 2:** Run: `npx vitest run client/src/local` — FAIL.
- [ ] **Step 3:** Реализовать на `fflate` (`zipSync`/`unzipSync`; для `.svoyak` медиа — `level: 0`, сжимать картинки и видео бессмысленно).
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit: `feat(local): переносимый файл .svoyak и распаковка архивов`

---

### Task 7: Общий список паков и редактор локальных паков

**Files:**
- Create: `client/src/library/packStore.ts` (интерфейс + две реализации), `client/src/library/useLibrary.ts`, `client/src/library/MediaUrlContext.tsx`, `client/src/library/FolderBar.tsx`
- Modify: `client/src/routes/Editor.tsx` (список с пометками ☁/💻, «Выбрать папку…», «Открыть доступ к папке», «Распаковать» для архивов, «Сохранить файлом», маршрут редактирования локального пака `/editor/local/:folder`), `client/src/editor/useAutosave.ts` (принимает `save: (pack) => Promise<{ issues: PackIssue[] }>` вместо прямого `savePack`), `client/src/editor/MediaField.tsx` (заливка через `PackStore.addMedia`; предупреждение о файле > 50 МБ для локального пака; превью через `useMediaUrl`), компоненты превью медиа в редакторе — через `useMediaUrl`
- Test: `client/src/library/packStore.test.ts`

**Interfaces:**
- Consumes: Task 5, Task 6.
- Produces:
  - `packStore.ts`:
    ```ts
    type PackLocation = 'cloud' | 'local';
    interface PackRef { location: PackLocation; id: string; folder?: string }   // folder — для local
    interface PackStore {
      location: PackLocation;
      load(ref: PackRef): Promise<Pack>;
      save(ref: PackRef, pack: Pack): Promise<{ pack: Pack; issues: PackIssue[] }>;
      addMedia(ref: PackRef, file: Blob, type: string): Promise<Media>;
      readMedia(ref: PackRef, src: string): Promise<Blob | null>;   // cloud: fetch(src); local: readLocalMedia
      remove(ref: PackRef): Promise<void>;
    }
    cloudPackStore: PackStore; localPackStore(root): PackStore;
    ```
    `localPackStore.save` возвращает `issues: validatePack(pack)` (без сервера).
  - `useLibrary.ts`: `useLibrary(): { folder: FolderState; entries: LibraryEntry[]; archives: string[]; refresh(): Promise<void> }`, `LibraryEntry = { ref: PackRef; summary: PackSummary } | { ref: PackRef; broken: string }`; облачные — из `listPacks()`, локальные — из `listLocalPacks`.
  - `MediaUrlContext.tsx`: `MediaUrlProvider({ resolve: (src) => Promise<string | null> })`, `useMediaUrl(src: string): string | null` — для локального пака `URL.createObjectURL(await readLocalMedia(...))` с `revokeObjectURL` при размонтировании; для облачного — `src` как есть.
  - `pruneLocalMedia` вызывается при уходе из редактора локального пака.

- [ ] **Step 1: Failing tests:** `localPackStore` поверх `memoryFs`: `save` пишет `pack.json` и возвращает `issues` из `validatePack`; `addMedia` → `src` с `media/`; `readMedia` того же `src` → Blob нужного размера.
- [ ] **Step 2:** Run: `npx vitest run client/src/library` — FAIL.
- [ ] **Step 3:** Реализовать `packStore.ts`, затем хуки и UI.
- [ ] **Step 4:** Run: `npm test && npm run typecheck && npm run lint` — PASS.
- [ ] **Step 5: Проверка в браузере** (отдельный headless Chromium через Playwright, не Chrome пользователя): `npm start`, войти, в `page.evaluate` — `window.__svoyakUseFolder(await navigator.storage.getDirectory())`; создать локальный пак, добавить картинку, перезагрузить — пак и картинка на месте, пометка 💻 в списке.
- [ ] **Step 6:** Commit: `feat(library): общий список паков и редактор локальных`

---

### Task 8: Перенос «Перенести» / «Скопировать» в обе стороны

**Files:**
- Create: `client/src/library/transfer.ts`, `client/src/library/TransferDialog.tsx`
- Modify: `client/src/routes/Editor.tsx` (кнопки у пака), `client/src/editor/api.ts` (`importCloudPack(pack): Promise<Pack>` → `POST /api/packs/import`)
- Test: `client/src/library/transfer.test.ts`

**Interfaces:**
- Consumes: Task 3 (`POST /api/packs/import`), Task 5–7.
- Produces:
  - `transfer.ts`, все функции принимают `deps: TransferDeps` (облачный API и корень папки — для подмены в тестах):
    - `toCloud(deps, folder: string, mode: 'move' | 'copy', onProgress?: (done, total) => void): Promise<Pack>`
    - `toDevice(deps, cloudId: string, mode: 'move' | 'copy', onProgress?): Promise<{ folder: string; pack: Pack }>`
  - Порядок для обеих: (1) создать назначение (`copy` → новый id и `title + ' (копия)'`); (2) перенести каждое медиа, собирая `Map<старый src, новый src>`; внешний URL (`/^https?:/`) — без изменений; `/uploads/<любой id>/<f>` — скачать по этому адресу; (3) записать пак с переписанными `src`; (4) проверить: каждое `src` пака-назначения читается; (5) только для `move` — удалить исходник. Ошибка на шагах 1–4 → удалить назначение (`removePack` / `removeLocalPack`) и пробросить ошибку; исходник не тронут.

- [ ] **Step 1: Failing tests** (фальшивый облачный API в памяти + `memoryFs`):

```ts
it('move в облако сохраняет id и удаляет локальную папку после проверки', ...);
it('copy в облако даёт новый id и « (копия)», локальная папка цела', ...);
it('облако заполнено на третьем файле: облачный пак удалён, локальный цел', async () => {
  // fake uploadMedia бросает 'В облаке нет места…' на 3-м вызове
  // ожидаем reject, fake.packs пуст, listLocalPacks всё ещё видит пак
});
it('на устройство: /uploads/<чужой id>/f и внешний URL', async () => {
  // облачный пак с src '/uploads/other/f.jpg' и 'https://ex.com/a.png'
  // → в папке media/f.jpg, src 'media/f.jpg'; внешний src без изменений
});
it('обрыв скачивания: недописанная папка удалена, облачный пак цел', ...);
```

- [ ] **Step 2:** Run: `npx vitest run client/src/library/transfer.test.ts` — FAIL.
- [ ] **Step 3:** Реализовать `transfer.ts`; затем диалог: выбор «Перенести» / «Скопировать», прогресс «Файлы: N из M», текст ошибки как есть.
- [ ] **Step 4:** Run: `npm test && npm run typecheck` — PASS.
- [ ] **Step 5:** Commit: `feat(library): перенос паков между устройством и облаком`

---

### Task 9a: Создание комнаты с локальными паками и заливка медиа

**Files:**
- Create: `client/src/local/gameMedia.ts` (какие файлы нужны игре), `client/src/local/uploader.ts`, `client/src/local/useUploads.ts`, `client/src/ui/host/UploadProgress.tsx`
- Modify: `client/src/routes/Host.tsx` (`SetupForm`: локальные паки в выборе; `createRoom` собирает payload; «Открыть файл пака» для браузеров без папки; `LobbyRecipe`: при локальных паках в игре — состав недоступен с подсказкой), `client/src/ui/host/GameSetup.tsx` (`useComposer` собирает состав клиентом через `draftRecipe` из `shared` по объединённому lookup), `client/src/net/gameApi.ts` (облачные паки для lookup — `fetchPack`, с кешем на время экрана), `client/src/net/socket.ts` (`createRoom` возвращает `uploads`)
- Test: `client/src/local/gameMedia.test.ts`, `client/src/local/uploader.test.ts`

**Interfaces:**
- Consumes: Task 1 (`buildPackFromRecipe`, `draftRecipe`), Task 4 (payload и `uploads`), Task 5–7.
- Produces:
  - `gameMedia.ts`: `neededLocalMedia(recipe: GameRecipe, localPacks: Pack[], sizes: Map<string /* `${packId}/${file}` */, number>): { files: LocalMediaFile[]; oversized: string[] }` — только файлы тем рецепта, в порядке игры (раунды по порядку, темы сверху вниз, вопросы по цене, затем финал), файлы > `MAX_MEDIA_BYTES` — в `oversized`, не в `files`.
  - `uploader.ts`: `runUploads(targets: UploadTarget[], read: (t: UploadTarget) => Promise<Blob | null>, opts: { concurrency: 3; already: Set<string /* url */>; put: (url, blob) => Promise<void>; onProgress: (s: UploadStatus) => void; signal: AbortSignal }): Promise<UploadStatus>`, `UploadStatus = { total: number; done: number; failed: string[]; pending: Set<string /* src на табло: '/uploads/<space>/<file>' */> }`. Повтор файла — до 3 раз с паузой 2 с, потом в `failed`.
  - `useUploads.ts`: сохраняет `{ code, uploads, sources: Array<{ packId; folder? }> }` в `localStorage` (`svoyak:uploads:<code>`); после перезагрузки страницы ведущего — `GET /api/uploads/<space>` по каждому пространству → `already`, докачка из папки; для паков из «Открыть файл пака» — просит открыть файл снова.
  - `UploadProgress.tsx`: «Медиа: 120 из 300», ошибки списком «не загрузились: …».
- Room creation flow в `SetupForm.createRoom`: собрать `localPacks` (как в файлах, `src: 'media/…'`), `sizes` из `listLocalMedia`, `neededLocalMedia` → `localMedia`; `ask('room:create', { ..., localPacks, localMedia })`; затем `runUploads` с `read` из папки (или из распакованного в память `.svoyak`). Если `oversized` не пуст — предупреждение до создания: «Эти файлы больше 50 МБ и в игре не покажутся: …».

- [ ] **Step 1: Failing tests:**

```ts
it('берёт только файлы тем рецепта, в порядке игры', () => {
  // пак: раунд 1 темы A(вопрос 100 с a.jpg, 200 с b.jpg), B(c.jpg); раунд 2 тема C(d.jpg); финал F(e.jpg)
  // рецепт: раунд1 [B, A], финал [F] → files: c.jpg, a.jpg, b.jpg, e.jpg; d.jpg отсутствует
});
it('файлы больше 50 МБ — в oversized', ...);
it('uploader пропускает already, повторяет упавший файл 3 раза и отдаёт failed', async () => {
  // put падает дважды для x и всегда для y → done включает x, failed === [y-url]
});
it('uploader соблюдает concurrency 3', ...);
it('файл пропал из папки (read вернул null) → failed, остальные залиты', ...);
```

- [ ] **Step 2:** Run: `npx vitest run client/src/local/gameMedia.test.ts client/src/local/uploader.test.ts` — FAIL.
- [ ] **Step 3:** Реализовать модули, затем `Host.tsx`/`GameSetup.tsx`.
- [ ] **Step 4:** Run: `npm test && npm run typecheck && npm run lint` — PASS.
- [ ] **Step 5:** Commit: `feat(host): игра локальным паком — создание комнаты и заливка медиа`

---

### Task 9b: «Загружается…» на табло, телефоне и у ведущего

**Files:**
- Modify: `client/src/ui/QuestionMedia.tsx` (на ошибке загрузки — «Загружается…» и повтор каждые 3 с; `src` с `/uploads/missing/` — сразу «Файл не попал в игру»), `shared/src/state.ts` (`CheatSheetQuestion.mediaSrcs?: string[]` — `src` медиа вопроса и ответа), `server/src/room/projections.ts` (заполнить `mediaSrcs` в шпаргалке ведущего), `client/src/ui/host/*` (клетка табло у ведущего с `pending`-медиа — пометка; открытие такой клетки — подтверждение «Медиа этого вопроса ещё загружается. Открыть всё равно?»; `Ticket` — плашка «файл ещё загружается» / «файл не попал в игру»)
- Test: `server/src/room/projections.test.ts` (шпаргалка содержит `mediaSrcs`; проекции игрока и табло — не содержат: дописать в существующую проверку секретности)

**Interfaces:**
- Consumes: Task 9a `UploadStatus.pending` (через `useUploads`).

- [ ] **Step 1: Failing test:** `projections.test.ts` — у вопроса с картинкой `hostView().cheatSheet[0].questions[0].mediaSrcs` содержит её `src`; `JSON.stringify(playerView)` не содержит `mediaSrcs`.
- [ ] **Step 2:** Run: `npx vitest run server/src/room/projections.test.ts` — FAIL.
- [ ] **Step 3:** Реализовать проекцию, затем UI.
- [ ] **Step 4:** Run: `npm test && npm run typecheck` — PASS.
- [ ] **Step 5: Проверка в браузере** (headless, `npm start` на `wrangler dev`): локальный пак (OPFS-папка) с 3 картинками; заливку затормозить (`page.route` с задержкой 5 с на `PUT /api/uploads/**`); ведущий открывает вопрос с ещё не залитой картинкой → подтверждение; на табло — «Загружается…», через несколько секунд — картинка. Закрыть комнату → `GET /api/storage` вернулся к исходному.
- [ ] **Step 6:** Commit: `feat(game): медиа локального пака подхватываются по мере заливки`

---

### Task 10: Сохранённые игры с локальными паками

**Files:**
- Modify: `shared/src/game.ts` (`GameSummary.missingPackIds: string[]`), `server/src/library/Library.ts` (`summarizeGame` заполняет `missingPackIds` — уникальные `packId` нерезолвленных ссылок), `client/src/routes/Games.tsx` и `client/src/games/GameBuilder.tsx` (выбор паков — из `useLibrary`, состав — клиентом через `draftRecipe`/`resolveRecipe` из `shared`), `client/src/routes/Host.tsx` (игра «играбельна», если все `missingPackIds` есть в папке; иначе «Нет пака на этом устройстве: <название или id>»; создание комнаты по `gameId` шлёт `localPacks` нужных паков и `localMedia` по рецепту игры — `GET /api/games/:id` для рецепта)
- Test: `server/src/library/Library.test.ts`, `server/src/http/rooms.api.test.ts`

**Interfaces:**
- Consumes: Task 4 (`resolveSetup(request, extra)`), Task 9a (`neededLocalMedia`, заливка).

- [ ] **Step 1: Failing tests:** `summarizeGame` для игры со ссылкой на отсутствующий пак `'loc-1'` → `missingPackIds: ['loc-1']`, `playable: false`; `POST /api/rooms { gameId, localPacks: [пак 'loc-1'], localMedia: [] }` → `201`.
- [ ] **Step 2:** Run: `npx vitest run server/src/library/Library.test.ts server/src/http/rooms.api.test.ts` — FAIL.
- [ ] **Step 3:** Реализовать сервер, затем клиент.
- [ ] **Step 4:** Run: `npm test && npm run typecheck && npm run lint` — PASS.
- [ ] **Step 5:** Commit: `feat(games): сохранённые игры с локальными паками`

---

### Task 11: Выкладка и итоговая проверка

**Files:**
- Modify: `docs/DEPLOY.md` (раздел «Локальные паки»: нужна Chrome/Edge, где лежит папка, что облако тратится только во время игры), `README.md` (коротко про ☁/💻 и перенос)

- [ ] **Step 1:** Run: `npm run typecheck && npm run lint && npm test && npm run lint:packs && npm run build` — всё PASS.
- [ ] **Step 2:** `npm run deploy`; `curl -s https://svoyak.nuspekovalihan.workers.dev/api/session` → `{"required":true,…}`.
- [ ] **Step 3:** Прогнать на живом сайте сценарий Task 9b (headless, OPFS-папка) и нагрузочный бот `load.mjs` из сессии — без ошибок; метрики Cloudflare за окно прогона: записанных строк на игру — того же порядка, что после исправления (~1 100) плюс строки заливки (≈ число кусков по 2 МБ).
- [ ] **Step 4:** Commit: `docs: локальные паки в DEPLOY и README`
