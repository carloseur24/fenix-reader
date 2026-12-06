/**
 * Citation chips for an answer.
 *
 * Since Phase 10 the message bubble owns the render: it strips the raw
 * `[ch N · §Title]` markers with `splitAnswer` and passes the parsed citations
 * here, so the chips sit directly under the prose that cites them. The dock no
 * longer mirrors the reply through the DOM.
 *
 * Trust rule: the model's number and title are only a lookup key. A chip is
 * rendered only when the outline has an entry with that exact number (and, when
 * a title is present, a label that agrees with it). The chip displays and jumps
 * to the resolved entry, never to the model's number. A citation that resolves
 * to nothing becomes a neutral, non-clickable "unresolved" chip.
 *
 * A resolved chip is always a `<button>` and always focusable. When the open
 * reader cannot receive a jump (EPUB handle not mounted yet, or no outline),
 * the button is `aria-disabled="true"` and does nothing — never a dead `<span>`.
 */

import { useReaderHandle } from '../../epub/reader-context';
import {
  citationTarget,
  jumpToCitation,
  resolveCitation,
  type Citation,
} from '../../../lib/study/citations';
import type { StudyOutline } from '../../../lib/study/outline';
import { oneLine } from '../../../lib/study/text';
import { useT } from '../../../i18n';

interface Props {
  bookId: string;
  outline: StudyOutline | null;
  citations: readonly Citation[];
}

const MAX_CHIPS = 6;
const UNRESOLVED_LABEL = 'Unresolved citation';

export default function CitationChips({ bookId, outline, citations }: Props) {
  const { t } = useT();
  const handle = useReaderHandle();
  if (citations.length === 0) return null;
  // The outline loads asynchronously in the bubble. Until it arrives the
  // citation is unknown, not unresolved and not the model's number: show one
  // inert placeholder rather than flashing a valid chip (or a false number).
  if (!outline) {
    return (
      <div className="study-sources" role="group" aria-label={t('chat.sourcesAria')}>
        <span className="study-sources__label">{t('chat.sources')}</span>
        <button
          type="button"
          className="study-cite study-cite--pending"
          aria-disabled="true"
          title="The book outline is not available yet."
        >
          Citation
        </button>
      </div>
    );
  }

  return (
    <div className="study-sources" role="group" aria-label={t('chat.sourcesAria')}>
      <span className="study-sources__label">{t('chat.sources')}</span>
      {citations.slice(0, MAX_CHIPS).map((citation) => {
        const entry = resolveCitation(outline, citation);
        if (!entry) {
          return (
            <span
              key={`unresolved:${citation.chapter}:${citation.title}`}
              className="study-cite study-cite--unresolved"
              aria-disabled="true"
              title="This citation does not match the book's outline."
            >
              {UNRESOLVED_LABEL}
            </span>
          );
        }

        const target = citationTarget(bookId, outline, citation);
        const isPdf = target?.kind === 'pdf' || outline?.kind === 'pdf';
        const inert = target === null || (!isPdf && handle === null);
        const entryLabel = entry.labelKey
          ? t(entry.labelKey, entry.labelVars)
          : entry.label;
        const label = isPdf
          ? t('chat.citedPage', { page: entry.page ?? entry.number })
          : t('chat.citedChapter', {
              chapter: entry.number,
              title: oneLine(entryLabel, 30),
            });

        return (
          <button
            key={`${entry.number}:${entry.label}`}
            type="button"
            className="study-cite"
            aria-disabled={inert || undefined}
            title={
              inert
                ? t('chat.openChapterToJump')
                : isPdf
                  ? t('chat.jumpToPage', { page: entry.page ?? entry.number })
                  : t('chat.jumpToChapter', { title: entryLabel })
            }
            onClick={() => {
              if (inert) return;
              jumpToCitation(bookId, outline, citation, handle);
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
