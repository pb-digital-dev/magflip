'use strict';
// A deliberately small in-process job queue: one job at a time (PDF rendering
// is CPU and memory heavy), with state persisted in the jobs table so the CMS
// can show progress and a restart cannot lose track of what was queued.
const db = require('./db');

const queue = [];
const handlers = {};
let running = false;

function register(type, fn) { handlers[type] = fn; }

async function enqueue(issueId, type) {
  const r = await db.q('INSERT INTO jobs (issue_id, type) VALUES (?,?)', [issueId, type]);
  queue.push(r.insertId);
  setImmediate(tick);
  return r.insertId;
}

async function tick() {
  if (running || !queue.length) return;
  running = true;
  const id = queue.shift();
  const lines = [];
  try {
    const job = await db.one('SELECT * FROM jobs WHERE id=?', [id]);
    if (!job) return;
    const ctx = {
      job,
      log: (m) => { lines.push(`[${new Date().toISOString().slice(11, 19)}] ${m}`); },
      progress: (pct, step) => db.q('UPDATE jobs SET progress=?, step=?, log=? WHERE id=?',
        [Math.max(0, Math.min(100, Math.round(pct))), String(step || '').slice(0, 160), lines.join('\n'), id]),
    };
    await db.q("UPDATE jobs SET status='running', started_at=NOW() WHERE id=?", [id]);
    const fn = handlers[job.type];
    if (!fn) throw new Error(`no handler for job type ${job.type}`);
    await fn(job.issue_id, ctx);
    await db.q("UPDATE jobs SET status='done', progress=100, step='Done', finished_at=NOW(), log=? WHERE id=?",
      [lines.join('\n'), id]);
  } catch (e) {
    lines.push('ERROR ' + (e && e.stack ? e.stack : e));
    console.error(`[jobs] job ${id} failed:`, e);
    await db.q("UPDATE jobs SET status='error', step=?, finished_at=NOW(), log=? WHERE id=?",
      [String(e && e.message ? e.message : e).slice(0, 160), lines.join('\n'), id]).catch(() => {});
  } finally {
    running = false;
    setImmediate(tick);
  }
}

// On boot: anything that was mid-flight died with the old process.
async function recover() {
  await db.q("UPDATE jobs SET status='error', step='Interrupted by a restart', finished_at=NOW() WHERE status='running'");
  await db.q("UPDATE issues SET status='error', error='Processing was interrupted by a restart. Reprocess to try again.' WHERE status='processing'");
  const rows = await db.q("SELECT id FROM jobs WHERE status='queued' ORDER BY id");
  rows.forEach((r) => queue.push(r.id));
  setImmediate(tick);
}

async function latestFor(issueId) {
  return db.one('SELECT * FROM jobs WHERE issue_id=? ORDER BY id DESC LIMIT 1', [issueId]);
}

module.exports = { register, enqueue, recover, latestFor };
