import type {
  ComposeRequest,
  ComposeResponse,
  CreateRoomPayload,
  CreateRoomResult,
  Game,
  GameSummary,
  HistoryResponse,
  LocalMediaFile,
  Media,
  ModifierKind,
  ModifierPlan,
  NearbyRoom,
  Pack,
  PackSummary,
  RecipeResolution,
  RoomSettings,
  StorageUsage,
  UploadTarget,
} from '@svoyak/shared';
import {
  GAME_LIMITS,
  MAX_MEDIA_BYTES,
  MEDIA_TYPES,
  MODIFIER_KINDS,
  USER_STORAGE_BYTES,
  mediaTypeInfo,
  validatePack,
  type OAuthProvider,
  type SessionInfo,
} from '@svoyak/shared';
import { LEGACY_LIBRARY, type ProviderProfile, type SignedIn, type Viewer } from '../accounts/Accounts.js';
import { APPLE_CALLBACK_ROUTE, oauthRoute, type AppleConfig, type GoogleConfig } from './oauth.js';
import { planModifierCells } from '../engine/modifiers.js';
import { isValidPayload } from '../io/payloads.js';
import { clientAddress, networkKey } from '../nearby/networkKey.js';
import { makeBlankPack } from '../packs/blank.js';
import { isLocalFileName, placeUploads, placementKey, planSpaces, rewriteLocalPacks } from '../rooms/localMedia.js';
import { isSafeId, type GameSetup, type SetupRequest } from '../library/Library.js';
import { SESSION_COOKIE, checkPassword, clearCookie, readCookie, sessionCookie } from './auth.js';

type Awaitable<T> = T | Promise<T>;

/** Библиотека, как её видит API: в тестах — объект в памяти, в Cloudflare —
 *  заглушка Durable Object, у которой каждый метод возвращает промис. */
export interface LibraryPort {
  listPacks(): Awaitable<PackSummary[]>;
  getPack(id: string): Awaitable<Pack | null>;
  savePack(pack: Pack): Awaitable<void>;
  /** `mediaSpace` — папка медиа пака, если она называется не как пак. */
  deletePack(id: string, mediaSpace?: string): Awaitable<{ mediaFree: boolean }>;
  /** Объём облака для этой библиотеки. */
  setBudget(bytes: number): Awaitable<void>;
  compose(request: ComposeRequest): Awaitable<ComposeResponse>;
  getGame(id: string): Awaitable<Game | null>;
  listGames(): Awaitable<GameSummary[]>;
  saveGame(game: Game): Awaitable<void>;
  deleteGame(id: string): Awaitable<void>;
  composition(game: Game): Awaitable<RecipeResolution>;
  /** `extra` — локальные паки ведущего, ищутся раньше облачных. */
  resolveSetup(request: SetupRequest, extra?: Pack[]): Awaitable<GameSetup | string>;
  history(): Awaitable<HistoryResponse>;
  storageUsage(): Awaitable<StorageUsage>;
  /** Записать залитые в пространство байты. */
  recordMedia(spaceId: string, bytes: number): Awaitable<void>;
  /** Записать байты во временное пространство, только если оно ещё живо.
   *  false — комната его уже стёрла. */
  recordTempMedia(spaceId: string, bytes: number): Awaitable<boolean>;
  /** Вернуть место пространства (пака или временного). */
  releaseSpace(spaceId: string): Awaitable<void>;
  spaceKind(spaceId: string): Awaitable<'pack' | 'temp' | null>;
  /** Занять место под временное пространство комнаты. */
  reserveSpace(spaceId: string, bytes: number): Awaitable<void>;
  fitsStorage(bytes: number): Awaitable<boolean>;
}

export interface MediaPort {
  /** Сохранить файл пака. `bytes` — записано, `previousBytes` — сколько
   *  весил файл с тем же именем, который запись заменила (0, если его не было). */
  put(
    packId: string,
    fileName: string,
    type: string,
    body: ReadableStream<Uint8Array>,
    /** Библиотека, в чьём журнале записано место: временное пространство вернёт его туда. */
    libraryKey: string,
  ): Promise<{ bytes: number; previousBytes: number }>;
  /** Сколько байт лежит в пространстве. */
  totalBytes(spaceId: string): Promise<number>;
  /** Имена файлов пространства. */
  list(spaceId: string): Promise<string[]>;
  deleteAll(packId: string): Promise<void>;
}

