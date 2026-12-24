/**
 * Final HTML pass for a rendered chapter fragment.
 *
 * `markdown-it` has no GFM task-list extension, so a `[ ]` / `[x]` marker is
 * ordinary text inside the `<li>`. This module rewrites the rendered HTML in a
 * `<template>` DOM: it replaces the marker with a glyph span, removes any
 * `<input>`, tags the list, and styles inline `<code>`.
 *
 * Two invariants matter for the EPUB builder:
 *
 *  - the fragment must stay XML-safe, so the DOM is serialized back to HTML
 *    and then the XML forms are restored (`<br />`, `<wbr />`, numeric
 *    character references);
 *  - `<pre><code>` is never touched: fenced code keeps its exact text, with no
 *    wrap points, word joiner or inline pill.
 *
 * Without a DOM the fragment is returned entity-normalised; the package
 * builder's XML gate still refuses anything that is not well-formed.
 */
import { normalizeEntities } from './entities';
import { MarkdownConvertError } from './errors';
import { MAX_INLINE_CODE_SPANS, MAX_TASK_ITEMS } from './limits';

const TASK_LIST_STYLE = 'list-style: none; padding-left: 0; margin-left: 0;';
const TASK_ITEM_STYLE =
  'display: block; list-style: none; margin-left: 0; padding-left: 1.5em; ' +
  'text-indent: -1.5em; margin-bottom: 0.85em;';
const CHECKBOX_STYLE = 'display: inline-block; width: 1.5em; text-indent: 0;';
const INLINE_CODE_STYLE =
  'font-size: 0.88em; background-color: rgba(128, 128, 128, 0.16); ' +
  'border: 1px solid rgba(128, 128, 128, 0.28); border-radius: 4px; ' +
  'padding: 0.1em 0.35em; overflow-wrap: break-word; word-break: break-word;';

/** `[ ]`, `[x]` or `[X]` at the very start of the item's first text. */
const TASK_MARKER = /^\s*\[([ xX])\]\s*/;
const UNCHECKED_GLYPH = '\u2610';
const CHECKED_GLYPH = '\u2611';

/**
 * Reject a fragment that would explode during the DOM rewrite.
 *
 * Counting happens before any style attribute, wrap point or checkbox span is
 * inserted. The caps are deliberately much larger than a real book: they exist
 * so an 8 MiB source cannot turn a few hundred KB of markup into hundreds of
 * MB of expanded XHTML in one pass.
 */
function assertExpansionLimits(content: DocumentFragment): void {
  let inlineCode = 0;
  for (const code of Array.from(content.querySelectorAll('code'))) {
    if (code.closest('pre')) continue;
    inlineCode += 1;
    if (inlineCode > MAX_INLINE_CODE_SPANS) {
      throw new MarkdownConvertError(
        'epub-too-large',
        `${inlineCode} inline code spans (limit ${MAX_INLINE_CODE_SPANS})`,
      );
    }
  }

  const listItems = content.querySelectorAll('li').length;
  if (listItems > MAX_TASK_ITEMS) {
    throw new MarkdownConvertError(
      'epub-too-large',
      `${listItems} list items (limit ${MAX_TASK_ITEMS})`,
    );
  }
}

function isText(node: Node): node is Text {
  return node.nodeType === 3;
}

/** True for a text node that is only HTML formatting whitespace. */
function isBlank(node: Node): boolean {
  return isText(node) && node.data.trim() === '';
}

/**
 * The first text node with visible content, skipping nested lists and code.
 *
 * A loose task item stores its marker inside the item's `<p>`; a tight one
 * stores it directly under the `<li>`. Walking every text node covers both.
 */
function firstMeaningfulText(root: Element): Text | null {
  const found: Text[] = [];

  const visit = (node: Node, insideCode: boolean): void => {
    for (const child of Array.from(node.childNodes)) {
      if (found.length > 0) return;
      if (isText(child)) {
        if (!insideCode && child.data.trim() !== '') found.push(child);
        continue;
      }
      if (child.nodeType !== 1) continue;
      const element = child as Element;
      // Text inside a nested list belongs to that list, not to this item.
      if (element.tagName === 'UL' || element.tagName === 'OL') continue;
      visit(
        element,
        insideCode || element.tagName === 'CODE' || element.tagName === 'PRE',
      );
    }
  };

  visit(root, false);
  return found[0] ?? null;
}

