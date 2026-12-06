/**
 * Spanish dictionary — one module per surface, merged into a flat object.
 * The `Record<MessageKey, string>` annotation keeps a missing translation a
 * compile error, exactly as before the split.
 */
import type { MessageKey } from '../types';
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

export const es: Record<MessageKey, string> = {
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
};
