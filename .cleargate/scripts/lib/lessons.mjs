import fs from 'node:fs';
import path from 'node:path';
import { extractWorkItemIds } from './work-item-id.mjs';

// ── frozen constants (contract C1) ──
export const STATUSES = Object.freeze(['open', 'applied', 'rejected', 'reopened']);
export const CATEGORIES = Object.freeze(['must-not-trigger', 'input-missing', 'failure-paths', 'external-facts', 'docs-state-behaviour', 'other']);
export const STEPS = Object.freeze(['story spec', 'Architect plan', 'QA-Red', 'Developer', 'coding standards', 'no earlier step']);

/**
 * @typedef {{ id: string, title: string, line: number, raw: string, status: string, key: string, sources: string[], fields: Record<string, string[]> }} Lesson
 */

// ── STORY-067-05: register read and write ──
const HEADING_RE = /^## (LES-\d{3,}) — (.*)$/;
const FIELD_RE = /^- ([^:]+): ?(.*)$/;
const REGISTER_HEADER = [
  '# Lessons register',
  '',
  'One lesson per heading. Decide a lesson by editing its status and its change or reason line.',
  'Entries are never deleted. Ids are never reused.',
  '',
  '',
].join('\n');

/**
 * Parse the register by lines. Never throws; problems come back in `errors` (1-based line numbers).
 * @param {string} text
 * @returns {{ entries: Lesson[], errors: { line: number, message: string }[] }}
 */
export function parseRegister(text) {
  const lines = String(text ?? '').split('\n');
  const entries = [];
  const errors = [];
  let cur = null;
  const finish = () => {
    if (!cur) return;
    cur.raw = lines.slice(cur.line - 1, cur.end).join('\n');
    cur.status = (cur.fields.status ?? [])[0] ?? '';
    cur.key = (cur.fields.key ?? [])[0] ?? '';
    cur.sources = cur.fields.source ?? [];
    if (!cur.fields.status) errors.push({ line: cur.line, message: `${cur.id}: heading has no status line` });
    else if (!STATUSES.includes(cur.status)) errors.push({ line: cur.line, message: `${cur.id}: unknown status "${cur.status}"` });
    entries.push(cur);
  };
  const seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    const h = HEADING_RE.exec(lines[i]);
    if (h) {
      finish();
      if (seen.has(h[1])) errors.push({ line: i + 1, message: `duplicate id ${h[1]}` });
      seen.add(h[1]);
      cur = { id: h[1], title: h[2], line: i + 1, end: i + 1, raw: '', status: '', key: '', sources: [], fields: {} };
      continue;
    }
    if (!cur) continue;
    if (/^## /.test(lines[i])) { finish(); cur = null; continue; }
    cur.end = i + 1;
    const f = FIELD_RE.exec(lines[i]);
    if (f) (cur.fields[f[1]] ??= []).push(f[2]);
  }
  finish();
  for (const e of entries) delete e.end;
  return { entries, errors };
}

function idNumber(id) {
  return parseInt(id.slice(4), 10);
}

/**
 * Add a lesson, attach a source line to an open or reopened one, or report a repeat.
 * Never re-serializes an existing entry.
 * @returns {{ text: string, outcome: 'added'|'attached'|'unchanged'|'repeat', id: string }}
 */
export function addOrAttach(text, entry) {
  const base = String(text ?? '');
  const { entries } = parseRegister(base);
  let match = null;
  for (const e of entries) {
    if (e.key === entry.key && (!match || idNumber(e.id) > idNumber(match.id))) match = e;
  }
  if (match) {
    if (match.status === 'open' || match.status === 'reopened') {
      if (match.sources.includes(entry.source)) return { text: base, outcome: 'unchanged', id: match.id };
      const lines = base.split('\n');
      let at = -1;
      const last = match.line - 1 + match.raw.split('\n').length;
      for (let i = match.line; i < last; i++) if (/^- source: /.test(lines[i])) at = i;
      if (at < 0) at = match.line; // no source line yet: insert right after the heading
      lines.splice(at + 1, 0, `- source: ${entry.source}`);
      return { text: lines.join('\n'), outcome: 'attached', id: match.id };
    }
    return { text: base, outcome: 'repeat', id: match.id };
  }
  const max = entries.reduce((m, e) => Math.max(m, idNumber(e.id)), 0);
  const id = `LES-${String(max + 1).padStart(3, '0')}`;
  const block = [
    `## ${id} — ${entry.title}`,
    '- status: open',
    `- category: ${entry.category ?? 'other'}`,
    `- caught late because: ${entry.step ?? '—'}`,
    `- key: ${entry.key}`,
    `- source: ${entry.source}`,
    '- fix belongs in: —',
    '',
  ].join('\n');
  let head = base;
  if (head === '') head = REGISTER_HEADER;
  else if (!head.endsWith('\n\n')) head += head.endsWith('\n') ? '\n' : '\n\n';
  return { text: head + block, outcome: 'added', id };
}

