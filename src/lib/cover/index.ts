/**
 * Public cover surface.
 *
 * Import from `src/lib/cover` in the UI; the individual modules stay internal
 * so the pipeline can move without touching every caller.
 */
export * from './types';
export * from './errors';
export * from './sniff';
export * from './url';
export * from './decode';
export * from './geometry';
export * from './tone';
export * from './render';
export * from './sources/openlibrary';
export * from './sources/pdf';
export * from './sources/generated';
