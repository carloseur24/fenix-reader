# Deploying fenixReader to Netlify

Netlify is the reference host. The repo already contains everything Netlify
needs:

- `netlify.toml` — build command, `dist/` publish directory, Node version and
  post-processing disabled.
- `public/_redirects` — serves the reader shell for every `/read/<id>`.
- `public/_headers` — CSP, framing, referrer and `sw.js` cache headers.

No environment variables are required for the default build. Do **not** use the
`build:e2e` artifact; it contains Playwright test hooks.

## One-time setup (dashboard)

1. Push the repository to GitHub and merge the import branch into the default
   branch.
2. In Netlify: **Add new site → Import an existing project → GitHub**, then pick
   `carloseur24/fenix-reader`.
3. Confirm the detected settings:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
   - **Node version:** `22.14.0` (from `netlify.toml`; the UI may show it after
     the first build)
4. Click **Deploy site**.
5. Add the custom domain under **Domain management**, wait for the managed
   certificate, then force HTTPS.
6. Enable HSTS only after every hostname redirects to HTTPS. Add this to
   `public/_headers` (Netlify does not use the Apache `.htaccess`):

   ```text
   /*
     Strict-Transport-Security: max-age=31536000; includeSubDomains
   ```

   A wrong `max-age` locks users out of the HTTP site, so make it a deliberate
   deploy step.

## CLI alternative

The dashboard import is simpler, but the CLI works if you have a Netlify token:

```bash
npx netlify-cli login
npx netlify-cli sites:create --name fenix-reader
npx netlify-cli link
npx netlify-cli deploy --prod
```

`login` opens a browser. `sites:create` needs the team selected interactively.

## Verify the deploy

```bash
curl -sI https://your-domain/ | grep -i "content-security-policy\|x-frame-options\|cache-control\|strict-transport"
curl -s -o /dev/null -w "%{http_code}\n" https://your-domain/read/abc        # expect 200
curl -s -o /dev/null -w "%{http_code}\n" https://your-domain/.htaccess       # expect 404
curl -sI https://your-domain/sw.js | grep -i cache-control                    # expect no-cache
```

Then in a browser:

- Install the PWA, go offline, reload an open book and check the position.
- Import an EPUB and a PDF.
- Confirm a new deploy triggers the "Update now" banner instead of swapping the
  shell under an open book.

## Why not GitHub Pages

GitHub Pages cannot apply the CSP/security headers in `_headers` and cannot
rewrite `/read/*` to the reader shell. It also serves project sites under a
subpath, while the manifest and icons use root-absolute paths. Netlify,
Cloudflare Pages or Apache/cPanel are the supported shapes.

## Cloudflare Pages

Cloudflare Pages reads the same `public/_redirects` and `public/_headers`.
Use build command `npm run build`, output directory `dist`, and Node `22.14.0`.
The Netlify-specific `netlify.toml` is ignored there.
