/**
 * EPUB ZIP governance, on a worker.
 *
 * Two jobs, both on bytes we have not handed to epub.js yet:
 *
 * 1. Parse the central directory ourselves and refuse a lie. The EOCD entry
 *    count is only a claim: a 151 KB archive can say "1 entry" and hide a
 *    150 MiB chapter in the records that follow. The directory is therefore
 *    walked record by record between the declared start and end offsets; a
 *    signature break, a truncated record, a count mismatch, a ZIP64 sentinel
 *    or a data range that overlaps the directory rejects the file.
 *
 * 2. Inflate every entry through `DecompressionStream` with a byte counter.
 *    Declared sizes are also just claims. The only honest number is how many
 *    bytes actually come out, so an entry is aborted at 32 MiB and the whole
 *    archive at 256 MiB. This happens before JSZip (inside epub.js) sees the
 *    archive, so its post-hoc "uncompressed data size mismatch" cannot escape
 *    as an unhandled page error.
 *
 * The same pass computes the file digest (SHA-256 where the context exposes
 * `crypto.subtle`, plus the always-available 96-bit fallback) and keeps the
 * buffer in one place: the caller transfers it here and gets the same
 * ArrayBuffer back, so a 64 MiB book is not copied just to be hashed.
 *
 * Small package files (container.xml, OPF, nav/NCX) are copied out of the
 * scan so ingest can reject a 100,000-item manifest before epub.js parses it.
 * That copy is capped at 16 MiB and is the only intentional duplication.
 */

export const ZIP_LIMITS = {
  /** Same cap as the imported file: one ArrayBuffer is the memory contract. */
  maxFileBytes: 64 * 1024 * 1024,
  maxEntryBytes: 32 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
  maxRatio: 200,
  ratioFloorBytes: 8 * 1024 * 1024,
  /** The manifest cap in ingest; no valid EPUB needs more archive entries. */
  maxEntries: 10_000,
  /** OPF/nav/container preflight copies: enough for a pathological package. */
  maxPackageFileBytes: 16 * 1024 * 1024,
  maxContainerBytes: 512 * 1024,
} as const;

export type ZipGuardCode = 'zip-bomb' | 'invalid-zip';

export class ZipGuardError extends Error {
  readonly code: ZipGuardCode;

  constructor(code: ZipGuardCode, detail: string) {
    super(detail);
    this.name = 'ZipGuardError';
    this.code = code;
  }
}

export interface FileDigest {
  hash: string;
  fallback: string;
  /** SHA-256 hex, or null when this context could not compute one. */
  sha: string | null;
}

export interface PackageFile {
  name: string;
  bytes: Uint8Array;
}

export interface PackageSnapshot {
  container?: Uint8Array;
  opfs: PackageFile[];
  navs: PackageFile[];
  /** A preflight file was larger than the cap; reject rather than parse it. */
  tooLarge: boolean;
}

export interface ZipGuardResult {
  entries: number;
  declaredBytes: number;
  actualBytes: number;
  digest: FileDigest;
  package: PackageSnapshot;
}

export interface ZipGuardOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  dataStart: number;
  dataEnd: number;
}

interface ZipDirectory {
  entries: ZipEntry[];
  eocd: number;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const ZIP64_16 = 0xffff;
const ZIP64_32 = 0xffffffff;

const textDecoder = new TextDecoder('utf-8', { fatal: false });

/** OPF/container documents may be UTF-16; the manifest scan must read them. */
function decodeXmlText(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(bytes);
  }
  return textDecoder.decode(bytes);
}

function invalid(detail: string): never {
  throw new ZipGuardError('invalid-zip', detail);
}

function bomb(detail: string): never {
  throw new ZipGuardError('zip-bomb', detail);
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException('The import was aborted.', 'AbortError');
  }
}

