/**
 * Footer action on every completed assistant reply.
 *
 * It is deliberately not a chat turn: saving is one write, no model call. The
 * button reports its own outcome inline, disables after success (a second tap
 * would duplicate the note), and leaves the rest of the message actions alone.
 */

import { useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '../../../lib/contracts';
import { useT } from '../../../i18n';
import { saveAnswerAsNote } from './save-answer';

interface Props {
  bookId: string;
  message: ChatMessage;
}

type State = { status: 'idle' } | { status: 'saving' } | { status: 'saved' } | { status: 'error'; message: string };

export default function SaveAnswerButton({ bookId, message }: Props) {
  const { t } = useT();
  const [state, setState] = useState<State>({ status: 'idle' });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  // A remount (scope switch) is a new message context; do not carry "Saved".
  useEffect(() => {
    setState({ status: 'idle' });
  }, [message.id]);

  const save = async (): Promise<void> => {
    if (state.status === 'saving' || state.status === 'saved') return;
    setState({ status: 'saving' });

    const result = await saveAnswerAsNote({
      bookId,
      answer: message.content,
      refs: message.refs ?? [],
    });

    if (result.ok) {
      setState({ status: 'saved' });
      return;
    }
    setState({ status: 'error', message: result.error });
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setState({ status: 'idle' }), 5000);
  };

  const disabled = !bookId || state.status === 'saving' || state.status === 'saved';

  return (
    <button
      type="button"
      className={`chat-action${state.status === 'error' ? ' chat-action--danger' : ''}`}
      onClick={() => void save()}
      disabled={disabled}
      aria-label={
        state.status === 'saved'
          ? t('chat.savedAsNote')
          : state.status === 'saving'
            ? t('chat.savingNote')
            : state.status === 'error'
              ? state.message
              : t('chat.saveAnswerAria')
      }
      title={
        state.status === 'error'
          ? state.message
          : bookId
            ? t('chat.saveAnswerAria')
            : t('chat.openBookToSaveNote')
      }
    >
      <span>
        {state.status === 'saved'
          ? t('chat.savedToNotes')
          : state.status === 'saving'
            ? t('common.saving')
            : state.status === 'error'
              ? t('chat.saveFailed')
              : t('chat.saveAsNote')}
      </span>
    </button>
  );
}
