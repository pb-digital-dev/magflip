'use strict';
// The one HTML page that plays an issue. Used verbatim by the preview route and
// by the export, so what you see on staging is exactly what ships.
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function readerHtml({ title, description, engineBase, manifestUrl, cover, noindex, accent }) {
  const lines = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${esc(title)}</title>`,
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    noindex ? '<meta name="robots" content="noindex, nofollow">' : null,
    '<meta name="generator" content="MagFlip">',
    `<meta name="description" content="${esc(description || title)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    '<meta property="og:type" content="article">',
    cover ? `<meta property="og:image" content="${esc(cover)}">` : null,
    cover ? `<link rel="image_src" href="${esc(cover)}">` : null,
    '<meta name="theme-color" content="#15171b">',
    `<link rel="stylesheet" href="${esc(engineBase)}magflip.css">`,
    '<style>html,body{margin:0;height:100%;background:#15171b}</style>',
    '</head>',
    '<body>',
    `<div id="magflip" data-magflip-manifest="${esc(manifestUrl)}"${accent ? ` data-magflip-accent="${esc(accent)}"` : ''}></div>`,
    `<script src="${esc(engineBase)}magflip.js"></script>`,
    '</body>',
    '</html>',
  ];
  return lines.filter((l) => l !== null).join('\n') + '\n';
}

module.exports = { readerHtml, esc };
