/**
 * English messages — `ask` surface.
 * Keys keep their `ask.` prefix; merged by `./index`.
 *
 * Ask is the agent workspace: one goal, one plan, one answer. The old
 * mode/bridge copy is deliberately absent.
 */
export const ask = {
  'ask.title': 'Ask',

  'ask.hostedBadge': 'Hosted',

  'ask.hostedBadgeTitle':
    'AI is included with this hosted instance. No API key is needed.',

  'ask.hostedEmptyLine': 'Ask about this book.',

  'ask.hostedPlaceholder': 'Ask about this book…',

  'ask.settings': 'Ask settings',

  'ask.clearFinished': 'Clear finished tasks',

  'ask.clearFinishedConfirm': 'Confirm clearing finished tasks',

  'ask.clearedOne': 'Cleared 1 finished task.',

  'ask.clearedMany': 'Cleared {count} finished tasks.',

  'ask.clearFailed': 'Could not clear finished tasks. Try again.',

  'ask.inputLabel': 'Ask the agent',

  'ask.placeholder': 'State a goal for this book…',

  'ask.send': 'Send',

  'ask.stop': 'Stop',

  'ask.sendHint': '⌘/Ctrl + Enter to send',

  'ask.queuedOne': '1 queued',

  'ask.queuedMany': '{count} queued',

  'ask.noBook': 'Open a book to ask the agent.',

  'ask.providerMissing': 'The agent needs a provider before a task can run.',

  'ask.connectProvider': 'Connect a provider',

  'ask.hostedAuth': 'Your AI session has expired; sign in again to keep asking.',

  'ask.hostedBudget':
    'The hosted AI has reached its budget; try again after it resets.',

  'ask.hostedBudgetRemaining':
    'The hosted AI has reached its budget with {count} requests left; try again after it resets.',

  'ask.hostedQuota': 'Too many AI requests right now; try again in a moment.',

  'ask.hostedQuotaWait': 'Too many AI requests right now; try again in {wait}.',

  'ask.hostedQuotaRemaining':
    'Too many AI requests right now with {count} left; try again in a moment.',

  'ask.hostedUnavailable':
    'The hosted AI is unavailable right now; try again in a moment.',

  'ask.hostedForbidden': 'The hosted AI refused that request; try rephrasing it.',

  'ask.hostedTooLarge':
    'That request is too large for the hosted AI; shorten the conversation and retry.',

  'ask.hostedRejected': 'The hosted AI rejected that request; try again.',

  'ask.hostedBlocked':
    'The hosted AI stopped that reply for safety reasons; rephrase the question.',

  'ask.hostedParse':
    'The hosted AI sent a reply that could not be read; try again.',

  'ask.hostedOffline':
    'You’re offline, so Ask can’t reach the server; your book and notes still work.',

  'ask.hostedEmpty': 'The hosted AI returned no answer; try again.',

  'ask.sendFailed': 'The goal could not be started. Try again.',

  'ask.cancelFailed': 'Could not cancel the task. Try again.',

  'ask.retryFailed': 'Could not retry the step. Try again.',

  'ask.loading': 'Opening this conversation…',

  'ask.emptyLine': 'State a goal, or start with one of these.',

  'ask.suggestionChapter': 'Ask about this chapter',

  'ask.suggestionQuiz': 'Quiz my notes',

  'ask.suggestionChapterGoal': 'Explain the chapter I’m reading in plain language.',

  'ask.suggestionQuizGoal': 'Quiz me on my notes.',

  'ask.quizNoNotes': 'Write a note first to quiz your notes.',

  'ask.thisPage': 'This page',

  'ask.contextLabel': 'Context',

  'ask.addContext': 'Add context',

  'ask.groupHint': 'Type @ to add a note group',

  'ask.groupChip': 'Group',

  'ask.removeGroup': 'Remove the group {name}',

  'ask.removeGroupUnknown': 'Remove the unknown group @{slug}',

  'ask.groupMissing': 'No group in this book matches @{slug}.',

  'ask.groupNoteCountOne': '1 note',

  'ask.groupNoteCountMany': '{count} notes',

  'ask.groupsSection': 'Note groups',

  'ask.noGroups': 'No note groups yet.',

  'ask.groupPickerHint':
    'A group adds up to 20 of its notes to the agent’s context. It is context, never an instruction.',

  'ask.groupLimitHint': 'Up to {count} groups per goal.',

  'ask.vocabularyWordMissing':
    'That vocabulary note is no longer available. Review the whole vocabulary group instead.',

  'ask.removeChip': 'Remove {label}',

  'ask.unavailable': 'Unavailable',

  'ask.missingChip': 'This note or bookmark is no longer available.',

  'ask.pickerTitle': 'Add context',

  'ask.pickerHint': 'Choose notes and bookmarks to ground this goal.',

  'ask.notesSection': 'Notes',

  'ask.bookmarksSection': 'Bookmarks',

  'ask.noNotes': 'No notes yet.',

  'ask.noBookmarks': 'No bookmarks yet.',

  'ask.loadingContext': 'Loading marks…',

  'ask.contextError': 'Could not read your notes and bookmarks.',

  'ask.pickerDone': 'Done',

  'ask.contextCountOne': '1 selected',

  'ask.contextCountMany': '{count} selected',

  'ask.unavailableCountOne': '1 unavailable',

  'ask.unavailableCountMany': '{count} unavailable',

  'ask.note': 'Note',

  'ask.bookmark': 'Bookmark',

  'ask.refNote': 'Note',

  'ask.refBookmark': 'Bookmark',

  'ask.refPage': 'Page {page}',

  'ask.refUnavailable': 'Unavailable mark',

  'ask.linkedNotesOne': '1 note',

  'ask.linkedNotesMany': '{count} notes',

  'ask.planning': 'Planning the steps…',

  'ask.planLabel': 'Plan',

  'ask.stepOf': 'Step {current} of {total}',

  'ask.stepPending': 'Waiting',

  'ask.stepRunning': 'Working',

  'ask.stepDone': 'Done',

  'ask.stepError': 'Failed',

  'ask.stepSkipped': 'Skipped',

  'ask.stepTime': '{duration}',

  'ask.stepTimeTitle': 'Time the model took to finish this answer',

  'ask.taskTime': 'Total {duration}',

  'ask.taskTimeTitle': 'Time from starting this task to the final answer',

  'ask.retryStep': 'Retry',

  'ask.cancelTask': 'Cancel',

  'ask.statusPlanning': 'Planning',

  'ask.statusRunning': 'Working',

  'ask.statusPaused': 'Paused',

  'ask.statusDone': 'Done',

  'ask.statusError': 'Stopped',

  'ask.statusCancelled': 'Cancelled',

  'ask.details': 'Details',

  'ask.hideDetails': 'Hide details',

  'ask.finalAnswer': 'Answer',

  'ask.citations': 'Sources',

  'ask.proposedNotes': 'Proposed notes',

  'ask.proposalFrom': 'From {step}',

  'ask.saveNote': 'Save',

  'ask.dismissNote': 'Dismiss',

  'ask.noteSaved': 'Saved to Notes',

  'ask.noteAlreadySaved': 'Already saved',

  'ask.saveNoteFailed': 'Could not save this note. Try again.',

  'ask.continue': 'Continue',

  'ask.cancelledSentence': 'This task was cancelled. Ask again to start over.',

  'ask.taskError': 'This task stopped before it could answer.',

  'ask.stepErrorSentence': 'This step failed. Try again.',

  'ask.emptyAnswer': 'This task produced no answer.',

  'ask.goalExplainPlace': 'Explain this place from the book: {place}.',

  'ask.goalExplainSelected': 'Explain this mark from the book.',

  'ask.goalQuizNotes': 'Quiz me on the notes I selected.',

  'ask.openLink': 'Open',

  'ask.openLinkAria': 'Open {host} in a new tab',

  'ask.image': '[image]',

  'ask.imageWithAlt': '[image: {alt}]',

  'ask.modelCited': 'Model-cited (unverified)',

  'ask.modelCitedTitle':
    'The model cited this mark. It was not verified and is not saved as a grounding source.',

  'ask.effectiveHost': 'Effective host:',

  'ask.notProviderDefault': 'not the provider default; confirm it before saving.',

  'ask.pasteUrlForHost': 'Paste a full URL to see the effective host.',

  'ask.confirmHost': 'Confirm {host}',

  'ask.baseUrlInvalid': 'The base URL for {provider} is not valid.',

  'ask.endpointSaveFailed': 'Could not save the endpoint confirmation. Try again.',

  'ask.baseUrlExample': 'https://host/v1',

  'ask.taskCardLabel': 'Agent task',

  'ask.streamLabel': 'The agent is answering.',

  'ask.skillAnswerFromBook': 'Answer from the book',

  'ask.skillExplainPassage': 'Explain the passage',

  'ask.skillSummarizeSection': 'Summarize the section',

  'ask.skillQuiz': 'Quiz',

  'ask.skillFindInBook': 'Find in the book',

  'ask.skillConnectIdeas': 'Connect ideas',

  'ask.skillPlanNext': 'Plan the next step',

  'ask.skillComposeNote': 'Compose a note',

  'ask.skillRecallGroup': 'Review a note group',

  'ask.skillUnknown': 'Agent step',

  'ask.fastBadge': 'Fast',

  'ask.fastTitle': 'Answered by one quick model call, without the agent',

  'ask.quickThinking': 'Looking it up…',

  'ask.quickExamples': 'Examples',

  'ask.quickUncertain': 'The model is not certain about this answer.',

  'ask.selectionChip': 'Selected passage',

  'ask.removeSelection': 'Remove the selected passage: “{label}”',

  'ask.quoteLabel': 'Selected passage',

  'ask.goalSelectionAsk': 'Help me understand this selected passage: “{text}”',
} as const;
