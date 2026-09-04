'use strict';
// PDF -> flipbook assets.
//   1. pdfinfo      page count + page size
//   2. pdftocairo   rasterize each page to PNG (in small batches, for progress)
//   3. sharp        three WebP sizes per page + a JPEG cover
//   4. pdf.js       per-page text (search) + link annotations (hotspots) + outline (TOC)
//   5. manifest.json / search.json  the contract the engine reads
const fs = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const sharp = require('sharp');
const db = require('./db');
const manifest = require('./manifest');

const run = promisify(execFile);

const RENDER_PX = 2200; // long side of the rasterized page
const SIZES = {
  large: { px: 2200, q: 82 },
  medium: { px: 1200, q: 80 },
  thumb: { px: 240, q: 70 },
};
const BATCH = 6;

function issueDir(slug) { return path.join(process.env.DATA_DIR, 'issues', slug); }

async function pdfInfo(file) {
  const { stdout } = await run('pdfinfo', [file], { maxBuffer: 4 * 1024 * 1024 });
  const get = (k) => (stdout.match(new RegExp('^' + k + ':\\s*(.+)$', 'm')) || [])[1];
  const m = String(get('Page size') || '').match(/([\d.]+)\s*x\s*([\d.]+)/);
  return {
    pages: parseInt(get('Pages'), 10) || 0,
    width: m ? parseFloat(m[1]) : 0,
    height: m ? parseFloat(m[2]) : 0,
    title: (get('Title') || '').trim(),
  };
}

// Collapse whitespace but keep line breaks (search snippets read better with them).
function cleanText(s) {
  return String(s || '')
    .replace(/[\f\v]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

// Text + link hotspots + outline via pdf.js (pure JS; no canvas needed for this).
async function extractWithPdfjs(src) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(await fs.readFile(src));
  const doc = await pdfjs.getDocument({
    data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0,
  }).promise;

  const destPage = async (dest) => {
    try {
      const d = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
      if (!d || !d.length) return null;
      const idx = (d[0] && typeof d[0] === 'object') ? await doc.getPageIndex(d[0]) : Number(d[0]);
      return Number.isFinite(idx) ? idx + 1 : null;
    } catch { return null; }
  };
  const round = (v) => Math.round(Math.max(0, Math.min(1, v)) * 10000) / 10000;

  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const text = cleanText(tc.items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : ' ')).join(''));
    const links = [];
    for (const a of await page.getAnnotations()) {
      if (a.subtype !== 'Link' || !a.rect) continue;
      const r = pdfjs.Util.normalizeRect(vp.convertToViewportRectangle(a.rect));
      const box = {
        x: round(r[0] / vp.width), y: round(r[1] / vp.height),
        w: round((r[2] - r[0]) / vp.width), h: round((r[3] - r[1]) / vp.height),
      };
      if (box.w <= 0 || box.h <= 0) continue;
      if (a.url) links.push({ ...box, url: a.url });
      else if (a.dest) { const p = await destPage(a.dest); if (p) links.push({ ...box, page: p }); }
    }
    pages.push({ n: i, w: Math.round(vp.width), h: Math.round(vp.height), text, links });
    page.cleanup();
  }

  const toc = [];
  const outline = await doc.getOutline().catch(() => null);
  const walk = async (items, depth) => {
    for (const it of items || []) {
      const p = it.dest ? await destPage(it.dest) : null;
      if (it.title && p) toc.push({ title: cleanText(it.title), page: p, depth });
      if (it.items && it.items.length) await walk(it.items, depth + 1);
    }
  };
  await walk(outline, 0);
  await doc.destroy();
  return { pages, toc };
}

// OCR for PDFs with no text layer (InDesign exports with outlined text, scans).
const OCR_MIN_CHARS = 40; // below this many characters a page counts as "no text"
let tesseractChecked = null;
async function hasTesseract() {
  if (tesseractChecked === null) {
    try { await run('tesseract', ['--version']); tesseractChecked = true; } catch { tesseractChecked = false; }
  }
  return tesseractChecked;
}
async function ocrImage(file) {
  const { stdout } = await run('tesseract', [file, '-', '--psm', '3', '-l', 'eng'], { maxBuffer: 8 * 1024 * 1024 });
  // Tesseract reads a lone capital I as a pipe in some magazine faces.
  return cleanText(stdout.replace(/(^|[\s(])\|(?=[\s.,;:!?)]|$)/g, '$1I'));
}

// If pdf.js chokes on a file we still get searchable text from poppler.
async function extractWithPdftotext(src, pageCount) {
  const pages = [];
  for (let i = 1; i <= pageCount; i++) {
    const { stdout } = await run('pdftotext', ['-f', String(i), '-l', String(i), '-layout', src, '-'], { maxBuffer: 8 * 1024 * 1024 });
    pages.push({ n: i, w: 0, h: 0, text: cleanText(stdout), links: [] });
  }
  return { pages, toc: [] };
}

