import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pack } from '@svoyak/shared';
import { importCloudPack } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ошибки облачного API', () => {
  it('несут текст сервера и код ответа: перенос отличает 409 от прочих', async () => {
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ error: 'Такой пак уже в облаке' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const error = await importCloudPack({ id: 'p1' } as Pack).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('Такой пак уже в облаке');
    expect((error as { status?: number }).status).toBe(409);
  });
});
