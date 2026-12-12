import { useRef, useState } from 'react';
import type { BoardThemeView } from '@svoyak/shared';
import type { MediaProblem } from '../../local/mediaProblem.js';

interface HostBoardProps {
  board: BoardThemeView[];
  /** Пока идёт вопрос, клетки не нажимаются. */
  onPick?: (themeId: string, questionId: string) => void;
  /** Клетка вопроса, который сейчас в игре: обведена акцентом. */
  currentId?: string | null;
  /** Клетки, у которых медиа ещё заливается или не попало в игру. */
  problems?: ReadonlyMap<string, MediaProblem>;
}

/**
 * Табло глазами ведущего: темы строками, цены кнопками. Сыгранная клетка
 * перечёркнута одной линией, текущая — обведена. Рисованное табло с
 * наклонными клетками живёт на телевизоре.
 */
export function HostBoard({ board, onPick, currentId = null, problems }: HostBoardProps) {
  // Ширина — по самой длинной теме: короткая оставляет пустые места, а не
  // утаскивает в свою строку чужие цены.
  const [asking, setAsking] = useState<{
    themeId: string;
    questionId: string;
  } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const columns = Math.max(1, ...board.map((theme) => theme.cells.length));

  const pick = (themeId: string, questionId: string): void => {
    if (onPick && problems?.get(questionId) === 'pending') {
      setAsking({ themeId, questionId });
      // showModal после того, как диалог попал в дерево с нужным состоянием
      queueMicrotask(() => dialog.current?.showModal());
      return;
    }
    onPick?.(themeId, questionId);
  };

  return (
    <>
      <div
        className="grid items-center gap-x-1.5 gap-y-1.5"
        style={{
          gridTemplateColumns: `minmax(7rem, 1.5fr) repeat(${columns}, minmax(3.25rem, 1fr))`,
        }}
      >
        {board.map((theme) => (
          <div key={theme.id} className="contents">
            <div
              lang="ru"
              style={{ gridColumnStart: 1, overflowWrap: 'break-word' }}
              className="pr-2 text-sm leading-snug font-medium hyphens-auto"
            >
              {theme.title}
            </div>
            {theme.cells.map((cell) => {
              const current = cell.questionId === currentId;
              const pickable = !cell.played && onPick !== undefined;
              return (
                <button
                  key={cell.questionId}
                  type="button"
                  disabled={!pickable}
                  onClick={pickable ? () => pick(theme.id, cell.questionId) : undefined}
                  aria-label={`${theme.title}, ${cell.price}${cell.played ? ', сыграно' : ''}${problemLabel(cell.played ? undefined : problems?.get(cell.questionId))}`}
                  aria-current={current || undefined}
                  className={`num h-11 rounded-lg border text-[0.9375rem] font-semibold transition-colors ${
                    current
                      ? 'border-ws-accent bg-ws-accent-soft text-ws-accent-ink ring-ws-accent ring-1'
                      : cell.played
                        ? 'text-ws-faint border-transparent bg-transparent line-through decoration-[1.5px]'
                        : pickable
                          ? 'border-ws-line-strong bg-ws-surface hover:border-ws-accent hover:bg-ws-accent-soft hover:text-ws-accent-ink cursor-pointer shadow-[var(--ws-shadow-1)]'
                          : 'border-ws-line bg-ws-surface text-ws-soft cursor-default'
                  }`}
                >
                  {cell.price}
                  {!cell.played && problems?.get(cell.questionId) && (
                    <span
                      aria-hidden
                      title={
                        problems.get(cell.questionId) === 'missing'
                          ? 'Файл не попал в игру'
                          : 'Медиа ещё загружается'
                      }
                      className={`ml-1 inline-block size-1.5 rounded-full align-middle ${
                        problems.get(cell.questionId) === 'missing' ? 'bg-ws-no' : 'bg-ws-warn-ink animate-pulse'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="media-pending-title"
        className="ws-dialog"
        onClose={() => setAsking(null)}
      >
        <h2 id="media-pending-title" className="text-[1.25rem] leading-tight font-semibold">
          Медиа этого вопроса ещё загружается. Открыть всё равно?
        </h2>
        <p className="text-ws-soft mt-2">Картинка или звук появятся на экране, как только дозальются.</p>
        <form method="dialog" className="mt-6 flex flex-wrap justify-end gap-2">
          <button autoFocus className="ws-btn">
            Подождать
          </button>
          <button
            type="button"
            onClick={() => {
              dialog.current?.close();
              if (asking) onPick?.(asking.themeId, asking.questionId);
            }}
            className="ws-btn ws-btn-primary"
          >
            Открыть
          </button>
        </form>
      </dialog>
    </>
  );
}

const problemLabel = (problem: MediaProblem | undefined): string =>
  problem === 'pending' ? ', медиа загружается' : problem === 'missing' ? ', файл не попал в игру' : '';
