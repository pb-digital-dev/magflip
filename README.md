# MagFlip

In-house flipbook workshop: hand it a magazine PDF, get back a folder that plays
the issue in any browser, with one shared engine that runs every issue ever made.

Built for the AFM Quarterly digital editions on americanfootballquarterly.com,
replacing a third-party flipbook subscription. Not a product, not for sale.

## How it fits together

```
PDF  ->  pipeline (poppler + sharp + pdf.js)  ->  data/issues/<slug>/
                                                   manifest.json   the contract the engine reads
                                                   search.json     per-page text
                                                   cover.jpg
                                                   pages/0001/{thumb,medium,large}.webp
public/engine/v1/  magflip.js + magflip.css      ONE engine plays any manifest (v1 shape)
CMS (/admin)       upload, progress, contents, options, preview, export
export             <slug>/ folder as a zip: index.html or index.php (PHP guard), pages, manifest,
                   files/shot.jpg (what issue-toc.php expects), engine/ (bundled) or ../magflip-engine/v1/ (shared)
```

Reader features (v1): two-page spreads with a 3D page turn (single page + slide on
phones), keyboard/swipe/edge navigation, thumbnails, contents panel, full-text search,
zoom with pan and pinch, link hotspots from the PDF (web links, go-to-page, and popup links
that open a page such as a video inside the reader), deep links (`#p=12`), fullscreen, copy-link,
optional PDF download.

## Running it

```
cp .env.example .env    # fill in DB + SESSION_SECRET + DATA_DIR (+ ADMIN_* for first boot)
npm install
npm start               # 127.0.0.1:3013
```

Needs `pdfinfo`, `pdftocairo`, `pdftotext` (Debian: `apt install poppler-utils`).
The schema is applied automatically on boot. The first admin is created from
`ADMIN_EMAIL` / `ADMIN_PASSWORD` when the users table is empty.

## Deploying on the TMS box

`/var/www/magflip` (git pull as root, runs as www-data), `magflip.service`, env in
`/etc/magflip.env`, nginx vhost `magflip.taylormadesites.net` -> 127.0.0.1:3013.
The host is noindex/nofollow everywhere (header, meta, robots.txt).

## Engine contract (manifest v1)

```json
{ "magflip": 1, "slug": "Vol4-2025", "title": "...", "pageCount": 44,
  "pageSize": { "width": 612, "height": 792 }, "cover": "cover.jpg", "search": "search.json",
  "options": { "download": "issue.pdf" | null, "brandColor": "#d6a419", "spreads": true, "startPage": 1 },
  "toc": [ { "title": "From the Editor", "page": 3 } ],
  "pages": [ { "n": 1, "w": 1700, "h": 2200,
               "img": { "thumb": "pages/0001/thumb.webp", "medium": "...", "large": "..." },
               "links": [ { "x": 0.1, "y": 0.2, "w": 0.3, "h": 0.05, "url": "https://..." },
                          { "x": 0.5, "y": 0.9, "w": 0.2, "h": 0.03, "page": 12 } ] } ] }
```

Popup hotspots (engine 2026-12-26): a `url` that ends in `#mf-popup`, or a link with `popup: true`, renders as a
button that opens the page in an iframe overlay inside the reader (title = host, open-in-new-tab, close, Escape;
page keys are ignored while it is open). Set the fragment on the hyperlink in InDesign and it survives the
PDF -> ingest path unchanged. The framed page must allow framing by the reader's host (no `X-Frame-Options`),
and should be a compact view with its own call to action (e.g. `...?embed=1#mf-popup`). Issues bundle the engine
at export, so an issue exported before this change keeps the old engine (its links still open in a new tab).

All paths are relative to the manifest's own URL. Link boxes are fractions of the page.
