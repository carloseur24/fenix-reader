/**
 * Markdown pre-processing before `markdown-it` sees the source.
 *
 * Three normalisations, all outside fenced code:
 *  - strip a leading BOM and normalise CRLF/CR to LF;
 *  - separate consecutive bold metadata lines (`**Depends on:**` followed by
 *    `**Files:**`) so they become separate paragraphs rather than one run-on
 *    line with no break;
 *  - separate a top-level list item from a preceding non-list paragraph line,
 *    which some Markdown writers rely on instead of a blank line.
 *
 * Fenced code content is copied through untouched, apart from the mandatory
 * line-ending normalisation. The output is also stripped of code points XML
 * cannot represent, so no later stage can emit an ill-formed XHTML document.
 */
import { sanitizeXmlChars } from './entities';

const BOLD_METADATA_LINE = /^ {0,3}\*\*[^*\n]+(?::\*\*|\*\*\s*:)/;
/** A list marker with at most three leading spaces, as CommonMark allows. */
const LIST_ITEM = /^( {0,3})(?:[-*+]|\d{1,9}[.)])\s+/;
const FENCE_OPEN = /^\s{0,3}(`{3,}|~{3,})(.*)$/;

interface Fence {
  character: '`' | '~';
  length: number;
}

function isFenceClose(line: string, fence: Fence): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith(fence.character.repeat(fence.length))) return false;
  const marker = fence.character === '`' ? /^`+$/ : /^~+$/;
  return marker.test(trimmed);
}

export function preprocessMarkdown(source: string): string {
  const normalised = sanitizeXmlChars(
    source.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'),
  );
  const lines = normalised.split('\n');
  const output: string[] = [];
  let fence: Fence | null = null;

  for (const line of lines) {
    if (fence) {
      output.push(line);
      if (isFenceClose(line, fence)) fence = null;
      continue;
    }

    const fenceMatch = FENCE_OPEN.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      fence = {
        character: marker[0] === '`' ? '`' : '~',
        length: marker.length,
      };
      output.push(line);
      continue;
    }

    const previous = output.length > 0 ? output[output.length - 1] : null;

    // Consecutive metadata lines would otherwise merge into one paragraph.
    if (
      previous !== null &&
      previous.trim() !== '' &&
      BOLD_METADATA_LINE.test(line) &&
      BOLD_METADATA_LINE.test(previous)
    ) {
      output.push('');
    }

    // A list that directly follows a prose line needs a blank line to start a
    // new block. A blank line already there, or an existing list continuation,
    // is left exactly as written. A marker indented at least as far as the
    // previous continuation line belongs to that list, not to a new block.
    const currentItem = LIST_ITEM.exec(line);
    const previousIndent = previous === null ? 0 : (/^ */.exec(previous)?.[0].length ?? 0);
    if (
      previous !== null &&
      previous.trim() !== '' &&
      !LIST_ITEM.test(previous) &&
      currentItem !== null &&
      (currentItem[1].length === 0 || previousIndent < currentItem[1].length)
    ) {
      output.push('');
    }

    output.push(line);
  }

  return output.join('\n');
}