/** Find the EOCD whose comment ends exactly at the end of the file. */
function findEocd(view: DataView, bytes: Uint8Array): number {
  const last = bytes.length - 22;
  if (last < 0) invalid('file is too short for an end of central directory');
  const stop = Math.max(0, bytes.length - 22 - 0xffff);
  for (let at = last; at >= stop; at -= 1) {
    if (view.getUint32(at, true) !== SIG_EOCD) continue;
    const commentLength = view.getUint16(at + 20, true);
    if (at + 22 + commentLength === bytes.length) return at;
  }
  return invalid('end of central directory not found');
}

/**
 * Parse and sanity-check the central directory without inflating anything.
 * Exported so ingest can reject a malformed archive synchronously and tests
 * can drive the same code the worker uses.
 */
export function inspectZipDirectory(buffer: ArrayBuffer): ZipDirectory {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (bytes.length < 22) invalid('file is too short to be a ZIP archive');

  const eocd = findEocd(view, bytes);
  const disk = view.getUint16(eocd + 4, true);
  const directoryDisk = view.getUint16(eocd + 6, true);
  const entriesOnDisk = view.getUint16(eocd + 8, true);
  const entriesTotal = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  const directoryAt = view.getUint32(eocd + 16, true);

  if (disk !== 0 || directoryDisk !== 0) invalid('multi-disk ZIP archives are not supported');
  if (entriesOnDisk !== entriesTotal) invalid('central directory counts disagree');
  if (entriesTotal === ZIP64_16 || directoryAt === ZIP64_32 || directorySize === ZIP64_32) {
    // We do not parse the ZIP64 locator/extra records. Treating a sentinel as
    // "no limit" is exactly the bug this guard exists to close.
    return invalid('ZIP64 archives are not supported');
  }
  if (entriesTotal === 0) invalid('archive has no entries');
  if (entriesTotal > ZIP_LIMITS.maxEntries) {
    bomb(`archive declares ${entriesTotal} entries (limit ${ZIP_LIMITS.maxEntries})`);
  }

  const directoryEnd = directoryAt + directorySize;
  if (directoryAt < 22 || directoryEnd > eocd || directoryEnd !== eocd) {
    invalid('central directory does not end at the end-of-directory record');
  }

  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  let offset = directoryAt;
  while (offset < directoryEnd) {
    if (offset + 46 > directoryEnd) invalid('truncated central-directory record');
    if (view.getUint32(offset, true) !== SIG_CENTRAL) {
      invalid('central-directory signature break');
    }

    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const recordEnd = offset + 46 + nameLength + extraLength + commentLength;

    if (recordEnd > directoryEnd) invalid('truncated central-directory record');
    if (compressedSize === ZIP64_32 || uncompressedSize === ZIP64_32 || localOffset === ZIP64_32) {
      return invalid('ZIP64 entry sizes are not supported');
    }
    if (localOffset + 30 > directoryAt) invalid('entry points outside the file data area');
    if (view.getUint32(localOffset, true) !== SIG_LOCAL) {
      invalid('local file header signature break');
    }

    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataStart > directoryAt || dataEnd > directoryAt) {
      invalid('entry data overlaps the central directory');
    }
    if (method !== 0 && method !== 8) invalid(`unsupported compression method ${method}`);
    if (compressedSize > ZIP_LIMITS.maxFileBytes) invalid('compressed entry exceeds the file cap');
    if (method === 0 && uncompressedSize !== compressedSize) {
      invalid('stored entry sizes disagree');
    }

    const centralFlags = view.getUint16(offset + 8, true);
    if (centralFlags & 0x0001) invalid('encrypted ZIP entries are not supported');

    const name = textDecoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    // Duplicate names make "which container/OPF/nav will the reader open?"
    // undecidable: a benign first copy can hide a hostile last copy. EPUB
    // names are unique by construction, so reject the ambiguity.
    if (names.has(name)) invalid(`duplicate archive entry ${name}`);
    names.add(name);

    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      dataStart,
      dataEnd,
    });

    offset = recordEnd;
    if (entries.length > ZIP_LIMITS.maxEntries) {
      bomb(`archive contains more than ${ZIP_LIMITS.maxEntries} entries`);
    }
  }

  if (offset !== directoryEnd) invalid('central directory walk did not end at the directory end');
  if (entries.length !== entriesTotal) {
    invalid(`central directory declares ${entriesTotal} entries but contains ${entries.length}`);
  }

  return { entries, eocd };
}