export interface NewRoomRequest {
  pack: Pack;
  settings?: Partial<RoomSettings>;
  modifierCells: Record<string, ModifierKind>;
  modifierPlan: ModifierPlan;
  origin: string;
  /** Временные пространства медиа локальных паков: комната стирает их, когда закрывается. */
  tempSpaces?: string[];
  /** Библиотека ведущего: туда комната запишет итог вечера. */
  libraryKey: string;
}

export interface RoomsPort {
  create(room: NewRoomRequest): Promise<CreateRoomResult>;
}

/** Комнаты, открытые в одной Wi-Fi сети. Ключ сети — хэш, см. `networkKey`. */
export interface NearbyPort {
  announce(networkKey: string, room: Omit<NearbyRoom, 'players'>): Promise<void>;
  /** Только комнаты, которые ещё ждут гостей в лобби. */
  list(networkKey: string): Promise<NearbyRoom[]>;
}

export interface AccountsPort {
  register(input: { email: unknown; password: unknown; name: unknown }): Awaitable<SignedIn | string>;
  login(email: unknown, password: unknown): Awaitable<SignedIn | string>;
  loginWithProvider(provider: OAuthProvider, profile: ProviderProfile): Awaitable<SignedIn | string>;
  viewer(token: string | null): Awaitable<Viewer | null>;
  logout(token: string | null): Awaitable<void>;
  legacyAvailable(): Awaitable<boolean>;
  claimLegacy(userId: string): Awaitable<Viewer | string>;
}


export interface ApiContext {
  accounts: AccountsPort;
  /** Библиотека ведущего по ключу из его аккаунта. */
  libraryFor(key: string): LibraryPort;
  media: MediaPort;
  rooms: RoomsPort;
  /** Режим «в одной сети»; нет — комнаты находятся только по коду. */
  nearby?: NearbyPort | undefined;
  /** Старый пароль ведущего: им хозяин забирает библиотеку, жившую до аккаунтов. */
  legacyPassword: string | undefined;
  /** Вход через Google; нет — кнопки не будет. */
  google?: GoogleConfig | undefined;
  /** Вход через Apple; нет — кнопки не будет. */
  apple?: AppleConfig | undefined;
  /** Сеть для обмена кода Google на профиль; в тестах подменяется. */
  fetch?: typeof fetch;
}

/** Контекст запроса вошедшего ведущего: его библиотека и папки медиа. */
interface Scope extends ApiContext {
  viewer: Viewer;
  library: LibraryPort;
  /** Папка медиа пака. У каждого ведущего свои: одинаковый id пака у двух
   *  ведущих не делит файлы. Старая библиотека хранит медиа по id пака. */
  spaceOf(packId: string): string;
}

export const mediaSpaceOf = (libraryKey: string, packId: string): string =>
  libraryKey === LEGACY_LIBRARY ? packId : `${libraryKey}_${packId}`;

/** Пак, перенесённый с ноутбука, должен оставить место под префикс ведущего в имени папки медиа. */
const MAX_IMPORTED_ID = 80;

const MAX_TITLE = 80;
const megabytes = (bytes: number): number => Math.ceil(bytes / 1024 / 1024);

/** Имя файла во временном пространстве: его выдаёт сервер при создании комнаты. */
const UPLOAD_NAME = /^[\w.-]{1,120}$/;

export const mediaTypeFor = (fileName: string): string => {
  const extension = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
  const found = Object.entries(MEDIA_TYPES).find(([, info]) => info.extension === extension);
  return found?.[0] ?? 'application/octet-stream';
};

export const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

export const error = (status: number, message: string): Response => json(status, { error: message });

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

const inRange = (value: unknown, [min, max]: readonly [number, number]): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

function readComposeRequest(body: unknown): ComposeRequest | string {
  if (typeof body !== 'object' || body === null) return 'Ожидается объект запроса';
  const raw = body as Record<string, unknown>;
  const packIds = raw['packIds'];
  if (!Array.isArray(packIds) || packIds.length === 0) return 'Выберите хотя бы один пак';
  if (!packIds.every((id): id is string => typeof id === 'string')) return 'Неверный список паков';
  if (!inRange(raw['rounds'], GAME_LIMITS.rounds)) return 'Раундов должно быть от 1 до 5';
  if (!inRange(raw['themesPerRound'], GAME_LIMITS.themesPerRound)) return 'Тем в раунде должно быть от 1 до 8';
  if (!inRange(raw['finalThemes'], GAME_LIMITS.finalThemes)) return 'Финальных тем должно быть от 1 до 8';
  const seed = raw['seed'];
  return {
    packIds,
    rounds: raw['rounds'],
    themesPerRound: raw['themesPerRound'],
    finalThemes: raw['finalThemes'],
    ...(typeof seed === 'number' ? { seed } : {}),
  };
}