async function ingest(issueId, ctx) {
  const issue = await db.one('SELECT * FROM issues WHERE id=?', [issueId]);
  if (!issue) throw new Error('issue not found');
  const dir = issueDir(issue.slug);
  const src = path.join(dir, 'source.pdf');
  const tmp = path.join(dir, 'tmp');
  const pagesDir = path.join(dir, 'pages');

  await db.q("UPDATE issues SET status='processing', error=NULL WHERE id=?", [issueId]);
  try {
    await ctx.progress(1, 'Reading the PDF');
    const info = await pdfInfo(src);
    if (!info.pages) throw new Error('Could not read a page count from this PDF');
    ctx.log(`pdfinfo: ${info.pages} pages, ${info.width} x ${info.height} pt`);
    await db.q('UPDATE issues SET page_count=?, page_width=?, page_height=? WHERE id=?',
      [info.pages, info.width, info.height, issueId]);

    await fs.rm(pagesDir, { recursive: true, force: true });
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.mkdir(pagesDir, { recursive: true });
    await fs.mkdir(tmp, { recursive: true });

    const sizes = {};
    for (let f = 1; f <= info.pages; f += BATCH) {
      const l = Math.min(info.pages, f + BATCH - 1);
      await ctx.progress(2 + 86 * ((f - 1) / info.pages), `Rendering pages ${f}-${l} of ${info.pages}`);
      await run('pdftocairo', ['-png', '-scale-to', String(RENDER_PX), '-f', String(f), '-l', String(l), src, path.join(tmp, 'pg')],
        { maxBuffer: 4 * 1024 * 1024 });
      const files = (await fs.readdir(tmp)).filter((x) => /^pg-\d+\.png$/.test(x));
      // Encode the batch concurrently; libvips spreads the work over the cores.
      await Promise.all(files.map(async (file) => {
        const n = parseInt(file.match(/(\d+)/)[1], 10);
        const png = path.join(tmp, file);
        const pdir = path.join(pagesDir, String(n).padStart(4, '0'));
        await fs.mkdir(pdir, { recursive: true });
        const meta = await sharp(png).metadata();
        sizes[n] = { w: meta.width, h: meta.height };
        await Promise.all(Object.entries(SIZES).map(([name, s]) => sharp(png)
          .resize({ width: s.px, height: s.px, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: s.q })
          .toFile(path.join(pdir, name + '.webp'))));
        if (n === 1) {
          await sharp(png).resize({ width: 800, withoutEnlargement: true }).jpeg({ quality: 86 }).toFile(path.join(dir, 'cover.jpg'));
        }
        await fs.rm(png, { force: true });
      }));
    }
    ctx.log(`rendered ${Object.keys(sizes).length} pages at ${RENDER_PX}px`);

    await ctx.progress(89, 'Extracting text, links and contents');
    let extracted;
    try {
      extracted = await extractWithPdfjs(src);
    } catch (e) {
      ctx.log('pdf.js failed (' + (e.message || e) + '); falling back to pdftotext');
      extracted = await extractWithPdftotext(src, info.pages);
    }

    // No text layer? Read the rendered pages instead, so search still works.
    const opts = manifest.normalizeOptions(db.json(issue.options, {}));
    const avgChars = extracted.pages.reduce((a, p) => a + (p.text || '').length, 0) / Math.max(1, extracted.pages.length);
    if (opts.ocr && avgChars < OCR_MIN_CHARS) {
      if (await hasTesseract()) {
        ctx.log(`little or no text layer (${Math.round(avgChars)} chars/page); reading pages with OCR`);
        // Read every page, not just the empty ones: a page whose text layer is
        // only its headline would otherwise keep 50 characters and lose the body.
        for (let i = 0; i < extracted.pages.length; i++) {
          const p = extracted.pages[i];
          await ctx.progress(89 + 8 * (i / extracted.pages.length), `Reading text with OCR, page ${p.n} of ${extracted.pages.length}`);
          try {
            const o = await ocrImage(path.join(pagesDir, String(p.n).padStart(4, '0'), 'large.webp'));
            if (o.length > (p.text || '').length) p.text = o;
          } catch (e) { ctx.log(`OCR failed on page ${p.n}: ${e.message || e}`); }
        }
        ctx.log('OCR done');
      } else {
        ctx.log(`little or no text layer (${Math.round(avgChars)} chars/page) and tesseract is not installed; search will be empty`);
      }
    }
    await db.q('DELETE FROM pages WHERE issue_id=?', [issueId]);
    for (const p of extracted.pages) {
      const s = sizes[p.n] || {};
      await db.q('INSERT INTO pages (issue_id, page_no, width, height, text, links) VALUES (?,?,?,?,?,?)',
        [issueId, p.n, s.w || 0, s.h || 0, p.text, JSON.stringify(p.links || [])]);
    }
    const nLinks = extracted.pages.reduce((a, p) => a + (p.links ? p.links.length : 0), 0);
    ctx.log(`text for ${extracted.pages.length} pages, ${nLinks} links, ${extracted.toc.length} outline entries`);

    // Only seed the TOC from the PDF outline when nobody has typed one in.
    const existingToc = db.json(issue.toc, []);
    if (!existingToc.length && extracted.toc.length) {
      await db.q('UPDATE issues SET toc=? WHERE id=?',
        [JSON.stringify(extracted.toc.map((t) => ({ title: t.title, page: t.page }))), issueId]);
    }

    await ctx.progress(97, 'Writing the manifest');
    await manifest.write(issueId);
    await db.q("UPDATE issues SET status='ready', processed_at=NOW() WHERE id=?", [issueId]);
    await fs.rm(tmp, { recursive: true, force: true });
    ctx.log('ready');
  } catch (e) {
    await db.q("UPDATE issues SET status='error', error=? WHERE id=?", [String(e && e.message ? e.message : e).slice(0, 2000), issueId]);
    throw e;
  }
}

module.exports = { ingest, pdfInfo, issueDir };
