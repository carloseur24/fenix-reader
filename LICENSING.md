# Licensing

fenixReader is **dual-licensed**.

## Community edition — AGPL-3.0-or-later

The code in this repository is free software under the
[GNU Affero General Public License v3.0 or later](LICENSE). You may use, study,
fork, modify and self-host it. If you run a modified version as a network
service, section 13 requires you to offer the corresponding source to its users.

This is the license that keeps the project community-extensible: improvements
to the shared codebase stay available to the community, including when someone
turns it into a hosted product.

## Commercial and premium use

The copyright holder may grant separate commercial licenses. This is what makes
it possible to fund the project with things like:

- managed hosting and sync services;
- subscription AI features and premium study tools;
- white-label or OEM builds;
- a future React Native app that reuses this codebase.

A commercial license does not remove the AGPL obligations for anyone else using
the community edition. Premium code can live in a separate, separately licensed
package or repository; code that is derived from this repository and shipped to
users still needs a compatible license grant from the copyright holder.

To discuss a commercial license, open an issue or contact the maintainer.

## Contributions

To keep dual licensing possible, contributors must be able to grant the project
the rights it needs. Before a pull request is merged, the maintainer may ask for
a Contributor License Agreement (CLA). A lightweight CLA that keeps your
copyright while granting the project a perpetual, worldwide, non-exclusive,
royalty-free license (including the right to sublicense) is enough.

If a CLA is not in place yet, do not assume a contribution can be relicensed
commercially.

## Third-party components

Dependencies keep their own licenses. The important ones are:

| Component | License |
| --- | --- |
| Astro, React, React DOM | MIT |
| epub.js | BSD-3-Clause |
| pdf.js (`pdfjs-dist`) | Apache-2.0 |
| Tailwind CSS | MIT |
| Inter, Literata, Lora, Merriweather, Source Serif 4 | SIL Open Font License 1.1 |
| IBM Plex Sans, IBM Plex Mono | SIL Open Font License 1.1 |
| Workbox / `@vite-pwa/astro` | MIT |

Run `npm ls --all` for the complete dependency tree. Keep this table and any
bundled font license files in sync when dependencies change.

## Music and other assets

Bundled audio and cover artwork must have a license that permits redistribution.
The music shelf ships empty on purpose; see `public/music/README.md` before
adding tracks.

## Not legal advice

This document explains the project's intent, not a legal opinion. Review the
final licensing strategy with a lawyer before selling subscriptions or signing
enterprise customers.
