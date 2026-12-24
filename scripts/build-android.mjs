#!/usr/bin/env node
/**
 * Build the fenixReader Android shell.
 *
 * Release (default):
 *   node scripts/build-android.mjs --release --version-code 1042
 *   - builds android/app/build/outputs/bundle/release/app-release.aab
 *   - builds android/app/build/outputs/apk/release/app-release[-unsigned].apk
 *   - refuses to run while public/.well-known/assetlinks.json still contains
 *     the placeholder fingerprint
 *
 * Debug (never uploaded):
 *   node scripts/build-android.mjs --debug
 *   - builds an installable debug APK
 *   - warns instead of failing on the asset-links placeholder because a debug
 *     signature is never registered in production asset links
 *
 * Versioning:
 *   versionName = <package.json version>+<versionCode>
 *   versionCode = --version-code / ANDROID_VERSION_CODE (CI passes the tag
 *                 suffix here), else GITHUB_RUN_NUMBER * 1000 +
 *                 GITHUB_RUN_ATTEMPT, else 1 for a local debug build. A local
 *                 release build must pass an explicit code; release codes are
 *                 never derived from 1.
 *
 * Signing:
 *   Release outputs are unsigned unless all four variables are present:
 *     FENIX_ANDROID_KEYSTORE, FENIX_ANDROID_KEYSTORE_PASSWORD,
 *     FENIX_ANDROID_KEY_ALIAS, FENIX_ANDROID_KEY_PASSWORD
 *   The script never prints a password and never writes one to disk. CI uses
 *   the unsigned path; a human signs the release (docs/android/build.md).
 *
 * This script only reads the web manifests and copies Gradle outputs. It does
 * not touch the web build and is not part of the Astro deploy.
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID_DIR = path.join(ROOT, 'android');
const TWA_MANIFEST_PATH = path.join(ANDROID_DIR, 'twa-manifest.json');
const ASSET_LINKS_PATH = path.join(ROOT, 'public', '.well-known', 'assetlinks.json');
const WEB_MANIFEST_PATH = path.join(ROOT, 'public', 'manifest.webmanifest');
const PACKAGE_JSON_PATH = path.join(ROOT, 'package.json');
const STRINGS_PATH = path.join(
  ANDROID_DIR,
  'app',
  'src',
  'main',
  'res',
  'values',
  'strings.xml',
);
const ARTIFACTS_DIR = path.join(ANDROID_DIR, 'artifacts');

const SHA256_FINGERPRINT = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;
const PLACEHOLDER = /REPLACE|PLACEHOLDER|CHANGEME|TODO/i;
const MAX_VERSION_CODE = 2_100_000_000;

function log(message) {
  console.log(`android build: ${message}`);
}

function warn(message) {
  console.warn(`android build: WARNING: ${message}`);
}

function fail(message) {
  console.error(`\nandroid build: FAILED: ${message}\n`);
  process.exit(1);
}

function readJson(file, label) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`cannot read ${label} at ${path.relative(ROOT, file)}: ${error.message}`);
  }
}

function usage() {
  console.log(`
Usage: node scripts/build-android.mjs [--debug | --release] [--version-code N]

  --debug         Build an installable debug APK. Asset-links placeholders only
                  warn; the debug certificate is not production-trusted.
  --release       Build an unsigned/signed release AAB and APK. The default.
  --version-code  Positive integer versionCode. Defaults to CI's run number or
                  1 for a local debug build. Required for a local release build.
  --help          Show this message.
`);
}

function parseArgs(argv) {
  const options = { mode: 'release', versionCode: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--debug' || arg === '--release') {
      options.mode = arg.slice(2);
    } else if (arg === '--version-code') {
      options.versionCode = argv[index + 1];
      index += 1;
      if (options.versionCode === undefined) fail('--version-code needs a value');
    } else if (arg.startsWith('--version-code=')) {
      options.versionCode = arg.slice('--version-code='.length);
    } else if (arg === '--help' || arg === '-h') {
      usage();
      process.exit(0);
    } else {
      fail(`unknown argument "${arg}" (use --help)`);
    }
  }
  return options;
}

function positiveInteger(raw, label) {
  if (!/^\d+$/.test(String(raw))) fail(`${label} must be a positive integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_VERSION_CODE) {
    fail(`${label} must be between 1 and ${MAX_VERSION_CODE}`);
  }
  return value;
}

function resolveVersionCode(options) {
  if (options.versionCode !== null) {
    return positiveInteger(options.versionCode, '--version-code');
  }
  if (process.env.ANDROID_VERSION_CODE) {
    return positiveInteger(process.env.ANDROID_VERSION_CODE, 'ANDROID_VERSION_CODE');
  }
  if (process.env.GITHUB_RUN_NUMBER) {
    const run = positiveInteger(process.env.GITHUB_RUN_NUMBER, 'GITHUB_RUN_NUMBER');
    const attempt = positiveInteger(process.env.GITHUB_RUN_ATTEMPT ?? '1', 'GITHUB_RUN_ATTEMPT');
    const code = run * 1000 + attempt;
    if (code > MAX_VERSION_CODE) fail(`CI versionCode ${code} exceeds the Play limit`);
    return code;
  }
  if (options.mode === 'release') {
    fail(
      'a local release build needs --version-code (or ANDROID_VERSION_CODE); ' +
        'Play versionCodes only increase and must never be reused. ' +
        'Use --debug for a local test build.',
    );
  }
  return 1;
}

function validateTagName(versionName) {
  if (process.env.GITHUB_EVENT_NAME !== 'push' || process.env.GITHUB_REF_TYPE !== 'tag') return;
  const tag = process.env.GITHUB_REF_NAME;
  if (!tag || !tag.startsWith('android-v')) return;
  const expected = `android-v${versionName.replace('+', '-')}`;
  if (tag !== expected) {
    fail(
      `tag ${tag} does not match package.json version and versionCode ` +
        `(expected ${expected})`,
    );
  }
}

function validateIdentity(twaManifest) {
  if (!twaManifest.packageId || !/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i.test(twaManifest.packageId)) {
    fail('android/twa-manifest.json has no valid packageId');
  }
  if (!twaManifest.host || /[/:]/.test(twaManifest.host)) {
    fail('android/twa-manifest.json host must be a bare hostname (no scheme, no slash)');
  }
  if (twaManifest.fullScopeUrl !== `https://${twaManifest.host}/`) {
    fail(
      `android/twa-manifest.json fullScopeUrl must be https://${twaManifest.host}/ ` +
        'when the TWA scope is /',
    );
  }
  for (const field of ['iconUrl', 'maskableIconUrl', 'webManifestUrl']) {
    const value = twaManifest[field];
    if (value && !String(value).startsWith(`https://${twaManifest.host}/`)) {
      fail(`android/twa-manifest.json ${field} must be on https://${twaManifest.host}`);
    }
  }
  if (twaManifest.startUrl !== '/library') {
    fail(`startUrl must be /library, found ${JSON.stringify(twaManifest.startUrl)}`);
  }

  const webManifest = readJson(WEB_MANIFEST_PATH, 'public/manifest.webmanifest');
  if (webManifest.start_url !== twaManifest.startUrl) {
    fail(
      `startUrl mismatch: android/twa-manifest.json has ${twaManifest.startUrl}, ` +
        `public/manifest.webmanifest has ${webManifest.start_url}`,
    );
  }
  if (webManifest.scope !== '/') {
    fail(`public/manifest.webmanifest scope must be "/", found ${webManifest.scope}`);
  }
  if (webManifest.display !== 'standalone' || twaManifest.display !== 'standalone') {
    fail('both manifests must use display "standalone"');
  }
  if (webManifest.orientation !== 'any' || twaManifest.orientation !== 'any') {
    fail('both manifests must use orientation "any"');
  }

  const strings = readFileSync(STRINGS_PATH, 'utf8');
  if (!strings.includes(`https://${twaManifest.host}`)) {
    fail(
      `res/values/strings.xml assetStatements does not mention https://${twaManifest.host}; ` +
        'update the host in both files when the production origin changes',
    );
  }

  const requiredAssets = [
    'app/src/main/res/mipmap-xxxhdpi/ic_launcher.png',
    'app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png',
    'app/src/main/res/drawable-xxxhdpi/splash.png',
    'app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
  ];
  for (const relative of requiredAssets) {
    if (!existsSync(path.join(ANDROID_DIR, relative))) {
      fail(`missing generated Android asset android/${relative}`);
    }
  }
}

function validateAssetLinks(twaManifest, mode) {
  if (!existsSync(ASSET_LINKS_PATH)) {
    if (mode === 'debug') {
      warn('public/.well-known/assetlinks.json is missing; debug builds still run in a Custom Tab');
      return 0;
    }
    fail('public/.well-known/assetlinks.json is missing');
  }

  const statements = readJson(ASSET_LINKS_PATH, 'public/.well-known/assetlinks.json');
  if (!Array.isArray(statements)) {
    fail('public/.well-known/assetlinks.json must be a JSON array of statements');
  }

  const statement = statements.find(
    (entry) =>
      entry &&
      entry.target?.namespace === 'android_app' &&
      entry.target?.package_name === twaManifest.packageId,
  );
  if (!statement) {
    fail(
      `public/.well-known/assetlinks.json has no android_app statement for ` +
        `${twaManifest.packageId}`,
    );
  }
  if (
    !Array.isArray(statement.relation) ||
    !statement.relation.includes('delegate_permission/common.handle_all_urls')
  ) {
    fail(
      'assetlinks.json statement must include the relation ' +
        '"delegate_permission/common.handle_all_urls"',
    );
  }

  const fingerprints = statement.target.sha256_cert_fingerprints;
  if (!Array.isArray(fingerprints) || fingerprints.length === 0) {
    fail('assetlinks.json has an empty sha256_cert_fingerprints list');
  }

  const placeholders = fingerprints.filter(
    (value) => typeof value !== 'string' || PLACEHOLDER.test(value) || !SHA256_FINGERPRINT.test(value),
  );
  if (placeholders.length > 0) {
    if (mode === 'debug') {
      warn(
        'assetlinks.json still has a placeholder/invalid fingerprint; ' +
          'a debug-signed APK cannot be a verified TWA, so it will fall back to a Custom Tab',
      );
    } else {
      fail(
        'assetlinks.json still contains the placeholder (or an invalid) SHA-256 fingerprint. ' +
          'Replace it with the Play App Signing certificate fingerprint before a release build; ' +
          'see docs/android/build.md.',
      );
    }
  }
  return fingerprints.length;
}

function validateSigningEnvironment() {
  const variables = [
    'FENIX_ANDROID_KEYSTORE',
    'FENIX_ANDROID_KEYSTORE_PASSWORD',
    'FENIX_ANDROID_KEY_ALIAS',
    'FENIX_ANDROID_KEY_PASSWORD',
  ];
  const present = variables.filter((name) => Boolean(process.env[name]));
  if (present.length === 0) return false;
  if (present.length !== variables.length) {
    const missing = variables.filter((name) => !process.env[name]);
    fail(`incomplete release signing environment; missing ${missing.join(', ')}`);
  }
  const keystore = process.env.FENIX_ANDROID_KEYSTORE;
  if (!path.isAbsolute(keystore)) {
    fail('FENIX_ANDROID_KEYSTORE must be an absolute path');
  }
  if (!existsSync(keystore)) {
    fail('FENIX_ANDROID_KEYSTORE does not exist at the given path');
  }
  return true;
}

function assertNoTrackedSecrets() {
  const result = spawnSync('git', ['-C', ROOT, 'ls-files'], {
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    warn('git is unavailable; skipped the tracked-keystore check');
    return;
  }
  const tracked = result.stdout.split('\n').filter(Boolean);
  const secrets = tracked.filter(
    (file) =>
      /\.(jks|keystore)$/i.test(file) || /(^|\/)keystore\.properties$/i.test(file),
  );
  if (secrets.length > 0) {
    fail(`tracked signing material found: ${secrets.join(', ')}; remove it and rotate the key`);
  }
}

function assertAndroidSdk() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  const localProperties = path.join(ANDROID_DIR, 'local.properties');
  if (!sdk && !existsSync(localProperties)) {
    fail(
      'Android SDK not found. Set ANDROID_HOME/ANDROID_SDK_ROOT, or create ' +
        'android/local.properties with sdk.dir=/path/to/Android/Sdk. ' +
        'See docs/android/build.md.',
    );
  }
}

function runGradle(tasks, versionCode, versionName) {
  const gradle = process.env.GRADLE_BIN || 'gradle';
  const args = [
    '--no-daemon',
    '--console=plain',
    `-PfenixVersionCode=${versionCode}`,
    `-PfenixVersionName=${versionName}`,
    ...tasks,
  ];
  log(`running ${gradle} ${tasks.join(' ')}`);
  const result = spawnSync(gradle, args, {
    cwd: ANDROID_DIR,
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error?.code === 'ENOENT') {
    fail(
      `Gradle executable "${gradle}" not found. Install Gradle 8.11.1 and put it on PATH, ` +
        'or set GRADLE_BIN. See docs/android/build.md.',
    );
  }
  if (result.error) fail(`could not run Gradle: ${result.error.message}`);
  if (result.status !== 0) fail(`Gradle exited with status ${result.status ?? 'unknown'}`);
}

function existingArtifact(candidates, label) {
  for (const candidate of candidates) {
    const absolute = path.join(ANDROID_DIR, candidate);
    if (existsSync(absolute)) return absolute;
  }
  fail(
    `Gradle reported success but ${label} is missing. Looked for: ${candidates.join(', ')}.`,
  );
}

function safeFileName(versionName) {
  return versionName.replace(/\+/g, '-');
}

function collectArtifacts(mode, versionName) {
  const base = `fenixReader-${safeFileName(versionName)}`;
  const outputs = [];

  if (mode === 'release') {
    outputs.push({
      extension: 'aab',
      source: existingArtifact(
        ['app/build/outputs/bundle/release/app-release.aab'],
        'the release AAB',
      ),
    });
    outputs.push({
      extension: 'apk',
      source: existingArtifact(
        [
          'app/build/outputs/apk/release/app-release.apk',
          'app/build/outputs/apk/release/app-release-unsigned.apk',
        ],
        'the release APK',
      ),
    });
  } else {
    outputs.push({
      extension: 'apk',
      source: existingArtifact(
        ['app/build/outputs/apk/debug/app-debug.apk'],
        'the debug APK',
      ),
    });
  }

  rmSync(ARTIFACTS_DIR, { recursive: true, force: true });
  mkdirSync(ARTIFACTS_DIR, { recursive: true });

  return outputs.map(({ extension, source }) => {
    const destination = path.join(ARTIFACTS_DIR, `${base}-${mode}.${extension}`);
    copyFileSync(source, destination);
    return destination;
  });
}

function gitCommit() {
  const result = spawnSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], {
    encoding: 'utf8',
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const twaManifest = readJson(TWA_MANIFEST_PATH, 'android/twa-manifest.json');
  const packageJson = readJson(PACKAGE_JSON_PATH, 'package.json');

  if (!packageJson.version) fail('package.json has no version');
  const versionCode = resolveVersionCode(options);
  const versionName = `${packageJson.version}+${versionCode}`;

  log(`mode ${options.mode}; versionName ${versionName}; versionCode ${versionCode}`);
  validateTagName(versionName);
  validateIdentity(twaManifest);
  const fingerprintCount = validateAssetLinks(twaManifest, options.mode);
  const signed = options.mode === 'release' ? validateSigningEnvironment() : false;
  assertNoTrackedSecrets();
  assertAndroidSdk();

  if (options.mode === 'release' && !signed) {
    warn('no signing environment set; the release AAB/APK will be unsigned');
  }

  const tasks =
    options.mode === 'release'
      ? [':app:bundleRelease', ':app:assembleRelease']
      : [':app:assembleDebug'];
  runGradle(tasks, versionCode, versionName);

  const artifacts = collectArtifacts(options.mode, versionName);
  const buildInfo = {
    packageId: twaManifest.packageId,
    appName: twaManifest.name,
    host: twaManifest.host,
    startUrl: twaManifest.startUrl,
    scope: '/',
    versionName,
    versionCode,
    mode: options.mode,
    signed,
    assetLinksFingerprints: fingerprintCount,
    commit: gitCommit(),
    generatedAt: new Date().toISOString(),
  };
  writeFileSync(
    path.join(ARTIFACTS_DIR, 'build-info.json'),
    `${JSON.stringify(buildInfo, null, 2)}\n`,
  );

  log('artifacts:');
  for (const artifact of artifacts) {
    console.log(`  ${path.relative(ROOT, artifact)}`);
  }
  console.log(`  ${path.relative(ROOT, path.join(ARTIFACTS_DIR, 'build-info.json'))}`);

  if (options.mode === 'release' && !signed) {
    log(
      'next step: sign the AAB with the upload key (jarsigner) before uploading to Play; ' +
        'see docs/android/build.md',
    );
  }
  if (options.mode === 'debug') {
    log('debug builds are local-only; never upload a debug-signed artifact to Play');
  }
}

main();
