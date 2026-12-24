/**
 * The context row above the composer: one informational "This page" chip,
 * the transient selected-passage chip from SelectionPanel, the note groups the
 * goal mentions with `@slug`, and one removable chip per selected note or
 * bookmark.
 *
 * The row is not a second source of truth. `AskPanel` owns the selection and
 * the goal text; a deleted artifact keeps its chip (muted and removable) so the
 * reader can see why a goal lost its grounding. Missing ids are never sent to
 * the runner, and an unknown `@slug` is shown muted instead of failing a send.
 *
 * The chip label is rendered here, not by `artifactRefLabel`: that helper is
 * prompt copy and stays English, while the rail must follow the UI language.
 */
import type { Bookmark, Note, SelectionQuote } from '../../lib/contracts';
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
  /** The live quote handed over by SelectionPanel, if any. */
  selection?: SelectionQuote | null;
  /** `@slug` mentions parsed from the goal, known and unknown. */
  groups?: readonly GroupChipInfo[];
  disabled?: boolean;
  onRemove: (id: string) => void;
  onRemoveSelection?: () => void;
  onRemoveGroup?: (slug: string) => void;
  onAdd: () => void;
}

/** One parsed mention as the row renders it: known groups are removable chips. */
export interface GroupChipInfo {
  slug: string;
  /** Display name from the group row; ignored for a system group. */
  name: string;
  noteCount: number;
  system?: boolean;
  known: boolean;
}

export default function ContextChips({
  refs,
  bookmarks,
  notes,
  selection = null,
  groups = [],
  disabled = false,
  onRemove,
  onRemoveSelection,
  onRemoveGroup,
  onAdd,
}: Props) {
  const { t } = useT();
  const artifacts = { bookmarks, notes };
  const selectionExcerpt =
    selection && typeof selection.text === 'string' ? clipText(selection.text, 72) : '';

  return (
    <div className="ask-chips" role="group" aria-label={t('ask.contextLabel')}>
      {selection && selectionExcerpt ? (
        <button
          type="button"
          className="ask-chip ask-chip--ref ask-chip--selection"
          onClick={onRemoveSelection}
          disabled={disabled}
          aria-label={t('ask.removeSelection', {
            label: clipText(selection.text, 60),
          })}
          title={selection.text}
          data-ask-selection="true"
        >
          <span className="ask-chip__kind">{t('ask.selectionChip')}</span>
          <span className="ask-chip__label" dir="auto">
            {selectionExcerpt}
          </span>
          <span className="ask-chip__remove" aria-hidden="true">
            ×
          </span>
        </button>
      ) : null}

      <span className="ask-chip ask-chip--page">{t('ask.thisPage')}</span>

      {groups.map((group) => {
        const name = group.system ? t('notes.vocabularyGroup') : group.name;
        const title = group.known ? name : t('ask.groupMissing', { slug: group.slug });
        return (
          <button
            key={`group:${group.slug}`}
            type="button"
            className={`ask-chip ask-chip--ref ask-chip--group${
              group.known ? '' : ' is-missing'
            }`}
            onClick={() => onRemoveGroup?.(group.slug)}
            disabled={disabled || !onRemoveGroup}
            aria-label={
              group.known
                ? t('ask.removeGroup', { name })
                : t('ask.removeGroupUnknown', { slug: group.slug })
            }
            title={title}
            data-ask-group={group.slug}
            data-ask-group-known={group.known ? 'true' : 'false'}
            data-ask-group-count={group.known ? group.noteCount : undefined}
          >
            <span className="ask-chip__kind">{t('ask.groupChip')}</span>
            <span className="ask-chip__label" dir="auto">
              @{group.slug}
            </span>
            {group.known ? (
              <span className="ask-chip__count">
                {group.noteCount === 1
                  ? t('ask.groupNoteCountOne')
                  : t('ask.groupNoteCountMany', { count: group.noteCount })}
              </span>
            ) : null}
            <span className="ask-chip__remove" aria-hidden="true">
              ×
            </span>
          </button>
        );
      })}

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
