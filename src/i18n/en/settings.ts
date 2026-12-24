/**
 * English messages — `settings` surface.
 * Keys keep their `settings.` prefix; merged by `./index`.
 */
export const settings = {
  'settings.kicker': 'Chat',

  'settings.title': 'Settings',

  'settings.closeAria': 'Close chat settings',

  'settings.lede':
    'Bring your own key. Nothing is sent to fenixReader — requests go from this page to the provider you choose.',

  'settings.hostedLede':
    'AI is included with your plan. There is nothing to configure here.',

  'settings.hostedModel': 'Model: {provider} · {model}',

  'settings.hostedModelGeneric': 'The model is chosen by the server.',

  'settings.hostedPrivacy':
    'Questions go through this app’s server, which holds the provider key. The provider receives your question and the passages it cites; the key never reaches this browser.',

  'settings.provider': 'Provider',

  'settings.providerDocs': 'Provider docs ↗',

  'settings.apiKey': 'API key',

  'settings.apiKeyOptional': 'API key (optional)',

  'settings.apiKeyFor': '{provider} API key',

  'settings.optional': 'optional',

  'settings.saved': 'Saved',

  'settings.replace': 'Replace',

  'settings.remove': 'Remove',

  'settings.removeConfirm': 'Remove?',

  'settings.pasteKey': 'Paste {hint}',

  'settings.optionalApiKey': 'Optional API key',

  'settings.pasteApiKey': 'Paste your API key',

  'settings.saveKey': 'Save key',

  'settings.keyPrivacy':
    'The key is encrypted at rest with a non-extractable device key in this browser. That protects it if the device’s storage is copied or stolen — it cannot protect it from this page’s own code, a malicious extension, or anyone who can use this browser profile. Use a key you can revoke, and cap its spending at the provider.',

  'settings.model': 'Model',

  'settings.modelId': 'model id',

  'settings.refresh': 'Refresh',

  'settings.loadingModels': 'Loading…',

  'settings.refreshModels': 'Refresh the model list',

  'settings.findingModels': 'Finding models…',

  'settings.modelsFromProvider': '{count} models from the provider.',

  'settings.cachedList': 'Cached list from {date}.',

  'settings.builtinList': 'Using the built-in list.',

  'settings.modelHint':
    'Type a model id if it is missing. Embedding, image-generation and speech models are hidden; this chat only needs text generation.',

  'settings.temperature': 'Temperature',
  'settings.temperatureHint':
    'Lower is more literal; higher is more exploratory. Anthropic is capped at 1.0 on the wire.',

  'settings.studyMode': 'Study mode',

  'settings.studyModeNote':
    'The four study modes switch on with book-context retrieval. Chat currently uses the Explain prompt and the conversation you can see.',

  'settings.showTimings': 'Show answer times',

  'settings.showTimingsHint':
    'Display how long each model answer took, plus the task total. Off by default; use it to compare harness changes.',

  'settings.advanced': 'Advanced',

  'settings.baseUrl': 'Base URL',

  'settings.useDefault': 'Use default',

  'settings.baseUrlCustomNote':
    'Required for a custom server. Include the version segment, e.g. https://host/v1.',

  'settings.baseUrlOllamaNote':
    'Usually http://localhost:11434. Start Ollama with OLLAMA_ORIGINS=* (or this app’s origin) so the browser may call it.',

  'settings.baseUrlOtherNote':
    'Change this only for a gateway or a compatible mirror of the same API.',

  'settings.testConnection': 'Test connection',

  'settings.testing': 'Testing…',

  'settings.testNote':
    'The test asks the provider for its model list. It checks the key, the CORS path and the base URL without spending a chat request.',

  'settings.proxyOn':
    'Proxy mode is on: replies from a custom endpoint go through this app’s /api/chat function, so a gateway that blocks browser requests still works. The function forwards your key per request and stores nothing.',

  'settings.proxyOff':
    'A provider that blocks browser requests (CORS) can use the optional local proxy described in proxy/README.md. It is off in the default build.',

  'settings.changesSave': 'Changes save on this device.',

  'settings.done': 'Done',

  'settings.connectionTestFailed': 'The connection test failed.',

  'settings.couldNotSaveKey': 'Could not save the key.',

  'settings.preferencesTitle': 'Preferences',

  'settings.theme': 'Theme',

  'settings.themePaper': 'Paper',

  'settings.themeSepia': 'Sepia',

  'settings.themeNight': 'Night',

  'settings.readingDefaults': 'Reading defaults',

  'settings.defaultsWithBook': 'Type, size and margins live with the open book.',

  'settings.openAppearance': 'Open appearance',

  'settings.defaultsNoBook':
    'Open a book to change reading type, size and margins. The theme above applies everywhere.',

  'settings.providerNoteAnthropic':
    'Browser requests need the dangerous-direct-browser-access header, which this app sends for you.',

  'settings.providerNoteGoogle':
    'Create a key in Google AI Studio. The key is sent as the x-goog-api-key header.',

  'settings.providerNoteDeepseek':
    'DeepSeek reflects the browser Origin, so a direct request passes CORS.',

  'settings.providerNoteOpenrouter':
    'Model ids are namespaced by vendor, e.g. anthropic/claude-3.5-sonnet.',

  'settings.providerNoteOllama':
    'Start Ollama with OLLAMA_ORIGINS set to this app origin (or * for local development), or the browser request is blocked.',

  'settings.providerNoteCustom':
    'Any OpenAI-compatible server: vLLM, LM Studio, llama.cpp, Azure-style gateways. Enter the base URL including /v1.',

  'settings.providerCustomLabel': 'Custom (OpenAI-compatible)',

  'settings.providerOllamaLabel': 'Ollama (local)',
} as const;
