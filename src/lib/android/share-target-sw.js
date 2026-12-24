/**
 * Web Share Target POST handler for the Android TWA.
 *
 * Chrome 86+ supports Web Share Target inside a Trusted Web Activity. The web
 * manifest points `share_target.action` at `/share-target`; Chrome posts the
 * shared files as `multipart/form-data`. This function stores them in Cache
 * Storage, then answers with a `303` to `/library?shared=<keys>` so the shelf
 * can show an import prompt. Nothing is imported here, and nothing leaves the
 * device.
 *
 * IMPORTANT: `@vite-pwa/workbox-build` serializes this function into the
 * generated service worker (`runtimeCaching` accepts a function handler). It
 * must therefore stay self-contained: no imports and no references to
 * module-level values, because those bindings do not exist in the worker.
 * Keep the constants in sync with `src/lib/android/share.ts` and
 * `public/manifest.webmanifest`.
 */
export async function shareTargetHandler({ event }) {
  var CACHE_NAME = 'fenix-share-target-v1';
  var FILE_FIELD = 'file';
  var MAX_FILE_BYTES = 64 * 1024 * 1024;
  var MAX_TOTAL_BYTES = 128 * 1024 * 1024;
  var MAX_FILES = 8;
  var MIME_TYPES = {
    'application/epub+zip': true,
    'application/pdf': true,
    'text/markdown': true,
    'text/x-markdown': true,
  };
  var EXTENSIONS = ['.epub', '.pdf', '.md', '.markdown'];

  function redirect(params) {
    var target = new URL('/library', self.location.origin);
    // Play-policy app-mode marker; AppShell reads it before paint. Keep in
    // sync with src/lib/android/twa.ts.
    target.searchParams.set('app', 'android');
    Object.keys(params).forEach(function (key) {
      if (params[key]) target.searchParams.set(key, params[key]);
    });
    return Response.redirect(target.href, 303);
  }

  function isAllowed(file) {
    var name = String(file.name || '').toLowerCase();
    var type = String(file.type || '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    for (var i = 0; i < EXTENSIONS.length; i += 1) {
      if (name.endsWith(EXTENSIONS[i])) return true;
    }
    return MIME_TYPES[type] === true;
  }

  try {
    var form = await event.request.formData();
    var entries = form.getAll(FILE_FIELD);
    var incoming = [];
    for (var i = 0; i < entries.length; i += 1) {
      var entry = entries[i];
      if (entry && typeof entry !== 'string' && typeof entry.size === 'number') {
        incoming.push(entry);
      }
    }

    if (incoming.length === 0) {
      return redirect({ share_error: 'empty' });
    }

    // Only one share is pending at a time. Clearing first prevents an
    // abandoned prompt from being mixed with the next share.
    var cache = await caches.open(CACHE_NAME);
    var stale = await cache.keys();
    for (var s = 0; s < stale.length; s += 1) {
      await cache.delete(stale[s]);
    }

    var ids = [];
    var unsupported = 0;
    var tooLarge = 0;
    var totalBytes = 0;
    var candidates = incoming.slice(0, MAX_FILES);
    var droppedByCount = incoming.length - candidates.length;

    for (var c = 0; c < candidates.length; c += 1) {
      var file = candidates[c];
      if (!isAllowed(file)) {
        unsupported += 1;
        continue;
      }
      if (file.size > MAX_FILE_BYTES || totalBytes + file.size > MAX_TOTAL_BYTES) {
        tooLarge += 1;
        continue;
      }

      totalBytes += file.size;
      var id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
      var key = new URL('/share-target/file/' + id, self.location.origin).href;
      var headers = new Headers();
      headers.set('Content-Type', file.type || 'application/octet-stream');
      headers.set('X-Fenix-File-Name', encodeURIComponent(file.name || 'shared-file'));
      headers.set('X-Fenix-File-Size', String(file.size));
      headers.set('X-Fenix-Shared-At', String(Date.now()));
      await cache.put(key, new Response(file, { headers: headers }));
      ids.push(id);
    }

    if (ids.length === 0) {
      if (unsupported > 0) return redirect({ share_error: 'unsupported' });
      if (tooLarge > 0 || droppedByCount > 0) return redirect({ share_error: 'too-large' });
      return redirect({ share_error: 'empty' });
    }

    var skipped = unsupported + tooLarge + droppedByCount;
    if (skipped > 0) {
      return redirect({ shared: ids.join(','), share_skipped: String(skipped) });
    }
    return redirect({ shared: ids.join(',') });
  } catch (error) {
    // A malformed multipart body, a quota failure or an unreadable handle
    // lands on the shelf's existing error surface; it must never reject the
    // navigation. Drop any partially stored payload first.
    try {
      var failedCache = await caches.open(CACHE_NAME);
      var failedKeys = await failedCache.keys();
      for (var f = 0; f < failedKeys.length; f += 1) {
        await failedCache.delete(failedKeys[f]);
      }
    } catch (cleanupError) {
      // Best effort only.
    }
    return redirect({ share_error: 'unreadable' });
  }
}