function declaredLimitError(entry: ZipEntry, total: number): void {
  if (entry.uncompressedSize > ZIP_LIMITS.maxEntryBytes) {
    bomb(
      `${entry.name} declares ${entry.uncompressedSize} bytes (limit ${ZIP_LIMITS.maxEntryBytes})`,
    );
  }
  if (entry.compressedSize === 0 && entry.uncompressedSize > 0) {
    bomb(`${entry.name} declares data from zero compressed bytes`);
  }
  if (
    entry.compressedSize > 0 &&
    entry.uncompressedSize > ZIP_LIMITS.ratioFloorBytes &&
    entry.uncompressedSize / entry.compressedSize > ZIP_LIMITS.maxRatio
  ) {
    bomb(`${entry.name} declares a ${ZIP_LIMITS.maxRatio}x expansion`);
  }
  if (total > ZIP_LIMITS.maxTotalBytes) {
    bomb(`archive declares more than ${ZIP_LIMITS.maxTotalBytes} expanded bytes`);
  }
}

const CONTAINER_NAME = 'meta-inf/container.xml';

/** Archive-relative, lowercase, no leading slash; matches URL resolution. */
function normalizeArchivePath(name: string): string {
  return name.replace(/^\.?\//, '').replace(/\\/g, '/').toLowerCase();
}

function decodeArchivePath(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** Match a container/manifest path to an entry, tolerating %-encoding. */
function sameArchivePath(a: string, b: string): boolean {
  const left = normalizeArchivePath(a);
  const right = normalizeArchivePath(b);
  return left === right || decodeArchivePath(left) === decodeArchivePath(right);
}

/**
 * A start tag found by the quote-aware scanner below. Attribute names are
 * lowercased local names (`epub:type` → `type`), values are entity-decoded.
 */
interface XmlStartTag {
  name: string;
  attributes: Map<string, string>;
}

/** `epub:type` and `type` name the same attribute for our purposes. */
function xmlLocalName(name: string): string {
  const colon = name.lastIndexOf(':');
  return (colon === -1 ? name : name.slice(colon + 1)).toLowerCase();
}

/** Decode the five predefined XML entities plus numeric character refs. */
function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (match, body: string) => {
    if (body.startsWith('#')) {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    switch (body) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        return match;
    }
  });
}

/**
 * Walk a DOCTYPE/internal-subset declaration to its closing `>`.
 *
 * `>` may appear inside the internal subset (`<!ENTITY … ">">`) and inside a
 * quoted literal, so this uses the same quote/bracket tracking as the scanner.
 */
function skipXmlDeclaration(xml: string, open: number): number {
  let quote = '';
  let brackets = 0;
  for (let index = open + 2; index < xml.length; index += 1) {
    const char = xml[index];
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '[') brackets += 1;
    else if (char === ']') brackets = Math.max(0, brackets - 1);
    else if (char === '>' && brackets === 0) return index + 1;
  }
  return xml.length;
}

/** Find the `>` that ends a tag/PI, skipping quoted attribute values. */
function findXmlTagEnd(xml: string, from: number): number {
  let quote = '';
  for (let index = from; index < xml.length; index += 1) {
    const char = xml[index];
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '>') return index;
  }
  return -1;
}

/**
 * Yield every XML start tag, in document order, without trusting `>` to end a
 * tag. A regex such as `<item\b[^>]*>` stops at `data-x=">"` and silently
 * hides `properties="nav"` / `full-path="…"` later in the same tag — exactly
 * the bypass that let a 100,000-row nav reach epub.js.
 *
 * Comments, CDATA, processing instructions and DOCTYPE declarations are
 * skipped so their contents cannot be mistaken for elements.
 */
