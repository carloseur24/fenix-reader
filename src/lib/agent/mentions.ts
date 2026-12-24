/**
 * `@slug` note-group mentions in an Ask goal.
 *
 * A group mention is a context selector, never an instruction. The goal text
 * is the one source of truth: the composer renders a chip for every mention it
 * finds, and the runner resolves the same mentions when the task is created.
 * At most `MAX_TASK_GROUPS` survive, first mention first.
 *
 * Slugs are normalized with the same helper the group store uses, so
 * `@Vocabulary` and `@vocabulary` are the same mention. An unknown slug is not
 * an error: it is kept in the goal, reported as `unknown`, and the UI renders
 * it as a muted chip that the reader can remove.
 *
 * No browser API at module scope.
 */

import { listGroups, normalizeGroupSlug } from '../artifacts';
import type { NoteGroup } from '../contracts';
import { MAX_TASK_GROUPS } from './types';

/**
 * `@slug` at the start of the text or after anything that is not a letter,
 * digit, underscore or another `@` (so `reader@example.com` is not a mention).
 * Accented letters are captured and then folded by `normalizeGroupSlug`.
 */
const MENTION_PATTERN = /(^|[^\p{L}\p{N}_@])@([\p{L}\p{N}][\p{L}\p{N}_-]{0,31})/gu;

function normalizedSlugs(values: readonly string[], limit = 32): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const slug = normalizeGroupSlug(value);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Every distinct `@slug` in the goal, in mention order, capped at `limit`.
 * Unknown slugs are returned too; resolution decides whether they exist.
 */
export function parseGroupMentions(goal: string, limit = MAX_TASK_GROUPS): string[] {
  if (typeof goal !== 'string' || !goal) return [];
  const wanted = Math.max(0, Math.floor(limit));
  if (wanted === 0) return [];

  const out: string[] = [];
  const seen = new Set<string>();

  for (const match of goal.matchAll(MENTION_PATTERN)) {
    const slug = normalizeGroupSlug(match[2] ?? '');
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
    if (out.length >= wanted) break;
  }

  return out;
}

export interface GroupMentionResolution {
  /** Mentioned groups that exist for this book, in mention order. */
  groups: NoteGroup[];
  /** Their ids, in the same order as `groups`. */
  groupIds: string[];
  /** Mentioned slugs with no group in this book, in mention order. */
  unknown: string[];
}

const NO_GROUPS: GroupMentionResolution = { groups: [], groupIds: [], unknown: [] };

/**
 * Resolve already-parsed slugs against the book's groups. A storage failure
 * degrades to "no groups", never to a failed send: the mention is merely not
 * grounded.
 */
export async function resolveGroupSlugs(
  bookId: string,
  slugs: readonly string[],
): Promise<GroupMentionResolution> {
  const wanted = normalizedSlugs(slugs, MAX_TASK_GROUPS);
  if (!bookId || wanted.length === 0) return NO_GROUPS;

  const groups = await listGroups(bookId).catch((): NoteGroup[] => []);
  const bySlug = new Map(groups.map((group): [string, NoteGroup] => [group.slug, group]));

  const resolved: NoteGroup[] = [];
  const groupIds: string[] = [];
  const unknown: string[] = [];

  for (const slug of wanted) {
    const group = bySlug.get(slug);
    if (!group) {
      unknown.push(slug);
      continue;
    }
    resolved.push(group);
    groupIds.push(group.id);
  }

  return { groups: resolved, groupIds, unknown };
}

/** Parse the goal's mentions and resolve them against the book's groups. */
export async function resolveGoalGroups(
  bookId: string,
  goal: string,
): Promise<GroupMentionResolution> {
  return resolveGroupSlugs(bookId, parseGroupMentions(goal));
}

/**
 * Remove every `@slug` token from the goal without touching any other text.
 * The raw token is normalized before comparing, so `@My-Group` removes the
 * `my_group` mention too. The separator the token consumed is put back, then
 * runs of spaces collapse.
 */
export function removeGroupMention(goal: string, slug: string): string {
  const wanted = normalizeGroupSlug(slug);
  if (typeof goal !== 'string' || !goal || !wanted) return goal;

  const pattern =
    /(^|[^\p{L}\p{N}_@])@([\p{L}\p{N}][\p{L}\p{N}_-]{0,31})(?![-\p{L}\p{N}_])/gu;

  const next = goal.replace(
    pattern,
    (match: string, lead: string, raw: string): string =>
      normalizeGroupSlug(raw) === wanted ? lead ?? '' : match,
  );
  if (next === goal) return goal;

  return next
    .replace(/[ \t]{2,}/gu, ' ')
    .replace(/^[ \t]+/u, '')
    .replace(/[ \t]+$/u, '');
}

/** Append `@slug` when absent; a no-op at the per-goal cap. */
export function addGroupMention(goal: string, slug: string): string {
  const wanted = normalizeGroupSlug(slug);
  const text = typeof goal === 'string' ? goal : '';
  if (!wanted) return text;
  if (parseGroupMentions(text, 32).includes(wanted)) return text;
  if (parseGroupMentions(text, 32).length >= MAX_TASK_GROUPS) return text;

  const trimmed = text.replace(/[ \t]+$/u, '');
  return trimmed ? `${trimmed} @${wanted}` : `@${wanted}`;
}

/**
 * Bring the goal's known group mentions in line with `wantedSlugs`, used by
 * the context picker. Unknown mentions are left exactly as the reader typed
 * them; only groups the picker knows can be added or removed here.
 */
export function syncGroupMentions(
  goal: string,
  knownSlugs: readonly string[],
  wantedSlugs: readonly string[],
): string {
  const known = new Set(normalizedSlugs(knownSlugs, 50));
  const wanted = normalizedSlugs(wantedSlugs, MAX_TASK_GROUPS).filter((slug) =>
    known.has(slug),
  );

  let text = typeof goal === 'string' ? goal : '';

  for (const slug of parseGroupMentions(text, 32)) {
    if (known.has(slug) && !wanted.includes(slug)) {
      text = removeGroupMention(text, slug);
    }
  }

  for (const slug of wanted) {
    if (parseGroupMentions(text, 32).includes(slug)) continue;
    if (parseGroupMentions(text, 32).length >= MAX_TASK_GROUPS) break;
    text = addGroupMention(text, slug);
  }

  return text;
}
