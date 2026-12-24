import { useEffect, useState } from 'react';
import type { BookRecord } from '../../lib/contracts';
import { isSvg, sniffImageType } from '../../lib/cover/sniff';
import { useT } from '../../i18n';

/** Formats an `<img>` may display without running code. */
const RASTER_COVER_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

/**
 * Defence in depth for covers stored before ingest started rejecting SVG.
 * The declared type is checked first (a legacy `image/svg+xml` row is common),
 * then the magic bytes, because a browser uses `blob.type` when the object URL
 * is opened directly.
 */
export async function isRenderableCoverBlob(blob: Blob | undefined): Promise<boolean> {
  if (!blob || blob.size === 0) return false;

  const declared = (blob.type || '').split(';')[0].trim().toLowerCase();
  if (declared.startsWith('image/') && !RASTER_COVER_TYPES.has(declared)) return false;

  let header: Uint8Array;
  try {
    header = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
  } catch {
    return false;
  }
  if (isSvg(header)) return false;
  return sniffImageType(header) !== null;
}

/**
 * A blob URL that lives exactly as long as the blob it was made for.
 *
 * The cleanup runs on unmount **and** whenever `blob` changes, so replacing a
 * book's cover, deleting a card or leaving the shelf releases the URL. Without
 * this, a 40-book shelf leaks 40 URLs per mount.
 *
 * No URL is created until the bytes are proven to be a raster image. An SVG
 * blob URL is same-origin executable content: opening it in a new tab would
 * run its script with access to IndexedDB.
 */
export function useObjectUrl(blob: Blob | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }

    let cancelled = false;
    let next: string | null = null;
    void (async () => {
      if (!(await isRenderableCoverBlob(blob))) {
        if (!cancelled) setUrl(null);
        return;
      }
      if (cancelled) return;
      next = URL.createObjectURL(blob);
      setUrl(next);
    })();

    return () => {
      cancelled = true;
      if (next) URL.revokeObjectURL(next);
    };
  }, [blob]);

  return url;
}

interface CoverImageProps {
  book: BookRecord;
  className?: string;
}

/**
 * The cover, falling back to a typographic plate.
 *
 * The fallback is not an error state: this repo's own EPUB builder emits a
 * cover *page*, not a cover image, so most imported study editions land here.
 * The plate repeats the title and author that sit next to it in the card, so
 * it is hidden from assistive tech.
 */
export default function CoverImage({ book, className = '' }: CoverImageProps) {
  const { t } = useT();
  const url = useObjectUrl(book.coverBlob);
  // Track which URL failed rather than a boolean: a new blob must get a fresh
  // chance to decode without an extra state reset.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const broken = url !== null && failedUrl === url;

  // A Markdown or web import is stored as an EPUB (`kind === 'epub'`), so the
  // plate reads the additive `sourceFormat` flag to tell the reader where the
  // book came from. A derived translation has its own provenance field and is
  // labelled as translated; native rows keep their original EPUB/PDF label.
  const formatLabel = book.translation
    ? t('shelf.translatedBadge')
    : book.sourceFormat === 'web'
      ? t('shelf.webBadge')
      : book.sourceFormat === 'md'
        ? t('shelf.markdownBadge')
        : book.kind === 'pdf'
          ? 'PDF'
          : 'EPUB';
  const plateKind = book.translation
    ? 'epub'
    : book.sourceFormat === 'web'
      ? 'web'
      : book.kind;

  return (
    <span className={`lib-cover ${className}`.trim()} aria-hidden="true">
      {url && !broken ? (
        <img
          className="lib-cover__img"
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <span className={`lib-cover__plate lib-cover__plate--${plateKind}`}>
          <span className="lib-cover__kind">{formatLabel}</span>
          <span className="lib-cover__title">{book.title}</span>
          {book.author ? <span className="lib-cover__author">{book.author}</span> : null}
        </span>
      )}
    </span>
  );
}