function* scanXmlStartTags(xml: string): Generator<XmlStartTag> {
  let at = 0;
  while (at < xml.length) {
    const open = xml.indexOf('<', at);
    if (open === -1) return;

    if (xml.startsWith('<!--', open)) {
      const end = xml.indexOf('-->', open + 4);
      at = end === -1 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', open)) {
      const end = xml.indexOf(']]>', open + 9);
      at = end === -1 ? xml.length : end + 3;
      continue;
    }
    if (xml[open + 1] === '!') {
      at = skipXmlDeclaration(xml, open);
      continue;
    }
    if (xml[open + 1] === '?' || xml[open + 1] === '/') {
      const end = findXmlTagEnd(xml, open + 2);
      at = end === -1 ? xml.length : end + 1;
      continue;
    }
    if (open + 1 >= xml.length || /[\s>]/.test(xml[open + 1])) {
      at = open + 1;
      continue;
    }

    let cursor = open + 1;
    while (cursor < xml.length && !/[\s/>]/.test(xml[cursor])) cursor += 1;
    const rawName = xml.slice(open + 1, cursor);
    const attributes = new Map<string, string>();

    while (cursor < xml.length) {
      while (cursor < xml.length && /\s/.test(xml[cursor])) cursor += 1;
      if (cursor >= xml.length) break;
      const char = xml[cursor];
      if (char === '/') {
        cursor += 1;
        continue;
      }
      if (char === '>') {
        cursor += 1;
        break;
      }

      const nameStart = cursor;
      while (cursor < xml.length && !/[\s=/>]/.test(xml[cursor])) cursor += 1;
      if (cursor === nameStart) {
        cursor += 1;
        continue;
      }
      const attributeName = xmlLocalName(xml.slice(nameStart, cursor));

      while (cursor < xml.length && /\s/.test(xml[cursor])) cursor += 1;
      let value = '';
      if (xml[cursor] === '=') {
        cursor += 1;
        while (cursor < xml.length && /\s/.test(xml[cursor])) cursor += 1;
        const quote = xml[cursor];
        if (quote === '"' || quote === "'") {
          cursor += 1;
          const close = xml.indexOf(quote, cursor);
          if (close === -1) {
            // Unterminated attribute: stop rather than invent a value.
            cursor = xml.length;
            break;
          }
          value = xml.slice(cursor, close);
          cursor = close + 1;
        } else {
          const valueStart = cursor;
          while (cursor < xml.length && !/[\s>]/.test(xml[cursor])) cursor += 1;
          value = xml.slice(valueStart, cursor);
        }
      }
      if (!attributes.has(attributeName)) {
        attributes.set(attributeName, decodeXmlEntities(value));
      }
    }

    yield { name: xmlLocalName(rawName), attributes };
    at = cursor;
  }
}

/** The OPF path named by META-INF/container.xml, or '' when unreadable. */
function containerRootfile(container: Uint8Array | undefined): string {
  if (!container) return '';
  const text = decodeXmlText(container);
  for (const tag of scanXmlStartTags(text)) {
    if (tag.name !== 'rootfile') continue;
    const path = tag.attributes.get('full-path')?.trim();
    if (path) return normalizeArchivePath(path);
  }
  return '';
}

/**
 * A package file is identified by role, not by extension: the container names
 * the OPF, and an EPUB 3 nav is declared by `properties="nav"` in the manifest.
 * Extension checks remain as a fallback for decoys and malformed packages.
 */
function isPackageFile(name: string, rootfilePath: string): 'container' | 'opf' | 'nav' | null {
  const lower = normalizeArchivePath(name);
  if (lower === CONTAINER_NAME) return 'container';
  if (rootfilePath && sameArchivePath(name, rootfilePath)) return 'opf';
  if (lower.endsWith('.opf')) return 'opf';
  if (lower.endsWith('.ncx')) return 'nav';
  if (/(^|\/)(nav|toc)\.x?html?$/.test(lower)) return 'nav';
  return null;
}

