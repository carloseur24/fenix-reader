/**
 * English dictionary — one module per surface, merged into the flat object the
 * rest of the app sees. Keys are unchanged: they still carry their `area.`
 * prefix, exactly as they did before the split.
 */
import { a11y } from './a11y';
import { appearance } from './appearance';
import { artifacts } from './artifacts';
import { ask } from './ask';
import { bookmarks } from './bookmarks';
import { chat } from './chat';
import { common } from './common';
import { cover } from './cover';
import { errors } from './errors';
import { listen } from './listen';
import { meta } from './meta';
import { nav } from './nav';
import { notes } from './notes';
import { pdf } from './pdf';
import { reader } from './reader';
import { settings } from './settings';
import { shelf } from './shelf';
import { study } from './study';

export const en = {
  ...a11y,
  ...appearance,
  ...artifacts,
  ...ask,
  ...bookmarks,
  ...chat,
  ...common,
  ...cover,
  ...errors,
  ...listen,
  ...meta,
  ...nav,
  ...notes,
  ...pdf,
  ...reader,
  ...settings,
  ...shelf,
  ...study,
} as const;

export type EnglishMessages = typeof en;
