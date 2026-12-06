/**
 * Legacy tab-local study mode retained for the fallback prompt path.
 *
 * The agent harness no longer exposes a mode control; the planner selects a
 * skill. `ChatPrefs.mode` and this value survive only so the old
 * `buildStudyPrompt` fallback and its tests keep a stable shape.
 *
 * Not persisted, not the source of truth: on a reload `loadPrefs()` restores it.
 */

import type { StudyMode } from '../byok/prefs';

let liveMode: StudyMode | null = null;

export function setLiveStudyMode(mode: StudyMode): void {
  liveMode = mode;
}

export function liveStudyMode(): StudyMode | null {
  return liveMode;
}
