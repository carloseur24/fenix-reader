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
} as const;
