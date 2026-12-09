import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

type Resolve = (src: string) => Promise<string | null>;

const MediaUrlContext = createContext<Resolve | null>(null);

/** Как показывать медиа пака в редакторе. Без провайдера `src` идёт как есть (облако);
 *  для локального пака `resolve` отдаёт `blob:`-адрес файла с диска. */
export function MediaUrlProvider({ resolve, children }: { resolve: Resolve; children: ReactNode }) {
  return <MediaUrlContext.Provider value={resolve}>{children}</MediaUrlContext.Provider>;
}

/** Адрес для `<img>`/`<audio>`/`<video>`; null — пока читается или файла нет.
 *  `blob:`-адреса освобождаются при смене `src` и размонтировании. */
export function useMediaUrl(src: string): string | null {
  const resolve = useContext(MediaUrlContext);
  const [resolved, setResolved] = useState<{ src: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!resolve) return;
    let alive = true;
    let url: string | null = null;
    void resolve(src)
      .catch(() => null)
      .then((next) => {
        if (!alive) {
          if (next?.startsWith('blob:')) URL.revokeObjectURL(next);
          return;
        }
        url = next;
        setResolved({ src, url: next });
      });
    return () => {
      alive = false;
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
    };
  }, [resolve, src]);

  if (!resolve) return src;
  return resolved?.src === src ? resolved.url : null;
}
