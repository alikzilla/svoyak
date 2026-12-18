import type { Pack, PackSummary } from './pack.js';
import type { Game, GameSummary, ModifierPlan } from './game.js';
import type { GameRecipe, RecipeResolution } from './recipe.js';
import type { RoomSettings } from './settings.js';
import type { AnyView, Role } from './state.js';

/** Результат запроса с подтверждением. Ошибки — часть контракта, а не исключения. */
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };
export type Ack<T> = (result: Result<T>) => void;

export interface ClockPong {
  /** Метка клиента, вернувшаяся без изменений. */
  t0: number;
  /** Серверное время в момент ответа. */
  tServer: number;
  /** Метка замера пинга: телефон сразу возвращает её в `clock:probe`, и сервер
   *  по своим часам узнаёт время пути туда и обратно. Телефону в этом не верим. */
  probe?: string;
}

/** Медиа локального пака, которое войдёт в игру. */
export interface LocalMediaFile {
  packId: string;
  /** Имя файла в папке `media/` пака. */
  file: string;
  bytes: number;
}

/** Комнату можно создать целым паком (быстрый путь) либо рецептом из мастера. */
export interface CreateRoomPayload {
  packId?: string;
  recipe?: GameRecipe;
  /** Сохранённая игра: сервер сам достанет из неё состав. */
  gameId?: string;
  /** Модификаторы для пака или состава. У сохранённой игры свои — это поле не трогает их. */
  modifiers?: ModifierPlan;
  settings?: Partial<RoomSettings>;
  /** Паки с устройства ведущего, целиком, с `src: "media/<файл>"`. Ищутся
   *  раньше облачных — и для `packId`, и для рецепта. */
  localPacks?: Pack[];
  /** Только файлы тем, вошедших в игру, и только до `MAX_MEDIA_BYTES`. */
  localMedia?: LocalMediaFile[];
  /** Как гости найдут комнату. Нет поля — онлайн, как раньше. */
  mode?: GameMode;
}

/**
 * Режим игры. Онлайн — гости входят по коду или ссылке откуда угодно.
 * В одной сети — комната ещё и сама показывается всем, кто сидит в той же
 * Wi-Fi, что и ведущий: на главном экране и на экране входа, без кода.
 */
export type GameMode = 'online' | 'nearby';

/** Комната, открытая в той же сети, что и гость. */
export interface NearbyRoom {
  code: string;
  /** Имя ведущего из аккаунта. */
  host: string;
  /** Название игры: пак или собранный вечер. */
  title: string;
  players: number;
  createdAt: number;
}

export interface SetRecipePayload {
  recipe: GameRecipe;
}

/** Куда ведущему залить файл локального пака. */
export interface UploadTarget {
  packId: string;
  file: string;
  /** `/api/uploads/<spaceId>/<имя>`: имя в облаке выдаёт сервер, исходное — в `file`. */
  url: string;
}

export interface CreateRoomResult {
  code: string;
  hostToken: string;
  /** Есть, только если комната создана с локальными паками. */
  uploads?: UploadTarget[];
  /** Режим «в одной сети»: true — комнату видно гостям этой Wi-Fi,
   *  false — сеть ведущего не определилась, гости войдут только по коду. */
  nearby?: boolean;
}

export interface JoinRoomPayload {
  code: string;
  name: string;
}

export interface JoinRoomResult {
  playerId: string;
  sessionToken: string;
}

export interface RejoinPayload {
  code: string;
  /** Токен игрока или ведущего. */
  token: string;
  role: Role;
}

export interface RejoinResult {
  playerId: string | null;
  role: Role;
}

export interface WatchBoardPayload {
  code: string;
}

export interface PickQuestionPayload {
  themeId: string;
  questionId: string;
}

export type Judgement = 'correct' | 'wrong';

export interface JudgePayload {
  verdict: Judgement;
}

export interface AdjustScorePayload {
  playerId: string;
  /** Новое значение счёта, а не дельта: ведущий правит число, которое видит. */
  score: number;
}

export interface KickPayload {
  playerId: string;
}

export interface GiveHintPayload {
  playerId: string;
}

export interface CatTransferPayload {
  toPlayerId: string;
}

export interface ModifierTargetPayload {
  targetPlayerId: string;
}

export interface BidPayload {
  /** Сумма ставки; `all-in` — весь счёт игрока. */
  amount: number | 'all-in' | 'pass';
}

export interface BuzzPayload {
  /** Сколько миллисекунд прошло от того, как кнопка загорелась на этом
   *  телефоне, до нажатия. null — кнопка на телефоне ещё не горела. */
  reactionMs: number | null;
}

export interface FinalRemoveThemePayload {
  themeId: string;
}

export interface FinalBetPayload {
  bet: number;
}

export interface FinalAnswerPayload {
  answer: string;
}

export interface FinalJudgePayload {
  correct: boolean;
}

/** Реакции с телефона на общий экран. Набор закрытый: сервер пропускает
 *  только эти значения, а не произвольный текст с телефона. */
