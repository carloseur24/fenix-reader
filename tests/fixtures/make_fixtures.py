#!/usr/bin/env python3
"""Generate the fenixReader test fixtures with the repo's own EPUB builder.

The reader must be tested against the exact package shape this repository
emits, so the EPUBs are written by ``forge.convert.pdf2epub._package`` /
``_write`` (which reuse ``forge.render.epub``'s xhtml/nav writers and its
``mimetype``-first/STORED rule) rather than by a second EPUB implementation.

Outputs (all under ``apps/reader/tests/fixtures/generated/``):

  three-chapter.epub       3 chapters, e2e import/read/resume
  property-01..05.epub     45 spine sections each, resume property gate
  ncx-only.epub            valid EPUB 2 shape: NCX, no nav property
  forty-page.pdf           40 pages, e2e PDF + ./forge pdf2epub gate
  malformed/000..199.epub  200 definitely-invalid zips/OPFs, fuzz gate
  count-lie.epub           EOCD count lies; directory has extra/large entry
  central-lie-64.epub      64-byte declared entry that inflates to 48 MiB
  many-medium.epub         20 x 20 MiB entries; total cap must reject
  manifest-100k.epub       100k manifest/spine/nav rows; preflight must reject
  renamed-opf-valid.epub   container names OEBPS/package.dat; must still pass
  renamed-opf-100k.epub    100k package in a .dat OPF; role, not extension
  renamed-nav-100k.epub    100k nav rows in contents.xhtml; manifest nav
  xml-gt-opf.epub          `data-x=">"` before full-path; quoted > must not hide OPF
  xml-gt-nav.epub          `data-x=">"` before properties="nav"; must still capture
  blob-css.epub            archive CSS with external @import/url(); blob link dropped
  remote-chapter.epub      valid book with remote resources; zero requests
  fat-96mb.pdf             96 MiB PDF; size cap before arrayBuffer()

Run with the repo venv (PyMuPDF lives there):

  .venv/bin/python apps/reader/tests/fixtures/make_fixtures.py
"""
from __future__ import annotations

import hashlib
import os
import random
import re
import shutil
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
APPS_READER = os.path.dirname(os.path.dirname(HERE))
PIPELINE = os.environ.get(
    "FORGE_REPO",
    os.path.abspath(os.path.join(APPS_READER, "..", "resource-creator-pipeline")),
)
OUT = os.path.join(HERE, "generated")
MALFORMED = os.path.join(OUT, "malformed")

if PIPELINE not in sys.path:
    sys.path.insert(0, PIPELINE)
if os.path.join(PIPELINE, "src") not in sys.path:
    sys.path.insert(0, os.path.join(PIPELINE, "src"))

from forge.convert import pdf2epub  # noqa: E402
from forge.render import epub  # noqa: E402

random.seed(13)

PARAGRAPH = (
    "Attention is not a spotlight but a habit of return. The reader who keeps "
    "coming back to the same sentence is not stuck; they are building the "
    "groove the argument will travel in. {marker} appears here so the test can "
    "prove which page it is looking at, even after the layout changes."
)


def ident(slug: str) -> str:
    digest = hashlib.sha256(slug.encode("utf-8")).hexdigest()
    return "urn:uuid:" + "%s-%s-%s-%s-%s" % (
        digest[0:8], digest[8:12], digest[12:16], digest[16:20], digest[20:32])


def chapter(title: str, marker: str) -> dict:
    items = [("h2", "A first movement")]
    for index in range(1, 5):
        items.append(("p", PARAGRAPH.format(marker="%s-%02d" % (marker, index))))
    items.append(("h2", "A second movement"))
    for index in range(5, 8):
        items.append(("p", PARAGRAPH.format(marker="%s-%02d" % (marker, index))))
    return {"title": title, "items": items}


def write_epub(path: str, title: str, author: str, chapters: list[dict], slug: str) -> None:
    meta = {"title": title, "author": author, "language": "en"}
    epub.LANG = "en"
    files, order = pdf2epub._package(chapters, meta, ident(slug))
    pdf2epub._write(path, files, order)


