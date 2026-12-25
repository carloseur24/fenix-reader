/**
 * English messages — `mvh` surface (local-first Minimum Viable Habit).
 * Keys keep their `mvh.` prefix; merged by `./index`.
 */
export const mvh = {
  'mvh.kicker': 'Minimum viable habit',

  'mvh.onboardingTitle': 'Protect your reading chain',

  'mvh.onboardingBody':
    'Choose a floor you can keep even on a tired day. fenixReader counts real pages, never minutes, and works offline on this device.',

  'mvh.floorLabel': 'Daily floor',

  'mvh.floorHint': 'The minimum that keeps the chain alive. Five is a good start.',

  'mvh.targetLabel': 'Standard target',

  'mvh.targetHint':
    'A comfortable daily goal. 10 to 15 pages is about 15 to 20 books a year.',

  'mvh.reminderLabel': 'Preferred reading time',

  'mvh.reminderHint': 'Stored on this device for future gentle reminders.',

  'mvh.pagesUnit': 'pages',

  'mvh.save': 'Save habit',

  'mvh.skip': 'Skip for now',

  'mvh.cancel': 'Cancel',

  'mvh.editTitle': 'Edit your MVH',

  'mvh.editBody':
    'Aim for a floor you can protect every day. You can change this at any time.',

  'mvh.statusLabel': 'MVH status',

  'mvh.statusToday': '{pages} / {floor} pages today',

  'mvh.statusFloorMet': 'Floor protected · {pages} / {floor} pages',

  'mvh.statusStreak': '{count}-day chain',

  'mvh.statusNoStreak': 'Start your chain',

  'mvh.statusEdit': 'Edit daily reading habit',

  'mvh.floorMilestoneTitle': '{floor} / {floor} pages',

  'mvh.floorMilestoneBody': 'Chain protected today. {streak}-day streak.',

  'mvh.targetMilestoneTitle': '{target} / {target} pages',

  'mvh.targetMilestoneBody':
    'Standard target reached. Keep going or rest on your floor.',

  'mvh.close': 'Dismiss',

  'mvh.localNote': 'Stored only on this device. No account needed.',

  'mvh.shareAction': 'Share progress',

  'mvh.shareTitle': 'Share today’s reading',

  'mvh.shareBody':
    'A story-ready card with today’s pages, your daily goal and your chain. Everything stays on this device until you share it.',

  'mvh.sharePreviewAlt': 'Preview of your reading progress card',

  'mvh.shareCaptionLabel': 'Caption',

  'mvh.sharePrimary': 'Share card',

  'mvh.shareDownload': 'Download PNG',

  'mvh.shareCopyCaption': 'Copy caption',

  'mvh.shareCopied': 'Caption copied.',

  'mvh.shareDownloaded': 'Image downloaded.',

  'mvh.shareShared': 'Card shared.',

  'mvh.sharePreparing': 'Preparing card…',

  'mvh.shareError': 'Could not create the card. Try downloading it instead.',

  'mvh.shareCopyError': 'Could not copy the caption.',

  'mvh.shareCardKicker': 'TODAY’S READING',

  'mvh.shareCardMetricLabel': 'pages read · daily goal',

  'mvh.shareCardGoalLineOne': 'Goal {target} page',

  'mvh.shareCardGoalLineMany': 'Goal {target} pages',

  'mvh.shareCardGoalMet': 'Daily goal reached',

  'mvh.shareCardFloorMetOne': 'Floor protected · {floor} page',

  'mvh.shareCardFloorMetMany': 'Floor protected · {floor} pages',

  'mvh.shareCardFloorPendingOne': '{remaining} to floor of {floor} page',

  'mvh.shareCardFloorPendingMany': '{remaining} to floor of {floor} pages',

  'mvh.shareCardChainLabel': 'READING CHAIN',

  'mvh.shareCardStreakOne': '{count}-day chain',

  'mvh.shareCardStreakMany': '{count}-day chain',

  'mvh.shareCardNoStreak': 'Start your chain today',

  'mvh.shareCardBestOne': 'Best: {count} day',

  'mvh.shareCardBestMany': 'Best: {count} days',

  'mvh.shareCardTagline': 'Read more, every day.',

  'mvh.shareCardDescription': 'Offline-first EPUB & PDF reader',

  'mvh.shareCardCta': 'Open it free at',

  'mvh.sharePageUnitOne': 'page',

  'mvh.sharePageUnitMany': 'pages',

  'mvh.shareCaptionGoalOne': 'of my {target}-page goal',

  'mvh.shareCaptionGoalMany': 'of my {target}-page goal',

  'mvh.shareCaptionStreakOne': ' · {count}-day chain',

  'mvh.shareCaptionStreakMany': ' · {count}-day chain',

  'mvh.shareCaption':
    'Today I read {pages} {pageUnit} {goal}{streak} on fenixReader. Read with me: {url}',
} as const;