export const REACTIONS = ['😂', '🔥', '👏', '😱', '🤦', '🤔'] as const;
/** Реакции — украшение, а не канал: чаще этого с одного телефона сервер не
 *  пропускает, а телефон и не отправляет — каждое сообщение в комнату идёт в
 *  суточный лимит Cloudflare. */
export const REACTION_MIN_INTERVAL_MS = 600;
export type Reaction = (typeof REACTIONS)[number];

export interface ReactPayload {
  emoji: Reaction;
}

export interface ReactionEvent {
  playerId: string;
  emoji: Reaction;
  /** Уникален в пределах комнаты: ключ для анимации на экране. */
  id: string;
}

export type SoundId =
  | 'buzz_open'
  | 'buzz_hit'
  | 'correct'
  | 'wrong'
  | 'time_up'
  | 'round_start'
  | 'game_over'
  | 'cat'
  | 'bid'
  | 'all_in'
  | 'drumroll'
  | 'victory';

export interface ClientToServerEvents {
  'clock:ping': (payload: { t0: number }, ack: (pong: ClockPong) => void) => void;
  /** Ответ на замер пинга из `ClockPong.probe`. Без подтверждения. */
  'clock:probe': (payload: { probe: string }) => void;

  'room:create': (payload: CreateRoomPayload, ack: Ack<CreateRoomResult>) => void;
  'room:join': (payload: JoinRoomPayload, ack: Ack<JoinRoomResult>) => void;
  'room:rejoin': (payload: RejoinPayload, ack: Ack<RejoinResult>) => void;
  'room:watch': (payload: WatchBoardPayload, ack: Ack<null>) => void;
  'room:leave': (ack: Ack<null>) => void;

  'host:updateSettings': (payload: Partial<RoomSettings>, ack: Ack<null>) => void;
  /** Пересобрать состав игры. Работает только в лобби. */
  'host:setRecipe': (payload: SetRecipePayload, ack: Ack<null>) => void;
  'host:startGame': (ack: Ack<null>) => void;
  'host:pickQuestion': (payload: PickQuestionPayload, ack: Ack<null>) => void;
  'host:openBuzzer': (ack: Ack<null>) => void;
  'host:judge': (payload: JudgePayload, ack: Ack<null>) => void;
  'host:revealAnswer': (ack: Ack<null>) => void;
  /** Закрыть разыгранный вопрос и вернуться к выбору. */
  'host:continue': (ack: Ack<null>) => void;
  'host:skipQuestion': (ack: Ack<null>) => void;
  'host:extendTime': (ack: Ack<null>) => void;
  'host:setControl': (payload: { playerId: string }, ack: Ack<null>) => void;
  'host:adjustScore': (payload: AdjustScorePayload, ack: Ack<null>) => void;
  'host:giveHint': (payload: GiveHintPayload, ack: Ack<null>) => void;
  'host:kick': (payload: KickPayload, ack: Ack<null>) => void;
  'host:pause': (payload: { paused: boolean }, ack: Ack<null>) => void;
  'host:undo': (ack: Ack<null>) => void;
  'host:nextRound': (ack: Ack<null>) => void;
  /** Закрыть комнату насовсем: всем уходит `room:closed`, с диска она удаляется. */
  'host:closeRoom': (ack: Ack<null>) => void;
  'host:finalJudge': (payload: FinalJudgePayload, ack: Ack<null>) => void;

  'player:buzz': (payload: BuzzPayload, ack: Ack<null>) => void;
  'player:catTransfer': (payload: CatTransferPayload, ack: Ack<null>) => void;
  'player:modifierTarget': (payload: ModifierTargetPayload, ack: Ack<null>) => void;
  'player:bid': (payload: BidPayload, ack: Ack<null>) => void;
  'player:finalRemoveTheme': (payload: FinalRemoveThemePayload, ack: Ack<null>) => void;
  'player:finalBet': (payload: FinalBetPayload, ack: Ack<null>) => void;
  'player:finalAnswer': (payload: FinalAnswerPayload, ack: Ack<null>) => void;
  /** Реакция живёт мимо состояния: не сохраняется, не отменяется и не будит проекции. */
  'player:react': (payload: ReactPayload, ack: Ack<null>) => void;
}

export interface ServerToClientEvents {
  /** Полная проекция состояния для роли этого сокета. */
  'state:sync': (view: AnyView) => void;
  'sound:play': (sound: SoundId) => void;
  /** Короткое сообщение поверх интерфейса (фальстарт, ошибка действия). */
  'toast': (payload: { text: string; tone: 'info' | 'warn' | 'error' }) => void;
  'room:closed': (payload: { reason: string }) => void;
  'reaction': (payload: ReactionEvent) => void;
}

/** REST-контракты редактора паков. */
export interface PacksListResponse {
  packs: PackSummary[];
}

export interface PackResponse {
  pack: Pack;
}

/** REST-контракты редактора игр. */
export interface GamesListResponse {
  games: GameSummary[];
}

export interface GameResponse {
  game: Game;
}

/** Ответ на запрос уже сохранённого состава — без пересборки, см. `RecipeResolution`. */
export interface RecipeResolutionResponse {
  resolution: RecipeResolution;
}
