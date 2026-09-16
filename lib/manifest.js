'use strict';
// manifest.json is the contract between the pipeline and the engine. The engine
// reads nothing else about an issue, so any issue MagFlip ever produces stays
// playable by any later engine that honours version 1 of this shape.
const fs = require('fs/promises');
const path = require('path');
const db = require('./db');

const DEFAULT_ACCENT = '#d6a419';
const AFQ_GUARD = "<?php require $_SERVER['DOCUMENT_ROOT'] . '/flipbook-guard.php'; ?>";

function issueDir(slug) { return path.join(process.env.DATA_DIR, 'issues', slug); }

function normalizeOptions(o) {
  o = o || {};
  return {
    download: !!o.download,
    brandColor: /^#[0-9a-f]{6}$/i.test(o.brandColor || '') ? o.brandColor.toLowerCase() : DEFAULT_ACCENT,
    spreads: o.spreads !== false,
    ocr: o.ocr !== false,
    noindex: o.noindex !== false,
    engine: o.engine === 'shared' ? 'shared' : 'bundled',
    guard: typeof o.guard === 'string' ? o.guard.trim() : '',
    // Brand slot in the reader's top bar: a logo (absolute URL, or a file name
    // that lives in the issue folder and is bundled on export) that links the
    // SAME tab back to a site page — e.g. the magazine's issues page.
    logo: typeof o.logo === 'string' ? o.logo.trim() : '',
    brandUrl: typeof o.brandUrl === 'string' ? o.brandUrl.trim() : '',
    brandTitle: typeof o.brandTitle === 'string' ? o.brandTitle.trim() : '',
  };
}

async function build(issueId) {
  const issue = await db.one('SELECT * FROM issues WHERE id=?', [issueId]);
  if (!issue) throw new Error('issue not found');
  const rows = await db.q('SELECT page_no, width, height, text, links FROM pages WHERE issue_id=? ORDER BY page_no', [issueId]);
  const opts = normalizeOptions(db.json(issue.options, {}));
  const toc = db.json(issue.toc, []);
  const pad = (n) => String(n).padStart(4, '0');
  const byNo = new Map(rows.map((r) => [r.page_no, r]));

  const m = {
    magflip: 1,
    generator: 'MagFlip',
    generatedAt: new Date().toISOString(),
    slug: issue.slug,
    title: issue.title,
    publication: issue.publication || '',
    volume: issue.volume || '',
    number: issue.number || '',
    issueDate: issue.issue_date || null,
    description: issue.description || '',
    pageCount: issue.page_count,
    pageSize: { width: Number(issue.page_width) || 0, height: Number(issue.page_height) || 0 },
    cover: 'cover.jpg',
    search: 'search.json',
    options: {
      download: opts.download ? 'issue.pdf' : null,
      brandColor: opts.brandColor,
      spreads: opts.spreads,
      startPage: 1,
      logo: opts.logo || null,
      brandUrl: opts.brandUrl || null,
      brandTitle: opts.brandTitle || null,
    },
    toc: (Array.isArray(toc) ? toc : [])
      .filter((t) => t && t.title && Number(t.page) > 0)
      .map((t) => ({ title: String(t.title), page: Number(t.page) })),
    pages: [],
  };
  const search = { magflip: 1, slug: issue.slug, pages: [] };
  for (let n = 1; n <= issue.page_count; n++) {
    const r = byNo.get(n) || {};
    m.pages.push({
      n,
      w: r.width || 0,
      h: r.height || 0,
      img: { thumb: `pages/${pad(n)}/thumb.webp`, medium: `pages/${pad(n)}/medium.webp`, large: `pages/${pad(n)}/large.webp` },
      links: db.json(r.links, []),
    });
    search.pages.push({ n, t: r.text || '' });
  }
  return { issue, opts, manifest: m, search };
}

async function write(issueId) {
  const { issue, manifest, search } = await build(issueId);
  const dir = issueDir(issue.slug);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  await fs.writeFile(path.join(dir, 'search.json'), JSON.stringify(search));
  return manifest;
}

module.exports = { build, write, normalizeOptions, issueDir, DEFAULT_ACCENT, AFQ_GUARD };
