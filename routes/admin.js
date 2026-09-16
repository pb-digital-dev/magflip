'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const db = require('../lib/db');
const auth = require('../lib/auth');
const jobs = require('../lib/jobs');
const slugLib = require('../lib/slug');
const manifestLib = require('../lib/manifest');
const exportLib = require('../lib/export');

const router = express.Router();
const DATA_DIR = process.env.DATA_DIR;
const MAX_PDF = 800 * 1024 * 1024;

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const d = path.join(DATA_DIR, 'tmp');
      fs.mkdirSync(d, { recursive: true });
      cb(null, d);
    },
    filename: (req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`),
  }),
  limits: { fileSize: MAX_PDF, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = /\.pdf$/i.test(file.originalname) || file.mimetype === 'application/pdf';
    if (!ok) { const e = new Error('Only PDF files are accepted.'); e.expose = true; e.status = 400; return cb(e); }
    cb(null, true);
  },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  skip: (req) => req.method !== 'POST',
  handler: (req, res) => res.status(429).render('login', { title: 'Sign in', error: 'Too many attempts. Try again in a few minutes.', user: null }),
});

function flash(req, type, msg) { req.session.flash = { type, msg }; }
function takeFlash(req) { const f = req.session.flash; delete req.session.flash; return f || null; }
function viewUser(req) { return { id: req.session.userId, name: req.session.userName || '' }; }
function fmtBytes(n) { n = Number(n) || 0; if (n > 1e9) return (n / 1e9).toFixed(2) + ' GB'; if (n > 1e6) return (n / 1e6).toFixed(1) + ' MB'; return Math.round(n / 1024) + ' KB'; }

// Accept "12 | Title", "Title | 12", "12<TAB>Title", "12: Title", "12 - Title".
function parseToc(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let m = line.match(/^(\d+)\s*(?:\||\t|:|-|–|—)\s*(.+)$/);
    if (m) { out.push({ page: parseInt(m[1], 10), title: m[2].trim() }); continue; }
    m = line.match(/^(.+?)\s*(?:\||\t)\s*(\d+)$/);
    if (m) { out.push({ page: parseInt(m[2], 10), title: m[1].trim() }); continue; }
    m = line.match(/^(.+?)\s+(\d+)$/);
    if (m) { out.push({ page: parseInt(m[2], 10), title: m[1].trim() }); }
  }
  return out.filter((t) => t.page > 0 && t.title);
}
function tocToText(toc) { return (toc || []).map((t) => `${t.page} | ${t.title}`).join('\n'); }

// ---------- auth ----------
router.get('/login', (req, res) => {
  if (req.session.userId) return res.redirect('/admin');
  res.render('login', { title: 'Sign in', error: null, user: null });
});
router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const u = await auth.verify(req.body.email, req.body.password);
    if (!u) return res.status(401).render('login', { title: 'Sign in', error: 'Sign-in failed. Check your email and password.', user: null });
    const returnTo = req.session.returnTo;
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.userId = u.id;
      req.session.userName = u.name || u.email;
      req.session.save(() => res.redirect(returnTo && returnTo.startsWith('/admin') ? returnTo : '/admin'));
    });
    db.q('UPDATE users SET last_login_at=NOW() WHERE id=?', [u.id]).catch(() => {});
  } catch (e) { next(e); }
});
router.post('/logout', (req, res) => req.session.destroy(() => res.redirect('/admin/login')));

router.use(auth.requireAuth);

// ---------- issues ----------
router.get('/', async (req, res, next) => {
  try {
    const issues = await db.q(`
      SELECT i.*, j.status AS job_status, j.progress AS job_progress, j.step AS job_step
      FROM issues i
      LEFT JOIN jobs j ON j.id = (SELECT MAX(id) FROM jobs WHERE issue_id = i.id)
      ORDER BY COALESCE(i.issue_date, '0000-00-00') DESC, i.id DESC`);
    res.render('issues', { title: 'Issues', issues, flash: takeFlash(req), user: viewUser(req), fmtBytes });
  } catch (e) { next(e); }
});

router.get('/issues/new', (req, res) => {
  res.render('issue-new', { title: 'New issue', user: viewUser(req), flash: takeFlash(req), afqGuard: manifestLib.AFQ_GUARD });
});

router.post('/issues', (req, res, next) => {
  upload.single('pdf')(req, res, async (err) => {
    if (err) return next(err);
    try {
      if (!req.file) { flash(req, 'error', 'Choose a PDF to upload.'); return res.redirect('/admin/issues/new'); }
      const title = String(req.body.title || '').trim() || req.file.originalname.replace(/\.pdf$/i, '');
      const issueDate = /^\d{4}-\d{2}-\d{2}$/.test(req.body.issue_date || '') ? req.body.issue_date : null;
      const base = slugLib.slugify(req.body.slug) || slugLib.suggest({ volume: req.body.volume, issueDate, title });
      const slug = await slugLib.unique(base);
      const options = {
        download: !!req.body.download,
        brandColor: req.body.brandColor,
        spreads: true,
        noindex: !!req.body.noindex,
        engine: req.body.engine === 'shared' ? 'shared' : 'bundled',
        guard: req.body.guard_afq ? manifestLib.AFQ_GUARD : '',
      };
      const dir = manifestLib.issueDir(slug);
      await fsp.mkdir(dir, { recursive: true });
      await fsp.rename(req.file.path, path.join(dir, 'source.pdf'));
      const r = await db.q(`INSERT INTO issues (slug, title, publication, volume, number, issue_date, description, pdf_name, pdf_bytes, options)
        VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [slug, title, String(req.body.publication || '').trim(), String(req.body.volume || '').trim(), String(req.body.number || '').trim(),
          issueDate, String(req.body.description || '').trim() || null, req.file.originalname, req.file.size, JSON.stringify(options)]);
      await jobs.enqueue(r.insertId, 'ingest');
      flash(req, 'ok', 'PDF uploaded. Processing has started.');
      res.redirect(`/admin/issues/${r.insertId}`);
    } catch (e) {
      if (req.file) fsp.rm(req.file.path, { force: true }).catch(() => {});
      next(e);
    }
  });
});

