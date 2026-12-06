/**
 * A three-line note field under an expanded bookmark.
 *
 * This is the "add a note to this bookmark directly" path: the parent owns the
 * bookmark anchor and persists the note, while this component owns the draft.
 * Text is cleared only after a successful write; on failure the draft stays and
 * one inline sentence explains what happened.
 */
import { useId, useRef, useState } from 'react';
import { useT } from '../../i18n';

const MAX_NOTE_LENGTH = 8000;

interface Props {
  /** True while another panel-wide write is in flight. */
  disabled: boolean;
  /** Resolves true only after the note is durably stored. */
  onSave: (body: string) => Promise<boolean>;
}

export default function QuickNote({ disabled, onSave }: Props) {
  const { t } = useT();
  const fieldId = useId();
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const submit = async () => {
    const body = value.trim();
    if (!body || saving || disabled) return;

    setSaving(true);
    setFailed(false);

    let saved = false;
    try {
      saved = await onSave(body);
    } catch {
      saved = false;
    }

    setSaving(false);
    if (saved) {
      setValue('');
      fieldRef.current?.focus();
      return;
    }

    setFailed(true);
    fieldRef.current?.focus();
  };

  return (
    <form
      className="quick-note"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="quick-note__title" htmlFor={fieldId}>
        {t('bookmarks.quickNoteTitle')}
      </label>

      <textarea
        id={fieldId}
        ref={fieldRef}
        className="quick-note__field"
        rows={3}
        maxLength={MAX_NOTE_LENGTH}
        value={value}
        disabled={saving || disabled}
        placeholder={t('bookmarks.quickNotePlaceholder')}
        onChange={(event) => {
          setValue(event.target.value);
          if (failed) setFailed(false);
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            void submit();
          }
        }}
      />

      {failed ? (
        <p className="quick-note__error" role="alert">
          {t('bookmarks.quickNoteError')}
        </p>
      ) : null}

      <div className="quick-note__foot">
        <button
          type="submit"
          className="quick-note__save"
          disabled={saving || disabled || !value.trim()}
        >
          {saving ? t('common.saving') : t('common.save')}
        </button>
      </div>
    </form>
  );
}
