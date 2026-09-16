'use strict';
// Builds the drop-in folder for an issue as a zip stream.
//
//   <slug>/index.html         (or index.php when a PHP guard line is set)
//   <slug>/manifest.json, search.json, cover.jpg, files/shot.jpg
//   <slug>/pages/0001/{thumb,medium,large}.webp ...
//   <slug>/issue.pdf          (only when downloads are allowed)
//   <slug>/engine/            (bundled mode)   -or-   ../magflip-engine/v1/ (shared mode)
const path = require('path');
const fs = require('fs');
const archiver = require('archiver');
const db = require('./db');
const manifestLib = require('./manifest');
const { readerHtml } = require('./reader-html');

const ENGINE_DIR = path.join(__dirname, '..', 'public', 'engine', 'v1');

function readme(issue, opts) {
  return [
    `MagFlip export: ${issue.title}`,
    '',
    `Folder name: ${issue.slug}`,
    `Pages: ${issue.page_count}`,
    '',
    opts.engine === 'shared'
      ? 'ENGINE: shared. This folder expects the MagFlip engine at ../magflip-engine/v1/ (one copy serves every issue). Download it once from the CMS (Engine bundle) and place it beside the issue folders.'
      : 'ENGINE: bundled. This folder is self-contained; the engine is in ./engine/.',
    opts.guard
      ? 'ACCESS: index.php carries the PHP guard line. There is deliberately no index.html, so the guard cannot be bypassed.'
      : 'ACCESS: public. index.html plays the issue.',
    opts.download ? 'DOWNLOAD: issue.pdf is included and offered to readers.' : 'DOWNLOAD: off (the PDF is not in this folder).',
    '',
    'Deep links: append #p=12 to open at page 12.',
  ].join('\n') + '\n';
}

async function streamIssueZip(issue, res) {
  const opts = manifestLib.normalizeOptions(db.json(issue.options, {}));
  const dir = manifestLib.issueDir(issue.slug);
  const root = issue.slug + '/';
  const engineBase = opts.engine === 'shared' ? '../magflip-engine/v1/' : 'engine/';
  const html = readerHtml({
    title: issue.title, description: issue.description, engineBase, manifestUrl: 'manifest.json',
    cover: 'cover.jpg', noindex: opts.noindex, accent: opts.brandColor,
  });

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${issue.slug}-magflip.zip"`);
  const zip = archiver('zip', { zlib: { level: 6 } });
  zip.on('warning', (e) => console.warn('[export]', e.message));
  zip.on('error', (e) => { console.error('[export]', e); try { res.destroy(e); } catch { /* ignore */ } });
  zip.pipe(res);

  if (opts.guard) zip.append(opts.guard + '\n' + html, { name: root + 'index.php' });
  else zip.append(html, { name: root + 'index.html' });
  zip.append(readme(issue, opts), { name: root + 'README.txt' });
  for (const f of ['manifest.json', 'search.json', 'cover.jpg']) {
    const p = path.join(dir, f);
    if (fs.existsSync(p)) zip.file(p, { name: root + f });
  }
  if (fs.existsSync(path.join(dir, 'cover.jpg'))) zip.file(path.join(dir, 'cover.jpg'), { name: root + 'files/shot.jpg' });
  if (opts.logo && !/^https?:\/\//i.test(opts.logo) && fs.existsSync(path.join(dir, opts.logo))) zip.file(path.join(dir, opts.logo), { name: root + opts.logo });
  if (fs.existsSync(path.join(dir, 'pages'))) zip.directory(path.join(dir, 'pages'), root + 'pages');
  if (opts.download && fs.existsSync(path.join(dir, 'source.pdf'))) zip.file(path.join(dir, 'source.pdf'), { name: root + 'issue.pdf' });
  if (opts.engine !== 'shared') zip.directory(ENGINE_DIR, root + 'engine');
  await zip.finalize();
}

async function streamEngineZip(res) {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="magflip-engine-v1.zip"');
  const zip = archiver('zip', { zlib: { level: 6 } });
  zip.on('error', (e) => { console.error('[export]', e); try { res.destroy(e); } catch { /* ignore */ } });
  zip.pipe(res);
  zip.directory(ENGINE_DIR, 'magflip-engine/v1');
  zip.append('Place this folder beside your issue folders, e.g. /flipbooks/magflip-engine/v1/. Issues exported in "shared engine" mode load it from ../magflip-engine/v1/.\n', { name: 'magflip-engine/README.txt' });
  await zip.finalize();
}

module.exports = { streamIssueZip, streamEngineZip, ENGINE_DIR };