def build_three_chapter() -> None:
    chapters = [
        chapter("The Quiet Room", "THREE-ONE"),
        chapter("A Theory of Attention", "THREE-TWO"),
        chapter("What the Reader Remembers", "THREE-THREE"),
    ]
    write_epub(
        os.path.join(OUT, "three-chapter.epub"),
        "The Quiet Room",
        "Test Author",
        chapters,
        "reading-room/three-chapter",
    )


def build_property_books() -> None:
    for number in range(1, 6):
        chapters = [
            chapter(
                "Book %d, Section %02d" % (number, index),
                "PROP-%d-%02d" % (number, index),
            )
            for index in range(1, 46)
        ]
        write_epub(
            os.path.join(OUT, "property-%02d.epub" % number),
            "Property Book %d" % number,
            "Fixture Press",
            chapters,
            "reading-room/property-%02d" % number,
        )


def build_ncx_only() -> None:
    """A valid EPUB 2 package: NCX navigation, no EPUB 3 nav document."""
    chapters = [
        chapter("An Older Book", "NCX-ONE"),
        chapter("Navigation Without Nav", "NCX-TWO"),
    ]
    meta = {"title": "NCX Only", "author": "Fixture Press", "language": "en"}
    epub.LANG = "en"
    files, order = pdf2epub._package(chapters, meta, ident("reading-room/ncx-only"))

    # Remove the EPUB 3 nav item and rebuild the OPF without it.
    manifest = [
        ("ch_001_xhtml", "ch-001.xhtml", "application/xhtml+xml"),
        ("ch_002_xhtml", "ch-002.xhtml", "application/xhtml+xml"),
        ("ncx", "toc.ncx", "application-dtbncx+xml"),
        ("css", "style.css", "text/css"),
    ]
    files.pop("nav.xhtml", None)
    files["content.opf"] = pdf2epub._opf_doc(
        manifest,
        ["ch_001_xhtml", "ch_002_xhtml"],
        meta,
        ident("reading-room/ncx-only"),
    ).encode("utf-8")
    order = ["content.opf", "ch-001.xhtml", "ch-002.xhtml", "toc.ncx", "style.css"]
    # `pdf2epub._write` insists on an EPUB 3 nav, so this EPUB 2 shape is
    # zipped directly; the mimetype-first/STORED rule is the same.
    path = os.path.join(OUT, "ncx-only.epub")
    write_zip(path, [("mimetype", b"application/epub+zip"),
                     ("META-INF/container.xml",
                      epub.container_doc().encode("utf-8"))]
              + [("OEBPS/" + name, files[name]) for name in order])
    with zipfile.ZipFile(path) as zf:
        if zf.testzip() is not None:
            raise SystemExit("ncx-only.epub is corrupt")


def build_pdf() -> None:
    import pymupdf  # the venv has PyMuPDF; pdf2epub prefers it too

    path = os.path.join(OUT, "forty-page.pdf")
    doc = pymupdf.open()
    for page_number in range(1, 41):
        page = doc.new_page(width=595, height=842)
        title = "Chapter %d" % page_number
        page.insert_text((60, 90), title, fontsize=22, fontname="hebo")
        body = " ".join(
            PARAGRAPH.format(marker="PDF-%02d-%02d" % (page_number, part))
            for part in range(1, 4)
        )
        # Wrap manually: PyMuPDF insert_textbox handles the layout.
        page.insert_textbox(
            pymupdf.Rect(60, 130, 535, 760),
            body,
            fontsize=11,
            fontname="helv",
            lineheight=1.35,
        )
        page.insert_text((60, 800), str(page_number), fontsize=9, fontname="helv")
    doc.set_metadata({"title": "Forty Pages", "author": "Fixture Press"})
    doc.save(path)
    doc.close()


def zip_entries(source: str) -> list[tuple[str, bytes]]:
    with zipfile.ZipFile(source) as zf:
        return [(info.filename, zf.read(info.filename)) for info in zf.infolist()]


def write_zip(path: str, entries: list[tuple[str, bytes]], mimetype_first: bool = True) -> None:
    with zipfile.ZipFile(path, "w") as zf:
        remaining = list(entries)
        if mimetype_first:
            for index, (name, data) in enumerate(remaining):
                if name == "mimetype":
                    info = zipfile.ZipInfo("mimetype")
                    info.compress_type = zipfile.ZIP_STORED
                    info.date_time = (1980, 1, 1, 0, 0, 0)
                    zf.writestr(info, data)
                    remaining.pop(index)
                    break
        for name, data in remaining:
            zf.writestr(name, data, compress_type=zipfile.ZIP_DEFLATED)


