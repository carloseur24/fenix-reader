/**
 * Public AI runtime surface.
 *
 * Configuration (`config.ts`), the hosted transport (`transport.ts`), the
 * shared SSE parser (`stream.ts`) and the one `streamChat` entry point all
 * live behind this module. Callers should not need to know whether the build
 * runs BYOK or hosted.
 */

export {
  AI_GATEWAY_PATH,
  getAiConfig,
  readAiConfig,
  resolveAiMode,
  type AiByokDefaults,
  type AiConfig,
  type AiMode,
  type AiPublicEnv,
} from './config';
export {
  buildHostedRequest,
  streamHostedChat,
  type HostedRequest,
  type HostedStreamArgs,
} from './transport';
export {
  MAX_EMITTED_TEXT,
  MAX_SSE_EVENT_BYTES,
  MAX_SSE_EVENTS,
  MAX_SSE_LINE_BYTES,
  MAX_SSE_STREAM_BYTES,
  MAX_TOKENS,
  SseParser,
  clampMaxTokens,
  type AiRequestMode,
  type ChatTurn,
  type SseEvent,
  type StreamSummary,
} from './stream';
export { streamChat, streamByokChat, type StreamChatArgs } from '../byok/stream';
