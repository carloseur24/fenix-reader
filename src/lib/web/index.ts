/**
 * Public entry point for the web import's extract, image and build layers.
 *
 * Phase 3 consumes `extractArticle` and `prepareWebImages` from here, and
 * imports `importWebArticle` lazily from `./build`. The Netlify function is
 * deliberately outside this barrel: it has server-only imports and is never
 * part of the client bundle.
 */
export {
  isPublicIp,
  isPublicIpString,
  parseIpLiteral,
  type IpVersion,
  type ParsedIp,
} from './ip';

export {
  MAX_URL_LENGTH,
  tryValidatePublicUrl,
  validatePublicUrl,
  WebUrlError,
  type PublicUrlResult,
  type WebUrlErrorCode,
} from './url';

export {
  cleanText,
  countWords,
  MAX_ALT_LENGTH,
  MAX_BLOCKS,
  MAX_CODE_CHARS,
  MAX_IMAGES,
  MAX_LINK_TEXT,
  MAX_WORDS,
  MIN_ARTICLE_WORDS,
  sanitizeDocument,
  sanitizeImageSrc,
  sanitizeLinkHref,
  type SanitizeOptions,
} from './sanitize';

export {
  extractArticle,
  ExtractError,
  MAX_HTML_CHARS,
  type ExtractErrorCode,
  type ExtractOptions,
} from './extract';

export {
  checkRobots,
  isPathAllowedByRobots,
  parseRobotsTxt,
  ROBOTS_COURTESY_NOTICE,
  ROBOTS_REFUSAL,
  type CheckRobotsOptions,
  type RobotsDecision,
  type RobotsGroup,
  type RobotsRule,
  type RobotsStatus,
} from './robots';

export * from './images';

// `build.ts` is deliberately not re-exported here: importing it pulls the
// EPUB ingest path (and the zip guard) into the extract barrel. Phase 3 imports
// it lazily from `./build` when the reader actually imports a URL.

export type {
  BlockNode,
  ExtractedArticle,
  ExtractedImage,
  HeadingLevel,
  InlineNode,
  SanitizedContent,
  WebWarningCode,
} from './types';
