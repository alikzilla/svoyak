/** Сколько занято в облаке и сколько можно занять. */
export interface StorageUsage {
  usedBytes: number;
  budgetBytes: number;
}

/** Учётный потолок облака: из 5 ГБ бесплатного тарифа 0,5 ГБ — запас на
 *  библиотеку, комнаты и служебные данные SQLite. */
export const STORAGE_BUDGET_BYTES = 4_500_000_000;
/** Одно временное медиа-пространство (предел объекта на бесплатном тарифе — 1 ГБ). */
export const TEMP_SPACE_MAX_BYTES = 900_000_000;
/** Временное пространство стирается само, даже если комнату не закрыли. */
export const TEMP_SPACE_TTL_MS = 25 * 60 * 60 * 1000;
