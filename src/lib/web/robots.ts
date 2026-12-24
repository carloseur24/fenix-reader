/**
 * Best-effort `robots.txt` courtesy check.
 *
 * The request goes through the same guarded `/api/fetch-page` function as the
 * article, so a robots URL cannot bypass the SSRF rules. This is not a legal
 * guarantee and not a crawler: a 404, a network failure or an unreadable file
 * leaves the import allowed, with `status: 'unavailable'` for the UI to
 * disclose. Only an explicit matching `Disallow` refuses the page.
 *
 * Parser follows RFC 9309's practical rules: `User-agent` groups, `Allow` /
 * `Disallow`, `*` wildcards, a trailing `$` anchor, longest match wins, and
 * `Allow` wins a same-length tie.
 */

export const ROBOTS_REFUSAL =
  "Import a page you are allowed to read; this site's robots.txt asks not to import this one.";

export const ROBOTS_COURTESY_NOTICE =
  'robots.txt is a best-effort courtesy check, not a legal guarantee.';

const MAX_ROBOTS_TEXT = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 5_000;
const FETCH_ENDPOINT = '/api/fetch-page';

export interface RobotsRule {
  allow: boolean;
  path: string;
}

export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

export type RobotsStatus = 'allowed' | 'disallowed' | 'unavailable';

export interface RobotsDecision {
  allowed: boolean;
  status: RobotsStatus;
  robotsUrl: string;
}

export function parseRobotsTxt(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let previousWasAgent = false;

  for (const original of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const line = original.split('#')[0]?.trim() ?? '';
    if (!line) continue;

    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();

    if (field === 'user-agent') {
      if (!current || !previousWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      const agent = value.toLowerCase();
      if (agent) current.agents.push(agent);
      previousWasAgent = true;
      continue;
    }

    if (field === 'allow' || field === 'disallow') {
      if (!current) {
        current = { agents: ['*'], rules: [] };
        groups.push(current);
      }
      // An empty `Disallow:` means "allow everything"; an empty `Allow:` is a
      // no-op. Neither is worth a rule.
      if (value) current.rules.push({ allow: field === 'allow', path: value });
      previousWasAgent = false;
      continue;
    }

    previousWasAgent = false;
  }

  return groups;
}

const REGEX_SPECIAL = new Set('\\^$.*+?()[]{}|');

function patternMatches(pattern: string, path: string): boolean {
  if (!pattern) return false;

  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  let expression = '^';

  for (const character of body) {
    if (character === '*') {
      expression += '.*';
    } else {
      expression += REGEX_SPECIAL.has(character) ? `\\${character}` : character;
    }
  }
  if (anchored) expression += '$';

  try {
    return new RegExp(expression).test(path);
  } catch {
    return false;
  }
}

/**
 * `true` when the path is not disallowed for the given product token. An empty
 * or rule-less file allows everything.
 */
export function isPathAllowedByRobots(
  text: string,
  path: string,
  userAgent = 'fenix-reader',
): boolean {
  const groups = parseRobotsTxt(text);
  const agent = userAgent.toLowerCase();
  const rules = groups
    .filter((group) =>
      group.agents.some(
        (candidate) =>
          candidate === '*' || (candidate.length > 0 && agent.includes(candidate)),
      ),
    )
    .flatMap((group) => group.rules);

  if (rules.length === 0) return true;

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  let best: { allow: boolean; length: number } | null = null;

  for (const rule of rules) {
    if (!patternMatches(rule.path, normalizedPath)) continue;
    const length = rule.path.length;
    if (
      !best ||
      length > best.length ||
      (length === best.length && rule.allow && !best.allow)
    ) {
      best = { allow: rule.allow, length };
    }
  }

  return best ? best.allow : true;
}

interface TimeoutSignal {
  signal: AbortSignal;
  cancel(): void;
}

function createTimeout(ms: number, parent?: AbortSignal): TimeoutSignal {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const onAbort = (): void => controller.abort();

  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener('abort', onAbort, { once: true });
  }

  return {
    signal: controller.signal,
    cancel() {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onAbort);
    },
  };
}

export interface CheckRobotsOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Ask whether the target page may be imported. Never throws: a failed check is
 * reported as `unavailable` and leaves the decision to the reader.
 */
export async function checkRobots(
  target: string | URL,
  options: CheckRobotsOptions = {},
): Promise<RobotsDecision> {
  let page: URL;
  try {
    page = target instanceof URL ? target : new URL(target);
  } catch {
    return { allowed: true, status: 'unavailable', robotsUrl: '' };
  }
  if (page.protocol !== 'http:' && page.protocol !== 'https:') {
    return { allowed: true, status: 'unavailable', robotsUrl: '' };
  }

  let robotsUrl: URL;
  try {
    robotsUrl = new URL('/robots.txt', page.origin);
  } catch {
    return { allowed: true, status: 'unavailable', robotsUrl: '' };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeout = createTimeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, options.signal);

  try {
    const response = await fetchImpl(FETCH_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ url: robotsUrl.href, mode: 'robots' }),
      signal: timeout.signal,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    });

    if (!response.ok) {
      return { allowed: true, status: 'unavailable', robotsUrl: robotsUrl.href };
    }

    const declared = Number(response.headers.get('content-length') ?? '');
    if (Number.isFinite(declared) && declared > MAX_ROBOTS_TEXT) {
      return { allowed: true, status: 'unavailable', robotsUrl: robotsUrl.href };
    }

    const text = (await response.text()).slice(0, MAX_ROBOTS_TEXT);
    const path = `${page.pathname || '/'}${page.search}`;
    if (!isPathAllowedByRobots(text, path)) {
      return { allowed: false, status: 'disallowed', robotsUrl: robotsUrl.href };
    }
    return { allowed: true, status: 'allowed', robotsUrl: robotsUrl.href };
  } catch {
    return { allowed: true, status: 'unavailable', robotsUrl: robotsUrl.href };
  } finally {
    timeout.cancel();
  }
}
