/**
 * Chat settings: provider, key, model, temperature, base URL.
 *
 * Everything except the key saves immediately; the key has an explicit Save
 * because it is a secret. The plaintext key only ever lives in this input's
 * React state for the few seconds between typing and encryption — after that
 * the UI shows `sk-…abcd` and the ciphertext in IndexedDB.
 *
 * The privacy paragraph is not boilerplate. A browser-held key is protected at
 * rest, not from this page's own code. Say it plainly.
 */

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getAiConfig } from '../../lib/ai';
import {
  deleteProviderKey,
  getStoredKeyStatus,
  readProviderKey,
  storeProviderKey,
  type StoredKeyStatus,
} from '../../lib/byok/keys';
import {
  clearEndpointConfirmation,
  confirmEndpointHost,
  getConfirmedEndpointHost,
} from '../../lib/byok/http';
import {
  listModels,
  testConnection,
  type ModelCatalog,
} from '../../lib/byok/models';
import {
  baseUrlFor,
  modelFor,
  type ChatPrefs,
} from '../../lib/byok/prefs';
import {
  fallbackModel,
  getProvider,
  PROVIDERS,
  supportsEndpointOverride,
  validateBaseUrl,
  type ProviderId,
} from '../../lib/byok/providers';
import { proxyEnabled } from '../../lib/byok/stream';
import { LanguagePicker, useT, type MessageKey, type Vars } from '../../i18n';
import { CheckIcon, CloseIcon, GearIcon, RefreshIcon, TrashIcon } from './icons';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

interface Props {
  prefs: ChatPrefs;
  onPrefsChange: (prefs: ChatPrefs) => void;
  onKeysChanged: () => void;
  onClose: () => void;
}

interface TestResult {
  ok: boolean;
  messageKey: MessageKey;
  messageVars?: Vars;
}

