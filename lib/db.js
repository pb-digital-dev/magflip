'use strict';
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 8,
  charset: 'utf8mb4',
  timezone: 'Z',
  dateStrings: true,
});

// Apply db/schema.sql. Every statement is CREATE TABLE IF NOT EXISTS, so this
// is safe to run on every boot.
async function init() {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  const stmts = sql.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
  for (const stmt of stmts) await pool.query(stmt);
}

async function q(sql, params) {
  const [rows] = await pool.query(sql, params);
  return rows;
}
async function one(sql, params) {
  const rows = await q(sql, params);
  return rows[0] || null;
}
// MariaDB stores JSON as LONGTEXT, so JSON columns come back as strings.
function json(v, fallback) {
  if (v == null || v === '') return fallback;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return fallback; }
}

module.exports = { pool, init, q, one, json };
