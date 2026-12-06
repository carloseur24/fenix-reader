/**
 * The IndexedDB key names owned by the BYOK layer.
 *
 * Centralised so a rename cannot leave half the app reading an old row:
 *   settings: `key:<provider>`     encrypted provider key (see keys.ts)
 *   settings: `models:<provider>`  24 h model-discovery cache (see models.ts)
 *   settings: `byok:prefs`         provider/model/temperature/mode choices
 *   crypto:   `device-key`         non-extractable AES-GCM key (see keys.ts)
 *
 * The `key:` prefix is deliberately *not* the same as `models:`: the settings
 * sheet lists stored keys by prefix, and a cached model list must never look
 * like a credential.
 */

export const DEVICE_KEY_ID = 'device-key';

export const KEY_SETTING_PREFIX = 'key:';
export const MODELS_SETTING_PREFIX = 'models:';
export const PREFS_SETTING = 'byok:prefs';

export function keySetting(provider: string): string {
  return `${KEY_SETTING_PREFIX}${provider}`;
}

export function modelsSetting(provider: string): string {
  return `${MODELS_SETTING_PREFIX}${provider}`;
}

export function isKeySettingName(name: string): boolean {
  return name.startsWith(KEY_SETTING_PREFIX) && name.length > KEY_SETTING_PREFIX.length;
}

/** Provider id from a `key:<id>` settings row, or null for any other row. */
export function providerFromKeySetting(name: string): string | null {
  return isKeySettingName(name) ? name.slice(KEY_SETTING_PREFIX.length) : null;
}