function rowKey(group, item) {
  return `${group}: ${item}`.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Write Yellow/Red self-assessment rows into the register. Prints nothing.
 * @param {{ registerPath: string, sprintId: string, rows: { category: string, item: string, rating: string }[] }} opts
 * @returns {{ changed: boolean, results: object[], errors: { line: number, message: string }[] }}
 */
export function recordSelfAssessmentLessons({ registerPath, sprintId, rows }) {
  const wanted = (rows ?? []).filter((r) => /yellow|red/i.test(r.rating ?? ''));
  if (wanted.length === 0) return { changed: false, results: [], errors: [] };
  return writeLessonRows(registerPath, wanted, (text, r) => {
    const item = String(r.item).trim();
    const rating = /red/i.test(r.rating) && !/yellow/i.test(r.rating) ? 'Red' : 'Yellow';
    const source = `${sprintId} · Self-Assessment/${r.category} · ${item} · ${rating}`;
    const key = rowKey(r.category, item);
    return addAndReport(text, { key, title: item, category: 'other', step: '—', source });
  });
}

/**
 * Shared writer skeleton: read the register, refuse a malformed one, run `step(text, row)` per row
 * (returning `{ text, result }`), write once (atomically) only when the text changed.
 */
function writeLessonRows(registerPath, rows, step) {
  const original = fs.existsSync(registerPath) ? fs.readFileSync(registerPath, 'utf8') : '';
  const parsed = parseRegister(original);
  if (parsed.errors.length > 0) return { changed: false, results: [], errors: parsed.errors };
  let text = original;
  const results = [];
  for (const r of rows) {
    const out = step(text, r);
    text = out.text;
    results.push(out.result);
  }
  const changed = text !== original;
  if (changed) {
    fs.mkdirSync(path.dirname(registerPath), { recursive: true });
    writeRegisterAtomic(registerPath, text);
  }
  return { changed, results, errors: [] };
}

function addAndReport(text, entry) {
  const out = addOrAttach(text, entry);
  const status = parseRegister(out.text).entries.find((e) => e.id === out.id)?.status;
  return { text: out.text, result: { id: out.id, key: entry.key, outcome: out.outcome, status, source: entry.source } };
}

// ── STORY-067-06: decisions ──
/** A decision line counts only when its value is neither blank nor the register's empty marker '—'. */
function hasDecisionLine(values) {
  return (values ?? []).some((v) => v.trim() !== '' && v.trim() !== '—');
}

/** Why a lesson is undecided, or null when decided. */
function whyUndecided(e) {
  const f = e.fields ?? {};
  if (e.status === 'open' || e.status === 'reopened') return e.status;
  if (e.status === 'applied' && !hasDecisionLine(f.change)) return 'applied, no change line';
  if (e.status === 'rejected' && !hasDecisionLine(f.reason)) return 'rejected, no reason line';
  if (hasPendingProposal(e)) return 'reopen proposed';
  return null;
}

/**
 * The lessons still waiting for a decision, in register order. Pure.
 * @param {Lesson[]} entries
 * @returns {{ id: string, status: string, why: string }[]}
 */
export function undecided(entries) {
  const rows = [];
  for (const e of entries ?? []) {
    const why = whyUndecided(e);
    if (why !== null) rows.push({ id: e.id, status: e.status, why });
  }
  return rows;
}

// ── STORY-067-07: transitions and reopen ──
export const TRANSITIONS = Object.freeze({
  open: Object.freeze(['applied', 'rejected']),
  applied: Object.freeze(['reopened']),
  rejected: Object.freeze(['reopened']),
  reopened: Object.freeze(['applied', 'rejected']),
});

export function canTransition(from, to) {
  return Object.prototype.hasOwnProperty.call(TRANSITIONS, from) && TRANSITIONS[from].includes(to);
}

// Line-edit helpers: an entry is the heading line up to the next '## LES-' heading; only single lines move.
function locateEntry(lines, id) {
  const head = `## ${id} `;
  const start = lines.findIndex((l) => l.startsWith(head));
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^## LES-/.test(lines[i])) { end = i; break; }
  }
  return { start, end };
}

