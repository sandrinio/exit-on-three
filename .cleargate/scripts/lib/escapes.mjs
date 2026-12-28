/**
 * escapes.mjs — CR-150. The sprint report's Escapes table (bugs that escaped a Done item, per
 * the sprint that called the item Done) and Fit by complexity table (per-item evidence by
 * complexity_label), plus the idempotent fill of both into an existing report.
 *
 * Node built-ins only. Never imports sprint_metrics.mjs: per-item rows come from metrics.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { lookbackFromEnv } from './findings-trend.mjs';
import { extractWorkItemIds } from './work-item-id.mjs';
import { findItemFile } from './proof.mjs';
import { locateFrontmatterFence } from '../assert_story_files.mjs';
import { parseJsonl } from './ledger-digest.mjs';
import { reportFilename } from './report-filename.mjs';

export const MISSED_BY = Object.freeze(['qa-red', 'qa-verify', 'post-flight', 'proof', 'none']);
export const COMPLEXITY_LABELS = Object.freeze(['L1', 'L2', 'L3', 'L4']);
export const ESCAPES_HEADING = '### Escapes';
export const FIT_HEADING = '### Fit by complexity';
const FINDINGS_HEADING = '### Findings';

const DASH = '—';
const NOT_MEASURED = 'not measured';

function sprintNumber(name) {
  const m = /^SPRINT-(\d+)$/.exec(name);
  return m ? Number(m[1]) : null;
}

/**
 * The last `lookback` SPRINT-<n> dirs below `sprintId` (by number, whatever their state), oldest
 * first, then `sprintId` itself. Never reads state.json.
 */
export function countedSprints(sprintRunsDir, sprintId, lookback = lookbackFromEnv()) {
  const cur = sprintNumber(sprintId);
  const ids = [];
  let names = [];
  try {
    names = fs.readdirSync(sprintRunsDir);
  } catch {
    return [sprintId];
  }
  for (const name of names) {
    const n = sprintNumber(name);
    if (n === null || name === sprintId) continue;
    if (cur !== null && n >= cur) continue;
    ids.push(name);
  }
  ids.sort((a, b) => sprintNumber(a) - sprintNumber(b));
  const picked = lookback > 0 ? ids.slice(-lookback) : [];
  picked.push(sprintId);
  return picked;
}

function earliestTs(sprintDir) {
  let min = null;
  try {
    for (const row of parseJsonl(path.join(sprintDir, 'events.jsonl'))) {
      const t = Date.parse(row && row.ts);
      if (Number.isFinite(t) && (min === null || t < min)) min = t;
    }
  } catch {
    return null;
  }
  return min;
}

/** { sprintId, done, start }: `done` is the sorted Done ids, or null when there is no roster. */
export function readSprint(sprintDir, sprintId, state) {
  let doc = state;
  if (doc === undefined) {
    try {
      doc = JSON.parse(fs.readFileSync(path.join(sprintDir, 'state.json'), 'utf8'));
    } catch {
      doc = null;
    }
  }
  let done = null;
  const stories = doc && doc.stories;
  if (stories && typeof stories === 'object' && !Array.isArray(stories)) {
    done = Object.keys(stories)
      .filter((id) => stories[id] && stories[id].state === 'Done')
      .sort();
  }
  return { sprintId, done, start: earliestTs(sprintDir) };
}

