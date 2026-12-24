/**
 * A deliberately small front-matter reader.
 *
 * Only three fields are part of the contract: `title`, `author` and `lang`.
 * Everything else is ignored, so YAML arrays, nested maps and anchors cannot
 * turn a book import into a YAML parser. A missing or unclosed delimiter is
 * not an error: the whole file is Markdown and the title falls back to the
 * first H1 or the filename.
 */

export interface FrontMatter {
  title?: string;
  author?: string;
  lang?: string;
  /** The Markdown body with the front-matter block removed. */
  body: string;
}

const MAX_FIELD_CHARS = 200;
const MAX_LANGUAGE_CHARS = 35;
const MAX_FRONT_MATTER_LINES = 512;
const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;

function clean(value: string | undefined, maxChars: number): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
  return cleaned || undefined;
}

function stripYamlComment(value: string): string {
  // A `#` only starts a comment after whitespace and outside quotes, so
  // `C# in Depth` and `"C # in Depth"` both survive.
  let quote: string | null = null;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (quote) {
      if (character === quote && value[index - 1] !== '\\') quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === '#' && (index === 0 || /\s/.test(value[index - 1]))) {
      return value.slice(0, index).trim();
    }
  }
  return value.trim();
}

function unquote(value: string): string {
  const trimmed = stripYamlComment(value);
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1).replace(/\\(["'])/g, '$1').trim();
    }
  }
  return trimmed;
}

function normaliseLanguage(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const candidate = value.trim().replace(/_/g, '-');
  if (!candidate || candidate.length > MAX_LANGUAGE_CHARS) return undefined;
  return LANGUAGE_PATTERN.test(candidate) ? candidate : undefined;
}

/** Strip a UTF-8 BOM and normalise every newline convention to LF. */
export function normaliseNewlines(source: string): string {
  return source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

export function parseFrontMatter(source: string): FrontMatter {
  const text = normaliseNewlines(source);
  const lines = text.split('\n');

  if (lines[0]?.trim() !== '---') return { body: text };

  let closing = -1;
  const limit = Math.min(lines.length, MAX_FRONT_MATTER_LINES);
  for (let index = 1; index < limit; index += 1) {
    const line = lines[index].trim();
    if (line === '---' || line === '...') {
      closing = index;
      break;
    }
  }

  // An unclosed delimiter is ordinary Markdown. Thematic breaks are common in
  // prose and must not silently swallow the rest of the document.
  if (closing === -1) return { body: text };

  const fields: Record<string, string> = {};
  let hasMapping = false;
  let hasContent = false;
  for (let index = 1; index < closing; index += 1) {
    const line = lines[index];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    hasContent = true;

    const match = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    hasMapping = true;

    const key = match[1].toLowerCase();
    if (key !== 'title' && key !== 'author' && key !== 'lang') continue;

    const value = unquote(match[2]);
    if (value) fields[key] = value;
  }

  // A leading `---` used as a thematic break is not front matter. Require at
  // least one `key: value` line before swallowing the block; a block with only
  // blanks/comments is an empty front matter and is safe to drop.
  if (!hasMapping) {
    return hasContent ? { body: text } : { body: lines.slice(closing + 1).join('\n') };
  }

  return {
    title: clean(fields.title, MAX_FIELD_CHARS),
    author: clean(fields.author, MAX_FIELD_CHARS),
    lang: normaliseLanguage(fields.lang),
    body: lines.slice(closing + 1).join('\n'),
  };
}