function fieldValues(lines, start, end, name) {
  const out = [];
  for (let i = start; i < end; i++) {
    const m = FIELD_RE.exec(lines[i]);
    if (m && m[1].trim().toLowerCase() === name) out.push({ index: i, value: m[2].trim() });
  }
  return out;
}

function refuse(text, why) {
  return { text, outcome: 'refused', why };
}

/** Pending 'proposed reopen' lines of a parsed Lesson (the clause `undecided` uses). */
export function hasPendingProposal(entry) {
  return Boolean(entry && entry.fields && (entry.fields['proposed reopen'] ?? []).length > 0);
}

/**
 * Add one '- proposed reopen: <source>' line to an applied or rejected lesson. Pure. No-op when the same
 * proposed or dismissed occurrence is already there. Never changes the status.
 * @returns {{ text: string, outcome: 'proposed' | 'unchanged' | 'refused', why?: string }}
 */
export function proposeReopen(text, id, source) {
  const src = String(source ?? '').trim();
  if (!src) return refuse(text, 'a source line is required');
  const lines = text.split('\n');
  const at = locateEntry(lines, id);
  if (!at) return refuse(text, `${id} not found`);
  const status = fieldValues(lines, at.start, at.end, 'status')[0]?.value ?? '';
  if (!canTransition(status, 'reopened')) return refuse(text, `${id} is ${status || 'undecided'}, only applied or rejected lessons can be proposed for reopening`);
  if (fieldValues(lines, at.start, at.end, 'proposed reopen').some((f) => f.value === src)) return { text, outcome: 'unchanged' };
  if (fieldValues(lines, at.start, at.end, 'dismissed').some((f) => f.value === src || f.value.startsWith(`${src} · `))) return { text, outcome: 'unchanged' };
  let last = at.end - 1;
  while (last > at.start && lines[last].trim() === '') last--;
  lines.splice(last + 1, 0, `- proposed reopen: ${src}`);
  return { text: lines.join('\n'), outcome: 'proposed' };
}

/**
 * The human's confirmation: applied or rejected -> reopened. Needs a pending proposal. Proposed lines become
 * 'source' lines; 'change'/'reason' become 'previous change'/'previous reason'.
 * @returns {{ text: string, outcome: 'reopened' | 'refused', why?: string }}
 */
export function confirmReopen(text, id) {
  const lines = text.split('\n');
  const at = locateEntry(lines, id);
  if (!at) return refuse(text, `${id} not found`);
  const st = fieldValues(lines, at.start, at.end, 'status')[0];
  const status = st?.value ?? '';
  if (!canTransition(status, 'reopened')) return refuse(text, `${id} is ${status || 'undecided'} and cannot be reopened`);
  const proposals = fieldValues(lines, at.start, at.end, 'proposed reopen');
  if (proposals.length === 0) return refuse(text, `${id} has no pending proposed reopen line`);
  lines[st.index] = '- status: reopened';
  for (const f of proposals) lines[f.index] = `- source: ${f.value}`;
  for (const [from, to] of [['change', 'previous change'], ['reason', 'previous reason']]) {
    for (const f of fieldValues(lines, at.start, at.end, from)) lines[f.index] = `- ${to}: ${f.value}`;
  }
  return { text: lines.join('\n'), outcome: 'reopened' };
}

/**
 * Remove the pending proposal(s) and record '- dismissed: <source line> · <reason>' in their place.
 * @returns {{ text: string, outcome: 'dismissed' | 'refused', why?: string }}
 */
export function dismissProposal(text, id, reason) {
  const why = String(reason ?? '').trim();
  if (!why) return refuse(text, 'a reason is required');
  const lines = text.split('\n');
  const at = locateEntry(lines, id);
  if (!at) return refuse(text, `${id} not found`);
  const proposals = fieldValues(lines, at.start, at.end, 'proposed reopen');
  if (proposals.length === 0) return refuse(text, `${id} has no pending proposed reopen line`);
  for (const f of proposals) lines[f.index] = `- dismissed: ${f.value} · ${why}`;
  return { text: lines.join('\n'), outcome: 'dismissed' };
}

/** Register path: an explicit override, else `<root>/.cleargate/lessons.md`. */
export function resolveRegisterPath(root, override) {
  return override ? path.resolve(override) : path.join(root, '.cleargate', 'lessons.md');
}