function readPlan(raw: unknown): ModifierPlan | string {
  if (typeof raw !== 'object' || raw === null) return 'Ожидается план модификаторов';
  const plan = raw as Record<string, unknown>;
  const perRound = plan['perRound'];
  const [min, max] = GAME_LIMITS.modifiersPerRound;
  if (typeof perRound !== 'number' || !Number.isInteger(perRound) || perRound < min || perRound > max) {
    return `Модификаторов на раунд должно быть от ${min} до ${max}`;
  }
  const kinds = plan['kinds'];
  if (!Array.isArray(kinds)) return 'Ожидается список видов модификаторов';
  for (const kind of kinds) {
    if (typeof kind !== 'string' || !(MODIFIER_KINDS as readonly string[]).includes(kind)) {
      return `Неизвестный модификатор: ${String(kind)}`;
    }
  }
  return { perRound, kinds: kinds as ModifierPlan['kinds'] };
}

const titleFrom = (body: unknown, fallback: string): string => {
  const title =
    typeof body === 'object' && body !== null && 'title' in body && typeof body.title === 'string'
      ? body.title.trim().slice(0, MAX_TITLE)
      : '';
  return title === '' ? fallback : title;
};

/**
 * Весь REST сайта: аккаунты, паки, игры, медиа, «Зал славы» и создание комнат.
 * Возвращает null, если адрес не из API. Игрокам и общему экрану API не нужно:
 * они ходят в комнату по WebSocket.
 */
export async function handleApi(request: Request, ctx: ApiContext): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return null;
  const parts = url.pathname.slice('/api/'.length).split('/').filter((part) => part !== '');
  const method = request.method.toUpperCase();
  const secure = url.protocol === 'https:';
  const route = `${method} /api/${parts.join('/')}`;

  if (route === 'GET /api/health') return json(200, { ok: true });

  // Комнаты в той же Wi-Fi: гостям аккаунт не нужен, как и для входа по коду.
  if (route === 'GET /api/nearby') {
    const key = await networkKey(clientAddress(request));
    if (!ctx.nearby || key === null) return json(200, { rooms: [] });
    try {
      return json(200, { rooms: await ctx.nearby.list(key) });
    } catch (cause) {
      console.error(`[api] ${route}:`, cause);
      return json(200, { rooms: [] });
    }
  }

  if (parts[0] === 'auth' || route === 'GET /api/session') {
    try {
      return await authRoute(request, ctx, route, url, secure);
    } catch (cause) {
      console.error(`[api] ${route}:`, cause);
      return error(500, 'Сервер не смог выполнить запрос');
    }
  }

  const viewer = await ctx.accounts.viewer(readCookie(request, SESSION_COOKIE));
  if (!viewer) return error(401, 'Войдите в аккаунт');
  const scope: Scope = {
    ...ctx,
    viewer,
    library: ctx.libraryFor(viewer.libraryKey),
    spaceOf: (packId) => mediaSpaceOf(viewer.libraryKey, packId),
  };

  const [section, id, sub] = parts;
  const { library } = scope;

  try {
    if (section === 'rooms' && parts.length === 1 && method === 'POST') {
      return await createRoom(request, scope, url.origin);
    }

    if (section === 'uploads') return await uploadsRoute(request, scope, method, id, sub, parts.length);

    if (route === 'GET /api/storage') return json(200, await library.storageUsage());

    if (section === 'history' && parts.length === 1 && method === 'GET') {
      return json(200, await library.history());
    }

    if (section === 'compose' && parts.length === 1 && method === 'POST') {
      const composeRequest = readComposeRequest(await readJson(request));
      if (typeof composeRequest === 'string') return error(400, composeRequest);
      try {
        return json(200, await library.compose(composeRequest));
      } catch (cause) {
        return error(400, cause instanceof Error ? cause.message : 'Не удалось собрать игру');
      }
    }

    if (section === 'packs') return await packsRoute(request, scope, method, id, sub);
    if (section === 'games') return await gamesRoute(request, scope, method, id, sub);
  } catch (cause) {
    console.error(`[api] ${route}:`, cause);
    return error(500, 'Сервер не смог выполнить запрос');
  }

  return error(404, 'Нет такого адреса');
}