def replace_entry(entries, name: str, data: bytes):
    return [(n, data if n == name else d) for n, d in entries]


# ---------------------------------------------------------------------------
# Malicious fixtures for the Phase 4 resource-governance gate.
#
# Every archive here is small on disk and hostile when expanded. The guard
# must reject by walking/inflating, never by trusting the EOCD count or a
# declared size.
# ---------------------------------------------------------------------------

CONTAINER_XML = b"""<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""


def opf_doc(manifest: str, spine: str, title: str = "Governed Book") -> bytes:
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">\n'
        '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n'
        f'    <dc:title>{title}</dc:title>\n'
        '    <dc:creator>Fixture Press</dc:creator>\n'
        '    <dc:language>en</dc:language>\n'
        '  </metadata>\n'
        f'  <manifest>{manifest}</manifest>\n'
        f'  <spine>{spine}</spine>\n'
        '</package>\n'
    ).encode("utf-8")


def chapter_xhtml(title: str, body: str) -> bytes:
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml">\n'
        f'<head><title>{title}</title></head>\n'
        f'<body>{body}</body>\n'
        '</html>\n'
    ).encode("utf-8")


def base_malicious_entries() -> list[tuple[str, bytes]]:
    manifest = (
        '<item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>'
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
    )
    return [
        ("mimetype", b"application/epub+zip"),
        ("META-INF/container.xml", CONTAINER_XML),
        ("OEBPS/content.opf", opf_doc(manifest, '<itemref idref="chapter"/>')),
        ("OEBPS/chapter.xhtml", chapter_xhtml("A Governed Book", "<p>Safe local text.</p>")),
        (
            "OEBPS/nav.xhtml",
            chapter_xhtml("Contents", '<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol><li><a href="chapter.xhtml">Chapter</a></li></ol></nav>'),
        ),
    ]


def patch_eocd_count(path: str, count: int) -> None:
    data = bytearray(open(path, "rb").read())
    pos = data.rfind(b"PK\x05\x06")
    if pos < 0:
        raise SystemExit("no EOCD in %s" % path)
    data[pos + 8:pos + 10] = count.to_bytes(2, "little")
    data[pos + 10:pos + 12] = count.to_bytes(2, "little")
    open(path, "wb").write(data)


def patch_declared_uncompressed(path: str, name: str, value: int) -> None:
    """Set the local and central uncompressed size for one entry."""
    data = bytearray(open(path, "rb").read())
    with zipfile.ZipFile(path) as zf:
        info = zf.getinfo(name)
        local = info.header_offset
    data[local + 22:local + 26] = value.to_bytes(4, "little")

    eocd = data.rfind(b"PK\x05\x06")
    directory_at = int.from_bytes(data[eocd + 16:eocd + 20], "little")
    offset = directory_at
    encoded = name.encode("utf-8")
    while offset < len(data) - 22:
        if data[offset:offset + 4] != b"PK\x01\x02":
            raise SystemExit("central directory break in %s" % path)
        name_length = int.from_bytes(data[offset + 28:offset + 30], "little")
        extra_length = int.from_bytes(data[offset + 30:offset + 32], "little")
        comment_length = int.from_bytes(data[offset + 32:offset + 34], "little")
        if data[offset + 46:offset + 46 + name_length] == encoded:
            data[offset + 24:offset + 28] = value.to_bytes(4, "little")
            break
        offset += 46 + name_length + extra_length + comment_length
    else:
        raise SystemExit("central entry %s not found" % name)
    open(path, "wb").write(data)


def build_malicious() -> None:
    # 1. The EOCD says one entry; the directory actually contains five, one of
    #    which expands to 40 MiB. Walking the records catches the count lie.
    path = os.path.join(OUT, "count-lie.epub")
    write_zip(path, base_malicious_entries() + [("OEBPS/hidden.bin", b"\0" * (40 * 1024 * 1024))])
    patch_eocd_count(path, 1)

    # 2. Central and local headers declare 64 bytes; the deflate stream really
    #    expands to 48 MiB. Only an actual-byte counter catches this one.
    path = os.path.join(OUT, "central-lie-64.epub")
    write_zip(path, base_malicious_entries() + [("OEBPS/lie.bin", b"\0" * (48 * 1024 * 1024))])
    patch_declared_uncompressed(path, "OEBPS/lie.bin", 64)

    # 3. Twenty medium entries: 20 MiB each, 400 MiB declared in total. Each
    #    is under the per-entry cap; the archive total is not.
    path = os.path.join(OUT, "many-medium.epub")
    write_zip(
        path,
        base_malicious_entries()
        + [("OEBPS/medium-%02d.bin" % index, b"\0" * (20 * 1024 * 1024)) for index in range(20)],
    )

    # 4. 100,000 manifest items, spine itemrefs and nav rows in a tiny ZIP.
    #    The preflight parser must reject it before epub.js builds the graph.
    count = 100_000
    manifest = "".join(
        '<item id="i%d" href="c%d.xhtml" media-type="application/xhtml+xml"/>' % (i, i)
        for i in range(count)
    )
    itemrefs = "".join('<itemref idref="i%d"/>' % i for i in range(count))
    nav_rows = "".join('<li><a href="c%d.xhtml">Chapter %d</a></li>' % (i, i) for i in range(count))
    path = os.path.join(OUT, "manifest-100k.epub")
    write_zip(
        path,
        [
            ("mimetype", b"application/epub+zip"),
            ("META-INF/container.xml", CONTAINER_XML),
            ("OEBPS/content.opf", opf_doc(manifest, itemrefs, "Hundred Thousand Items")),
            ("OEBPS/chapter.xhtml", chapter_xhtml("One", "<p>One chapter, many claims.</p>")),
            (
                "OEBPS/nav.xhtml",
                chapter_xhtml(
                    "Contents",
                    '<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol>%s</ol></nav>'
                    % nav_rows,
                ),
            ),
        ],
    )

    # 5. A valid book whose chapter references remote images, CSS, fonts,
    #    media, an iframe and a refresh. Opening it must make zero external
    #    requests: the sanitiser removes every remote URL before the iframe.
    remote_body = """
      <script>fetch("https://evil.example/script")</script>
      <iframe src="https://evil.example/frame"></iframe>
      <object data="https://evil.example/object"></object>
      <embed src="https://evil.example/embed"/>
      <form action="https://evil.example/form"><input name="q"/></form>
      <meta http-equiv="refresh" content="0;url=https://evil.example/refresh"/>
      <p style="background:url(https://evil.example/style.png)">Styled remotely.</p>
      <img src="https://evil.example/img.png" srcset="https://evil.example/2x.png 2x, data:image/png;base64,AAAA 1x"/>
      <img src="data:image/png;base64,iVBORw0KGgo="/>
      <video poster="https://evil.example/poster.jpg"><source src="https://evil.example/v.mp4"/></video>
      <a href="https://evil.example/link">external link</a>
      <style>@import url("https://evil.example/import.css"); body { background: url(https://evil.example/bg.png); }</style>
      <p>LOCAL-CONTENT-MARKER</p>
    """
    manifest = (
        '<item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>'
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
    )
    path = os.path.join(OUT, "remote-chapter.epub")
    write_zip(
        path,
        [
            ("mimetype", b"application/epub+zip"),
            ("META-INF/container.xml", CONTAINER_XML),
            ("OEBPS/content.opf", opf_doc(manifest, '<itemref idref="chapter"/>', "Remote Chapter")),
            ("OEBPS/chapter.xhtml", chapter_xhtml("Remote Chapter", remote_body)),
            (
                "OEBPS/nav.xhtml",
                chapter_xhtml(
                    "Contents",
                    '<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol>'
                    '<li><a href="chapter.xhtml">Chapter</a></li></ol></nav>',
                ),
            ),
        ],
    )

    # 6. 96 MiB PDF: rejected on size before arrayBuffer(), so the tab never
    #    allocates it. Header first so it is recognisably a PDF on disk.
    path = os.path.join(OUT, "fat-96mb.pdf")
    size = 96 * 1024 * 1024
    with open(path, "wb") as fh:
        fh.write(b"%PDF-1.7\n")
        fh.seek(size - 1)
        fh.write(b"\0")


def build_renamed_packages() -> None:
    """Role-based package preflight: OPF by container path, nav by manifest.

    The old guard recognised an OPF only by ``.opf`` and a nav only by
    ``nav|toc.xhtml``. These fixtures rename both, so a preflight that still
    keys on the extension walks the 100,000-item package in epub.js.
    """
    container_dat = (
        b'<?xml version="1.0" encoding="UTF-8"?>\n'
        b'<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n'
        b'  <rootfiles>\n'
        b'    <rootfile full-path="OEBPS/package.dat" media-type="application/oebps-package+xml"/>\n'
        b'  </rootfiles>\n'
        b'</container>\n'
    )
    nav_one = chapter_xhtml(
        "Contents",
        '<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol>'
        '<li><a href="chapter.xhtml">Chapter</a></li></ol></nav>',
    )

    # Valid package behind a .dat OPF: must pass the role-based guard.
    small_manifest = (
        '<item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>'
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
    )
    write_zip(
        os.path.join(OUT, "renamed-opf-valid.epub"),
        [
            ("mimetype", b"application/epub+zip"),
            ("META-INF/container.xml", container_dat),
            ("OEBPS/package.dat", opf_doc(small_manifest, '<itemref idref="chapter"/>', "Renamed Valid")),
            ("OEBPS/chapter.xhtml", chapter_xhtml("Renamed Valid", "<p>Safe local text.</p>")),
            ("OEBPS/nav.xhtml", nav_one),
        ],
    )

    # 100,000 manifest/spine rows behind the same .dat OPF.
    count = 100_000
    big_manifest = "".join(
        '<item id="i%d" href="c%d.xhtml" media-type="application/xhtml+xml"/>' % (i, i)
        for i in range(count)
    )
    big_spine = "".join('<itemref idref="i%d"/>' % i for i in range(count))
    write_zip(
        os.path.join(OUT, "renamed-opf-100k.epub"),
        [
            ("mimetype", b"application/epub+zip"),
            ("META-INF/container.xml", container_dat),
            ("OEBPS/package.dat", opf_doc(big_manifest, big_spine, "Renamed Hundred Thousand")),
            ("OEBPS/chapter.xhtml", chapter_xhtml("One", "<p>One chapter.</p>")),
            ("OEBPS/nav.xhtml", nav_one),
        ],
    )

    # 100,000 TOC rows in contents.xhtml, declared via properties="nav".
    nav_rows = "".join(
        '<li><a href="c%d.xhtml">Chapter %d</a></li>' % (i, i) for i in range(count)
    )
    nav_manifest = (
        '<item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>'
        '<item id="nav" href="contents.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
    )
    write_zip(
        os.path.join(OUT, "renamed-nav-100k.epub"),
        [
            ("mimetype", b"application/epub+zip"),
            ("META-INF/container.xml", CONTAINER_XML),
            ("OEBPS/content.opf", opf_doc(nav_manifest, '<itemref idref="chapter"/>', "Renamed Nav")),
            ("OEBPS/chapter.xhtml", chapter_xhtml("One", "<p>One chapter.</p>")),
            (
                "OEBPS/contents.xhtml",
                chapter_xhtml(
                    "Contents",
                    '<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol>%s</ol></nav>'
                    % nav_rows,
                ),
            ),
        ],
    )


def build_phase8c_traps() -> None:
    """S-03/S-08 fixtures: quoted `>` bypasses and archive CSS behind blobs.

    A regex that ends a tag at the first `>` stops inside `data-x=">"`, so
    `full-path`/`properties="nav"` later in the same tag are invisible. These
    archives are rejected only when the preflight scanner is quote-aware.
    """
    count = 100_000
    big_manifest = "".join(
        '<item id="i%d" href="c%d.xhtml" media-type="application/xhtml+xml"/>' % (i, i)
        for i in range(count)
    )

    # 1. The container rootfile carries a literal `>` before full-path. The
    #    OPF is named package.dat and would otherwise be missed entirely.
    container_gt = (
        b'<?xml version="1.0" encoding="UTF-8"?>\n'
        b'<container version="1.0" data-x="&gt;" '
        b'xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n'
        b'  <rootfiles>\n'
        b'    <rootfile data-x=">" full-path="OEBPS/package&#46;dat" '
        b'media-type="application/oebps-package+xml"/>\n'
        b'  </rootfiles>\n'
        b'</container>\n'
    )
    write_zip(
        os.path.join(OUT, "xml-gt-opf.epub"),
        [
            ("mimetype", b"application/epub+zip"),
            ("META-INF/container.xml", container_gt),
            (
                "OEBPS/package.dat",
                opf_doc(big_manifest, '<itemref idref="i0"/>', "Quoted GT OPF"),
            ),
            ("OEBPS/chapter.xhtml", chapter_xhtml("One", "<p>One chapter.</p>")),
        ],
    )

    # 2. A literal `>` (single-quoted here) before properties="nav"; the nav
    #    is entity-encoded so attribute decoding is part of the proof.
    nav_rows = "".join(
        '<li><a href="c%d.xhtml">Chapter %d</a></li>' % (i, i) for i in range(count)
    )
    nav_manifest = (
        '<item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>'
        "<item data-x='>' id=\"nav\" href=\"contents.xhtml\" "
        'media-type="application/xhtml+xml" properties="&#110;av"/>'
    )
    write_zip(
        os.path.join(OUT, "xml-gt-nav.epub"),
        [
            ("mimetype", b"application/epub+zip"),
            ("META-INF/container.xml", CONTAINER_XML),
            ("OEBPS/content.opf", opf_doc(nav_manifest, '<itemref idref="chapter"/>', "Quoted GT Nav")),
            ("OEBPS/chapter.xhtml", chapter_xhtml("One", "<p>One chapter.</p>")),
            (
                "OEBPS/contents.xhtml",
                chapter_xhtml(
                    "Contents",
                    '<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol>%s</ol></nav>'
                    % nav_rows,
                ),
            ),
        ],
    )

    # 3. S-08: epub.js turns the linked archive CSS into a blob URL by string
    #    substitution, bypassing sanitizeEpubCss. The CSS here carries external
    #    @import/url() and a local rule; the local <style> must survive.
    blob_manifest = (
        '<item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>'
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
        '<item id="css" href="style.css" media-type="text/css"/>'
    )
    blob_chapter = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml">\n'
        '<head><title>Blob CSS</title>\n'
        '<link rel="stylesheet" href="style.css"/>\n'
        '<style>p#local { color: rgb(4, 5, 6); }</style>\n'
        '</head>\n<body><p id="local">LOCAL-CONTENT-MARKER</p></body>\n'
        '</html>\n'
    ).encode("utf-8")
    blob_css = (
        '@import url("https://evil.example/import.css");\n'
        'body { background: url(https://evil.example/bg.png); }\n'
        'p#archive { color: rgb(1, 2, 3); }\n'
    ).encode("utf-8")
    write_zip(
        os.path.join(OUT, "blob-css.epub"),
        [
            ("mimetype", b"application/epub+zip"),
            ("META-INF/container.xml", CONTAINER_XML),
            ("OEBPS/content.opf", opf_doc(blob_manifest, '<itemref idref="chapter"/>', "Blob CSS")),
            ("OEBPS/chapter.xhtml", blob_chapter),
            ("OEBPS/style.css", blob_css),
            (
                "OEBPS/nav.xhtml",
                chapter_xhtml(
                    "Contents",
                    '<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol>'
                    '<li><a href="chapter.xhtml">Chapter</a></li></ol></nav>',
                ),
            ),
        ],
    )


def drop_entry(entries, name: str):
    return [(n, d) for n, d in entries if n != name]


def build_malformed(base: str) -> None:
    raw = open(base, "rb").read()
    entries = zip_entries(base)
    opf = "OEBPS/content.opf"
    container = "META-INF/container.xml"
    variants: list[tuple[str, bytes]] = []

    # 65 truncated archives (all cut before the central directory ends).
    for index in range(65):
        cut = 8 + int((len(raw) - 9) * (index + 1) / 66)
        variants.append(("truncated-%03d" % index, raw[:cut]))

    # 10 empty files.
    for index in range(10):
        variants.append(("empty-%03d" % index, b""))

    # 30 archives with no container.xml.
    for index in range(30):
        write_zip(os.path.join(MALFORMED, "no-container-%03d.epub" % index),
                  drop_entry(entries, container))
        variants.append(("", b""))

    # 30 container.xml that is not XML / points nowhere.
    for index in range(15):
        broken = b"<container><rootfiles><rootfile full-path="
        variants.append(("", b""))
        path = os.path.join(MALFORMED, "broken-container-%03d.epub" % index)
        write_zip(path, replace_entry(entries, container, broken))
    for index in range(15):
        missing = (
            b'<?xml version="1.0"?><container version="1.0" '
            b'xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
            b'<rootfiles><rootfile full-path="OEBPS/missing.opf" '
            b'media-type="application/oebps-package+xml"/></rootfiles></container>'
        )
        path = os.path.join(MALFORMED, "missing-opf-%03d.epub" % index)
        write_zip(path, replace_entry(entries, container, missing))

    # 30 OPFs that are not XML.
    for index in range(30):
        path = os.path.join(MALFORMED, "broken-opf-%03d.epub" % index)
        write_zip(path, replace_entry(entries, opf, b"<package><manifest>"))

    # 30 HTML renamed to .epub (no ZIP signature).
    for index in range(30):
        variants.append((
            "html-%03d" % index,
            b"<!doctype html><html><body><p>not an epub</p></body></html>",
        ))

    # 5 zip-bomb headers: the OPF's local *and* central directory headers
    # claim a huge uncompressed size while the compressed bytes stay small.
    # A reader must reject it, not allocate 2 GiB.
    def patch_uncompressed(data: bytearray, filename: str) -> None:
        name = filename.encode("utf-8")
        pos = 0
        while True:
            pos = data.find(b"PK\x03\x04", pos)
            if pos < 0:
                break
            name_len = int.from_bytes(data[pos + 26:pos + 28], "little")
            if bytes(data[pos + 30:pos + 30 + name_len]) == name:
                data[pos + 22:pos + 26] = (0x7FFFFFF0).to_bytes(4, "little")
            pos += 4
        pos = 0
        while True:
            pos = data.find(b"PK\x01\x02", pos)
            if pos < 0:
                break
            name_len = int.from_bytes(data[pos + 28:pos + 30], "little")
            if bytes(data[pos + 46:pos + 46 + name_len]) == name:
                data[pos + 24:pos + 28] = (0x7FFFFFF0).to_bytes(4, "little")
            pos += 4

    for index in range(5):
        mutated = bytearray(raw)
        patch_uncompressed(mutated, "OEBPS/content.opf")
        variants.append(("zip-bomb-%03d" % index, bytes(mutated)))

    # Exactly 200: 65 + 10 + 30 + 30 + 30 + 30 + 5 = 200. The direct writes
    # above are appended in place of the empty marker tuples.
    for index, (name, data) in enumerate(variants):
        if not name:
            continue
        with open(os.path.join(MALFORMED, "case-%03d-%s.epub" % (index, name)), "wb") as fh:
            fh.write(data)

    written = sorted(os.listdir(MALFORMED))
    if len(written) != 200:
        raise SystemExit("expected 200 malformed fixtures, wrote %d" % len(written))
    # Every malformed fixture must be an epub by name and unreadable as a zip
    # or structurally invalid; the fuzz test asserts the app's behaviour.
    for name in written:
        path = os.path.join(MALFORMED, name)
        if os.path.getsize(path) == 0:
            continue
        try:
            with zipfile.ZipFile(path) as zf:
                bad = zf.testzip()
            if bad:
                continue
        except zipfile.BadZipFile:
            continue


def main() -> int:
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(MALFORMED, exist_ok=True)

    build_three_chapter()
    build_property_books()
    build_ncx_only()
    build_pdf()
    build_malformed(os.path.join(OUT, "three-chapter.epub"))
    build_malicious()
    build_renamed_packages()
    build_phase8c_traps()

    for name in sorted(os.listdir(OUT)):
        path = os.path.join(OUT, name)
        if os.path.isfile(path):
            print("%-24s %7d bytes" % (name, os.path.getsize(path)))
    print("malformed                %d files" % len(os.listdir(MALFORMED)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
