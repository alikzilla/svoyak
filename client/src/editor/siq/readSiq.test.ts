import { describe, it, expect } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { readSiq } from './readSiq.js';

const CONTENT = `<?xml version="1.0" encoding="utf-8"?>
<package name="Архивный пак" version="4">
  <rounds>
    <round name="Раунд">
      <themes>
        <theme name="Картинки">
          <questions>
            <question price="100">
              <scenario>
                <atom>Что на фото?</atom>
                <atom type="image">@фото котика.jpg</atom>
              </scenario>
              <right><answer>Кот</answer></right>
            </question>
            <question price="200">
              <scenario>
                <atom>Пропавший файл</atom>
                <atom type="audio">@нету.mp3</atom>
              </scenario>
              <right><answer>Ответ</answer></right>
            </question>
          </questions>
        </theme>
      </themes>
    </round>
  </rounds>
</package>`;

/** Настоящий .siq: zip с content.xml и папкой Images, имя файла закодировано. */
function buildArchive(): Uint8Array {
  return zipSync({
    'content.xml': strToU8(CONTENT),
    [`Images/${encodeURIComponent('фото котика.jpg')}`]: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  });
}

describe('разбор .siq в браузере', () => {
  const result = readSiq(buildArchive());

  it('читает пак из архива', () => {
    expect(result.pack.title).toBe('Архивный пак');
    expect(result.pack.rounds[0]?.themes[0]?.questions).toHaveLength(2);
  });

  it('находит файл с закодированным именем', () => {
    const src = result.pack.rounds[0]?.themes[0]?.questions[0]?.media?.src ?? '';
    expect(result.files.get(src)?.type).toBe('image/jpeg');
    expect([...(result.files.get(src)?.bytes ?? [])]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it('о пропавшем файле предупреждает, а не падает', () => {
    expect(result.report.some((entry) => entry.level === 'warning' && entry.message.includes('нету.mp3'))).toBe(true);
    expect(result.report[0]?.message).toContain('файлов: 1');
  });

  it('не архив — понятная ошибка', () => {
    const broken = readSiq(new Uint8Array([1, 2, 3]));
    expect(broken.report[0]?.level).toBe('error');
  });

  it('архив без content.xml — не пак SIGame', () => {
    const empty = readSiq(zipSync({ 'readme.txt': strToU8('привет') }));
    expect(empty.report[0]?.message).toContain('content.xml');
  });
});
