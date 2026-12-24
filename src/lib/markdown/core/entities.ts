/**
 * XML-safe text handling.
 *
 * Markdown may contain HTML named entities (`&nbsp;`, `&mdash;`, …). XML
 * defines only `amp`, `lt`, `gt`, `quot` and `apos` without a DTD, so the
 * converter rewrites known named entities to numeric references and escapes
 * unknown ones. That keeps every generated XHTML document well-formed without
 * weakening the XML gate.
 */

/** Characters XML 1.0 allows: tab, LF, CR, #x20–#xD7FF, #xE000–#xFFFD, planes 1–16. */
function isXmlChar(codePoint: number): boolean {
  return (
    codePoint === 0x09 ||
    codePoint === 0x0a ||
    codePoint === 0x0d ||
    (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
    (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
    (codePoint >= 0x10000 && codePoint <= 0x10ffff)
  );
}

/**
 * Replace code points XML cannot represent (NUL, C0 controls other than
 * whitespace, unpaired surrogates, U+FFFE/U+FFFF) with U+FFFD.
 *
 * The regex fast path avoids a per-code-point walk for ordinary prose; emoji
 * use surrogate pairs and take the slow path, which preserves the pair.
 */
export function sanitizeXmlChars(value: string): string {
  if (!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/.test(value)) {
    return value;
  }
  let output = '';
  for (const char of value) {
    const codePoint = char.codePointAt(0);
    output += codePoint !== undefined && isXmlChar(codePoint) ? char : '\ufffd';
  }
  return output;
}

const XML_PREDEFINED_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);

/**
 * Common HTML named entities. This is deliberately a curated table rather than
 * the full HTML5 set: the converter only needs readable prose and typography,
 * and an unknown entity still degrades safely to literal text.
 */
const NAMED_ENTITIES: Readonly<Record<string, number>> = {
  // Latin-1 punctuation and symbols.
  nbsp: 160,
  iexcl: 161,
  cent: 162,
  pound: 163,
  curren: 164,
  yen: 165,
  brvbar: 166,
  sect: 167,
  uml: 168,
  copy: 169,
  ordf: 170,
  laquo: 171,
  not: 172,
  shy: 173,
  reg: 174,
  macr: 175,
  deg: 176,
  plusmn: 177,
  sup2: 178,
  sup3: 179,
  acute: 180,
  micro: 181,
  para: 182,
  middot: 183,
  cedil: 184,
  sup1: 185,
  ordm: 186,
  raquo: 187,
  frac14: 188,
  frac12: 189,
  frac34: 190,
  iquest: 191,
  times: 215,
  divide: 247,
  // Latin-1 letters.
  Agrave: 192,
  Aacute: 193,
  Acirc: 194,
  Atilde: 195,
  Auml: 196,
  Aring: 197,
  AElig: 198,
  Ccedil: 199,
  Egrave: 200,
  Eacute: 201,
  Ecirc: 202,
  Euml: 203,
  Igrave: 204,
  Iacute: 205,
  Icirc: 206,
  Iuml: 207,
  ETH: 208,
  Ntilde: 209,
  Ograve: 210,
  Oacute: 211,
  Ocirc: 212,
  Otilde: 213,
  Ouml: 214,
  Oslash: 216,
  Ugrave: 217,
  Uacute: 218,
  Ucirc: 219,
  Uuml: 220,
  Yacute: 221,
  THORN: 222,
  szlig: 223,
  agrave: 224,
  aacute: 225,
  acirc: 226,
  atilde: 227,
  auml: 228,
  aring: 229,
  aelig: 230,
  ccedil: 231,
  egrave: 232,
  eacute: 233,
  ecirc: 234,
  euml: 235,
  igrave: 236,
  iacute: 237,
  icirc: 238,
  iuml: 239,
  eth: 240,
  ntilde: 241,
  ograve: 242,
  oacute: 243,
  ocirc: 244,
  otilde: 245,
  ouml: 246,
  oslash: 248,
  ugrave: 249,
  uacute: 250,
  ucirc: 251,
  uuml: 252,
  yacute: 253,
  thorn: 254,
  yuml: 255,
  // Latin Extended and modifiers.
  OElig: 338,
  oelig: 339,
  Scaron: 352,
  scaron: 353,
  Yuml: 376,
  fnof: 402,
  circ: 710,
  tilde: 732,
  // Greek.
  Alpha: 913,
  Beta: 914,
  Gamma: 915,
  Delta: 916,
  Epsilon: 917,
  Zeta: 918,
  Eta: 919,
  Theta: 920,
  Iota: 921,
  Kappa: 922,
  Lambda: 923,
  Mu: 924,
  Nu: 925,
  Xi: 926,
  Omicron: 927,
  Pi: 928,
  Rho: 929,
  Sigma: 931,
  Tau: 932,
  Upsilon: 933,
  Phi: 934,
  Chi: 935,
  Psi: 936,
  Omega: 937,
  alpha: 945,
  beta: 946,
  gamma: 947,
  delta: 948,
  epsilon: 949,
  zeta: 950,
  eta: 951,
  theta: 952,
  iota: 953,
  kappa: 954,
  lambda: 955,
  mu: 956,
  nu: 957,
  xi: 958,
  omicron: 959,
  pi: 960,
  rho: 961,
  sigmaf: 962,
  sigma: 963,
  tau: 964,
  upsilon: 965,
  phi: 966,
  chi: 967,
  psi: 968,
  omega: 969,
  thetasym: 977,
  upsih: 978,
  piv: 982,
  // Spaces, dashes, quotes and typography.
  ensp: 8194,
  emsp: 8195,
  thinsp: 8201,
  zwnj: 8204,
  zwj: 8205,
  lrm: 8206,
  rlm: 8207,
  ndash: 8211,
  mdash: 8212,
  lsquo: 8216,
  rsquo: 8217,
  sbquo: 8218,
  ldquo: 8220,
  rdquo: 8221,
  bdquo: 8222,
  dagger: 8224,
  Dagger: 8225,
  bull: 8226,
  hellip: 8230,
  permil: 8240,
  prime: 8242,
  Prime: 8243,
  lsaquo: 8249,
  rsaquo: 8250,
  oline: 8254,
  frasl: 8260,
  euro: 8364,
  trade: 8482,
  // Arrows.
  larr: 8592,
  uarr: 8593,
  rarr: 8594,
  darr: 8595,
  harr: 8596,
  crarr: 8629,
  lArr: 8656,
  uArr: 8657,
  rArr: 8658,
  dArr: 8659,
  hArr: 8660,
  // Mathematics and shapes.
  forall: 8704,
  part: 8706,
  exist: 8707,
  empty: 8709,
  nabla: 8711,
  isin: 8712,
  notin: 8713,
  ni: 8715,
  prod: 8719,
  sum: 8721,
  minus: 8722,
  lowast: 8727,
  radic: 8730,
  prop: 8733,
  infin: 8734,
  ang: 8736,
  and: 8743,
  or: 8744,
  cap: 8745,
  cup: 8746,
  int: 8747,
  there4: 8756,
  sim: 8764,
  cong: 8773,
  asymp: 8776,
  ne: 8800,
  equiv: 8801,
  le: 8804,
  ge: 8805,
  sub: 8834,
  sup: 8835,
  nsub: 8836,
  sube: 8838,
  supe: 8839,
  oplus: 8853,
  otimes: 8855,
  perp: 8869,
  sdot: 8901,
  lceil: 8968,
  rceil: 8969,
  lfloor: 8970,
  rfloor: 8971,
  lang: 9001,
  rang: 9002,
  loz: 9674,
  star: 9734,
  starf: 9733,
  spades: 9824,
  clubs: 9827,
  hearts: 9829,
  diams: 9830,
};

function decodeNumeric(body: string): string | null {
  const hex = body[1] === 'x' || body[1] === 'X';
  const codePoint = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
  return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : null;
}

/**
 * Rewrite named entities to numeric XML references.
 *
 * Known names become `&#NNN;`; the five XML built-ins are left alone; an
 * unknown name is escaped as `&amp;name;` so it renders literally instead of
 * making the document ill-formed. Any remaining bare `&` is escaped too.
 */
export function normalizeEntities(value: string): string {
  const withKnown = value.replace(
    /&(#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g,
    (match, body: string) => {
      if (body.startsWith('#')) {
        const decoded = decodeNumeric(body);
        if (decoded === null) return '&#65533;';
        const codePoint = decoded.codePointAt(0) ?? 0xfffd;
        return isXmlChar(codePoint) ? `&#${codePoint};` : '&#65533;';
      }
      if (XML_PREDEFINED_ENTITIES.has(body)) return `&${body};`;
      const codePoint = NAMED_ENTITIES[body];
      return codePoint === undefined ? `&amp;${body};` : `&#${codePoint};`;
    },
  );

  return withKnown.replace(
    /&(?!(?:#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);)/g,
    '&amp;',
  );
}

/**
 * Decode XML/HTML entities to plain text for metadata (titles, chapter
 * labels). Unknown named entities are preserved literally.
 */
export function decodeEntities(value: string): string {
  return value.replace(
    /&(#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g,
    (match, body: string) => {
      if (body.startsWith('#')) return decodeNumeric(body) ?? '\ufffd';
      if (XML_PREDEFINED_ENTITIES.has(body)) {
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
      }
      const codePoint = NAMED_ENTITIES[body];
      return codePoint === undefined ? match : String.fromCodePoint(codePoint);
    },
  );
}