/** Resolve a manifest href against the OPF directory, archive-relative. */
function resolveArchiveHref(baseDir: string, href: string): string {
  let path = href;
  try {
    path = decodeURIComponent(path);
  } catch {
    return '';
  }
  path = path.split('#')[0].split('?')[0];
  const parts = (path.startsWith('/') ? '' : baseDir).split('/').filter(Boolean);
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join('/').toLowerCase();
}

/**
 * Find the EPUB 3 nav document through the manifest, whatever it is called.
 *
 * Filename heuristics (`nav.xhtml`, `toc.xhtml`) miss a declared nav called
 * `contents.xhtml`, so a 100,000-row TOC would reach epub.js unchecked. The
 * OPF has already been copied out; parse it and inflate each nav entry.
 */
async function captureManifestNavs(
  source: Uint8Array,
  entries: ZipEntry[],
  pkg: PackageSnapshot,
  signal: AbortSignal | undefined,
): Promise<void> {
  const captured = new Set(
    [...pkg.navs, ...pkg.opfs].map((file) => decodeArchivePath(normalizeArchivePath(file.name))),
  );

  for (const opf of pkg.opfs) {
    const text = decodeXmlText(opf.bytes);
    const slash = opf.name.lastIndexOf('/');
    const baseDir = slash === -1 ? '' : opf.name.slice(0, slash);

    for (const tag of scanXmlStartTags(text)) {
      if (tag.name !== 'item') continue;
      const properties = tag.attributes.get('properties') ?? '';
      if (!properties.split(/\s+/).some((property) => property.toLowerCase() === 'nav')) continue;
      const href = tag.attributes.get('href')?.trim();
      if (!href) continue;

      const resolved = resolveArchiveHref(baseDir, href);
      if (!resolved || captured.has(resolved)) continue;
      const entry = entries.find((candidate) => sameArchivePath(candidate.name, resolved));
      if (!entry) continue;
      captured.add(resolved);

      if (entry.uncompressedSize > ZIP_LIMITS.maxPackageFileBytes) {
        pkg.tooLarge = true;
        continue;
      }
      const { bytes, copy } = await inflateEntry(source, entry, true, signal);
      if (bytes !== entry.uncompressedSize) {
        invalid(`${entry.name} expands to ${bytes} bytes but declares ${entry.uncompressedSize}`);
      }
      if (!copy || copy.byteLength === 0) {
        pkg.tooLarge = true;
        continue;
      }
      pkg.navs.push({ name: entry.name, bytes: copy });
    }
  }
}

/** Inflate one entry, counting actual bytes. Aborts mid-stream at the cap. */
async function inflateEntry(
  source: Uint8Array,
  entry: ZipEntry,
  wantCopy: boolean,
  signal: AbortSignal | undefined,
): Promise<{ bytes: number; copy: Uint8Array | null }> {
  throwIfAborted(signal);
  if (entry.method === 0) {
    const bytes = entry.dataEnd - entry.dataStart;
    if (bytes > ZIP_LIMITS.maxEntryBytes) {
      bomb(`${entry.name} expands to ${bytes} bytes`);
    }
    const copy = wantCopy && bytes <= ZIP_LIMITS.maxPackageFileBytes
      ? source.slice(entry.dataStart, entry.dataEnd)
      : null;
    return { bytes, copy };
  }

  const compressed = source.slice(entry.dataStart, entry.dataEnd);
  let stream: ReadableStream<Uint8Array>;
  try {
    // A Blob of the compressed slice is the simplest way to feed a stream into
    // DecompressionStream without a second copy of the whole archive. At most
    // one entry's compressed bytes exist twice, briefly.
    stream = new Blob([compressed])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
  } catch {
    return invalid(`${entry.name} is not a valid deflate stream`);
  }

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let captured = 0;
  let bytes = 0;
  try {
    for (;;) {
      throwIfAborted(signal);
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > ZIP_LIMITS.maxEntryBytes) {
        await reader.cancel().catch(() => undefined);
        bomb(`${entry.name} expands past ${ZIP_LIMITS.maxEntryBytes} bytes`);
      }
      if (wantCopy && captured <= ZIP_LIMITS.maxPackageFileBytes) {
        const room = ZIP_LIMITS.maxPackageFileBytes + 1 - captured;
        const slice = value.byteLength > room ? value.subarray(0, room) : value;
        chunks.push(slice.slice());
        captured += slice.byteLength;
      }
    }
  } catch (error) {
    if (error instanceof ZipGuardError) throw error;
    return invalid(`${entry.name} could not be inflated`);
  } finally {
    reader.releaseLock();
  }

  if (wantCopy && captured > ZIP_LIMITS.maxPackageFileBytes) {
    // Signal the cap without allocating the rest. The caller rejects.
    return { bytes, copy: new Uint8Array(0) };
  }

  let copy: Uint8Array | null = null;
  if (wantCopy) {
    copy = new Uint8Array(captured);
    let at = 0;
    for (const chunk of chunks) {
      copy.set(chunk, at);
      at += chunk.byteLength;
    }
  }
  return { bytes, copy };
}

