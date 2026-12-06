/**
 * Public surface of browser dictation.
 *
 * `useDictation` is the only stateful piece; everything else is pure and safe to
 * import during the static build. The note path never imports an audio API —
 * there is no audio.
 */

export * from './errors';
export * from './recognition';
export * from './settings';
export * from './transcript';
export * from './use-dictation';
