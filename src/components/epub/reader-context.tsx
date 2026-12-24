/**
 * The reader boundary.
 *
 * `ReaderHandle` is frozen in src/lib/contracts/index.ts; this module is the
 * only sanctioned way for another island to reach it. Do not import the
 * reader's rendition or epub.js from the rail, appearance panel or player.
 *
 * Astro mounts every `client:only` component as its own React root, so a plain
 * React context cannot cross from the reader island to the appearance island.
 * The provider therefore publishes the handle twice:
 *
 *   1. through React context, for components inside the reader subtree;
 *   2. through a window-level registry, for sibling islands (appearance,
 *      player, chat).
 *
 * The window hop is deliberately tiny and framework-free. It also survives the
 * case where Vite puts two islands in different chunks with different copies of
 * this module.
 *
 * Privacy/hygiene: the registry is a debug hook, not app state. It exists on
 * `window` only while a real rendition is mounted; the provider deletes it on
 * unmount, and a page without a book never creates it (Phase 6, SEC-23).
 */
import {
  createContext,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { ReaderHandle } from '../../lib/contracts';

interface HandleRegistry {
  handle: ReaderHandle | null;
  listeners: Set<() => void>;
}

const REGISTRY_KEY = '__rrReaderHandleRegistry' as const;
/** Same-window bridge so separate module copies see each publish/clear. */
const HANDLE_EVENT = 'rr:reader-handle';

interface ReaderWindow extends Window {
  __rrReaderHandleRegistry?: HandleRegistry;
}

/**
 * Module-local state. The window registry points at this object while a handle
 * exists; keeping the listeners here means removal from `window` does not drop
 * React subscriptions.
 */
const LOCAL: HandleRegistry = {
  handle: null,
  listeners: new Set<() => void>(),
};

function targetWindow(): ReaderWindow | null {
  return typeof window === 'undefined' ? null : (window as ReaderWindow);
}

/** Mirror the registry on `window` only while there is a handle to publish. */
function publishRegistry(): void {
  const target = targetWindow();
  if (!target) return;
  if (LOCAL.handle) {
    target[REGISTRY_KEY] = LOCAL;
  } else if (target[REGISTRY_KEY] === LOCAL) {
    delete target[REGISTRY_KEY];
  }
}

/** Adopt a handle another module copy published before this one mounted. */
function syncFromWindow(): void {
  const published = targetWindow()?.[REGISTRY_KEY];
  if (published && published.handle !== LOCAL.handle) {
    LOCAL.handle = published.handle;
  }
}

function notifyLocal(): void {
  for (const listener of Array.from(LOCAL.listeners)) listener();
}

function setSharedHandle(handle: ReaderHandle | null): void {
  if (LOCAL.handle === handle) {
    publishRegistry();
    return;
  }
  LOCAL.handle = handle;
  publishRegistry();
  targetWindow()?.dispatchEvent(
    new CustomEvent<ReaderHandle | null>(HANDLE_EVENT, { detail: handle }),
  );
  notifyLocal();
}

function subscribe(listener: () => void): () => void {
  syncFromWindow();
  LOCAL.listeners.add(listener);
  return () => {
    LOCAL.listeners.delete(listener);
  };
}

function getSnapshot(): ReaderHandle | null {
  syncFromWindow();
  return LOCAL.handle;
}

function getServerSnapshot(): ReaderHandle | null {
  return null;
}

if (typeof window !== 'undefined') {
  window.addEventListener(HANDLE_EVENT, (event) => {
    const detail = (event as CustomEvent<ReaderHandle | null>).detail ?? null;
    if (LOCAL.handle === detail) return;
    LOCAL.handle = detail;
    notifyLocal();
  });
}

const ReaderHandleContext = createContext<ReaderHandle | null>(null);

export interface ReaderProviderProps {
  handle?: ReaderHandle | null;
  children?: ReactNode;
  /**
   * Whether this provider owns the window-level registry. A compare pane passes
   * `false`: it supplies the React context to its own subtree while the primary
   * reader keeps the global handle.
   */
  publish?: boolean;
}

/**
 * Publish a handle for the lifetime of the reader.
 *
 * The cleanup only clears the registry when this provider is still the owner,
 * so a fast remount cannot null out the newer reader's handle. Clearing also
 * removes `window.__rrReaderHandleRegistry`, so an unmounted reader leaves no
 * window hook behind.
 */
export function ReaderProvider({
  handle = null,
  children,
  publish = true,
}: ReaderProviderProps) {
  useEffect(() => {
    // A provider with no handle is a no-op: it must not clear a handle that a
    // real reader already published from another island. A per-pane provider
    // (`publish: false`) only feeds React context, never the window registry.
    if (!publish || !handle) return;
    setSharedHandle(handle);
    return () => {
      if (LOCAL.handle === handle) setSharedHandle(null);
    };
  }, [handle, publish]);

  return <ReaderHandleContext.Provider value={handle}>{children}</ReaderHandleContext.Provider>;
}

/**
 * The only hook the appearance panel, rail, player and artifact views need.
 * Returns null until a reader (EPUB or PDF) is mounted.
 */
export function useReaderHandle(): ReaderHandle | null {
  const nearby = useContext(ReaderHandleContext);
  const shared = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return nearby ?? shared;
}
