import type { MediaKind } from './pack.js';

/** Один файл медиа. Больше в бесплатном Cloudflare не поместится в запрос. */
export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

/** MIME-тип → вид и расширение файла. */
export const MEDIA_TYPES: Record<string, { kind: MediaKind; extension: string }> = {
  'image/jpeg': { kind: 'image', extension: '.jpg' },
  'image/png': { kind: 'image', extension: '.png' },
  'image/gif': { kind: 'image', extension: '.gif' },
  'image/webp': { kind: 'image', extension: '.webp' },
  'image/svg+xml': { kind: 'image', extension: '.svg' },
  'audio/mpeg': { kind: 'audio', extension: '.mp3' },
  'audio/ogg': { kind: 'audio', extension: '.ogg' },
  'audio/wav': { kind: 'audio', extension: '.wav' },
  'audio/x-wav': { kind: 'audio', extension: '.wav' },
  'audio/mp4': { kind: 'audio', extension: '.m4a' },
  'video/mp4': { kind: 'video', extension: '.mp4' },
  'video/webm': { kind: 'video', extension: '.webm' },
};
