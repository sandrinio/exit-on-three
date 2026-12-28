/**
 * findings-trend.mjs — STORY-067-09. Reads the `### Findings` table of a sprint report and
 * counts findings per category and per step across recent closed sprints.
 *
 * Vocabulary comes from lib/lessons.mjs (CATEGORIES, STEPS), never a second list.
 * 'not measured' is a report value, never a STEPS member. Node built-ins only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { CATEGORIES, STEPS, splitRow } from './lessons.mjs';
import { reportFilename } from './report-filename.mjs';

export const NOT_MEASURED = 'not measured';
const OTHER = 'other';

/** Closed sprints before the current one to include: CLEARGATE_TRENDS_LOOKBACK (a non-negative integer), default 3. */
export function lookbackFromEnv(env = process.env) {
  const parsed = Number.parseInt(env.CLEARGATE_TRENDS_LOOKBACK ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 3;
}

/**
 * Parse the `### Findings` table. Columns are found by header name.
 * @param {string} content report text
 * @returns {Array<{finding:string,item:string,category:string,step:string}> | null}
 *   null when the report has no Findings table.
 */
export function readFindings(content) {
  const lines = String(content ?? '').split('\n');
  const at = lines.findIndex((l) => /^###\s+Findings\s*$/.test(l.trim()));
  if (at < 0) return null;
  let header = null;
  const rows = [];
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^#{1,3}\s/.test(l) || /^---\s*$/.test(l)) break;
    if (!l.trim().startsWith('|')) {
      if (header) break;
      continue;
    }
    const c = splitRow(l);
    if (!header) {
      const lower = c.map((x) => x.toLowerCase());
      const idx = {
        finding: lower.indexOf('finding'),
        item: lower.indexOf('item'),
        category: lower.indexOf('category'),
        step: lower.indexOf('caught late because'),
      };
      if (idx.category < 0 || idx.step < 0) return null;
      header = idx;
      continue;
    }
    if (c.every((x) => /^:?-+:?$/.test(x) || x === '')) continue;
    const get = (k) => (header[k] >= 0 ? (c[header[k]] ?? '') : '');
    rows.push({ finding: get('finding'), item: get('item'), category: get('category'), step: get('step') });
  }
  return header ? rows : null;
}

/**
 * Count rows per category and per step. An out-of-list category counts under `other` with one
 * warning per distinct value. STEPS has no `other` member: an out-of-list step warns once and,
 * like the `not measured` value, is tallied in `stepNotMeasured` (never a STEPS row).
 */
export function countFindings(rows, warn = (m) => process.stderr.write(m + '\n')) {
  const category = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  const step = Object.fromEntries(STEPS.map((s) => [s, 0]));
  let stepNotMeasured = 0;
  const warned = new Set();
  const w = (kind, v) => {
    const k = `${kind}:${v}`;
    if (warned.has(k)) return;
    warned.add(k);
    warn(`findings-trend: ${kind} "${v}" is not in the register's list; counted under other`);
  };
  for (const r of rows) {
    if (Object.hasOwn(category, r.category)) category[r.category]++;
    else {
      w('category', r.category);
      category[OTHER]++;
    }
    if (r.step === NOT_MEASURED) stepNotMeasured++;
    else if (Object.hasOwn(step, r.step)) step[r.step]++;
    else {
      w('step', r.step);
      stepNotMeasured++;
    }
  }
  return { category, step, stepNotMeasured };
}

function sprintNumber(id) {
  const m = /^SPRINT-(\d+)$/.exec(id);
  return m ? Number(m[1]) : null;
}

/**
 * One entry per sprint: the last `lookback` Completed sprints before `sprintId`, oldest first,
 * plus the current sprint when `includeCurrent`.
 * @returns {Array<{sprintId:string, measured:boolean, category?:object, step?:object}>}
 */
export function trendOver(sprintRunsDir, sprintId, lookback = 3, opts = {}) {
  const cur = sprintNumber(sprintId);
  const ids = [];
  if (fs.existsSync(sprintRunsDir)) {
    for (const entry of fs.readdirSync(sprintRunsDir)) {
      const n = sprintNumber(entry);
      if (n === null || entry === sprintId) continue;
      if (cur !== null && n >= cur) continue;
      try {
        const st = JSON.parse(fs.readFileSync(path.join(sprintRunsDir, entry, 'state.json'), 'utf8'));
        if (st.sprint_status === 'Completed') ids.push(entry);
      } catch { /* not closed or unreadable */ }
    }
  }
  ids.sort((a, b) => sprintNumber(a) - sprintNumber(b));
  const picked = lookback > 0 ? ids.slice(-lookback) : [];
  if (opts.includeCurrent) picked.push(sprintId);
  return picked.map((id) => {
    let rows = null;
    try {
      const file = reportFilename(path.join(sprintRunsDir, id), id, { forRead: true });
      rows = readFindings(fs.readFileSync(file, 'utf8'));
    } catch { rows = null; }
    if (rows === null) return { sprintId: id, measured: false };
    return { sprintId: id, measured: true, ...countFindings(rows, opts.warn) };
  });
}

/** Render the two trend tables (rows = vocabulary, columns = sprints, oldest first). */
export function renderTrendTables(entries) {
  const head = (label) => `| ${label} | ${entries.map((e) => e.sprintId).join(' | ')} |\n|---|${entries.map(() => '---').join('|')}|\n`;
  const cell = (e, kind, key) => (e.measured ? String(e[kind][key]) : NOT_MEASURED);
  const table = (label, kind, keys) =>
    head(label) + keys.map((k) => `| ${k} | ${entries.map((e) => cell(e, kind, k)).join(' | ')} |`).join('\n') + '\n';
  return `### Findings per category\n${table('Category', 'category', CATEGORIES)}\n### Findings per step\n${table('Step', 'step', STEPS)}`;
}
