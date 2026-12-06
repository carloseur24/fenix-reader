# Generated test fixtures

`make_fixtures.py` owns this directory. It builds the EPUB/PDF corpus with the
repo's Python pipeline and PyMuPDF, and it is not needed for the unit or
security suites.

## What is committed

The small EPUBs that `tests/unit` and `tests/security` read are committed so a
clean CI checkout can run them:

- `three-chapter.epub`
- `count-lie.epub`
- `central-lie-64.epub`
- `many-medium.epub`
- `manifest-100k.epub`
- `blob-css.epub`
- `renamed-opf-valid.epub`
- `renamed-opf-100k.epub`
- `renamed-nav-100k.epub`
- `xml-gt-opf.epub`
- `xml-gt-nav.epub`

Everything else is ignored: `fat-96mb.pdf`, the 200-file `malformed/` corpus,
the `property-*.epub` resume books and `forty-page.pdf` are generated on demand.

## Regenerating

From the repository root, with the sibling pipeline's virtualenv available:

```bash
.venv/bin/python tests/fixtures/make_fixtures.py
```

`tests/fixtures/global-setup.ts` runs this automatically before the full
Playwright suite. It uses `fat-96mb.pdf` as the "corpus generated" marker, so a
checkout with only the committed fixtures still regenerates the rest.

The security platform spec does not open a book. CI sets `RR_SKIP_FIXTURES=1`
for that job so globalSetup does not require Python.
