'use strict';
const db = require('./db');

function slugify(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

// The existing AFQ folders are named like "Vol4-2025", so keep that shape when
// the pieces are known; otherwise fall back to the title.
function suggest({ volume, issueDate, title }) {
  const year = issueDate ? String(issueDate).slice(0, 4) : '';
  const vol = String(volume || '').replace(/^vol\.?\s*/i, '').trim();
  if (vol && year) return slugify(`Vol${vol}-${year}`);
  return slugify(title);
}

async function unique(base, excludeId) {
  const root = base || 'issue';
  let slug = root;
  for (let i = 2; i < 500; i++) {
    const row = await db.one('SELECT id FROM issues WHERE slug=?', [slug]);
    if (!row || row.id === excludeId) return slug;
    slug = `${root}-${i}`;
  }
  throw new Error('could not find a free slug');
}

module.exports = { slugify, suggest, unique };
