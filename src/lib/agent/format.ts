/**
 * Compact human duration for the diagnostic timings in the Ask timeline.
 *
 * One decimal below ten seconds so short model calls are comparable, whole
 * seconds below a minute so the row stays quiet, and minutes when a slow local
 * model needs them. Invalid or non-positive input renders as ''.
 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 1_000) return `${Math.round(ms)} ms`;

  const seconds = ms / 1_000;
  if (seconds < 10) return `${seconds.toFixed(1)} s`;
  if (seconds < 60) return `${Math.round(seconds)} s`;

  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
}
