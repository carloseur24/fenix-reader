/**
 * DOM hand-off points shared between islands.
 *
 * The reader and the study rail are separate React roots on /read/[id]. A slot
 * id lets one island render controls into a node the other island owns without
 * lifting reader state into the rail.
 */

/** Reading-route top bar: a full-width strip above both panes. The EPUB reader
 * portals its controls here so the bar floats over the whole layout instead of
 * living inside the stage or the study rail. */
export const READER_TOP_BAR_SLOT_ID = 'reader-top-bar-slot';

/** Phone reader bar: the always-visible strip owned by the shell. The Contents
 * trigger is portaled here so it does not hide behind the settings sheet. */
export const READER_MOBILE_CONTENTS_SLOT_ID = 'reader-mobile-contents-slot';
