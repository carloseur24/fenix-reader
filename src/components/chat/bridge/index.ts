/**
 * Public surface of the chat × artifacts bridge.
 *
 * Later phases import from here; nothing should reach into the individual
 * files. The frozen contracts stay in `lib/contracts`, the artifact reads stay
 * in `lib/artifacts`, and the prompt shape stays in `lib/study`.
 */

export type { AskResult, ChatController } from './chat-controller';
export {
  ARTIFACTS_CHANGED_EVENT,
  announceArtifactsChanged,
  onArtifactsChanged,
  type ArtifactsChangedDetail,
} from './events';
export { bookIdFromThread, splitAnswer, stripAnswerMarkers } from './markers';
export { currentLocation, saveAnswerAsNote, type SaveAnswerResult } from './save-answer';
export { explainBookmarkPrompt, findInBookPrompt, quizNotesPrompt } from './verbs';
export { default as MessageRefs } from './MessageRefs';
export { default as SaveAnswerButton } from './SaveAnswerButton';