/** Write a register file: temp file in the same directory, then rename. */
export function writeRegisterAtomic(registerPath, text) {
  const tmp = path.join(path.dirname(registerPath), `.${path.basename(registerPath)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, registerPath);
}

/**
 * Repeat routing (P1): pass the (id, source) of every 'repeat' result, from every writer, to proposeReopen.
 * Writes registerPath once, only when a proposal line was added. Prints nothing.
 * @returns {{ changed: boolean, proposed: string[] }}
 */
export function routeRepeats(results, registerPath) {
  const repeats = (results ?? []).filter((r) => r && r.outcome === 'repeat');
  if (repeats.length === 0 || !fs.existsSync(registerPath)) return { changed: false, proposed: [] };
  let text = fs.readFileSync(registerPath, 'utf8');
  const proposed = [];
  for (const r of repeats) {
    const res = proposeReopen(text, r.id, r.source);
    if (res.outcome === 'proposed') { text = res.text; proposed.push(r.id); }
  }
  if (proposed.length > 0) writeRegisterAtomic(registerPath, text);
  return { changed: proposed.length > 0, proposed };
}

// ── STORY-067-08: deferred follow-ups ──

const HOME_PREFIXES = new Set(['CR', 'BUG', 'EPIC', 'STORY', 'HOTFIX', 'SPIKE']);

export function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

/**
 * Read the "4.3 Review Feedback" table of a report; columns are found by header name.
 * @param {string} reportText
 * @returns {{ date: string, description: string, status: string, rationale: string }[]} deferred rows only
 */
export function parseDeferredRows(reportText) {
  const lines = String(reportText ?? '').split('\n');
  const start = lines.findIndex((l) => /^#{2,4}\s+(?:4\.3\s+)?Review Feedback\b/i.test(l));
  if (start < 0) return [];
  let cols = null;
  const rows = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^#{1,6}\s/.test(l) || /^---\s*$/.test(l)) break;
    if (!l.trim().startsWith('|')) continue;
    const cells = splitRow(l);
    if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) continue;
    const lower = cells.map((c) => c.toLowerCase());
    if (!cols) {
      const status = lower.findIndex((c) => c.startsWith('status'));
      const deferred = lower.findIndex((c) => c.startsWith('deferred to'));
      const desc = lower.findIndex((c) => c.startsWith('description'));
      const date = lower.findIndex((c) => c.startsWith('date'));
      if (status < 0 || desc < 0) return [];
      cols = { status, deferred, desc, date };
      continue;
    }
    if (lower[cols.status] !== 'deferred') continue;
    const description = cells[cols.desc] ?? '';
    if (description === '') continue;
    rows.push({
      date: cols.date >= 0 ? (cells[cols.date] ?? '') : '',
      description,
      status: cells[cols.status],
      rationale: cols.deferred >= 0 ? (cells[cols.deferred] ?? '') : '',
    });
  }
  return rows;
}

/**
 * Write deferred 4.3 rows with no work item into the register. Prints nothing.
 * A row that names a work item is homed: reported with outcome 'homed', no lesson written.
 * @param {{ registerPath: string, sprintId: string, reportText: string }} opts
 * @returns {{ changed: boolean, results: object[], errors: { line: number, message: string }[] }}
 */
export function recordDeferredLessons({ registerPath, sprintId, reportText }) {
  const rows = parseDeferredRows(reportText);
  if (rows.length === 0) return { changed: false, results: [], errors: [] };
  return writeLessonRows(registerPath, rows, (text, r) => {
    const rationale = /^[-—–]*$/.test(r.rationale) ? '' : r.rationale;
    const key = rowKey('deferred', r.description);
    const homeId = extractWorkItemIds(rationale).find((x) => HOME_PREFIXES.has(x.split('-')[0]));
    const home = homeId ? [homeId] : null;
    if (home) {
      // A 'homed' result's id is the home work-item id (not a LES- id); consumers route only outcome 'repeat'.
      return { text, result: { id: home[0], key, outcome: 'homed', status: 'homed', source: r.description } };
    }
    // Source line is a pure function of the report: an empty Date cell omits the date segment (never the wall clock).
    const datePart = /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? ` · ${r.date}` : '';
    const source =
      `${sprintId} · Review feedback (deferred)${datePart} · ${r.description}` + (rationale ? ` · ${rationale}` : '');
    return addAndReport(text, { key, title: r.description.slice(0, 80), category: 'other', step: '—', source });
  });
}
