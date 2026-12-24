/**
 * The translation studio's data layer.
 *
 * Import job/chapter types and caps from `./types`, and persistence from
 * `./store`. Nothing here touches the network, the AI runtime or React: Phase 2
 * and later phases build on this surface, and the UI never opens IndexedDB
 * directly.
 */
export * from './types';
export * from './store';
