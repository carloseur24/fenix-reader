/**
 * English messages — `chat` surface.
 * Keys keep their `chat.` prefix; merged by `./index`.
 */
export const chat = {
  'chat.conversation': 'Conversation',

  'chat.stopped': 'Stopped.',

  'chat.openSettings': 'Open settings',

  'chat.retry': 'Retry',

  'chat.retryProxy': 'Retry through local proxy',

  'chat.clearConfirm': 'Confirm clearing this conversation',

  'chat.startNew': 'Start a new conversation',

  'chat.clear': 'Clear?',

  'chat.new': 'New',

  'chat.settingsAria': 'Chat settings',

  'chat.dismissError': 'Dismiss error',

  'chat.replying': 'The companion is replying.',

  'chat.inputLabel': 'Message the reading companion',

  'chat.openingChat': 'Opening chat…',

  'chat.openingConversation': 'Opening this conversation…',

  'chat.addKeyToSend': 'Add a key in settings to send',

  'chat.sendHint': '⌘/Ctrl + ↵ to send',

  'chat.sendHintSuffix': 'to send',

  'chat.stop': 'Stop',

  'chat.send': 'Send',

  'chat.openSettingsAria': 'Open settings to add a key',

  'chat.sendMessageAria': 'Send message',

  'chat.emptyKicker': 'Study companion',

  'chat.askAboutTitle': 'Ask about “{title}”',

  'chat.askAboutReading': 'Ask about your reading',

  'chat.byokLede':
    'Bring your own key from OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter or a local Ollama. The key stays on this device, encrypted.',

  'chat.answersLede':
    'Answers come from the model you chose. Ask for an explanation, a quiz, or a way to use the idea today.',

  'chat.addProviderKey': 'Add a provider key',

  'chat.tryAsking': 'Try asking',

  'chat.promptArgue': 'What is “{title}” really arguing?',

  'chat.promptReadNext': 'What should I read next?',

  'chat.promptExplainChapter': 'Explain the chapter I’m on in plain language.',

  'chat.promptQuiz': 'Quiz me on what I just read — five questions, answers hidden.',

  'chat.promptAction': 'Turn this section into one 10-minute action.',

  'chat.composerPlaceholder': 'Ask about this book…',

  'chat.composerPlaceholderBook': 'Ask about “{title}”…',

  'chat.composerReading': 'Ask about your reading…',

  'chat.companion': 'Companion',

  'chat.you': 'You',

  'chat.waiting': 'Waiting for the reply',

  'chat.copied': 'Copied',

  'chat.copy': 'Copy',

  'chat.copyMessage': 'Copy message',

  'chat.copyFailed': 'Copy failed',

  'chat.readAloud': 'Read aloud',

  'chat.readAloudPause': 'Pause',

  'chat.readAloudStop': 'Stop',

  'chat.readAloudAria': 'Read aloud: {label}',

  'chat.readAloudPauseAria': 'Pause read aloud: {label}',

  'chat.readAloudStopAria': 'Stop read aloud: {label}',

  'chat.voiceLanguage': 'Voice: {language}',

  'chat.dictationStart': 'Dictate message',

  'chat.dictationStop': 'Stop dictation',

  'chat.dictationListening': 'Listening…',

  'chat.regenerate': 'Regenerate',

  'chat.regenerateAria': 'Regenerate this reply',

  'chat.showEarlier': 'Show {count} earlier {messages}',

  'chat.showEarlierOne': 'Show {count} earlier message',

  'chat.messageSingular': 'message',

  'chat.messagePlural': 'messages',

  'chat.longThreadLoading': 'Opening this conversation…',

  'chat.groundedIn': 'Grounded in',

  'chat.sources': 'Sources',

  'chat.sourcesAria': 'Sources in this answer',

  'chat.note': 'Note',

  'chat.bookmark': 'Bookmark',

  'chat.mark': 'Mark',

  'chat.deletedMark': 'Deleted mark',

  'chat.refDeleted': 'This note or bookmark was deleted',

  'chat.refOpenBook': 'Open the book to jump to this mark.',

  'chat.refOpenThisBook': 'Open this book to jump to the mark.',

  'chat.refOpenAt': 'Open {kind} at {label}',

  'chat.refInvalid': 'This mark’s position is no longer valid.',

  'chat.refNoPosition': 'This mark has no saved position.',

  'chat.citedChapter': 'ch {chapter} · {title}',

  'chat.citedPage': 'Page {page}',

  'chat.jumpToPage': 'Jump to page {page}',

  'chat.jumpToChapter': 'Jump to {title}',

  'chat.openChapterToJump': 'Open the book to jump to this chapter',

  'chat.saveAsNote': 'Save as note',

  'chat.savedAsNote': 'Saved as a note',

  'chat.savedToNotes': 'Saved to notes',

  'chat.modelsFromProviderOne': '{count} model from the provider.',

  'chat.savingNote': 'Saving note',

  'chat.saveAnswerAria': 'Save this answer as a note',

  'chat.openBookToSaveNote': 'Open a book to save a note',

  'chat.saveFailed': 'Save failed — retry',

  'chat.keyRemoveFailed': 'Could not remove the key.',

  'chat.conversationLoadFailed':
    'Could not read this conversation from this device. The chat still works; it will not be saved.',

  'chat.answerEmpty': 'This answer has no text to save.',

  'chat.marksReadFailed': 'Could not read this book’s marks. Try again.',

  'chat.providerSubject': 'The provider',

  'chat.promptQuizPages':
    'Quiz me on pages {start}–{end} — five questions, answers hidden.',

  'chat.promptArguePages': 'What is the argument across pages {start}–{end}?',

  'chat.promptLookForPage': 'What should I look for on page {page}?',

  'chat.promptLastPageAction': 'Turn the last page into one 10-minute action.',

  'chat.promptQuizChapter':
    'Quiz me on “{chapter}” — five questions, answers hidden.',

  'chat.promptChapterRelation':
    'What is “{next}” about, and why does it follow “{here}”?',

  'chat.promptExplainChapterNamed': 'Explain “{chapter}” in plain language.',

  'chat.promptActionChapter': 'Turn “{chapter}” into one 10-minute action.',

  'chat.thisChapter': 'this chapter',

  'chat.modelsDiscoveryCanceled': 'Model discovery was canceled.',

  'chat.modelsUnknownProvider':
    'Unknown provider “{provider}”. Open Chat settings and choose one again.',

  'chat.modelsNeedBaseUrl':
    'Add the {provider} base URL in Settings to load its model list.',

  'chat.modelsKeyUnreadable':
    'The saved {provider} key cannot be decrypted on this device. Replace it in Settings.',

  'chat.modelsNeedKey': 'Add a {provider} key to load the live model list.',

  'chat.modelsEmpty': '{provider} returned an empty model list; showing the built-in list.',

  'chat.modelsWebPage':
    '{provider} returned a web page instead of a model list. Check the base URL in Settings.',

  'chat.modelsMalformed':
    '{provider} returned malformed model data; showing the built-in list.',

  'chat.modelsNone':
    '{provider} returned no chat-capable models; showing the built-in list.',

  'chat.modelsTimeout':
    '{provider} took too long to answer; showing the built-in list. Try Refresh.',

  'chat.modelsFailed': '{provider} model discovery failed; showing the built-in list.',

  'chat.modelsNoList':
    '{provider} did not return a model list. Check the key and base URL.',

  'chat.connectedModelsOne': 'Connected. {count} chat model found.',

  'chat.connectedModelsMany': 'Connected. {count} chat models found.',
} as const;
