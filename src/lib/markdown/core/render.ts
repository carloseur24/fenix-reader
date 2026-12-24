/**
 * Markdown rendering with a deliberately narrow dialect.
 *
 * `html: false` is the first security boundary: raw HTML in the source is
 * escaped text, never markup. The link renderer is the second: a destination
 * is only emitted for `http:`, `https:` and `mailto:`; everything else keeps
 * its label but loses the anchor. Images are never emitted as `<img>` — their
 * alt text (or the surrounding link label) is the only output.
 */
import MarkdownIt, { type MarkdownIt as MarkdownItInstance } from 'markdown-it';
import type { Env, Token } from 'markdown-it';

interface RenderEnvironment extends Env {
  /** One stack entry per open link: whether its anchor was emitted. */
  links?: boolean[];
}

const ALLOWED_LINK = /^(?:https?:|mailto:)/i;

export function isAllowedLink(href: string | null | undefined): boolean {
  if (!href) return false;
  return ALLOWED_LINK.test(href.trim());
}

export function createMarkdownRenderer(): MarkdownItInstance {
  const md = new MarkdownIt({
    html: false,
    xhtmlOut: true,
    linkify: false,
    breaks: false,
  });

  // Parse every destination so the renderer can decide. Returning `false` here
  // would make markdown-it leave the whole `[label](url)` construct as text,
  // including images, which is not the "label only" behaviour the contract
  // asks for.
  md.validateLink = () => true;

  md.renderer.rules.link_open = (tokens, index, options, env, self) => {
    const token = tokens[index];
    const href = token.attrGet('href');
    const allowed = isAllowedLink(typeof href === 'string' ? href : null);
    const state = (env ?? {}) as RenderEnvironment;
    (state.links ??= []).push(allowed);
    return allowed ? self.renderToken(tokens, index, options) : '';
  };

  md.renderer.rules.link_close = (tokens, index, options, env, self) => {
    const state = (env ?? {}) as RenderEnvironment;
    const allowed = (state.links ??= []).pop() ?? false;
    return allowed ? self.renderToken(tokens, index, options) : '';
  };

  md.renderer.rules.image = (tokens, index) => {
    const token = tokens[index];
    // `content` is the alt text; fall back to the explicit alt attribute, then
    // to an empty string. A remote image can never become an `<img>`.
    const alt = token.content || String(token.attrGet('alt') ?? '');
    return md.utils.escapeHtml(alt);
  };

  // The public `render` helpers are commonly called without an env. Give the
  // link renderer its stack there too, otherwise `link_close` would emit a
  // closing tag for an opening tag that was never written.
  const render = md.render.bind(md);
  md.render = (source, env) => render(source, { ...(env ?? {}), links: [] });
  const renderInline = md.renderInline.bind(md);
  md.renderInline = (source, env) =>
    renderInline(source, { ...(env ?? {}), links: [] });

  return md;
}

/**
 * The visible text of an inline token, without markdown punctuation.
 *
 * Used for the book title and chapter labels. It walks the parsed children
 * instead of stripping tags from rendered HTML, so `**Bold**`, `code` and
 * `[label](url)` all contribute their readable text.
 */
export function plainTextFromInline(token: Token | undefined): string {
  const children = token?.children;
  if (!children) return '';

  let text = '';
  for (const child of children) {
    switch (child.type) {
      case 'text':
      case 'code_inline':
      case 'emoji':
        text += child.content;
        break;
      case 'image':
        text += child.content || child.attrGet('alt') || '';
        break;
      case 'softbreak':
      case 'hardbreak':
        text += ' ';
        break;
      default:
        break;
    }
  }

  return text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
