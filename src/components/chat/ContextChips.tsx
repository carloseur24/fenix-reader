/**
 * The context row above the composer: one informational "This page" chip and
 * one removable chip per selected note or bookmark.
 *
 * The row is not a second source of truth. `AskPanel` owns the selection; a
 * deleted artifact keeps its chip (muted and removable) so the reader can see
 * why a goal lost its grounding. Missing ids are never sent to the runner.
 *
 * The chip label is rendered here, not by `artifactRefLabel`: that helper is
 * prompt copy and stays English, while the rail must follow the UI language.
 */
import type { Bookmark, Note } from '../../lib/contracts';
import {
  artifactRefKind,
  clipText,
  pageNumber,
  resolveArtifactRef,
  type ResolvedArtifact,
} from '../../lib/artifacts';
import { useT, type MessageKey, type Vars } from '../../i18n';

type Translate = (key: MessageKey, vars?: Vars) => string;

/** Localized chip label; never renders a raw id. */
export function localizedRefLabel(
  resolved: ResolvedArtifact | null,
  t: Translate,
): string {
  if (resolved?.kind === 'bookmark') {
    const bookmark = resolved.bookmark;
    const chapter = clipText(bookmark.chapterLabel, 64);
    if (chapter) return chapter;
    const page = pageNumber(bookmark.page);
    if (page !== null) return t('ask.refPage', { page });
    return clipText(bookmark.excerpt, 60) || t('ask.refBookmark');
  }

  if (resolved?.kind === 'note') {
    const note = resolved.note;
    return clipText(note.body, 60) || clipText(note.quote, 60) || t('ask.refNote');
  }

  return t('ask.refUnavailable');
}

interface Props {
  refs: readonly string[];
  bookmarks: readonly Bookmark[];
  notes: readonly Note[];
  disabled?: boolean;
  onRemove: (id: string) => void;
  onAdd: () => void;
}

export default function ContextChips({
  refs,
  bookmarks,
  notes,
  disabled = false,
  onRemove,
  onAdd,
}: Props) {
  const { t } = useT();
  const artifacts = { bookmarks, notes };

  return (
    <div className="ask-chips" role="group" aria-label={t('ask.contextLabel')}>
      <span className="ask-chip ask-chip--page">{t('ask.thisPage')}</span>

      {refs.map((ref) => {
        const resolved = resolveArtifactRef(ref, artifacts);
        const missing = resolved === null;
        const label = localizedRefLabel(resolved, t);
        const kind = artifactRefKind(ref);
        const kindLabel =
          kind === 'note' ? t('ask.refNote') : kind === 'bookmark' ? t('ask.refBookmark') : '';

        return (
          <button
            key={ref}
            type="button"
            className={`ask-chip ask-chip--ref${missing ? ' is-missing' : ''}`}
            onClick={() => onRemove(ref)}
            disabled={disabled}
            aria-label={t('ask.removeChip', { label })}
            title={missing ? t('ask.missingChip') : label}
          >
            {kindLabel ? <span className="ask-chip__kind">{kindLabel}</span> : null}
            <span className="ask-chip__label">{label}</span>
            <span className="ask-chip__remove" aria-hidden="true">
              ×
            </span>
          </button>
        );
      })}

      <button
        type="button"
        className="ask-chip ask-chip--add"
        onClick={onAdd}
        disabled={disabled}
      >
        <span aria-hidden="true">+</span>
        <span>{t('ask.addContext')}</span>
      </button>
    </div>
  );
}
