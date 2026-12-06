/**
 * A deliberately small Markdown renderer for model replies.
 *
 * Security: this file never builds an HTML string. Every piece of model output
 * becomes a React text node, so `<script>`, `<img onerror=…>` and friends are
 * displayed literally instead of parsed. There is no `dangerouslySetInnerHTML`
 * anywhere in the chat tree.
 *
 * Coverage: paragraphs, line breaks, headings, bullet/ordered lists, block
 * quotes, fenced code, horizontal rules, bold, italic, inline code and
 * http(s) links. A model link is a two-step control (visible host + "Open"),
 * never an immediate anchor; image syntax is inert text. Anything else stays
 * text — which is the right failure mode for a streaming reply that is still
 * half-written.
 */

import { Fragment, useState, type ReactNode } from 'react';
import { useT } from '../../i18n';

const INLINE_SOURCE =
  '(`[^`\\n]+`|\\*\\*[^*\\n]+\\*\\*|\\*[^*\\n]+\\*|!\\[[^\\]\\n]*\\]\\(https?:\\/\\/[^\\s)]+\\)|\\[[^\\]\\n]+\\]\\(https?:\\/\\/[^\\s)]+\\))';

function safeHref(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // Credentials in a model-written URL are a phishing surface, never useful.
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function hostOf(href: string): string {
  try {
    return new URL(href).host;
  } catch {
    return '';
  }
}

/**
 * A model-written URL is not a link until the reader asks for one. The first
 * render is a non-clickable label plus the real host; pressing "Open" arms the
 * anchor for that one URL. This makes a click deliberate and keeps the host
 * visible even when the label lies.
 */
function ModelLink({ label, href }: { label: string; href: string }) {
  const { t } = useT();
  const [armed, setArmed] = useState(false);
  const host = hostOf(href);

  if (armed) {
    return (
      <a
        className="chat-md__link chat-md__link--armed"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
      >
        {label} <span className="chat-md__link-host">({host})</span>
      </a>
    );
  }

  return (
    <span className="chat-md__link">
      {label} <span className="chat-md__link-host">{host}</span>{' '}
      <button
        type="button"
        className="chat-md__link-open"
        onClick={() => setArmed(true)}
        aria-label={t('ask.openLinkAria', { host })}
      >
        {t('ask.openLink')}
      </button>
    </span>
  );
}

/** Image syntax is inert text; a model-chosen URL is never loaded. */
function ImageNote({ alt }: { alt: string }) {
  const { t } = useT();
  return (
    <span className="chat-md__image">
      {alt ? t('ask.imageWithAlt', { alt }) : t('ask.image')}
    </span>
  );
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = new RegExp(INLINE_SOURCE, 'g');
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));

    const token = match[0];
    const key = `${keyPrefix}-${match.index}`;

    if (token.startsWith('`')) {
      nodes.push(
        <code className="chat-md__code-inline" key={key}>
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**')) {
      nodes.push(<strong key={key}>{renderInline(token.slice(2, -2), key)}</strong>);
    } else if (token.startsWith('*')) {
      nodes.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>);
    } else if (token.startsWith('![')) {
      // Image syntax is never an image and never a link: there is no safe way
      // to load a model-chosen URL without a reader decision.
      const alt = /^!\[([^\]]*)\]/.exec(token)?.[1]?.trim() ?? '';
      nodes.push(<ImageNote key={key} alt={alt} />);
    } else {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      const href = linkMatch ? safeHref(linkMatch[2] ?? '') : null;
      if (linkMatch && href) {
        nodes.push(
          <ModelLink key={key} label={linkMatch[1] ?? ''} href={href} />,
        );
      } else {
        // Not a valid http(s) URL: keep the Markdown visible.
        nodes.push(token);
      }
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function isBlockStart(line: string): boolean {
  return (
    /^```/.test(line) ||
    /^#{1,6}\s+/.test(line) ||
    /^>\s?/.test(line) ||
    /^([-*+]|\d+[.)])\s+/.test(line) ||
    /^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)
  );
}

const LIST_ITEM = /^([-*+]|\d+[.)])\s+(.*)$/;

function renderBlocks(source: string): ReactNode[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let index = 0;
  let blockKey = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';

    if (!line.trim()) {
      index += 1;
      continue;
    }

    // Fenced code, including an unclosed fence while the reply streams.
    const fence = /^```([\w+-]*)\s*$/.exec(line);
    if (fence) {
      index += 1;
      const code: string[] = [];
      while (index < lines.length && !/^```\s*$/.test(lines[index] ?? '')) {
        code.push(lines[index] ?? '');
        index += 1;
      }
      if (index < lines.length) index += 1; // closing fence
      blocks.push(
        <pre className="chat-md__pre" key={`block-${blockKey++}`}>
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(6, (heading[1] ?? '#').length);
      blocks.push(
        <p
          className={`chat-md__h chat-md__h--${level}`}
          key={`block-${blockKey++}`}
        >
          {renderInline(heading[2] ?? '', `h-${index}`)}
        </p>,
      );
      index += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      blocks.push(<hr className="chat-md__rule" key={`block-${blockKey++}`} />);
      index += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index] ?? '')) {
        quoted.push((lines[index] ?? '').replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push(
        <blockquote className="chat-md__quote" key={`block-${blockKey++}`}>
          {renderInline(quoted.join(' '), `q-${index}`)}
        </blockquote>,
      );
      continue;
    }

    const listMatch = LIST_ITEM.exec(line);
    if (listMatch) {
      const ordered = /\d/.test(listMatch[1] ?? '');
      const items: string[] = [];
      while (index < lines.length) {
        const item = LIST_ITEM.exec(lines[index] ?? '');
        if (!item) break;
        if (/\d/.test(item[1] ?? '') !== ordered) break;
        items.push(item[2] ?? '');
        index += 1;
      }
      const children = items.map((item, itemIndex) => (
        <li key={`item-${blockKey}-${itemIndex}`}>
          {renderInline(item, `li-${blockKey}-${itemIndex}`)}
        </li>
      ));
      blocks.push(
        ordered ? (
          <ol className="chat-md__list" key={`block-${blockKey++}`}>
            {children}
          </ol>
        ) : (
          <ul className="chat-md__list" key={`block-${blockKey++}`}>
            {children}
          </ul>
        ),
      );
      continue;
    }

    // Paragraph: consecutive lines until a blank line or another block.
    const paragraph: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? '';
      if (!current.trim()) break;
      if (paragraph.length > 0 && isBlockStart(current)) break;
      paragraph.push(current);
      index += 1;
    }

    blocks.push(
      <p className="chat-md__p" key={`block-${blockKey++}`}>
        {paragraph.map((textLine, lineIndex) => (
          <Fragment key={`line-${blockKey}-${lineIndex}`}>
            {lineIndex > 0 ? <br /> : null}
            {renderInline(textLine, `p-${blockKey}-${lineIndex}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return blocks;
}

export default function Markdown({ text }: { text: string }) {
  return <div className="chat-md">{renderBlocks(text)}</div>;
}
