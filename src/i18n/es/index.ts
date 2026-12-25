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
import { auth } from './auth';
import { billing } from './billing';
import { bookmarks } from './bookmarks';
import { chat } from './chat';
import { common } from './common';
import { compare } from './compare';
import { cover } from './cover';
import { editor } from './editor';
import { errors } from './errors';
import { listen } from './listen';
import { meta } from './meta';
import { mvh } from './mvh';
import { nav } from './nav';
import { notes } from './notes';
import { pdf } from './pdf';
import { plans } from './plans';
import { reader } from './reader';
import { selection } from './selection';
import { settings } from './settings';
import { shelf } from './shelf';
import { study } from './study';
import { translate } from './translate';
import { usage } from './usage';
import { web } from './web';

export const es: Record<MessageKey, string> = {
  ...a11y,
  ...appearance,
  ...artifacts,
  ...ask,
  ...auth,
  ...billing,
  ...bookmarks,
  ...chat,
  ...common,
  ...compare,
  ...cover,
  ...editor,
  ...errors,
  ...listen,
  ...meta,
  ...mvh,
  ...nav,
  ...notes,
  ...pdf,
  ...plans,
  ...reader,
  ...selection,
  ...settings,
  ...shelf,
  ...study,
  ...translate,
  ...usage,
  ...web,
};
