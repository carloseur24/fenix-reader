/**
 * Android "Open with" files — `window.launchQueue`.
 *
 * The TWA's `FileHandlingActivity0` alias declares the native `VIEW` filter,
 * and `android-browser-helper` passes the `content://` URIs to Chrome. Chrome
 * queues them until the page installs a consumer, so registering late is safe:
 * a cold start on `/library` still receives the file.
 *
 * The File Handling API is not in the DOM type library yet, and on Android the
 * support comes from the TWA shell rather than a normal Chrome tab. These
 * local interfaces describe only the sliver this app reads.
 */
import { SHARE_MAX_FILES } from './share';

interface LaunchFileHandle {
  getFile(): Promise<File>;
}

interface LaunchParamsLike {
  files?: LaunchFileHandle[];
}

interface LaunchQueueLike {
  setConsumer(consumer: (params: LaunchParamsLike) => void): void;
}

/** True when the TWA shell exposed the launch queue (feature detection). */
export function hasLaunchQueue(): boolean {
  if (typeof window === 'undefined') return false;
  const queue = (window as unknown as { launchQueue?: LaunchQueueLike }).launchQueue;
  return Boolean(queue && typeof queue.setConsumer === 'function');
}

/**
 * Install the launch consumer.
 *
 * Returns `false` in a normal browser tab, where the app keeps the file picker
 * and drag/drop as its import paths. Read failures are reported once through
 * `onError`; the shelf shows the existing "could not read" copy instead of
 * crashing.
 */
export function listenForLaunchedFiles(
  onFiles: (files: File[]) => void,
  onError?: () => void,
): boolean {
  if (typeof window === 'undefined') return false;
  const queue = (window as unknown as { launchQueue?: LaunchQueueLike }).launchQueue;
  if (!queue || typeof queue.setConsumer !== 'function') return false;

  try {
    queue.setConsumer((params) => {
      const handles = params && Array.isArray(params.files) ? params.files : [];
      if (handles.length === 0) return;

      void Promise.all(
        handles.map(async (handle) => {
          try {
            return await handle.getFile();
          } catch {
            return null;
          }
        }),
      ).then((files) => {
        const usable = files
          .filter((file): file is File => file !== null)
          .slice(0, SHARE_MAX_FILES);
        if (usable.length > 0) onFiles(usable);
        else onError?.();
      });
    });
  } catch {
    // A browser that exposes launchQueue but refuses a second consumer must
    // not take down the shelf; the picker remains available.
    return false;
  }

  return true;
}
