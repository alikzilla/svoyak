import { checkRegistration, normalizeEmail, type AccountUser, type OAuthProvider } from '@svoyak/shared';
import type { DocStore } from '../library/store.js';

/** Ключ библиотеки, что жила на сайте до аккаунтов (один Durable Object «library»). */
export const LEGACY_LIBRARY = 'library';

/** Сессия живёт 60 дней: ведущий входит один раз на своём ноутбуке. */
export const SESSION_TTL_MS = 60 * 24 * 60 * 60 * 1000;
/** После стольких неверных паролей подряд почта закрывается на LOCK_MS. */
export const MAX_FAILED_LOGINS = 10;
export const LOCK_MS = 15 * 60 * 1000;

/** Столько итераций PBKDF2 — максимум, который разрешает Cloudflare Workers. */
const PBKDF2_ITERATIONS = 100_000;

interface StoredUser {
  id: string;
  email: string;
  name: string;
  createdAt: number;
  /** Ключ библиотеки: свой Durable Object у каждого ведущего. */
  libraryKey: string;
  password?: { salt: string; hash: string; iterations: number };
  /** ID пользователя у внешних провайдеров входа (`sub`). */
  providers?: Partial<Record<OAuthProvider, string>>;
}

/** Профиль от провайдера входа после обмена кода. */
export interface ProviderProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

const PROVIDER_NAME: Record<OAuthProvider, string> = { google: 'Google', apple: 'Apple' };
const PROVIDERS = Object.keys(PROVIDER_NAME) as OAuthProvider[];

interface StoredSession {
  userId: string;
  expiresAt: number;
}

interface Attempts {
  failures: number;
  lockedUntil: number;
}

/** Пользователь вместе с ключом его библиотеки — то, что нужно API. */
export interface Viewer {
  user: AccountUser;
  libraryKey: string;
}

export interface SignedIn extends Viewer {
  /** Секрет для куки. В хранилище лежит только его хэш. */
  token: string;
}

const encoder = new TextEncoder();

const hex = (bytes: ArrayBuffer | Uint8Array): string =>
  [...(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

const randomHex = (bytes: number): string => hex(crypto.getRandomValues(new Uint8Array(bytes)));

async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

async function pbkdf2(password: string, salt: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations },
    key,
    256,
  );
  return hex(bits);
}

