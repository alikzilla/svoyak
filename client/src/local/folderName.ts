// oxlint-disable-next-line no-control-regex -- управляющие символы нужно вычищать намеренно
const FORBIDDEN = /[/\\:*?"<>|\u0000-\u001f\u007f]/g;
const MAX_LENGTH = 80;

/** Имя папки пака по названию: без символов, запрещённых в файловых системах;
 *  одинаковые названия различаются `(2)`, `(3)`…
 *  Точки в начале снимаются (папку с точкой список паков пропускает как
 *  скрытую), точки и пробелы в конце — тоже (Windows таких имён не принимает).
 *  Длина — в символах: половинка эмодзи дала бы битое имя. */
export function folderNameFor(title: string, taken: Set<string>): string {
  const cleaned = title.replace(FORBIDDEN, '-').trim().replace(/^[.\s]+/, '');
  const base = Array.from(cleaned).slice(0, MAX_LENGTH).join('').replace(/[.\s]+$/, '') || 'Пак';
  // Диски macOS и Windows не различают регистр, а юникод бывает в разных формах.
  const fold = (name: string): string => name.normalize('NFC').toLowerCase();
  const busy = new Set([...taken].map(fold));
  if (!busy.has(fold(base))) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!busy.has(fold(candidate))) return candidate;
  }
}
