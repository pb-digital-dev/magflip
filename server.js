'use strict';
require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);

const db = require('./lib/db');
const auth = require('./lib/auth');
const jobs = require('./lib/jobs');
const ingest = require('./lib/ingest');

for (const k of ['DB_USER', 'DB_PASS', 'DB_NAME', 'SESSION_SECRET', 'DATA_DIR']) {
  if (!process.env[k]) { console.error(`Missing ${k} in the environment`); process.exit(1); }
}

const app = express();
const PORT = parseInt(process.env.PORT, 10) || 3012;
const PROD = process.env.NODE_ENV === 'production';

app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');

// This whole host is a workshop, not a website: nothing on it is for search engines.
app.use((req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (!req.path.startsWith('/read/')) res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '1mb' }));

app.use(session({
  name: 'magflip.sid',
  secret: process.env.SESSION_SECRET,
  store: new MySQLStore({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    createDatabaseTable: true,
    clearExpired: true,
    checkExpirationInterval: 15 * 60 * 1000,
  }),
  resave: false,
  saveUninitialized: false,
  // 'auto' = Secure whenever the request arrived over HTTPS (nginx sets
  // X-Forwarded-Proto), plain otherwise, so an SSH tunnel to the port still works.
  cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 12 * 60 * 60 * 1000 },
}));

app.use('/engine', express.static(path.join(__dirname, 'public', 'engine'), { maxAge: '1h' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1d' }));

app.get('/', (req, res) => res.redirect('/admin'));
app.use(require('./routes/reader'));
app.use('/admin', require('./routes/admin'));

app.use((req, res) => res.status(404).render('error', { title: 'Not found', message: 'That page does not exist.', user: null }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? 'That file is larger than the upload limit.' : (err.expose ? err.message : 'Something went wrong.');
  res.status(err.status || 500).render('error', { title: 'Error', message: msg, user: req.session && req.session.userId ? { name: req.session.userName } : null });
});

(async () => {
  await db.init();
  await auth.bootstrapAdmin();
  jobs.register('ingest', ingest.ingest);
  await jobs.recover();
  app.listen(PORT, '127.0.0.1', () => console.log(`MagFlip listening on 127.0.0.1:${PORT}`));
})().catch((e) => { console.error('boot failed', e); process.exit(1); });