/** Сравнение за одно и то же время, чтобы хэш нельзя было подобрать по задержке. */
function sameText(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

const publicUser = (user: StoredUser): AccountUser => ({
  id: user.id,
  email: user.email,
  name: user.name,
  methods: [
    ...(user.password ? (['password'] as const) : []),
    ...PROVIDERS.filter((provider) => user.providers?.[provider] !== undefined),
  ],
  createdAt: user.createdAt,
});

const viewerOf = (user: StoredUser): Viewer => ({ user: publicUser(user), libraryKey: user.libraryKey });

/**
 * Аккаунты ведущих: регистрация, вход по паролю, через Google и Apple, сессии.
 * Игрокам аккаунт не нужен — они входят в комнату по коду.
 *
 * Проверки уникальности стоят сразу перед записью, без `await` между ними:
 * в Durable Object это значит, что две одновременные регистрации одной почты
 * не проскочат обе.
 */
export class Accounts {
  constructor(
    private readonly store: DocStore,
    private readonly now: () => number = Date.now,
  ) {}

  async register(input: { email: unknown; password: unknown; name: unknown }): Promise<SignedIn | string> {
    const problem = checkRegistration(input);
    if (problem) return problem;
    const email = normalizeEmail(input.email as string);
    if (this.store.get<string>('emails', email) !== null) return 'Эта почта уже зарегистрирована. Войдите';
    const salt = randomHex(16);
    const hash = await pbkdf2(input.password as string, salt, PBKDF2_ITERATIONS);
    if (this.store.get<string>('emails', email) !== null) return 'Эта почта уже зарегистрирована. Войдите';
    const user = this.createUser(email, (input.name as string).trim(), {
      password: { salt, hash, iterations: PBKDF2_ITERATIONS },
    });
    return this.startSession(user);
  }

  async login(emailInput: unknown, password: unknown): Promise<SignedIn | string> {
    const wrong = 'Неверная почта или пароль';
    if (typeof emailInput !== 'string' || typeof password !== 'string' || password.length > 200) return wrong;
    const email = normalizeEmail(emailInput);
    const attempts = this.store.get<Attempts>('attempts', email);
    if (attempts && attempts.lockedUntil > this.now()) {
      return 'Слишком много попыток. Попробуйте через 15 минут';
    }
    const userId = this.store.get<string>('emails', email);
    const user = userId ? this.store.get<StoredUser>('users', userId) : null;
    if (!user?.password) {
      // Хэшируем впустую, чтобы по времени ответа нельзя было узнать, есть ли такая почта.
      await pbkdf2(password, 'no-such-user', PBKDF2_ITERATIONS);
      const provider = PROVIDERS.find((name) => user?.providers?.[name] !== undefined);
      if (provider) return `Этот аккаунт входит через ${PROVIDER_NAME[provider]}`;
      return wrong;
    }
    const hash = await pbkdf2(password, user.password.salt, user.password.iterations);
    if (!sameText(hash, user.password.hash)) {
      const failures = (this.store.get<Attempts>('attempts', email)?.failures ?? 0) + 1;
      this.store.put('attempts', email, {
        failures: failures >= MAX_FAILED_LOGINS ? 0 : failures,
        lockedUntil: failures >= MAX_FAILED_LOGINS ? this.now() + LOCK_MS : 0,
      } satisfies Attempts);
      return wrong;
    }
    this.store.delete('attempts', email);
    return this.startSession(user);
  }

  /**
   * Вход через Google или Apple. Аккаунт ищется по ID у провайдера, потом по
   * подтверждённой почте (тогда провайдер привязывается к существующему
   * аккаунту), иначе создаётся.
   */
  async loginWithProvider(provider: OAuthProvider, profile: ProviderProfile): Promise<SignedIn | string> {
    const knownId = this.store.get<string>(provider, profile.sub);
    let user = knownId ? this.store.get<StoredUser>('users', knownId) : null;
    if (!user) {
      if (!profile.emailVerified) return `${PROVIDER_NAME[provider]} не подтвердил эту почту`;
      const email = normalizeEmail(profile.email);
      const byEmail = this.store.get<string>('emails', email);
      const existing = byEmail ? this.store.get<StoredUser>('users', byEmail) : null;
      if (existing) {
        user = { ...existing, providers: { ...existing.providers, [provider]: profile.sub } };
        this.store.put('users', user.id, user);
        this.store.put(provider, profile.sub, user.id);
      } else {
        const name = profile.name.trim().slice(0, 40) || email.split('@')[0] || 'Ведущий';
        user = this.createUser(email, name, { providers: { [provider]: profile.sub } });
      }
    }
    return this.startSession(user);
  }

  async viewer(token: string | null): Promise<Viewer | null> {
    if (!token || token.length > 200) return null;
    const key = await sha256(token);
    const session = this.store.get<StoredSession>('sessions', key);
    if (!session) return null;
    if (session.expiresAt <= this.now()) {
      this.store.delete('sessions', key);
      return null;
    }
    const user = this.store.get<StoredUser>('users', session.userId);
    return user ? viewerOf(user) : null;
  }

  async logout(token: string | null): Promise<void> {
    if (!token || token.length > 200) return;
    this.store.delete('sessions', await sha256(token));
  }

  /** Старую библиотеку ещё никто не забрал. */
  legacyAvailable(): boolean {
    return this.store.get<string>('meta', 'legacyOwner') === null;
  }

  /**
   * Отдать библиотеку времён пароля ведущего этому аккаунту. Пароль проверяет
   * API: здесь только «один раз и навсегда».
   */
  claimLegacy(userId: string): Viewer | string {
    if (!this.legacyAvailable()) return 'Старую библиотеку уже забрал другой аккаунт';
    const user = this.store.get<StoredUser>('users', userId);
    if (!user) return 'Аккаунт не найден';
    const updated: StoredUser = { ...user, libraryKey: LEGACY_LIBRARY };
    this.store.put('users', user.id, updated);
    this.store.put('meta', 'legacyOwner', user.id);
    return viewerOf(updated);
  }

  private createUser(email: string, name: string, extra: Pick<StoredUser, 'password' | 'providers'>): StoredUser {
    const id = `u${randomHex(8)}`;
    const user: StoredUser = { id, email, name, createdAt: this.now(), libraryKey: `user-${id}`, ...extra };
    this.store.put('users', id, user);
    this.store.put('emails', email, id);
    for (const provider of PROVIDERS) {
      const sub = extra.providers?.[provider];
      if (sub !== undefined) this.store.put(provider, sub, id);
    }
    return user;
  }

  private async startSession(user: StoredUser): Promise<SignedIn> {
    const token = randomHex(32);
    this.store.put('sessions', await sha256(token), {
      userId: user.id,
      expiresAt: this.now() + SESSION_TTL_MS,
    } satisfies StoredSession);
    return { token, ...viewerOf(user) };
  }
}