async function loadIssue(req, res) {
  const id = parseInt(req.params.id, 10);
  const issue = Number.isFinite(id) ? await db.one('SELECT * FROM issues WHERE id=?', [id]) : null;
  if (!issue) { res.status(404).render('error', { title: 'Not found', message: 'No such issue.', user: viewUser(req) }); return null; }
  return issue;
}

router.get('/issues/:id', async (req, res, next) => {
  try {
    const issue = await loadIssue(req, res); if (!issue) return;
    const job = await jobs.latestFor(issue.id);
    const stats = await db.one(`SELECT COUNT(*) AS pages, COALESCE(SUM(JSON_LENGTH(links)),0) AS links,
      SUM(CASE WHEN text IS NOT NULL AND text <> '' THEN 1 ELSE 0 END) AS text_pages FROM pages WHERE issue_id=?`, [issue.id]);
    const opts = manifestLib.normalizeOptions(db.json(issue.options, {}));
    const toc = db.json(issue.toc, []);
    res.render('issue', {
      title: issue.title, issue, job, stats, opts, tocText: tocToText(toc), tocCount: toc.length,
      user: viewUser(req), flash: takeFlash(req), fmtBytes, afqGuard: manifestLib.AFQ_GUARD,
      baseUrl: process.env.BASE_URL || '',
    });
  } catch (e) { next(e); }
});

router.get('/issues/:id/status.json', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const issue = await db.one('SELECT id, status, page_count, error FROM issues WHERE id=?', [id]);
    if (!issue) return res.status(404).json({ error: 'not found' });
    const job = await jobs.latestFor(id);
    res.json({ status: issue.status, pageCount: issue.page_count, error: issue.error,
      job: job ? { status: job.status, progress: job.progress, step: job.step } : null });
  } catch (e) { next(e); }
});

router.get('/issues/:id/log', async (req, res, next) => {
  try {
    const job = await jobs.latestFor(parseInt(req.params.id, 10));
    res.type('text').send(job ? (job.log || '(no log yet)') : 'No job for this issue.');
  } catch (e) { next(e); }
});