function readValue(fm, key) {
  const m = new RegExp(`^${key}[ \\t]*:(.*)$`, 'm').exec(fm);
  if (!m) return null;
  let v = m[1].trim();
  const q = /^(["'])(.*?)\1/.exec(v);
  if (q) v = q[2].trim();
  else {
    v = v.replace(/\s+#.*$/, '').trim();
    if (v.startsWith('#')) v = '';
  }
  if (v === '' || v === 'null' || v === '~') return null;
  return v;
}

/** Bug files from `dirs` (first dir wins on a repeated id). An unreadable file calls `warn`. */
export function readBugs(dirs, warn = (m) => process.stderr.write(m + '\n')) {
  const out = new Map();
  for (const dir of dirs) {
    let names;
    try {
      names = fs.readdirSync(dir).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith('.md')) continue;
      const [id] = extractWorkItemIds(name);
      if (!id || !id.startsWith('BUG-') || out.has(id)) continue;
      try {
        const raw = fs.readFileSync(path.join(dir, name), 'utf8');
        const span = locateFrontmatterFence(raw);
        if (!span) throw new Error('no frontmatter');
        const fm = raw.slice(span.yamlStart, span.yamlEnd);
        out.set(id, {
          id,
          file: name,
          escaped_from: readValue(fm, 'escaped_from'),
          missed_by: readValue(fm, 'missed_by'),
          created_at: readValue(fm, 'created_at'),
        });
      } catch (err) {
        warn(`escapes: skipped ${name}: ${err && err.message ? err.message : err}`);
      }
    }
  }
  return [...out.values()];
}

function zeroBy() {
  const by = {};
  for (const k of MISSED_BY) by[k] = 0;
  return by;
}

/** Count each bug against the sprint that called its escaped_from item Done. */
export function buildEscapes(sprints, bugs) {
  const starts = sprints.map((s) => s.start).filter((t) => Number.isFinite(t));
  const windowStart = starts.length ? Math.min(...starts) : null;
  const rows = sprints.map((s) => ({
    sprintId: s.sprintId,
    done: Array.isArray(s.done) ? s.done.length : null,
    escapes: 0,
    by: zeroBy(),
  }));
  let unattributed = 0;
  const unmatched = [];
  const notes = [];

  const inWindow = (b) => {
    if (windowStart === null) return true;
    const t = Date.parse(b.created_at);
    return !Number.isFinite(t) || t >= windowStart;
  };

  for (const b of [...bugs].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))) {
    const ef = b.escaped_from ?? null;
    const mb = b.missed_by ?? null;
    const efOk = ef !== null && (() => { const ids = extractWorkItemIds(ef); return ids.length === 1 && ids[0] === ef; })();
    const mbOk = mb !== null && MISSED_BY.includes(mb);
    if (efOk && mbOk) {
      const at = sprints.findIndex((s) => Array.isArray(s.done) && s.done.includes(ef));
      if (at >= 0) {
        rows[at].escapes += 1;
        rows[at].by[mb] += 1;
      } else if (inWindow(b)) {
        unmatched.push(b.id);
      }
      continue;
    }
    if (!inWindow(b)) continue;
    unattributed += 1;
    if (ef === null && mb === null) continue;
    if (ef !== null && !efOk) notes.push(`${b.id}: escaped_from "${ef}" is not a work-item id`);
    if (mb !== null && !mbOk) notes.push(`${b.id}: missed_by "${mb}" is not one of ${MISSED_BY.join(', ')}`);
    if (ef === null) notes.push(`${b.id}: escaped_from missing`);
    if (mb === null) notes.push(`${b.id}: missed_by missing`);
  }
  unmatched.sort();
  return { rows, unattributed, unmatched, notes, windowStart };
}

export function renderEscapes(result) {
  const out = [
    ESCAPES_HEADING,
    '',
    '<!-- Filled by prefill_report.mjs at close from bug files (escaped_from, missed_by) and each counted sprint\'s Done roster. Keep the numbers; add no judgement. -->',
    '',
    `| Sprint | Items Done | Escapes | Escape rate | ${MISSED_BY.join(' | ')} |`,
    `|---|---|---|---|${MISSED_BY.map(() => '---').join('|')}|`,
  ];
  for (const r of result.rows) {
    if (r.done === null) {
      out.push(`| ${r.sprintId} | no roster | ${[DASH, DASH, ...MISSED_BY.map(() => DASH)].join(' | ')} |`);
      continue;
    }
    const rate = r.done > 0 ? `${Math.round((100 * r.escapes) / r.done)}%` : DASH;
    out.push(`| ${r.sprintId} | ${r.done} | ${r.escapes} | ${rate} | ${MISSED_BY.map((k) => r.by[k]).join(' | ')} |`);
  }
  out.push('', `unattributed: ${result.unattributed}`);
  out.push(`unmatched: ${result.unmatched.length ? result.unmatched.join(', ') : 'none'}`);
  for (const n of result.notes) out.push(`note: ${n}`);
  if (result.windowStart === null) {
    out.push('window: no events.jsonl in the counted sprints; unattributed counts every bug without both fields');
  }
  return out.join('\n');
}

/** `complexity_label` of an item file's frontmatter: L1..L4, else null. */
export function readComplexityLabel(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const span = locateFrontmatterFence(raw);
    if (!span) return null;
    const v = readValue(raw.slice(span.yamlStart, span.yamlEnd), 'complexity_label');
    return v && COMPLEXITY_LABELS.includes(v) ? v : null;
  } catch {
    return null;
  }
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Per-label means over metrics.json items. `labelOf(id)` returns a label or null. */
export function fitByComplexity(doc, labelOf) {
  const items = doc && doc.items && typeof doc.items === 'object' ? doc.items : {};
  const buckets = new Map(COMPLEXITY_LABELS.map((l) => [l, { rework: [], wall: [], tokens: [], stories: 0 }]));
  let unlabelled = 0;
  for (const id of Object.keys(items).sort()) {
    const label = labelOf(id);
    const b = COMPLEXITY_LABELS.includes(label) ? buckets.get(label) : null;
    if (!b) {
      unlabelled += 1;
      continue;
    }
    const it = items[id] || {};
    b.stories += 1;
    if (it.rework && Number.isFinite(it.rework.total)) b.rework.push(it.rework.total);
    if (it.dispatch_source !== NOT_MEASURED) {
      if (Number.isFinite(it.wall_ms)) b.wall.push(it.wall_ms);
      if (it.tokens && Number.isFinite(it.tokens.total)) b.tokens.push(it.tokens.total);
    }
  }
  const rows = COMPLEXITY_LABELS.map((label) => {
    const b = buckets.get(label);
    return { label, stories: b.stories, rework: mean(b.rework), wall_ms: mean(b.wall), tokens: mean(b.tokens) };
  });
  return { rows, unlabelled };
}