/** Вход завершён: кука сессии и аккаунт в ответе. У нового ведущего — свой объём облака. */
export async function signedIn(ctx: ApiContext, signed: SignedIn, secure: boolean, status = 200): Promise<Response> {
  if (signed.libraryKey !== LEGACY_LIBRARY) await ctx.libraryFor(signed.libraryKey).setBudget(USER_STORAGE_BYTES);
  return json(status, { user: signed.user }, { 'set-cookie': sessionCookie(signed.token, secure) });
}

/** Регистрация, вход и выход. Открыто всем, кроме переноса старой библиотеки. */
async function authRoute(request: Request, ctx: ApiContext, route: string, url: URL, secure: boolean): Promise<Response> {
  const token = readCookie(request, SESSION_COOKIE);

  // Запрос с чужого сайта не должен входить, выходить или регистрировать от имени гостя.
  // Исключение — Apple: он возвращает ведущего формой со своего домена, а
  // подлинность там проверяют state и nonce.
  const origin = request.headers.get('origin');
  if (request.method !== 'GET' && origin !== null && origin !== url.origin && route !== APPLE_CALLBACK_ROUTE) {
    return error(403, 'Запрос с чужого сайта');
  }

  if (route === 'GET /api/session') {
    const viewer = await ctx.accounts.viewer(token);
    const info: SessionInfo = {
      user: viewer?.user ?? null,
      google: Boolean(ctx.google),
      apple: Boolean(ctx.apple),
      legacyAvailable: Boolean(ctx.legacyPassword) && (await ctx.accounts.legacyAvailable()),
    };
    return json(200, info);
  }

  if (route === 'POST /api/auth/register') {
    const body = (await readJson(request)) as Record<string, unknown> | null;
    const result = await ctx.accounts.register({ email: body?.['email'], password: body?.['password'], name: body?.['name'] });
    if (typeof result === 'string') return error(400, result);
    return signedIn(ctx, result, secure, 201);
  }

  if (route === 'POST /api/auth/login') {
    const body = (await readJson(request)) as Record<string, unknown> | null;
    const result = await ctx.accounts.login(body?.['email'], body?.['password']);
    if (typeof result === 'string') return error(401, result);
    return signedIn(ctx, result, secure);
  }

  if (route === 'POST /api/auth/logout') {
    await ctx.accounts.logout(token);
    return json(200, { ok: true }, { 'set-cookie': clearCookie(SESSION_COOKIE, secure) });
  }

  if (route === 'POST /api/auth/claim-legacy') {
    const viewer = await ctx.accounts.viewer(token);
    if (!viewer) return error(401, 'Войдите в аккаунт');
    const body = (await readJson(request)) as { password?: unknown } | null;
    if (!ctx.legacyPassword || !(await ctx.accounts.legacyAvailable())) {
      return error(409, 'Старой библиотеки нет или её уже забрали');
    }
    if (!(await checkPassword(body?.password, ctx.legacyPassword))) return error(401, 'Неверный пароль ведущего');
    const result = await ctx.accounts.claimLegacy(viewer.user.id);
    if (typeof result === 'string') return error(409, result);
    return json(200, { user: result.user });
  }

  const oauth = await oauthRoute(request, ctx, route, url, secure);
  if (oauth) return oauth;

  return error(404, 'Нет такого адреса');
}

/** Файлы, которые реально можно залить: из присланных паков, с именем одним
 *  безопасным сегментом, без повторов пары (пак, файл). Остальные останутся
 *  ссылками на «нет файла». */
