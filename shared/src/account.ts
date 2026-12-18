/** Внешние провайдеры входа. */
export type OAuthProvider = 'google' | 'apple';

/** Аккаунт ведущего, как его видит клиент. Пароль и служебные поля сюда не попадают. */
export interface AccountUser {
  id: string;
  email: string;
  name: string;
  /** Чем можно войти: пароль, Google, Apple. */
  methods: Array<'password' | OAuthProvider>;
  createdAt: number;
}

/** Ответ `GET /api/session`. */
export interface SessionInfo {
  user: AccountUser | null;
  /** На сервере настроен вход через Google. */
  google: boolean;
  /** На сервере настроен вход через Apple. */
  apple: boolean;
  /** Библиотеку времён пароля ведущего ещё никто не забрал. */
  legacyAvailable: boolean;
}

export const ACCOUNT_LIMITS = {
  password: [8, 200] as const,
  name: [1, 40] as const,
  email: 254,
};

/** Место в облаке на одного ведущего. Хозяин старой библиотеки сохраняет прежний объём. */
export const USER_STORAGE_BYTES = 200 * 1024 * 1024;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

/** Ошибка в данных регистрации или null. Тексты — для человека. */
export function checkRegistration(input: { email: unknown; password: unknown; name: unknown }): string | null {
  const { email, password, name } = input;
  if (typeof email !== 'string' || email.length > ACCOUNT_LIMITS.email || !EMAIL.test(email.trim())) {
    return 'Введите настоящую почту';
  }
  if (typeof password !== 'string' || password.length < ACCOUNT_LIMITS.password[0]) {
    return `Пароль — не короче ${ACCOUNT_LIMITS.password[0]} символов`;
  }
  if (password.length > ACCOUNT_LIMITS.password[1]) return 'Слишком длинный пароль';
  if (typeof name !== 'string' || name.trim().length < ACCOUNT_LIMITS.name[0]) return 'Как вас зовут?';
  if (name.trim().length > ACCOUNT_LIMITS.name[1]) return `Имя — не длиннее ${ACCOUNT_LIMITS.name[1]} символов`;
  return null;
}
