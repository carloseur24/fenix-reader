# Background music

fenixReader plays one looping playlist behind the book. This folder ships
empty on purpose: it is a shelf for **your** files, not placeholder URLs that
404 on the first click.

## 1. Drop the files in

Put the generated tracks here, next to this README:

    public/music/piano-lofi-01.mp3

Use lowercase names without spaces or `:` — Windows and some static hosts reject
them. Subfolders are fine as long as `src` matches.

**Formats:** MP3 works everywhere; OGG (Opus/Vorbis) on Chrome, Edge and Firefox;
M4A/AAC on Safari and iOS. If you ship a single format, ship MP3.

## 2. Edit `tracks.json`

`tracks.json` is an array. `src` is a path from the site root and must start with
`/music/`; a bare filename is also accepted and resolved against this folder.
`license` is optional and is shown on the lock screen as the artist line — put
the attribution there.

```json
[
  {
    "title": "Rain on the pages",
    "src": "/music/piano-lofi-01.mp3",
    "license": "CC BY 4.0 · your name"
  },
  {
    "title": "Late library",
    "src": "/music/piano-lofi-02.ogg"
  }
]
```

An empty array (`[]`) is valid: the bar stays visible with a short empty-state
message (no transport controls) that points back here, instead of silently
disappearing. A track whose file is missing or unreadable is skipped to the next
one, with a short notice; when every track is broken the bar says so and offers
Retry.

## 3. Behaviour

- One `<audio>` element, a looping playlist, play/pause, next and volume.
- The track index and playback position are stored in `settings.player` and
  restored paused — browsers require one tap before sound.
- Music ducks to 25% while the chat composer is focused and while Listen is
  reading, then returns to the chosen volume. iOS treats media volume as
  hardware-only (`audio.volume` is ignored), so there the slider is disabled and
  ducking cannot apply; every other platform gets both.
- `navigator.mediaSession` metadata and handlers drive the phone lock screen.
- The bar lives in the reader's normal flow, so it reserves its height instead
  of covering the last line of the page.

## Committing

Large audio does not belong in git. If the files are big, keep them out of the
repository and copy them to the server with the deploy:

    public/music/*.mp3
    public/music/*.ogg
    public/music/*.m4a

Keep `tracks.json` and this README committed: they are small and they explain
the shelf. The files are served from the same origin, so no CORS setup is
needed.