function uploadableMedia(packs: Pack[], files: LocalMediaFile[]): LocalMediaFile[] {
  const packIds = new Set(packs.map((pack) => pack.id));
  const seen = new Set<string>();
  return files.filter((file) => {
    const key = placementKey(file.packId, file.file);
    if (!packIds.has(file.packId) || !isLocalFileName(file.file) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Новая комната. С локальными паками ещё и занимает временные пространства
 * под их медиа, переписывает ссылки на них и говорит ведущему, куда заливать.
 */
async function createRoom(request: Request, ctx: Scope, origin: string): Promise<Response> {
  const { library } = ctx;
  const body = await readJson(request);
  if (!isValidPayload('room:create', body)) return error(400, 'Сервер не понял запрос');
  const payload = body as CreateRoomPayload;
  const local = payload.localPacks;

  let spaces: ReturnType<typeof planSpaces> = [];
  let uploads: UploadTarget[] = [];
  let extra: Pack[] = [];
  if (local) {
    const files = uploadableMedia(local, payload.localMedia ?? []);
    const total = files.reduce((sum, file) => sum + file.bytes, 0);
    if (!(await library.fitsStorage(total))) {
      const { usedBytes, budgetBytes } = await library.storageUsage();
      return error(
        413,
        `Для игры нужно ${megabytes(total)} МБ в облаке, свободно ${megabytes(Math.max(0, budgetBytes - usedBytes))} МБ. Удалите облачный пак или уберите темы из игры`,
      );
    }
    spaces = planSpaces(files, () => `tmp-${crypto.randomUUID()}`);
    const placed = placeUploads(spaces, () => crypto.randomUUID());
    uploads = placed.uploads;
    extra = rewriteLocalPacks(local, placed.placement);
  }

  const setup = await library.resolveSetup(
    {
      ...(payload.packId !== undefined ? { packId: payload.packId } : {}),
      ...(payload.recipe !== undefined ? { recipe: payload.recipe } : {}),
      ...(payload.gameId !== undefined ? { gameId: payload.gameId } : {}),
      ...(payload.modifiers !== undefined ? { modifiers: payload.modifiers } : {}),
    },
    extra,
  );
  if (typeof setup === 'string') return error(400, setup);

  // Место занимаем, только когда игра собралась: ошибку состава нечего откатывать.
  const tempSpaces = spaces.map((space) => space.spaceId);
  let created: CreateRoomResult;
  try {
    // Внутри try: если резерв упал посреди списка, уже занятое вернётся ниже.
    for (const space of spaces) await library.reserveSpace(space.spaceId, space.bytes);
    // Раскладка модификаторов случайна — считаем здесь, а не в чистом редьюсере.
    created = await ctx.rooms.create({
      pack: setup.pack,
      ...(payload.settings ? { settings: payload.settings } : {}),
      modifierCells: planModifierCells(setup.pack, setup.modifierPlan),
      modifierPlan: setup.modifierPlan,
      origin,
      ...(local ? { tempSpaces } : {}),
      libraryKey: ctx.viewer.libraryKey,
    });
  } catch (cause) {
    for (const spaceId of tempSpaces) await library.releaseSpace(spaceId);
    throw cause;
  }
  const nearby = payload.mode === 'nearby' ? await announceNearby(request, ctx, created.code, setup.pack.title) : undefined;
  return json(201, {
    ...created,
    ...(local ? { uploads } : {}),
    ...(nearby !== undefined ? { nearby } : {}),
  });
}

/** Показать комнату гостям той же сети. Сбой здесь не мешает играть по коду. */
async function announceNearby(request: Request, ctx: Scope, code: string, title: string): Promise<boolean> {
  const key = await networkKey(clientAddress(request));
  if (!ctx.nearby || key === null) return false;
  try {
    await ctx.nearby.announce(key, { code, host: ctx.viewer.user.name, title, createdAt: Date.now() });
    return true;
  } catch (cause) {
    console.error('[api] nearby:', cause);
    return false;
  }
}

/** Заливка медиа локальных паков во временные пространства комнаты. */
async function uploadsRoute(
  request: Request,
  ctx: Scope,
  method: string,
  spaceId: string | undefined,
  rawName: string | undefined,
  depth: number,
): Promise<Response> {
  const { library } = ctx;
  if (spaceId === undefined || depth > 3 || !isSafeId(spaceId) || (await library.spaceKind(spaceId)) !== 'temp') {
    return error(404, 'Пространство не найдено');
  }

  // Список уже залитого — чтобы после перезагрузки докачать недостающее.
  if (rawName === undefined) {
    if (method !== 'GET') return error(405, 'Метод не поддерживается');
    return json(200, { files: await ctx.media.list(spaceId) });
  }

  if (method !== 'PUT') return error(405, 'Метод не поддерживается');
  let fileName: string;
  try {
    fileName = decodeURIComponent(rawName);
  } catch {
    fileName = '';
  }
  if (!UPLOAD_NAME.test(fileName)) return error(400, 'Некорректное имя файла');
  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!mediaTypeInfo(type)) return error(415, 'Поддерживаются только картинки, аудио и видео');
  const length = Number(request.headers.get('content-length') ?? 'NaN');
  if (Number.isFinite(length) && length > MAX_MEDIA_BYTES) {
    return error(413, `Файл больше ${MAX_MEDIA_BYTES / 1024 / 1024} МБ`);
  }
  if (!request.body) return error(400, 'Файл не получен');
  let written: { bytes: number; previousBytes: number };
  try {
    written = await ctx.media.put(spaceId, fileName, type, request.body, ctx.viewer.libraryKey);
  } catch (cause) {
    return error(413, cause instanceof Error ? cause.message : 'Файл не принят');
  }
  // Повторная заливка того же файла (докачка) заменяет его: считаем разницу.
  // Комнату могли закрыть, пока файл шёл, — тогда пространство не воскрешаем,
  // а дописанное стираем.
  if (!(await library.recordTempMedia(spaceId, written.bytes - written.previousBytes))) {
    await ctx.media.deleteAll(spaceId);
    return error(410, 'Комната уже закрыта');
  }
  return json(201, { src: `/uploads/${spaceId}/${fileName}`, bytes: written.bytes });
}

async function packsRoute(
  request: Request,
  ctx: Scope,
  method: string,
  id: string | undefined,
  sub: string | undefined,
): Promise<Response> {
  const { library } = ctx;

  if (id === undefined) {
    if (method === 'GET') return json(200, { packs: await library.listPacks() });
    if (method === 'POST') {
      const pack = makeBlankPack(titleFrom(await readJson(request), 'Новый пак'));
      await library.savePack(pack);
      return json(201, { pack });
    }
    return error(405, 'Метод не поддерживается');
  }

  // Перенос «В облако»: пак приходит целиком, с готовым id. Ветка до проверки адреса,
  // иначе `import` сочли бы обычным идентификатором пака.
  if (id === 'import' && method === 'POST') {
    const body = await readJson(request);
    const incoming =
      typeof body === 'object' && body !== null && 'pack' in body ? (body.pack as Pack) : null;
    if (!incoming || typeof incoming !== 'object') return error(400, 'Ожидается объект пака');
    if (typeof incoming.id !== 'string' || !isSafeId(incoming.id) || incoming.id.length > MAX_IMPORTED_ID) {
      return error(400, 'Некорректный идентификатор пака');
    }
    if (!Array.isArray(incoming.rounds) || typeof incoming.final !== 'object' || incoming.final === null) {
      return error(400, 'Пак должен содержать раунды и финал');
    }
    if (await library.getPack(incoming.id)) return error(409, 'Такой пак уже в облаке');
    const pack: Pack = { ...incoming, updatedAt: Date.now() };
    await library.savePack(pack);
    return json(201, { pack });
  }

  if (!isSafeId(id)) return error(404, 'Пак не найден');

  if (sub === 'media') {
    if (method !== 'PUT' && method !== 'POST') return error(405, 'Метод не поддерживается');
    if (!(await library.getPack(id))) return error(404, 'Пак не найден');
    const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    const info = mediaTypeInfo(type);
    if (!info) return error(415, 'Поддерживаются только картинки, аудио и видео');
    const length = Number(request.headers.get('content-length') ?? 'NaN');
    if (Number.isFinite(length) && length > MAX_MEDIA_BYTES) {
      return error(413, `Файл больше ${MAX_MEDIA_BYTES / 1024 / 1024} МБ`);
    }
    if (Number.isFinite(length) && !(await library.fitsStorage(length))) {
      const { usedBytes, budgetBytes } = await library.storageUsage();
      return error(413, `В облаке нет места: нужно ${megabytes(length)} МБ, свободно ${megabytes(Math.max(0, budgetBytes - usedBytes))} МБ`);
    }
    if (!request.body) return error(400, 'Файл не получен');
    // Имя своё: пользовательское могло бы увести запись из папки пака.
    const fileName = `${crypto.randomUUID()}${info.extension}`;
    let written: number;
    try {
      written = (await ctx.media.put(ctx.spaceOf(id), fileName, type, request.body, ctx.viewer.libraryKey)).bytes;
    } catch (cause) {
      return error(413, cause instanceof Error ? cause.message : 'Файл не принят');
    }
    await library.recordMedia(id, written);
    const media: Media = { kind: info.kind, src: `/uploads/${ctx.spaceOf(id)}/${fileName}` };
    return json(201, { media });
  }

  if (sub !== undefined) return error(404, 'Нет такого адреса');

  const existing = await library.getPack(id);
  if (!existing) return error(404, 'Пак не найден');

  if (method === 'GET') return json(200, { pack: existing });

  if (method === 'PUT') {
    const body = await readJson(request);
    const incoming =
      typeof body === 'object' && body !== null && 'pack' in body ? (body.pack as Pack) : null;
    if (!incoming || typeof incoming !== 'object') return error(400, 'Ожидается объект пака');
    if (!Array.isArray(incoming.rounds) || typeof incoming.final !== 'object' || incoming.final === null) {
      return error(400, 'Пак должен содержать раунды и финал');
    }
    // Идентификатор берём из адреса: тело запроса не должно уметь писать в чужой пак.
    const pack: Pack = { ...incoming, id: existing.id, createdAt: existing.createdAt, updatedAt: Date.now() };
    // Недоделанный пак сохраняем: правка идёт постепенно. Проблемы возвращаем,
    // чтобы редактор их показал, а играть таким паком не даст создание комнаты.
    await library.savePack(pack);
    return json(200, { pack, issues: validatePack(pack) });
  }

  if (method === 'DELETE') {
    const { mediaFree } = await library.deletePack(id, ctx.spaceOf(id));
    if (mediaFree) {
      await ctx.media.deleteAll(ctx.spaceOf(id));
      await library.releaseSpace(id);
    }
    return json(200, { ok: true });
  }

  return error(405, 'Метод не поддерживается');
}

async function gamesRoute(
  request: Request,
  ctx: Scope,
  method: string,
  id: string | undefined,
  sub: string | undefined,
): Promise<Response> {
  const { library } = ctx;

  if (id === undefined) {
    if (method === 'GET') return json(200, { games: await library.listGames() });
    if (method === 'POST') {
      const now = Date.now();
      const game: Game = {
        id: `game-${crypto.randomUUID().slice(0, 8)}`,
        title: titleFrom(await readJson(request), 'Новая игра'),
        createdAt: now,
        updatedAt: now,
        recipe: { rounds: [], final: [] },
        modifiers: { perRound: 0, kinds: [] },
      };
      await library.saveGame(game);
      return json(201, { game });
    }
    return error(405, 'Метод не поддерживается');
  }

  const existing = isSafeId(id) ? await library.getGame(id) : null;
  if (!existing) return error(404, 'Игра не найдена');

  // Подписанный состав уже сохранённой игры — без пересборки.
  if (sub === 'composition' && method === 'GET') {
    return json(200, { resolution: await library.composition(existing) });
  }
  if (sub !== undefined) return error(404, 'Нет такого адреса');

  if (method === 'GET') return json(200, { game: existing });

  if (method === 'PUT') {
    const body = await readJson(request);
    const incoming =
      typeof body === 'object' && body !== null && 'game' in body ? (body.game as Game) : null;
    if (!incoming || typeof incoming !== 'object') return error(400, 'Ожидается объект игры');
    if (typeof incoming.recipe !== 'object' || incoming.recipe === null) return error(400, 'В игре нет состава');
    if (!Array.isArray(incoming.recipe.rounds) || !Array.isArray(incoming.recipe.final)) {
      return error(400, 'Состав должен содержать раунды и финал');
    }
    if (incoming.recipe.rounds.length > GAME_LIMITS.rounds[1]) {
      return error(400, `Раундов не больше ${GAME_LIMITS.rounds[1]}`);
    }
    const plan = readPlan(incoming.modifiers);
    if (typeof plan === 'string') return error(400, plan);
    // Нестроковый заголовок ведём как отсутствующий: откатываемся к прежнему.
    const title = typeof incoming.title === 'string' ? incoming.title.trim().slice(0, MAX_TITLE) : '';
    const game: Game = {
      ...incoming,
      id: existing.id,
      title: title || existing.title,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
      modifiers: plan,
    };
    await library.saveGame(game);
    return json(200, { game });
  }

  if (method === 'DELETE') {
    await library.deleteGame(id);
    return json(200, { ok: true });
  }

  return error(405, 'Метод не поддерживается');
}
