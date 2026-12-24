# Web import: fetch and extraction

The fetch, extraction and sanitization layer of the web import. A public
article URL goes through a guarded Netlify Function, then through Readability
and a closed sanitizer. The app stores and renders structured blocks; **raw page
HTML never reaches the reader**. The end-to-end contract, format decision and
cost/AI boundaries live in
[`docs/reference/web-import.md`](../../../docs/reference/web-import.md).

## Format decision

The comfortable format is **EPUB with images**. The reader already paginates,
remembers progress and renders embedded images, so an article becomes a normal
book. **PDF is deferred**: a headless browser is costly, slower, and produces a
fixed layout that is less comfortable to read on a phone. Revisit only if
image-heavy pages prove that EPUB cannot carry them.

## Files

- `url.ts` — browser-side public URL validation (http/https, no credentials,
  default port, no IP literals, no local/private hostnames).
- `ip.ts` — shared IPv4/IPv6 parsing and public/private classification. The
  browser refuses IP literals; the function runs the same matrix on DNS answers.
- `extract.ts` — detached `DOMParser` + Readability, with an
  `article`/`main`/`body` fallback and a 40 000-word / 300-block cap.
- `sanitize.ts` — DOM-to-blocks conversion. Only text, headings, lists, quotes,
  code, links and image references survive. Only `href`, `src`, `alt`, `title`
  and a code-language class are copied; `width`/`height` are read solely to drop
  1×1 tracking pixels and never reach the output.
- `robots.ts` — best-effort `robots.txt` check through the same function.
- `types.ts` — the `ExtractedArticle` contract consumed by Phase 2.

## Trust boundary

`netlify/functions/fetch-page.ts` is the only component that makes a network
request. It:

- accepts only same-origin `POST` JSON, with a bounded body and a per-IP limit;
- resolves DNS before every hop and refuses loopback, private, link-local,
  multicast, reserved and documentation ranges (the full matrix lives in
  `ip.ts`; `169.254.169.254` is covered by the link-local rule);
- follows at most three manual redirects, revalidating each one and refusing an
  HTTPS → HTTP downgrade;
- sends no cookies or authorization, and uses a generic user agent;
- caps HTML at 10 MiB, images at 2 MiB and robots at 512 KiB;
- returns HTML as `text/plain` and images as a canonical raster type with
  `Cache-Control: no-store`.

DNS is checked before the dial, not pinned into the socket; a resolver that
changes its answer between the check and the dial is the residual TOCTOU risk
shared by fetch-based functions. The URL validator and redirect rules still
apply to every hop.

`extract.ts` parses the fetched HTML in a document created by `DOMParser` and
never attached to the live document. Readability runs on a clone. Its HTML
output is parsed again and immediately reduced to `sanitize.ts` blocks. There is
no `innerHTML` assignment and no HTML string in the returned object.

## Extraction contract

```ts
interface ExtractedArticle {
  title: string;
  byline: string | null;
  siteName: string | null;
  lang: string | null;
  coverImage: string | null; // validated og:image candidate
  sourceUrl: string;
  blocks: BlockNode[];       // heading, paragraph, quote, code, list, image ref
  images: ExtractedImage[];  // absolute http(s), deduplicated, ref = img-N
  wordCount: number;
  warnings: WebWarningCode[];
}
```

Images are not downloaded here. The Rich mode in Phase 2 downloads the selected
refs through `/api/fetch-page` with `mode: 'image'` and sniffs the bytes with the
cover pipeline (`src/lib/cover/sniff.ts` and `decode.ts`).

## Limits

| Item | Limit |
| --- | --- |
| Fetched HTML | 10 MiB |
| Fetched image | 2 MiB |
| Fetched robots.txt | 512 KiB |
| Redirects | 3 |
| Fetch timeout | 15 s |
| Blocks | 300 |
| Words | 40 000 |
| Images collected | 50 |
| Code block characters | 20 000 |

The fetch and extraction layers have no checked-in tests yet. Unit, E2E and
adversarial coverage is deferred to
[`plans/plan-final-e2e-adversarial.md`](../../../plans/plan-final-e2e-adversarial.md);
the planned matrix is mapped in
[`docs/reference/web-import.md`](../../../docs/reference/web-import.md#deferred-tests).