export function renderFit(fit, reason = '') {
  const out = [
    FIT_HEADING,
    '',
    '<!-- Filled by prefill_report.mjs at close from sprint_metrics.mjs per-item rows (metrics.json) and each item\'s complexity_label. Evidence only; keep the numbers; add no judgement. -->',
    '',
    '| Complexity | Stories | Rework per story | Wall time per story | Tokens per story |',
    '|---|---|---|---|---|',
  ];
  if (!fit) {
    for (const label of COMPLEXITY_LABELS) out.push(`| ${label} | ${[NOT_MEASURED, NOT_MEASURED, NOT_MEASURED, NOT_MEASURED].join(' | ')} |`);
    out.push('', `unlabelled: ${NOT_MEASURED}${reason ? ` (${reason})` : ''}`);
    return out.join('\n');
  }
  for (const r of fit.rows) {
    const rework = r.rework === null ? DASH : r.rework.toFixed(1);
    const missing = r.stories > 0 ? NOT_MEASURED : DASH;
    const wall = r.wall_ms === null ? missing : `${(r.wall_ms / 60000).toFixed(1)} min`;
    const tokens = r.tokens === null ? missing : String(Math.round(r.tokens));
    out.push(`| ${r.label} | ${r.stories} | ${rework} | ${wall} | ${tokens} |`);
  }
  out.push('', `unlabelled: ${fit.unlabelled}`);
  return out.join('\n');
}

function blockEnd(lines, from) {
  for (let i = from + 1; i < lines.length; i++) {
    if (/^#{1,3}\s/.test(lines[i]) || /^---\s*$/.test(lines[i])) return i;
  }
  return lines.length;
}

/** Fill both blocks into `text`. Replaces a present block, inserts an absent one before Findings. */
export function fillReport(text, { escapes, fit }) {
  let lines = String(text).split('\n');
  const missing = [];
  for (const [heading, block] of [[ESCAPES_HEADING, escapes], [FIT_HEADING, fit]]) {
    const at = lines.findIndex((l) => l.trim() === heading);
    const rendered = block.split('\n');
    if (at >= 0) {
      const end = blockEnd(lines, at);
      const tail = lines.slice(end);
      lines = [...lines.slice(0, at), ...rendered, '', ...tail];
      continue;
    }
    const f = lines.findIndex((l) => /^###\s+Findings\s*$/.test(l));
    if (f < 0) {
      missing.push(heading);
      continue;
    }
    lines = [...lines.slice(0, f), ...rendered, '', ...lines.slice(f)];
  }
  const next = lines.join('\n');
  return { text: missing.length === 2 ? String(text) : next, changed: missing.length === 2 ? false : next !== text, missing };
}

function atomicWrite(file, content) {
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

/** Fill the tables into the sprint's existing report. Never creates the report. */
export function fillReportTables({ sprintId, sprintDir, sprintRunsDir, state, repoRoot, lookback = lookbackFromEnv(), warn }) {
  const reportPath = reportFilename(sprintDir, sprintId, { forRead: true });
  if (!fs.existsSync(reportPath)) return { status: 'no-report', reportPath, missing: [] };

  const ids = countedSprints(sprintRunsDir, sprintId, lookback);
  const sprints = ids.map((id) => readSprint(path.join(sprintRunsDir, id), id, id === sprintId ? state : undefined));
  const delivery = path.join(repoRoot, '.cleargate', 'delivery');
  const bugs = readBugs([path.join(delivery, 'pending-sync'), path.join(delivery, 'archive')], warn);
  const escapes = renderEscapes(buildEscapes(sprints, bugs));

  let fit;
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(sprintDir, 'metrics.json'), 'utf8'));
    if (doc && doc.schema === 1 && doc.items && typeof doc.items === 'object') {
      const labelOf = (id) => {
        const file = findItemFile(repoRoot, id);
        return file ? readComplexityLabel(file) : null;
      };
      fit = renderFit(fitByComplexity(doc, labelOf));
    } else {
      fit = renderFit(null, 'metrics.json unreadable');
    }
  } catch (err) {
    fit = renderFit(null, err && err.code === 'ENOENT' ? 'metrics.json absent' : 'metrics.json unreadable');
  }

  const result = fillReport(fs.readFileSync(reportPath, 'utf8'), { escapes, fit });
  if (result.missing.length === 2) return { status: 'no-heading', reportPath, missing: result.missing };
  if (!result.changed) return { status: 'unchanged', reportPath, missing: result.missing };
  atomicWrite(reportPath, result.text);
  return { status: 'filled', reportPath, missing: result.missing };
}