router.post('/issues/:id', async (req, res, next) => {
  try {
    const issue = await loadIssue(req, res); if (!issue) return;
    const title = String(req.body.title || '').trim() || issue.title;
    const issueDate = /^\d{4}-\d{2}-\d{2}$/.test(req.body.issue_date || '') ? req.body.issue_date : null;
    const options = {
      download: !!req.body.download,
      brandColor: req.body.brandColor,
      spreads: !!req.body.spreads,
      noindex: !!req.body.noindex,
      ocr: !!req.body.ocr,
      engine: req.body.engine === 'shared' ? 'shared' : 'bundled',
      guard: req.body.guard_afq ? manifestLib.AFQ_GUARD : String(req.body.guard_custom || '').trim(),
      logo: String(req.body.logo || '').trim(),
      brandUrl: String(req.body.brand_url || '').trim(),
      brandTitle: String(req.body.brand_title || '').trim(),
    };
    const toc = parseToc(req.body.toc);

    let slug = issue.slug;
    const wanted = slugLib.slugify(req.body.slug);
    if (wanted && wanted !== issue.slug) {
      if (issue.status === 'processing') { flash(req, 'error', 'Wait for processing to finish before renaming the folder.'); return res.redirect(`/admin/issues/${issue.id}`); }
      slug = await slugLib.unique(wanted, issue.id);
      await fsp.rename(manifestLib.issueDir(issue.slug), manifestLib.issueDir(slug));
    }
    await db.q(`UPDATE issues SET slug=?, title=?, publication=?, volume=?, number=?, issue_date=?, description=?, options=?, toc=? WHERE id=?`,
      [slug, title, String(req.body.publication || '').trim(), String(req.body.volume || '').trim(), String(req.body.number || '').trim(),
        issueDate, String(req.body.description || '').trim() || null, JSON.stringify(options), JSON.stringify(toc), issue.id]);
    if (issue.status === 'ready') await manifestLib.write(issue.id);
    flash(req, 'ok', 'Saved.');
    res.redirect(`/admin/issues/${issue.id}`);
  } catch (e) { next(e); }
});

router.post('/issues/:id/reprocess', async (req, res, next) => {
  try {
    const issue = await loadIssue(req, res); if (!issue) return;
    if (issue.status === 'processing') { flash(req, 'error', 'Already processing.'); return res.redirect(`/admin/issues/${issue.id}`); }
    await db.q("UPDATE issues SET status='uploaded', error=NULL WHERE id=?", [issue.id]);
    await jobs.enqueue(issue.id, 'ingest');
    flash(req, 'ok', 'Reprocessing started.');
    res.redirect(`/admin/issues/${issue.id}`);
  } catch (e) { next(e); }
});

router.post('/issues/:id/delete', async (req, res, next) => {
  try {
    const issue = await loadIssue(req, res); if (!issue) return;
    if (issue.status === 'processing') { flash(req, 'error', 'Wait for processing to finish before deleting.'); return res.redirect(`/admin/issues/${issue.id}`); }
    await db.q('DELETE FROM issues WHERE id=?', [issue.id]);
    await fsp.rm(manifestLib.issueDir(issue.slug), { recursive: true, force: true });
    flash(req, 'ok', `Deleted "${issue.title}".`);
    res.redirect('/admin');
  } catch (e) { next(e); }
});

router.get('/issues/:id/export.zip', async (req, res, next) => {
  try {
    const issue = await loadIssue(req, res); if (!issue) return;
    if (issue.status !== 'ready') { flash(req, 'error', 'The issue is not ready to export yet.'); return res.redirect(`/admin/issues/${issue.id}`); }
    await exportLib.streamIssueZip(issue, res);
  } catch (e) { next(e); }
});

router.get('/engine.zip', async (req, res, next) => {
  try { await exportLib.streamEngineZip(res); } catch (e) { next(e); }
});

// ---------- settings ----------
router.get('/settings', async (req, res, next) => {
  try {
    const me = await db.one('SELECT id, email, name, last_login_at FROM users WHERE id=?', [req.session.userId]);
    res.render('settings', { title: 'Settings', me, user: viewUser(req), flash: takeFlash(req) });
  } catch (e) { next(e); }
});
router.post('/settings/password', async (req, res, next) => {
  try {
    const me = await db.one('SELECT * FROM users WHERE id=?', [req.session.userId]);
    const ok = me && await auth.compare(String(req.body.current || ''), me.password_hash);
    const next1 = String(req.body.next || '');
    if (!ok) flash(req, 'error', 'Current password is wrong.');
    else if (next1.length < 10) flash(req, 'error', 'Use at least 10 characters.');
    else if (next1 !== req.body.confirm) flash(req, 'error', 'The two new passwords do not match.');
    else { await db.q('UPDATE users SET password_hash=? WHERE id=?', [await auth.hash(next1), me.id]); flash(req, 'ok', 'Password changed.'); }
    res.redirect('/admin/settings');
  } catch (e) { next(e); }
});
router.post('/settings/profile', async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim().slice(0, 120);
    await db.q('UPDATE users SET name=? WHERE id=?', [name, req.session.userId]);
    req.session.userName = name;
    flash(req, 'ok', 'Profile saved.');
    res.redirect('/admin/settings');
  } catch (e) { next(e); }
});

module.exports = router;