/** Move a `<p>`'s children up into its parent and drop the wrapper. */
function unwrapParagraph(paragraph: Element): void {
  const parent = paragraph.parentNode;
  if (!parent) return;
  while (paragraph.firstChild) parent.insertBefore(paragraph.firstChild, paragraph);
  paragraph.remove();
}

function applyTaskItem(item: Element, marker: RegExpExecArray, text: Text): void {
  const checked = marker[1].toLowerCase() === 'x';
  text.data = text.data.slice(marker[0].length);

  // Loose list items wrap their content in a paragraph. Removing the wrapper
  // keeps the glyph and the text on one line; a nested list stays a child.
  const firstElement = item.children[0];
  if (firstElement?.tagName === 'P') unwrapParagraph(firstElement);

  while (item.firstChild && isBlank(item.firstChild)) item.firstChild.remove();
  while (item.lastChild && isBlank(item.lastChild)) item.lastChild.remove();

  item.setAttribute('class', 'task-item');
  item.setAttribute('style', TASK_ITEM_STYLE);

  const owner = item.ownerDocument;
  const span = owner.createElement('span');
  span.setAttribute('class', 'checkbox');
  span.setAttribute('style', CHECKBOX_STYLE);
  span.textContent = checked ? CHECKED_GLYPH : UNCHECKED_GLYPH;
  item.insertBefore(span, item.firstChild);
  span.after(owner.createTextNode(' '));

  const list = item.parentElement;
  if (list && (list.tagName === 'UL' || list.tagName === 'OL')) {
    list.setAttribute('class', 'task-list');
    list.setAttribute('style', TASK_LIST_STYLE);
  }
}

/** Escape inline-code text for an `innerHTML` assignment. */
function escapeCodeText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Add wrap points to inline code. Runs on the escaped text, so a literal `->`
 * is already `-&gt;`; that is exactly the reference the requirement names.
 */
function withWrapPoints(escaped: string): string {
  return escaped
    .replace(/\//g, '/<wbr />')
    .replace(/::/g, '::<wbr />')
    .replace(/-&gt;/g, '-&gt;<wbr />');
}

/** Restore XHTML void syntax after HTML serialization. */
function selfCloseVoids(html: string): string {
  return html.replace(
    /<(br|hr|img|wbr)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi,
    (_match, name: string, attributes: string) =>
      `<${name}${attributes.replace(/\s*\/\s*$/, '').trimEnd()} />`,
  );
}

/**
 * Post-process one rendered chapter fragment.
 *
 * The DOM path is used in browsers and in happy-dom. If no document exists
 * (for example a non-DOM unit environment) the input is only entity-normalised
 * and the caller's XML gate remains responsible for rejecting it.
 */
export function finalizeFragment(html: string): string {
  if (typeof document === 'undefined') return normalizeEntities(html);

  const template = document.createElement('template');
  template.innerHTML = html;
  const content = template.content;

  // Fail before the expansion loops below allocate a style per code span and a
  // span per task item. The package byte caps run after this pass.
  assertExpansionLimits(content);

  // markdown-it never emits inputs, but a task marker and an input may arrive
  // together if a caller replaces the renderer. The glyph is the only control
  // a reader should ever see.
  for (const input of Array.from(content.querySelectorAll('input'))) input.remove();

  for (const item of Array.from(content.querySelectorAll('li'))) {
    const text = firstMeaningfulText(item);
    if (!text) continue;
    const marker = TASK_MARKER.exec(text.data);
    if (marker) applyTaskItem(item, marker, text);
  }

  for (const code of Array.from(content.querySelectorAll('code'))) {
    // Fenced code is a `<pre><code>` pair: no pill, no wrap points.
    if (code.closest('pre')) continue;
    code.setAttribute('style', INLINE_CODE_STYLE);
    code.innerHTML = withWrapPoints(escapeCodeText(code.textContent ?? ''));
  }

  const serialized = template.innerHTML
    .replace(/\u2610/g, '&#9744;')
    .replace(/\u2611/g, '&#9745;');

  // Bind a trailing punctuation mark to the pill so it never wraps alone.
  return normalizeEntities(
    selfCloseVoids(serialized).replace(/<\/code>(?=[.,;:!?])/g, '</code>&#8288;'),
  );
}
