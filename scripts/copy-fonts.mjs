#!/usr/bin/env node
/**
 * Copy the self-hosted reading fonts out of node_modules and generate the
 * iframe-safe stylesheet at public/reader-fonts.css.
 *
 * Why a script instead of a hand-written @font-face list:
 *  - Fontsource file names and weight ranges change between releases, and the
 *    families do not share one range (Lora is 400–700, Merriweather 300–900,
 *    Inter 100–900). Generating from the package's own CSS keeps this honest:
 *    forcing 200–900 everywhere would advertise weights the file cannot draw.
 *  - The epub.js iframe cannot resolve Vite's CSS asset URLs. Every `src:` is
 *    therefore an absolute `/fonts/<file>` URL, served from public/.
 *
 * Run after `npm install` (or whenever a font package changes):
 *   node scripts/copy-fonts.mjs
 *
 * Idempotent: unchanged files are reported as such and not rewritten. The
 * script exits non-zero if a family is missing, but still writes the CSS for
 * the families that are available — a listed font that cannot be copied must
 * be a loud failure, never a silent fallback to Georgia.
 */
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const NODE_MODULES = path.join(APP_ROOT, 'node_modules');
const FONT_DIR = path.join(APP_ROOT, 'public', 'fonts');
const CSS_PATH = path.join(APP_ROOT, 'public', 'reader-fonts.css');
const require = createRequire(path.join(APP_ROOT, 'package.json'));

/**
 * The five families, in the order they appear in FONTS (default first).
 * `family` must match `FontDef.family` in src/lib/contracts/index.ts — that is
 * the name Phase 3 injects into the rendition.
 */
const FAMILIES = [
  {
    id: 'literata',
    family: 'Literata',
    variable: '@fontsource-variable/literata',
    static: '@fontsource/literata',
  },
  {
    id: 'source-serif-4',
    family: 'Source Serif 4',
    variable: '@fontsource-variable/source-serif-4',
    static: '@fontsource/source-serif-4',
  },
  {
    id: 'lora',
    family: 'Lora',
    variable: '@fontsource-variable/lora',
    static: '@fontsource/lora',
  },
  {
    id: 'merriweather',
    family: 'Merriweather',
    variable: '@fontsource-variable/merriweather',
    static: '@fontsource/merriweather',
  },
  {
    id: 'inter',
    family: 'Inter',
    variable: '@fontsource-variable/inter',
    static: '@fontsource/inter',
  },
];

const SUBSETS = ['latin', 'latin-ext'];
const STYLES = ['normal', 'italic'];

function packageDir(name) {
  try {
    return path.dirname(require.resolve(`${name}/package.json`));
  } catch {
    // Some packages do not export ./package.json; npm still puts it at the
    // top level of node_modules in this single-package app.
    const direct = path.join(NODE_MODULES, ...name.split('/'));
    return existsSync(direct) ? direct : null;
  }
}

function parseFaces(css) {
  const faces = [];
  const blockRe = /@font-face\s*\{([^}]*)\}/g;
  for (const match of css.matchAll(blockRe)) {
    const body = match[1];
    const url = /url\(\s*['"]?([^'")]+)['"]?\s*\)/.exec(body)?.[1];
    const style = /font-style:\s*([^;]+);/.exec(body)?.[1]?.trim();
    const weight = /font-weight:\s*([^;]+);/.exec(body)?.[1]?.trim();
    const unicodeRange = /unicode-range:\s*([^;]+);/.exec(body)?.[1]?.trim();
    if (!url || !style || !weight || !unicodeRange) continue;
    const file = path.basename(url);
    // Check the longer subset first: `-latin-ext-` also contains `-latin-`.
    const subset = file.includes('-latin-ext-')
      ? 'latin-ext'
      : file.includes('-latin-')
        ? 'latin'
        : undefined;
    if (!subset) continue;
    faces.push({ file, style, weight, unicodeRange, subset });
  }
  return faces;
}

async function readCss(dir, fileName) {
  const file = path.join(dir, fileName);
  if (!existsSync(file)) return null;
  return readFile(file, 'utf8');
}

async function collectFamily(spec) {
  const variableDir = packageDir(spec.variable);
  const staticDir = packageDir(spec.static);

  if (variableDir) {
    const pkg = JSON.parse(await readFile(path.join(variableDir, 'package.json'), 'utf8'));
    const files = ['wght.css', 'wght-italic.css'];
    const faces = [];
    for (const file of files) {
      const css = await readCss(variableDir, file);
      if (css) faces.push(...parseFaces(css).map((face) => ({ ...face, variable: true })));
    }
    return {
      ...spec,
      packageName: pkg.name,
      packageVersion: pkg.version,
      dir: variableDir,
      variable: true,
      faces,
    };
  }

  if (staticDir) {
    const pkg = JSON.parse(await readFile(path.join(staticDir, 'package.json'), 'utf8'));
    const files = ['400.css', '700.css'];
    const faces = [];
    for (const file of files) {
      const css = await readCss(staticDir, file);
      if (css) faces.push(...parseFaces(css).map((face) => ({ ...face, variable: false })));
    }
    return {
      ...spec,
      packageName: pkg.name,
      packageVersion: pkg.version,
      dir: staticDir,
      variable: false,
      faces,
    };
  }

  return { ...spec, packageName: null, packageVersion: null, dir: null, variable: false, faces: [] };
}

