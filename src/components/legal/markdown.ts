/**
 * Build-time renderer for the public legal documents.
 *
 * The text lives in `docs/legal/*.md` and nowhere else. This module reads the
 * file with Node `fs` from the page frontmatter (never through Vite's `/@fs/`
 * handler, because `astro.config.mjs` denies the `docs/` tree there) and renders
 * it with the already-installed markdown-it. Nothing here reaches the browser:
 * the page is static and the HTML is finished at build time.
 *
 * Operator identity comes from `PUBLIC_LEGAL_OPERATOR_*`. A missing value
 * leaves the bracketed placeholder visible on purpose; the page must never
 * invent a legal name, tax id or address.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import MarkdownIt from 'markdown-it';

export type LegalDocumentId = 'privacy' | 'terms';

export interface OperatorIdentity {
  readonly PUBLIC_LEGAL_OPERATOR_NAME?: string;
  readonly PUBLIC_LEGAL_OPERATOR_ID?: string;
  readonly PUBLIC_LEGAL_OPERATOR_ADDRESS?: string;
  readonly PUBLIC_LEGAL_OPERATOR_CITY?: string;
}

const OPERATOR_FIELDS = [
  { token: '[OPERATOR: legal name]', env: 'PUBLIC_LEGAL_OPERATOR_NAME' },
  { token: '[OPERATOR: RIF or tax ID]', env: 'PUBLIC_LEGAL_OPERATOR_ID' },
  { token: '[OPERATOR: registered address, Venezuela]', env: 'PUBLIC_LEGAL_OPERATOR_ADDRESS' },
  { token: '[OPERATOR: city, Venezuela]', env: 'PUBLIC_LEGAL_OPERATOR_CITY' },
] as const satisfies ReadonlyArray<{
  token: string;
  env: keyof OperatorIdentity;
}>;

const markdown = new MarkdownIt({
  // The source is ours, not user input. HTML stays off, so an angle bracket in
  // an operator value is text, never markup; the operator owns the value.
  html: false,
  linkify: true,
  typographer: false,
});

function readSource(document: LegalDocumentId): string {
  const file = path.join(process.cwd(), 'docs', 'legal', `${document}.md`);
  return readFileSync(file, 'utf8');
}

/** Replace the operator tokens, including the backticked form in the drafts. */
function fillOperator(source: string, identity: OperatorIdentity): string {
  let output = source;
  for (const field of OPERATOR_FIELDS) {
    const value = identity[field.env]?.trim();
    if (!value) continue;
    // The list in §1 wraps the token in backticks so the placeholder reads as
    // code on GitHub. On the public page the value is prose, not code, so the
    // backticked form is replaced without them.
    output = output.split(`\`${field.token}\``).join(value);
    output = output.split(field.token).join(value);
  }
  return output;
}

export function renderLegalDocument(
  document: LegalDocumentId,
  identity: OperatorIdentity = {},
): string {
  // The markdown starts with `# fenixReader privacy policy`; the page already
  // renders that title as an <h1>, so the duplicate is dropped before parsing.
  const source = readSource(document).replace(/^# [^\n]*\n+/, '');
  return markdown.render(fillOperator(source, identity));
}
