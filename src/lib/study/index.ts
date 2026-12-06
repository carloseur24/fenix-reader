/**
 * Public surface of the study layer, for Phase 10's artifacts bridge, Phase 13's
 * tests, and any later agent that needs book context without re-deriving it.
 *
 * Phase 10 (done):
 *   - MessageBubble splits citations with the bridge's `splitAnswer` and
 *     renders `CitationChips` inline; the dock's DOM feed is gone;
 *   - `jumpToCitation` is the one function that knows about EPUB handles and
 *     the PDF `rr:go-to-page` event;
 *   - `artifacts-context.ts` builds the budgeted marks digest, owns the
 *     one-shot verb directives and maps `[N1]` tags back to artifact ids.
 *
 * Phase 13:
 *   - `buildBm25`/`scoreBm25` are pure and deterministic on a fixed corpus;
 *   - `splitWords` owns the 900/120 boundary rule;
 *   - `parseCitations`/`stripCitations` are the round-trip pair.
 */

export {
  ensureChunks,
  scheduleChunking,
  cursorKey,
  CHUNK_OVERLAP_WORDS,
  CHUNK_TARGET_WORDS,
  type ChunkCursor,
  type ChunkRunResult,
} from './chunker';
export {
  buildEpubOutline,
  buildPdfOutline,
  currentChapter,
  entryForLabel,
  entryForNumber,
  entryForPage,
  entryForSpine,
  forgetOutline,
  loadOutline,
  outlineKey,
  outlineLines,
  saveOutline,
  type OutlineEntry,
  type StudyOutline,
} from './outline';
export {
  citationTarget,
  jumpToCitation,
  parseCitations,
  resolveCitation,
  stripCitations,
  type Citation,
  type CitationTarget,
} from './citations';
export {
  assembleContext,
  buildBm25,
  cachedChunks,
  forgetChunks,
  loadChunks,
  primeChunks,
  scoreBm25,
  wordsFromChunks,
  CONTEXT_CHAR_BUDGET,
  type Bm25Index,
  type StudyContextInput,
  type StudyContextResult,
} from './retrieval';
export {
  ARTIFACT_BOOKMARK_MAX_CHARS,
  ARTIFACT_DIGEST_MAX_CHARS,
  ARTIFACT_NOTE_MAX_CHARS,
  ARTIFACT_ROW_BUDGET_CHARS,
  artifactRefsFromAnswer,
  buildArtifactDigest,
  clearStudyTurn,
  inferStudyVerb,
  mergeArtifactContext,
  primeStudyTurn,
  rememberPromptDigest,
  stripArtifactTags,
  takePromptDigest,
  takeStudyRefs,
  takeStudyVerb,
  verbDirective,
  type ArtifactDigest,
  type ArtifactDigestEntry,
  type ArtifactDigestInput,
  type StudyVerb,
  type VerbDirective,
} from './artifacts-context';
export { deriveSuggestions } from './suggestions';
export { buildStudyPrompt, type StudyPromptContext } from './prompt';
export {
  goToEpubSection,
  goToPdfPage,
  peekChapterText,
  peekReaderHandle,
  peekReaderLocation,
  spineIndexFromCfi,
} from './reader-bridge';
export {
  approxTokens,
  CHARS_PER_TOKEN,
  countWords,
  queryTokens,
  splitWords,
  tokenize,
  truncateText,
} from './text';