function sortFaces(faces) {
  return [...faces].sort((a, b) => {
    const subset = SUBSETS.indexOf(a.subset) - SUBSETS.indexOf(b.subset);
    if (subset !== 0) return subset;
    return STYLES.indexOf(a.style) - STYLES.indexOf(b.style);
  });
}

function fontFaceCss(family, face) {
  const format = face.variable ? 'woff2-variations' : 'woff2';
  return [
    `/* ${family} · ${face.subset} · ${face.style} · ${face.weight} */`,
    '@font-face {',
    `  font-family: '${family}';`,
    `  font-style: ${face.style};`,
    '  font-display: swap;',
    `  font-weight: ${face.weight};`,
    `  src: url('/fonts/${face.file}') format('${format}');`,
    `  unicode-range: ${face.unicodeRange};`,
    '}',
    '',
  ].join('\n');
}

async function copyFonts(families) {
  await mkdir(FONT_DIR, { recursive: true });
  const existing = new Set(await readdir(FONT_DIR));
  const copied = [];
  const unchanged = [];
  const missing = [];

  for (const family of families) {
    if (!family.dir) {
      missing.push(`${family.family}: no @fontsource package installed`);
      continue;
    }
    if (family.faces.length === 0) {
      missing.push(`${family.family}: ${family.packageName} has no latin wght faces`);
      continue;
    }

    for (const face of family.faces) {
      const source = path.join(family.dir, 'files', face.file);
      if (!existsSync(source)) {
        missing.push(`${family.family}: ${family.packageName} is missing files/${face.file}`);
        continue;
      }
      const destination = path.join(FONT_DIR, face.file);
      const sourceBytes = await readFile(source);
      if (existing.has(face.file)) {
        const current = await readFile(destination);
        if (current.equals(sourceBytes)) {
          unchanged.push(face.file);
          continue;
        }
      }
      await writeFile(destination, sourceBytes);
      copied.push(`${face.file} (${(sourceBytes.length / 1024).toFixed(1)} kB)`);
    }
  }

  return { copied, unchanged, missing };
}

function buildCss(families) {
  const header = [
    '/* ==========================================================================',
    '   fenixReader — self-hosted reading fonts',
    '   --------------------------------------------------------------------------',
    '   GENERATED FILE. Do not edit by hand.',
    '   Source: scripts/copy-fonts.mjs  ·  Regenerate: node scripts/copy-fonts.mjs',
    '',
    '   One @font-face per family + subset + style + weight range, with absolute',
    '   URLs. The epub.js iframe resolves these against the app origin, not the',
    '   book\'s internal path, so relative URLs would 404 inside the rendition.',
    '',
    '   Families, in FONTS order: Literata (default), Source Serif 4, Lora,',
    '   Merriweather, Inter.',
    '   ========================================================================== */',
    '',
  ].join('\n');

  const blocks = [];
  for (const family of families) {
    if (family.faces.length === 0) continue;
    blocks.push(`/* --------------------------------------------------------------------------\n   ${family.family} — ${family.packageName}@${family.packageVersion}\n   -------------------------------------------------------------------------- */\n`);
    for (const face of sortFaces(family.faces)) {
      blocks.push(fontFaceCss(family.family, face));
    }
  }

  return `${header}\n${blocks.join('\n')}`.replace(/\n{3,}/g, '\n\n');
}

function reportList(label, items) {
  if (items.length === 0) return;
  console.log(`\n${label} (${items.length}):`);
  for (const item of items) console.log(`  ${item}`);
}

async function main() {
  console.log(`fenixReader fonts — app root: ${APP_ROOT}`);

  const families = [];
  for (const spec of FAMILIES) {
    const family = await collectFamily(spec);
    families.push(family);
    const state = family.dir
      ? `${family.packageName}@${family.packageVersion} (${family.variable ? 'variable' : 'static'})`
      : 'NOT INSTALLED';
    console.log(`  ${family.family.padEnd(15)} ${state}`);
  }

  const { copied, unchanged, missing } = await copyFonts(families);
  reportList('Copied to public/fonts', copied);
  reportList('Already up to date', unchanged);
  reportList('MISSING', missing);

  const css = buildCss(families);
  const previous = existsSync(CSS_PATH) ? await readFile(CSS_PATH, 'utf8') : null;
  if (previous !== css) {
    await writeFile(CSS_PATH, css, 'utf8');
    console.log(`\nWrote ${path.relative(APP_ROOT, CSS_PATH)} (${(Buffer.byteLength(css) / 1024).toFixed(1)} kB)`);
  } else {
    console.log(`\nUnchanged ${path.relative(APP_ROOT, CSS_PATH)}`);
  }

  const covered = families.filter((family) => family.faces.length > 0).map((family) => family.family);
  console.log(`Families covered: ${covered.join(', ') || 'none'}`);
  console.log(`Files: ${(await readdir(FONT_DIR)).length} in public/fonts`);

  if (missing.length > 0) {
    console.error('\nFAILED: some listed fonts are not installable. Fix the package or remove the family from the CSS — do not ship a silent Georgia fallback.');
    process.exitCode = 1;
    return;
  }

  console.log('\nOK — reader-fonts.css and public/fonts are in sync.');
}

await main();