export default function SettingsSheet({ prefs, onPrefsChange, onKeysChanged, onClose }: Props) {
  const { t } = useT();
  const ai = getAiConfig();
  // Hosted mode owns the key on the server. There is no provider, key, model or
  // endpoint to edit on this device, so the whole BYOK block is not rendered.
  const hosted = ai.mode === 'hosted';
  const provider = getProvider(prefs.provider) ?? PROVIDERS[0]!;

  const [status, setStatus] = useState<StoredKeyStatus | null>(null);
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [keyVersion, setKeyVersion] = useState(0);

  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelDraft, setModelDraft] = useState(() => modelFor(prefs, prefs.provider));
  const [baseUrlDraft, setBaseUrlDraft] = useState(() => baseUrlFor(prefs, prefs.provider));
  const [confirmedHost, setConfirmedHost] = useState<string | null>(null);
  const [pendingHost, setPendingHost] = useState<string | null>(null);
  const [endpointError, setEndpointError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(() => supportsEndpointOverride(provider));

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const keyRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const sectionRef = useRef<HTMLElement>(null);

  // Announce the sheet to keyboard and screen-reader users without focusing a
  // secret field before we know whether one exists.
  useEffect(() => {
    sectionRef.current?.focus();
  }, []);

  // Escape and a focus trap. The sheet is portalled to the body, so it is not
  // part of the study view's scroll or its focus order.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Keep the reader shortcuts and the mobile rail's trap out of this
        // dialog; Escape closes only the settings sheet.
        event.stopPropagation();
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      // Tab is ours while the dialog is open; stop the rail trap from stealing
      // focus back into the book panel behind the backdrop.
      event.stopPropagation();

      const panel = sectionRef.current;
      if (!panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (node) => node.getClientRects().length > 0,
      );

      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  // The page behind the dialog does not scroll while it is open.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const apply = (patch: Partial<ChatPrefs>) => {
    onPrefsChange({ ...prefs, ...patch });
  };

  // Status + catalogue follow the selected provider.
  useEffect(() => {
    if (hosted) {
      setStatus(null);
      setStatusLoaded(true);
      return undefined;
    }
    let cancelled = false;
    setStatus(null);
    setStatusLoaded(false);
    setCatalog(null);
    setTestResult(null);
    setConfirmDelete(false);
    setShowKeyInput(false);
    setKeyInput('');
    setKeyError(null);
    setAdvancedOpen(supportsEndpointOverride(provider));
    setPendingHost(null);
    setEndpointError(null);
    setConfirmedHost(null);

    getConfirmedEndpointHost(provider.id)
      .then((host) => {
        if (!cancelled) setConfirmedHost(host);
      })
      .catch(() => {
        if (!cancelled) setConfirmedHost(null);
      });

    getStoredKeyStatus(provider.id)
      .then(async (next) => {
        if (cancelled) return;
        setStatus(next);
        setStatusLoaded(true);

        if (next) {
          const read = await readProviderKey(provider.id);
          if (!cancelled && read.state === 'unreadable') {
            // A key from another profile (or a wiped device key) cannot be
            // used; show the replacement field instead of a reassuring hint.
            setShowKeyInput(true);
          }
        }
      })
      .catch(() => {
        if (cancelled) return;
        setStatus(null);
        setStatusLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, [provider.id, hosted]);

  // The model/base drafts follow a provider switch (not every prefs change, or
  // typing would be overwritten by the temperature slider).
  useEffect(() => {
    setModelDraft(modelFor(prefs, prefs.provider));
    setBaseUrlDraft(baseUrlFor(prefs, prefs.provider));
  }, [prefs.provider]);

  useEffect(() => {
    // Hosted mode has no reader key or endpoint; model discovery would be a
    // doomed network call, not a useful list.
    if (hosted) {
      setModelsLoading(false);
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    setModelsLoading(true);

    listModels(provider.id, {
      baseUrl: baseUrlFor(prefs, prefs.provider),
      signal: controller.signal,
    })
      .then((next) => {
        if (cancelled) return;
        setCatalog(next);
        setModelsLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setModelsLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
    // `keyVersion` re-runs discovery after a key is saved or removed; the base
    // URL is refreshed explicitly by saveBaseUrl/refreshModels.
  }, [provider.id, keyVersion, hosted]);

  // Do not steal focus while the status is still loading. Once we know the
  // provider has no usable key, put the cursor in the only field that helps.
  useEffect(() => {
    if (hosted) return;
    if (statusLoaded && ((!status && !provider.keyOptional) || showKeyInput)) {
      keyRef.current?.focus();
    }
  }, [hosted, statusLoaded, status, showKeyInput, provider.keyOptional]);

  const saveKey = async () => {
    const value = keyInput.trim();
    if (!value || keyBusy) return;

    setKeyBusy(true);
    setKeyError(null);
    try {
      const next = await storeProviderKey(provider.id, value);
      setStatus(next);
      setKeyInput('');
      setShowKeyInput(false);
      setKeyVersion((version) => version + 1);
      // A replacement clears the stored endpoint confirmation; reflect that in
      // the sheet so the host must be confirmed again before the next send.
      const host = await getConfirmedEndpointHost(provider.id).catch(() => null);
      setConfirmedHost(host);
      onKeysChanged();
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : t('settings.couldNotSaveKey'));
    } finally {
      setKeyBusy(false);
    }
  };

  const removeKey = async () => {
    setKeyBusy(true);
    setKeyError(null);
    try {
      await deleteProviderKey(provider.id);
      setStatus(null);
      setShowKeyInput(true);
      setConfirmDelete(false);
      setConfirmedHost(null);
      setKeyVersion((version) => version + 1);
      onKeysChanged();
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : t('chat.keyRemoveFailed'));
    } finally {
      setKeyBusy(false);
    }
  };

  const refreshModels = async (force: boolean, baseUrl = baseUrlDraft) => {
    setModelsLoading(true);
    try {
      const next = await listModels(provider.id, {
        baseUrl,
        force,
        apiKey: keyInput.trim() ? keyInput.trim() : undefined,
      });
      setCatalog(next);
    } catch {
      // listModels is no-throw by contract; keep the current list if it ever
      // changes, rather than surfacing an unhandled rejection.
    } finally {
      setModelsLoading(false);
    }
  };

  const saveModel = () => {
    const next = modelDraft.trim() || fallbackModel(provider);
    setModelDraft(next);
    if (next !== (prefs.models[provider.id] ?? '')) {
      apply({ models: { ...prefs.models, [provider.id]: next } });
    }
  };

  const persistBase = (normalized: string) => {
    const effective = normalized || provider.baseUrl;
    setBaseUrlDraft(effective);
    apply({
      baseUrls: {
        ...prefs.baseUrls,
        [provider.id]: normalized === provider.baseUrl ? '' : normalized,
      },
    });
    if (effective !== baseUrlFor(prefs, provider.id)) void refreshModels(true, effective);
  };

  const saveBaseUrl = async () => {
    setEndpointError(null);
    // Read the stored confirmation rather than trusting a possibly stale
    // render state (for example after "Use default" cleared it).
    const storedHost = await getConfirmedEndpointHost(provider.id).catch(() => null);
    setConfirmedHost(storedHost);
    const check = validateBaseUrl(provider, baseUrlDraft, { confirmedHost: storedHost });
    if (!check.ok) {
      setPendingHost(check.needsConfirmation ? check.host : null);
      setEndpointError(
        check.error ?? t('ask.baseUrlInvalid', { provider: provider.label }),
      );
      return;
    }

    setPendingHost(null);
    persistBase(check.baseUrl);
  };

  const confirmPendingEndpoint = async () => {
    if (!pendingHost) return;
    setEndpointError(null);
    try {
      await confirmEndpointHost(provider.id, pendingHost);
      setConfirmedHost(pendingHost);
      setPendingHost(null);
      const check = validateBaseUrl(provider, baseUrlDraft, {
        confirmedHost: pendingHost,
      });
      if (check.ok) persistBase(check.baseUrl);
    } catch {
      setEndpointError(t('ask.endpointSaveFailed'));
    }
  };

  const useDefaultEndpoint = () => {
    setPendingHost(null);
    setEndpointError(null);
    setConfirmedHost(null);
    void clearEndpointConfirmation(provider.id);
    setBaseUrlDraft(provider.baseUrl);
    apply({ baseUrls: { ...prefs.baseUrls, [provider.id]: '' } });
    if (provider.baseUrl) void refreshModels(true, provider.baseUrl);
  };

  const changeProvider = (nextId: ProviderId) => {
    // Persist the current provider's model/base edits in one write. Calling two
    // `apply()` helpers here would each start from the same stale `prefs` and
    // the last one would win.
    const model = modelDraft.trim() || fallbackModel(provider);
    const check = validateBaseUrl(provider, baseUrlDraft, { confirmedHost });
    // Never persist an unconfirmed or invalid override by switching away.
    const base = check.ok ? check.baseUrl : baseUrlFor(prefs, provider.id);
    onPrefsChange({
      ...prefs,
      provider: nextId,
      models: { ...prefs.models, [provider.id]: model },
      baseUrls: {
        ...prefs.baseUrls,
        [provider.id]: base === provider.baseUrl ? '' : base,
      },
    });
    setTestResult(null);
  };

  const runTest = async () => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const storedHost = await getConfirmedEndpointHost(provider.id).catch(() => null);
      const check = validateBaseUrl(provider, baseUrlDraft, { confirmedHost: storedHost });
      if (!check.ok) {
        setTestResult({
          ok: false,
          messageKey: 'settings.connectionTestFailed',
        });
        return;
      }
      const result = await testConnection(provider.id, {
        baseUrl: check.baseUrl,
        apiKey: keyInput.trim() ? keyInput.trim() : undefined,
      });
      setTestResult({
        ok: result.ok,
        messageKey: result.messageKey,
        messageVars: result.messageVars,
      });
      if (result.ok && result.models) {
        setCatalog({
          models: result.models,
          source: 'discovery',
          fetchedAt: Date.now(),
        });
      }
    } catch (error) {
      setTestResult({
        ok: false,
        messageKey: 'settings.connectionTestFailed',
      });
    } finally {
      setTesting(false);
    }
  };

  const datalistId = `chat-models-${provider.id}`;
  const knownModels = catalog?.models ?? [];
  const modelOptions =
    modelDraft && !knownModels.includes(modelDraft)
      ? [modelDraft, ...knownModels]
      : knownModels;

  // Show the host the browser will actually contact (ASCII/punycode), not the
  // raw string a lookalike character could disguise.
  const draftCheck = validateBaseUrl(provider, baseUrlDraft, { confirmedHost });
  const draftHost = draftCheck.host;
  const hostIsDefault =
    supportsEndpointOverride(provider) ||
    Boolean(draftCheck.defaultHost && draftCheck.host === draftCheck.defaultHost);
  const hostConfirmed = Boolean(draftHost && confirmedHost === draftHost);
  const endpointOpen = supportsEndpointOverride(provider) || advancedOpen;

  const sheet = (
    <div
      className="ask-settings-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={sectionRef}
        className="chat-settings ask-settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby="chat-settings-title"
        tabIndex={-1}
        data-settings-mode={hosted ? 'hosted' : 'byok'}
        data-settings-byok={hosted ? 'false' : 'true'}
      >
      <header className="chat-settings__head">
        <div>
          <p className="smallcaps">{t('settings.kicker')}</p>
          <h2 className="chat-settings__title" id="chat-settings-title">
            {t('settings.title')}
          </h2>
        </div>
        <button
          ref={closeRef}
          type="button"
          className="chat-icon-btn"
          onClick={onClose}
          aria-label={t('settings.closeAria')}
        >
          <CloseIcon size={16} />
        </button>
      </header>

      <p className="chat-settings__lede">
        {hosted ? t('settings.hostedLede') : t('settings.lede')}
      </p>

      {hosted ? (
        <div className="chat-field" data-settings-hosted="true">
          <p className="chat-note" data-settings-hosted-model={ai.hostedModel || 'server'}>
            {ai.hostedModel
              ? t('settings.hostedModel', {
                  provider: ai.hostedProviderLabel,
                  model: ai.hostedModel,
                })
              : t('settings.hostedModelGeneric')}
          </p>
          <p className="chat-note">{t('settings.hostedPrivacy')}</p>
        </div>
      ) : null}

      {!hosted ? (
        <>
          {/* Provider ------------------------------------------------------- */}
          <div className="chat-field">
            <label className="chat-field__label" htmlFor="chat-provider">
              {t('settings.provider')}
            </label>
            <select
              id="chat-provider"
              className="chat-input"
              value={provider.id}
              onChange={(event) => changeProvider(event.target.value as ProviderId)}
            >
              {PROVIDERS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.labelKey ? t(option.labelKey) : option.label}
                </option>
              ))}
            </select>
            {provider.noteKey ? <p className="chat-note">{t(provider.noteKey)}</p> : null}
            <a
              className="chat-doclink"
              href={provider.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('settings.providerDocs')}
            </a>
          </div>

          {/* Key ------------------------------------------------------------ */}
          <div className="chat-field">
            <span className="chat-field__label">
              {t('settings.apiKey')} {provider.keyOptional ? <span className="chat-field__optional">({t('settings.optional')})</span> : null}
            </span>

            {status && !showKeyInput ? (
              <div className="chat-status">
                <span className="chat-status__key">
                  <CheckIcon size={13} /> {t('settings.saved')} · <code>{status.hint}</code>
                </span>
                <span className="chat-status__actions">
                  <button
                    type="button"
                    className="chat-linkbtn"
                    onClick={() => {
                      setShowKeyInput(true);
                      setKeyInput('');
                      setKeyError(null);
                    }}
                  >
                    {t('settings.replace')}
                  </button>
                  {confirmDelete ? (
                    <>
                      <button
                        type="button"
                        className="chat-linkbtn chat-linkbtn--danger"
                        onClick={() => void removeKey()}
                        disabled={keyBusy}
                      >
                        {t('settings.removeConfirm')}
                      </button>
                      <button type="button" className="chat-linkbtn" onClick={() => setConfirmDelete(false)}>
                        {t('common.cancel')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="chat-linkbtn chat-linkbtn--danger"
                      onClick={() => setConfirmDelete(true)}
                    >
                      <TrashIcon size={12} /> {t('settings.remove')}
                    </button>
                  )}
                </span>
              </div>
            ) : (
              <div className="chat-keyrow">
                <input
                  ref={keyRef}
                  id="chat-key"
                  className="chat-input"
                  type="password"
                  value={keyInput}
                  placeholder={
                    provider.keyHintKey
                      ? t(provider.keyHintKey)
                      : provider.keyHint
                        ? t('settings.pasteKey', { hint: provider.keyHint })
                        : provider.keyOptional
                          ? t('settings.optionalApiKey')
                          : t('settings.pasteApiKey')
                  }
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-label={t('settings.apiKeyFor', { provider: provider.label })}
                  onChange={(event) => setKeyInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void saveKey();
                    }
                  }}
                  aria-describedby="chat-key-privacy"
                />
                <button
                  type="button"
                  className="chat-btn chat-btn--primary"
                  onClick={() => void saveKey()}
                  disabled={!keyInput.trim() || keyBusy}
                >
                  {keyBusy ? t('common.saving') : t('settings.saveKey')}
                </button>
                {status ? (
                  <button
                    type="button"
                    className="chat-btn"
                    onClick={() => {
                      setShowKeyInput(false);
                      setKeyInput('');
                    }}
                  >
                    {t('common.cancel')}
                  </button>
                ) : null}
              </div>
            )}

            {keyError ? (
              <p className="chat-status chat-status--error" role="alert">
                {keyError}
              </p>
            ) : null}

            <p className="chat-note" id="chat-key-privacy">
              {t('settings.keyPrivacy')}
            </p>
          </div>

          {/* Model ---------------------------------------------------------- */}
          <div className="chat-field">
            <label className="chat-field__label" htmlFor="chat-model">
              {t('settings.model')}
            </label>
            <div className="chat-keyrow">
              <input
                id="chat-model"
                className="chat-input"
                type="text"
                value={modelDraft}
                list={datalistId}
                spellCheck={false}
                autoComplete="off"
                placeholder={provider.defaultModel || t('settings.modelId')}
                onChange={(event) => setModelDraft(event.target.value)}
                onBlur={saveModel}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    saveModel();
                    event.currentTarget.blur();
                  }
                }}
              />
              <datalist id={datalistId}>
                {modelOptions.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
              <button
                type="button"
                className="chat-btn"
                onClick={() => void refreshModels(true)}
                disabled={modelsLoading}
                aria-label={t('settings.refreshModels')}
              >
                <RefreshIcon size={13} />
                <span>{modelsLoading ? t('settings.loadingModels') : t('settings.refresh')}</span>
              </button>
            </div>
            <p className="chat-note">
              {modelsLoading
                ? t('settings.findingModels')
                : catalog?.source === 'discovery'
                  ? t(
                      catalog.models.length === 1
                        ? 'chat.modelsFromProviderOne'
                        : 'settings.modelsFromProvider',
                      { count: catalog.models.length },
                    )
                  : catalog?.source === 'cache'
                    ? t('settings.cachedList', {
                        date: new Date(catalog.fetchedAt).toLocaleDateString(),
                      })
                    : t('settings.builtinList')}
              {catalog?.note ? ` ${t(catalog.note, catalog.noteVars)}` : ''}
            </p>
            <p className="chat-note">{t('settings.modelHint')}</p>
          </div>
        </>
      ) : null}

      {/* Language ------------------------------------------------------- */}
      <div className="chat-field">
        <LanguagePicker />
      </div>

      {/* Diagnostics ----------------------------------------------------- */}
      <div className="chat-field">
        <label className="chat-toggle">
          <input
            type="checkbox"
            checked={prefs.showTimings}
            onChange={(event) => apply({ showTimings: event.target.checked })}
          />
          <span>{t('settings.showTimings')}</span>
        </label>
        <p className="chat-note">{t('settings.showTimingsHint')}</p>
      </div>

      {!hosted ? (
        <>
          {/* Base URL / advanced -------------------------------------------- */}
          <details
            key={provider.id}
            className="chat-advanced"
            open={supportsEndpointOverride(provider) ? true : undefined}
            onToggle={(event) => {
              if (event.currentTarget.open) setAdvancedOpen(true);
            }}
          >
            <summary className="chat-advanced__summary">
              <GearIcon size={13} /> {t('settings.advanced')}
            </summary>

            <div className="chat-field">
              <label className="chat-field__label" htmlFor="chat-base-url">
                {t('settings.baseUrl')}
              </label>
              <input
                id="chat-base-url"
                className="chat-input"
                type="url"
                inputMode="url"
                spellCheck={false}
                autoComplete="off"
                disabled={!endpointOpen}
                value={baseUrlDraft}
                placeholder={provider.baseUrl || t('ask.baseUrlExample')}
                aria-describedby="chat-base-host"
                onChange={(event) => {
                  setBaseUrlDraft(event.target.value);
                  setPendingHost(null);
                  setEndpointError(null);
                }}
                onBlur={() => void saveBaseUrl()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void saveBaseUrl();
                    event.currentTarget.blur();
                  }
                }}
              />
              <p className="chat-note" id="chat-base-host" aria-live="polite">
                {draftHost ? (
                  <>
                    {t('ask.effectiveHost')} <code>{draftHost}</code>
                    {hostIsDefault || hostConfirmed
                      ? ''
                      : ` — ${t('ask.notProviderDefault')}`}
                  </>
                ) : (
                  t('ask.pasteUrlForHost')
                )}
              </p>
              {pendingHost ? (
                <div className="chat-keyrow chat-keyrow--end">
                  <button
                    type="button"
                    className="chat-btn"
                    onClick={() => void confirmPendingEndpoint()}
                  >
                    {t('ask.confirmHost', { host: pendingHost })}
                  </button>
                </div>
              ) : null}
              {endpointError ? (
                <p className="chat-status chat-status--error" role="alert">
                  {endpointError}
                </p>
              ) : null}
              <div className="chat-keyrow chat-keyrow--end">
                <button
                  type="button"
                  className="chat-linkbtn"
                  onClick={useDefaultEndpoint}
                >
                  {t('settings.useDefault')}
                </button>
              </div>
              {provider.id === 'custom' ? (
                <p className="chat-note">
                  {t('settings.baseUrlCustomNote')}
                </p>
              ) : provider.id === 'ollama' ? (
                <p className="chat-note">
                  {t('settings.baseUrlOllamaNote')}
                </p>
              ) : (
                <p className="chat-note">
                  {t('settings.baseUrlOtherNote')}
                </p>
              )}
            </div>
          </details>

          {/* Test ----------------------------------------------------------- */}
          <div className="chat-field">
            <button
              type="button"
              className="chat-btn"
              onClick={() => void runTest()}
              disabled={testing}
            >
              {testing ? t('settings.testing') : t('settings.testConnection')}
            </button>
            {testResult ? (
              <p
                className={`chat-status ${testResult.ok ? 'chat-status--ok' : 'chat-status--error'}`}
                role="status"
              >
                {testResult.ok ? <CheckIcon size={13} /> : null}
                {t(testResult.messageKey, testResult.messageVars)}
              </p>
            ) : null}
            <p className="chat-note">
              {t('settings.testNote')}
            </p>
          </div>

          {proxyEnabled() ? (
            <p className="chat-note">
              {t('settings.proxyOn')}
            </p>
          ) : (
            <p className="chat-note">
              {t('settings.proxyOff')}
            </p>
          )}
        </>
      ) : null}

      <footer className="chat-settings__foot">
        <p className="chat-note">{t('settings.changesSave')}</p>
        <button type="button" className="chat-btn chat-btn--primary" onClick={onClose}>
          {t('settings.done')}
        </button>
      </footer>
      </section>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(sheet, document.body);
}
