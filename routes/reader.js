'use strict';
// Public-but-unlisted reader for the staging host: /read/<slug>/ plays an
// issue straight from the data directory, using the same HTML the export ships.
const express = require('express');
const path = require('path');
const fs = require('fs');
const db = require('../lib/db');
const manifestLib = require('../lib/manifest');
const { readerHtml } = require('../lib/reader-html');

const router = express.Router();
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

async function readyIssue(slug) {
  if (!SLUG.test(slug)) return null;
  const issue = await db.one("SELECT * FROM issues WHERE slug=? AND status='ready'", [slug]);
  return issue;
}

// Express matches "/read/:slug" with or without a trailing slash, so one route
// handles both: add the slash (relative asset URLs depend on it), then render.
router.get('/read/:slug', async (req, res, next) => {
  try {
    if (!req.path.endsWith('/')) return res.redirect(301, `/read/${encodeURIComponent(req.params.slug)}/`);
    const issue = await readyIssue(req.params.slug);
    if (!issue) return res.status(404).type('text').send('No such issue');
    const opts = manifestLib.normalizeOptions(db.json(issue.options, {}));
    res.type('html').send(readerHtml({
      title: issue.title,
      description: issue.description,
      engineBase: '/engine/v1/',
      manifestUrl: `/issues/${issue.slug}/manifest.json`,
      cover: `/issues/${issue.slug}/cover.jpg`,
      noindex: true,
      accent: opts.brandColor,
    }));
  } catch (e) { next(e); }
});

// The source PDF is only reachable when downloads are switched on for the issue.
router.get('/issues/:slug/issue.pdf', async (req, res, next) => {
  try {
    const issue = await readyIssue(req.params.slug);
    if (!issue) return res.sendStatus(404);
    const opts = manifestLib.normalizeOptions(db.json(issue.options, {}));
    if (!opts.download) return res.sendStatus(404);
    res.setHeader('Content-Disposition', `attachment; filename="${issue.slug}.pdf"`);
    res.sendFile(path.join(manifestLib.issueDir(issue.slug), 'source.pdf'));
  } catch (e) { next(e); }
});

const ALLOWED = /^(manifest\.json|search\.json|cover\.jpg|pages\/\d{4}\/(thumb|medium|large)\.webp)$/;
router.get('/issues/:slug/*', (req, res) => {
  const slug = req.params.slug;
  const rel = req.params[0] || '';
  if (!SLUG.test(slug) || !ALLOWED.test(rel)) return res.sendStatus(404);
  const file = path.join(manifestLib.issueDir(slug), rel);
  if (!fs.existsSync(file)) return res.sendStatus(404);
  res.setHeader('Cache-Control', rel.endsWith('.json') ? 'no-cache' : 'public, max-age=86400');
  res.sendFile(file);
});

module.exports = router;
