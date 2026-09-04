'use strict';
const bcrypt = require('bcryptjs');
const db = require('./db');

// A real hash to compare against when the email is unknown, so a failed login
// takes the same time whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-' + Date.now(), 12);

async function bootstrapAdmin() {
  const row = await db.one('SELECT COUNT(*) AS n FROM users');
  if (row.n > 0) return;
  const email = process.env.ADMIN_EMAIL;
  const pass = process.env.ADMIN_PASSWORD;
  if (!email || !pass) {
    console.warn('[auth] users table is empty and ADMIN_EMAIL/ADMIN_PASSWORD are not set: nobody can log in');
    return;
  }
  await db.q('INSERT INTO users (email, name, password_hash) VALUES (?,?,?)',
    [email.toLowerCase().trim(), 'Admin', await bcrypt.hash(pass, 12)]);
  console.log('[auth] created first admin user', email);
}

async function verify(email, password) {
  const u = await db.one('SELECT * FROM users WHERE email=?', [String(email || '').toLowerCase().trim()]);
  const ok = await bcrypt.compare(String(password || ''), u ? u.password_hash : DUMMY_HASH);
  return ok && u ? u : null;
}

function requireAuth(req, res, next) {
  if (req.session && req.session.userId) return next();
  if (req.method === 'GET' && req.accepts(['html', 'json']) === 'html') {
    req.session.returnTo = req.originalUrl;
    return res.redirect('/admin/login');
  }
  res.status(401).json({ error: 'unauthorized' });
}

module.exports = { bootstrapAdmin, verify, requireAuth, hash: (p) => bcrypt.hash(p, 12), compare: bcrypt.compare };