const FNV_PRIME = 0x01000193;
const FNV_BASIS_A = 0x811c9dc5;
const FNV_BASIS_B = 0x9e3779b9;

export function fallbackDigest(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let a = FNV_BASIS_A;
  let b = FNV_BASIS_B;
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];
    a = Math.imul(a ^ byte, FNV_PRIME) >>> 0;
    b = Math.imul(b ^ byte, FNV_PRIME) >>> 0;
  }
  const length = (bytes.byteLength >>> 0).toString(16).padStart(8, '0');
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}${length}`;
}

export async function digestBuffer(buffer: ArrayBuffer): Promise<FileDigest> {
  const fallback = fallbackDigest(buffer);
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    try {
      const digest = await subtle.digest('SHA-256', buffer);
      const sha = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      return { hash: `s:${sha}|f:${fallback}`, fallback, sha };
    } catch {
      // Exposed but refused (permissions policy, detached buffer): the
      // fallback is still a valid identity.
    }
  }
  return { hash: `f:${fallback}`, fallback, sha: null };
}

/**
 * Full guard: directory walk, declared caps, actual inflation caps, digest.
 * Runs inside the worker in production and inline in tests / environments
 * where `Worker` is unavailable. Both paths are the same code.
 */
export async function guardZipBuffer(
  buffer: ArrayBuffer,
  options: ZipGuardOptions = {},
): Promise<ZipGuardResult> {
  if (buffer.byteLength > ZIP_LIMITS.maxFileBytes) {
    bomb(`archive is ${buffer.byteLength} bytes (limit ${ZIP_LIMITS.maxFileBytes})`);
  }
  const { entries } = inspectZipDirectory(buffer);
  const source = new Uint8Array(buffer);
  const pkg: PackageSnapshot = { opfs: [], navs: [], tooLarge: false };

  let declaredBytes = 0;
  for (const entry of entries) {
    declaredBytes += entry.uncompressedSize;
    declaredLimitError(entry, declaredBytes);
  }

  let actualBytes = 0;

  // Read the container first so the OPF is captured by the path the package
  // itself names, not by an extension an attacker can rename.
  const containerEntry = entries.find(
    (entry) => normalizeArchivePath(entry.name) === CONTAINER_NAME,
  );
  if (containerEntry) {
    if (containerEntry.uncompressedSize > ZIP_LIMITS.maxContainerBytes) {
      pkg.tooLarge = true;
    } else {
      const { bytes, copy } = await inflateEntry(
        source,
        containerEntry,
        true,
        options.signal,
      );
      actualBytes += bytes;
      if (bytes !== containerEntry.uncompressedSize) {
        invalid(
          `${containerEntry.name} expands to ${bytes} bytes but declares ${containerEntry.uncompressedSize}`,
        );
      }
      if (copy) pkg.container = copy;
      else pkg.tooLarge = true;
    }
  }
  const rootfilePath = containerRootfile(pkg.container);

  for (const entry of entries) {
    throwIfAborted(options.signal);
    if (entry === containerEntry) continue; // already counted and copied

    const kind = isPackageFile(entry.name, rootfilePath);
    const wantCopy =
      kind === 'opf' ? pkg.opfs.length < 4 : kind === 'nav' ? pkg.navs.length < 4 : false;

    const { bytes, copy } = await inflateEntry(source, entry, wantCopy, options.signal);
    actualBytes += bytes;
    if (actualBytes > ZIP_LIMITS.maxTotalBytes) {
      bomb(`archive expands past ${ZIP_LIMITS.maxTotalBytes} bytes`);
    }
    // A central directory that under- or over-states the real size is a lie
    // even when the lie is under the per-entry cap.
    if (bytes !== entry.uncompressedSize) {
      invalid(`${entry.name} expands to ${bytes} bytes but declares ${entry.uncompressedSize}`);
    }

    if (copy && kind === 'opf') {
      if (copy.byteLength === 0 && entry.uncompressedSize > ZIP_LIMITS.maxPackageFileBytes) {
        pkg.tooLarge = true;
      } else {
        pkg.opfs.push({ name: entry.name, bytes: copy });
      }
    } else if (copy && kind === 'nav') {
      if (copy.byteLength === 0 && entry.uncompressedSize > ZIP_LIMITS.maxPackageFileBytes) {
        pkg.tooLarge = true;
      } else {
        pkg.navs.push({ name: entry.name, bytes: copy });
      }
    }

    options.onProgress?.(actualBytes / Math.max(1, declaredBytes));
  }

  // The manifest is the authority for a renamed EPUB 3 nav. This second pass
  // only inflates the entries the manifest points at, and each is checked
  // against the same package-file cap.
  await captureManifestNavs(source, entries, pkg, options.signal);

  const digest = await digestBuffer(buffer);
  return {
    entries: entries.length,
    declaredBytes,
    actualBytes,
    digest,
    package: pkg,
  };
}

/* ------------------------------------------------------------------ */
/* Worker transport                                                    */
/* ------------------------------------------------------------------ */

interface ScanRequest {
  type: 'scan';
  buffer: ArrayBuffer;
}

interface HashRequest {
  type: 'hash';
  buffer: ArrayBuffer;
}

type WorkerRequest = ScanRequest | HashRequest;

interface WorkerReply {
  ok: boolean;
  buffer?: ArrayBuffer;
  result?: ZipGuardResult;
  digest?: FileDigest;
  code?: ZipGuardCode;
  detail?: string;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerReply, transfer?: Transferable[]) => void;
}

function packageTransfer(pkg: PackageSnapshot): Transferable[] {
  const transfer: Transferable[] = [];
  if (pkg.container) transfer.push(pkg.container.buffer as ArrayBuffer);
  for (const file of [...pkg.opfs, ...pkg.navs]) {
    transfer.push(file.bytes.buffer as ArrayBuffer);
  }
  return transfer;
}

// `window` is undefined in a worker; importing this module on the main thread
// (for the inline fallback and for tests) must not register a handler there.
if (typeof window === 'undefined') {
  const scope = globalThis as unknown as WorkerScope;
  if (typeof scope.postMessage === 'function') {
    scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
      const request = event.data;
      if (!request || !request.buffer) return;
      const buffer = request.buffer;

      if (request.type === 'hash') {
        void digestBuffer(buffer).then(
          (digest) => scope.postMessage({ ok: true, buffer, digest }, [buffer]),
          () =>
            scope.postMessage(
              { ok: false, buffer, code: 'invalid-zip', detail: 'hash failed' },
              [buffer],
            ),
        );
        return;
      }

      void guardZipBuffer(buffer).then(
        (result) => {
          scope.postMessage(
            { ok: true, buffer, result },
            [buffer, ...packageTransfer(result.package)],
          );
        },
        (error: unknown) => {
          const code: ZipGuardCode =
            error instanceof ZipGuardError ? error.code : 'invalid-zip';
          const detail = error instanceof Error ? error.message : 'zip guard failed';
          scope.postMessage({ ok: false, buffer, code, detail }, [buffer]);
        },
      );
    };
  }
}
