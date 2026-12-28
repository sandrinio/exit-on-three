#!/usr/bin/env node
/**
 * prefill_report.mjs — Backfill missing YAML frontmatter fields in agent reports
 *
 * Usage: node prefill_report.mjs <sprint-id>
 *   or:  CLEARGATE_STATE_FILE=... node prefill_report.mjs <sprint-id>
 *
 * Reads:
 *   - state.json (v1 schema) for story metadata (bounce counts, states)
 *   - token-ledger.jsonl for commit_sha attribution
 *   - All STORY-<id>-dev.md and STORY-<id>-qa.md in sprint-runs/<id>/reports/
 *
 * Backfills missing deterministic YAML frontmatter fields:
 *   - story_id, sprint_id, commit_sha, qa_bounces, arch_bounces
 *
 * CR-150: when the sprint report already exists, also fills its Escapes and Fit by complexity
 * tables (lib/escapes.mjs). Never creates the report: close reads its absence as "Reporter not run".
 *
 * CR-156: it also renders the report's "### Close evidence" block (see updateReport), which
 * close_sprint.mjs imports for Step 2.9 and for the final report.
 *
 * Atomic write (tmp+rename per M1 pattern). Idempotent: re-run on a
 * fully-prefilled report is a no-op.
 *
 * SubagentStop hook attribution note (FLASHCARD 2026-04-19 #reporting #hooks #ledger):
 * Ledger rows may lack story_id; those are attributed to "unassigned" bucket
 * and do not prevent backfill of reports that can be matched by filename.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateState } from './validate_state.mjs';
import { extractWorkItemIds } from './lib/work-item-id.mjs';
import { readEvidence, readItemProof, findItemFile, isProofTier, proofStatus, evidenceCommit, staleDetail } from './lib/proof.mjs';
import { setFrontmatterKeys, removeFrontmatterKeys } from './lib/frontmatter-keys.mjs';
import { reportFilename } from './lib/report-filename.mjs';
import { readComplexityLabel } from './lib/escapes.mjs';
import { locateFrontmatterFence } from './assert_story_files.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

/**
 * Parse a minimal YAML frontmatter block from markdown content.
 * Returns { frontmatter: string, body: string, fields: object }
 * Only parses simple key: value pairs (no nested objects).
 * @param {string} content
 * @returns {{ hasFrontmatter: boolean, frontmatter: string, body: string, fields: object }}
 */
function parseFrontmatter(content) {
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!fmMatch) {
    return { hasFrontmatter: false, frontmatter: '', body: content, fields: {} };
  }
  const rawFm = fmMatch[1];
  const body = fmMatch[2];
  const fields = {};
  for (const line of rawFm.split('\n')) {
    const m = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*):\s*(.*)$/);
    if (m) {
      const key = m[1];
      let val = m[2].trim();
      // Strip surrounding quotes
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      // Parse nulls
      if (val === 'null' || val === '') val = null;
      fields[key] = val;
    }
  }
  return { hasFrontmatter: true, frontmatter: rawFm, body, fields };
}

/**
 * Serialize fields back to YAML frontmatter lines (simple key: value).
 * @param {object} fields
 * @param {string} originalFrontmatter - preserve original order and formatting
 * @returns {string}
 */
function serializeFrontmatter(fields, originalFrontmatter) {
  const lines = originalFrontmatter.split('\n');
  const updatedLines = [];
  const processedKeys = new Set();

  for (const line of lines) {
    const m = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*):/);
    if (m) {
      const key = m[1];
      processedKeys.add(key);
      if (key in fields && fields[key] !== null && fields[key] !== undefined) {
        const val = fields[key];
        updatedLines.push(`${key}: "${val}"`);
      } else {
        updatedLines.push(line);
      }
    } else {
      updatedLines.push(line);
    }
  }

  // Append any new fields not in the original
  for (const [key, val] of Object.entries(fields)) {
    if (!processedKeys.has(key) && val !== null && val !== undefined) {
      updatedLines.push(`${key}: "${val}"`);
    }
  }

  return updatedLines.join('\n');
}

/**
 * Atomic write to a file using tmp+rename pattern.
 * @param {string} filePath
 * @param {string} content
 */
function atomicWrite(filePath, content) {
  const tmpFile = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpFile, content, 'utf8');
  fs.renameSync(tmpFile, filePath);
}

/**
 * Parse JSONL file, returning an array of parsed objects.
 * Tolerates malformed lines (skips them with a warning).
 * @param {string} filePath
 * @returns {object[]}
 */
function parseJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, 'utf8').split('\n').filter(l => l.trim());
  const results = [];
  for (const line of lines) {
    try {
      results.push(JSON.parse(line));
    } catch {
      process.stderr.write(`Warning: skipping malformed JSONL line: ${line.slice(0, 80)}\n`);
    }
  }
  return results;
}

// ── CR-156: the close evidence block of §1 ──────────────────────────────────
// One model, built from the sprint folder, the item files and git; one rendering between two
// marker lines. A source that is missing or cannot be read says so; it is never "none" or "pass".

const START_RE = /^ {0,3}<!--\s*cleargate:close-evidence:start\b.*-->\s*$/;
const END_RE = /^ {0,3}<!--\s*cleargate:close-evidence:end\b.*-->\s*$/;
const BLOCK_HEADING_RE = /^###\s+Close evidence\s*$/;
export const TABLE_HEAD = [
  '| Item | Tier | Evidence | Result | State | Complexity | Returns QA/Architect | Later fixes (with answers to QA) | Time to merge (from first event) |',
  '|---|---|---|---|---|---|---|---|---|',
];
const RELEASE_ENTRIES = ['cross_item_review', 'clean_install', 'upgrade', 'manual_sync'];
const MEASURES = ['stage_time', 'repeats', 'scope_changes', 'time_to_merge', 'timeouts'];
const KEPT_HEADING = 'Kept from an edit inside the generated block:';
const DASH = '—';

/** One line of text for a table cell or a list line: it cannot close a cell, a line or a comment. */
const cell = (v) => String(v).replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/\|/g, '\\|').replace(/</g, '&lt;').trim();
const reasonOf = (err) => (err && err.message ? err.message : String(err));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const link = (rel, text = rel) => `[${cell(text).replace(/[[\]]/g, '')}](${rel.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')})`;

/** Is `dir` in a git checkout? Looked up on disk, so that a failed git call cannot answer it. */
export function insideGit(dir) {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) return true;
    if (path.dirname(at) === at) return false;
  }
}

/** A file's text, `{ missing: true }` when there is none, `{ error }` when it cannot be read. */
function readSource(file) {
  try {
    return { text: fs.readFileSync(file, 'utf8') };
  } catch (err) {
    return err.code === 'ENOENT' ? { missing: true } : { error: err.code || reasonOf(err) };
  }
}

/**
 * Close Step 2.9's judgement of one item, also used for the report, so that the two cannot differ.
 * `line` is what close prints; `unproven` is its entry for unproven.json, or null.
 */
export function judgeItem({ repoRoot, sprintDir, id }) {
  const proof = readItemProof(repoRoot, id);
  if (!proof.found) {
    return { id, found: false, tier: null, evidence: readEvidence(sprintDir, id), line: `${id}: item file not found\n`, unproven: { id, tier: null, reason: 'item file not found' } };
  }
  const tier = proof.tier;
  if (!isProofTier(tier)) {
    let legacy = false;
    let raw = '';
    try { raw = fs.readFileSync(proof.file, 'utf8'); } catch { /* unreadable: not legacy-green */ }
    if (/^deferred_verification\s*:\s*(\n\s*-\s|\[\s*\{)/m.test(raw)) {
      try {
        const dv = JSON.parse(fs.readFileSync(path.join(sprintDir, 'deferred-verify', `${id}.json`), 'utf8'));
        legacy = dv.status === 'green' && dv.exit_code === 0;
      } catch {
        legacy = false;
      }
    }
    return {
      id, found: true, tier: null, legacy, evidence: readEvidence(sprintDir, id), unproven: null,
      line: legacy ? `${id}: proven (deferred-verify, CR-082)\n` : `${id}: no proof tier declared (not guarded)\n`,
    };
  }
  const evidence = readEvidence(sprintDir, id);
  const commit = evidenceCommit(repoRoot, id, evidence); // BUG-158: a pass on older code is stale
  const res = proofStatus(evidence, tier, commit.current);
  if (res.ok) return { id, found: true, tier, evidence, unproven: null, line: `${id}: proven at ${tier} (evidence/${id}.json)\n` };
  const why = res.reason === 'stale' ? `stale: ${staleDetail(commit)}` : res.reason === 'unchecked' ? staleDetail(commit) : res.reason;
  return { id, found: true, tier, evidence, why, unproven: { id, tier, reason: res.reason }, line: `${id} built, not proven at tier ${tier} (${why})\n` };
}

/**
 * Build commits (the rule of sprint_metrics.mjs) naming `id` on HEAD that its passing proof did not run on: a fix
 * committed on the sprint branch after the merge (merge_story.mjs exit 5). Throws when git cannot answer.
 */
function buildsAfterProof(repoRoot, id, sha) {
  if (!insideGit(repoRoot) || !/^[0-9a-f]{7,64}$/.test(String(sha ?? ''))) return [];
  const git = (args) => spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const has = git(['rev-parse', '--verify', '-q', `${sha}^{commit}`]);
  if (has.status === 1) return []; // recorded in another repository
  if (has.status !== 0) throw new Error(String(has.stderr || has.error?.message || (has.signal ? 'git rev-parse was killed' : `git rev-parse exit ${has.status}`)).trim().split('\n')[0]);
  const log = git(['log', '--no-merges', '--format=%h %s', `${sha}..HEAD`, '--']);
  if (log.status !== 0) throw new Error(String(log.stderr || log.error?.message || 'git log was killed').trim().split('\n')[0]);
  return log.stdout.split('\n').filter((l) => /^\S+ (feat|fix)\(/.test(l) && extractWorkItemIds(l.slice(l.indexOf(' ') + 1)).includes(id)).map((l) => l.split(' ')[0]);
}

/** events.jsonl read line by line: a bad line is counted, not thrown. */
function readEventLog(sprintDir) {
  const src = readSource(path.join(sprintDir, 'events.jsonl'));
  if (src.missing) return { present: false, rows: [], bad: 0 };
  if (src.error) return { present: true, error: src.error, rows: [], bad: 0 };
  const rows = [];
  let bad = 0;
  for (const line of src.text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (isObject(row)) rows.push(row);
      else bad += 1;
    } catch {
      bad += 1;
    }
  }
  return { present: true, rows, bad };
}

/**
 * Whether the sprint is closed. `open`: nothing says a close happened, so a review may be shown.
 * `sign`: the state or the log says Completed.
 */
export function closeFacts(sprintDir, state) {
  const log = readEventLog(sprintDir);
  const event = log.rows.find((e) => e.kind === 'sprint' && e.sprint_status === 'Completed') ?? null;
  const status = state?.sprint_status ?? null;
  const stateDone = status === 'Completed';
  const unreadable = Boolean(log.error);
  const sign = stateDone || Boolean(event);
  return { log, event, status, sign, closed: stateDone && (Boolean(event) || !log.present), open: !sign && !unreadable };
}

/** The frontmatter that opens the text, or null: a `---` rule further down in the prose is not one. */
function frontmatterOf(text) {
  if (!/^\s*(---\r?\n|<instructions>)/.test(text)) return null;
  const span = locateFrontmatterFence(text);
  return span && /^\s*(<instructions>[\s\S]*?<\/instructions>\s*)?$/.test(text.slice(0, span.start)) ? span : null;
}

/** The value of a frontmatter key, quoted, plain or a block scalar; null when there is none. */
function fmValue(text, key) {
  const span = frontmatterOf(text);
  if (!span) return null;
  const lines = text.slice(span.yamlStart, span.yamlEnd).split(/\r?\n/);
  const at = lines.findIndex((l) => new RegExp(`^${key}[ \\t]*:`).test(l));
  if (at < 0) return null;
  let v = lines[at].slice(lines[at].indexOf(':') + 1).trim();
  const more = [];
  for (let i = at + 1; i < lines.length && (lines[i].trim() === '' || /^\s/.test(lines[i])); i++) more.push(lines[i].trim());
  if (/^[|>][-+0-9]*(\s+#.*)?$/.test(v)) return more.join(' ').trim() || null;
  v = [v, ...more].join(' ').trim();
  const double = /^"((?:\\.|[^"\\])*)"/.exec(v);
  const single = /^'((?:''|[^'])*)'/.exec(v);
  if (double) {
    try { v = JSON.parse(`"${double[1]}"`); } catch { v = double[1]; }
  } else if (single) v = single[1].replace(/''/g, "'");
  else v = v.replace(/(^|\s)#.*$/, '').trim();
  v = v.trim();
  return v === '' || v === 'null' || v === '~' ? null : v;
}

/** `file` inside one of `roots` and there, else null. */
function fileWithin(file, roots) {
  try {
    const real = fs.realpathSync(file);
    if (!fs.statSync(real).isFile()) return null;
    return roots.some((r) => {
      const rel = path.relative(fs.realpathSync(r), real);
      return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
    }) ? real : null;
  } catch {
    return null;
  }
}

function goalRow({ repoRoot, sprintDir, reportText, risk }) {
  let verdict = null;
  let basis = null;
  let shown = null;
  try {
    verdict = fmValue(reportText, 'goal_verdict');
    basis = fmValue(reportText, 'goal_verdict_basis');
  } catch (err) {
    shown = `not known: ${reasonOf(err)}`;
  }
  const result = shown ?? (verdict === null ? 'not recorded'
    : ['met', 'partial', 'missed'].includes(verdict) ? verdict : `not known: "${verdict}"`);
  // The path as written: `SPRINT-10/evidence/x.md` is that file, not this sprint's `evidence/x.md`.
  const named = [...new Set((basis ?? '').match(/(?<![A-Za-z0-9_.\-/])\/?(?:[A-Za-z0-9_.\-]+\/)*(?:evidence|reports)\/[A-Za-z0-9._\-/]+/g) ?? [])]
    .map((p) => p.replace(/[./-]+$/, ''));
  let proven = 0;
  const evidence = named.map((written) => {
    const bases = /^(evidence|reports)\//.test(written) ? [sprintDir] : [sprintDir, repoRoot, path.dirname(sprintDir)];
    const found = bases.map((b) => fileWithin(path.resolve(b, written), [repoRoot, path.dirname(sprintDir)])).find(Boolean);
    if (!found) return `${written} (file not found)`;
    const rel = path.relative(fs.realpathSync(sprintDir), found).split(path.sep).join('/');
    if (rel.startsWith('../')) return `${written} (not this sprint's)`;
    proven += 1;
    return link(rel);
  });
  if (result !== 'met' && result !== 'partial' && result !== 'missed') {
    risk('sprint goal verdict', 'orchestrator', `the verdict is ${result}`);
  }
  if (proven === 0 || proven < named.length) {
    risk('sprint goal proof', 'orchestrator', named.length === 0 ? 'the basis names no proof file' : 'a proof file named in the basis is not among this sprint\'s files');
  }
  return { verdict, proven, cells: ['Sprint goal', DASH, evidence.length ? evidence.join(', ') : 'not recorded', proven ? result : `${result} (proof not recorded)`] };
}

/** `{ doc }`, or `{ shown }` saying why there is no metrics.json to use. */
function readMetrics(sprintDir, sprintId) {
  const src = readSource(path.join(sprintDir, 'metrics.json'));
  if (src.missing) return { shown: 'not recorded: there is no metrics.json' };
  if (src.error) return { shown: `not known: metrics.json cannot be read (${src.error})` };
  let doc;
  try { doc = JSON.parse(src.text); } catch { return { shown: 'not known: metrics.json is not valid JSON' }; }
  if (!isObject(doc) || doc.schema !== 1) return { shown: 'not known: metrics.json has another schema' };
  if (doc.sprint_id !== sprintId) return { shown: `not known: metrics.json is for ${doc.sprint_id ?? 'no sprint'}` };
  if (!isObject(doc.measures)) return { shown: 'not recorded: metrics.json has no measures (written by an older sprint_metrics.mjs)' };
  return { doc };
}

const measureOf = (doc, name) => {
  const m = doc?.measures?.[name];
  return isObject(m) && isObject(m.coverage) && Number.isFinite(m.coverage.known) && Number.isFinite(m.coverage.total) ? m : null;
};
const complete = (m) => m.value !== null && m.coverage.known === m.coverage.total && m.reason === null;
const named = (reason, label) => {
  const hit = new RegExp(`${label}[^:;]*: ([^;]*)`).exec(reason ?? '');
  return hit ? hit[1].split(',').map((s) => s.trim()) : [];
};
const count = (v) => (Number.isFinite(v) && v >= 0 ? String(v) : 'not known');
function duration(v) {
  if (!Number.isFinite(v) || v < 0) return 'not known';
  if (v < 60_000) return `${Math.round(v / 1000)} s`;
  return v < 3_600_000 ? `${(v / 60_000).toFixed(1)} min` : `${(v / 3_600_000).toFixed(1)} h`;
}

function measureLines({ doc, shown, ids, risk }) {
  if (!doc) {
    risk('measures', 'orchestrator', `${shown}; time, rework and timeouts are not known`);
    return [`Measures: ${cell(shown)}`];
  }
  const out = [];
  for (const name of MEASURES) {
    const m = measureOf(doc, name);
    if (!m) {
      out.push(`- ${name}: not known`);
      risk(`measure ${name}`, 'orchestrator', 'it is not in metrics.json in a readable form');
      continue;
    }
    const value = isObject(m.value) ? m.value : null;
    let text = value ? 'see the table' : 'not known';
    let gap = m.value === null || m.coverage.known < m.coverage.total;
    if (name === 'stage_time') {
      gap = !complete(m);
      text = value ? ids.map((id) => {
        if (!(id in value)) return `${id} ${complete(m) ? 'no dispatch seen' : 'not known'}`;
        if (!isObject(value[id])) return `${id} not known`;
        return `${id} ${Object.entries(value[id]).map(([stage, t]) => `${stage} ${duration(t)}`).join(', ')}`;
      }).join('; ') : 'not known';
      text += ' (elapsed, including waiting; parallel dispatches add up; sprint-level dispatches are not in it)';
    } else if (name === 'timeouts') {
      gap = !complete(m) || !Array.isArray(value?.timed_out) || !Array.isArray(value?.failed);
      const list = (v) => {
        if (!Array.isArray(v)) return 'not known';
        if (v.length) return v.join(', ');
        if (complete(m)) return 'none';
        return m.coverage.known < m.coverage.total ? `none among ${m.coverage.known} of ${m.coverage.total} known` : 'none seen, incomplete';
      };
      text = value ? `in the last recorded run: timed out: ${list(value.timed_out)}; failed: ${list(value.failed)}` : 'not known';
    } else if (name === 'time_to_merge') {
      text = value ? 'see the table (from the first event, including the wait for its wave)' : 'not known';
      gap = m.value === null || /(^|; )not known[^;]*:/.test(m.reason ?? '');
    } else if (name === 'scope_changes') {
      text = m.value === null ? 'not known' : JSON.stringify(m.value);
      gap = false; // nothing records scope changes
    }
    out.push(`- ${name}: ${cell(text)} · coverage ${m.coverage.known}/${m.coverage.total} known`);
    if (m.reason !== null && m.reason !== undefined) out.push(`  - reason: ${cell(m.reason)}`);
    if (gap) risk(`measure ${name}`, 'orchestrator', `not known in part: ${m.reason ?? 'no reason recorded'}`);
  }
  const shared = doc.shared;
  if (!Array.isArray(shared)) {
    out.push('- shared reviews: not known');
    risk('shared reviews', 'orchestrator', 'which reviews cover several items is not known');
  } else if (shared.length === 0) {
    out.push('- shared reviews: no review names two or more items');
  } else {
    for (const s of shared) {
      const items = Array.isArray(s?.items) ? s.items.join(', ') : 'items not known';
      out.push(`- shared review of ${cell(items)}: tokens ${count(s?.tokens)}, time ${duration(s?.wall_ms)} (already in the unattributed figures; not added to any total)`);
    }
  }
  return out;
}

function historyLines({ log, stories, risk }) {
  if (!log.present || log.error) {
    const why = log.error ? `not known: events.jsonl cannot be read (${log.error})` : 'not recorded: there is no events.jsonl';
    risk('review history', 'orchestrator', why);
    return [cell(why)];
  }
  const out = [];
  const counts = new Map();
  for (const e of log.rows) {
    if (!e.story_id) continue;
    const at = e.ts ?? 'time not recorded';
    if (e.kind === 'qa-bounce' || e.kind === 'arch-bounce') {
      const key = `${e.story_id} ${e.kind}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      out.push(`- ${cell(e.story_id)}: ${e.kind === 'qa-bounce' ? 'QA' : 'Architect'} return${e.defect_in ? ` (${cell(e.defect_in)})` : ''} at ${cell(at)}`);
    }
    if (e.to === 'Escalated' && e.from !== 'Escalated') out.push(`- ${cell(e.story_id)}: escalated at ${cell(at)}`);
  }
  for (const [id, item] of Object.entries(stories)) {
    for (const [kind, key] of [['qa-bounce', 'qa_bounces'], ['arch-bounce', 'arch_bounces']]) {
      const seen = counts.get(`${id} ${kind}`) ?? 0;
      const recorded = item?.[key] ?? 0;
      if (seen !== recorded) {
        out.push(`- ${cell(id)}: ${kind} count differs: events.jsonl ${seen}, state.json ${cell(recorded)}`);
        risk(`${id} review history`, 'orchestrator', `${kind} count differs between events.jsonl (${seen}) and state.json (${recorded})`);
      }
    }
  }
  if (log.bad) {
    out.push(`- may be incomplete (${log.bad} lines of events.jsonl cannot be read)`);
    risk('review history', 'orchestrator', `may be incomplete (${log.bad} lines)`);
  }
  return out.length ? out : ['No return or escalation recorded.'];
}

const HEX = /^[0-9a-f]{7,64}$/i;
/** null when equal, else why the two revisions are not the same one. */
function otherRevision(entry, tested) {
  const bad = [entry, tested].find((r) => !HEX.test(String(r)));
  if (bad !== undefined) return `"${bad}" is not a commit id`;
  const [a, b] = [entry.toLowerCase(), tested.toLowerCase()];
  return a.startsWith(b) || b.startsWith(a) ? null : `at ${entry}, tested revision is ${tested}`;
}

function releaseLines({ repoRoot, sprintDir, risk }) {
  const src = readSource(path.join(sprintDir, 'release-evidence.json'));
  let doc = {};
  let broken = null;
  if (src.error) broken = `release-evidence.json cannot be read (${src.error})`;
  else if (src.text !== undefined) {
    try {
      doc = JSON.parse(src.text);
      if (!isObject(doc)) broken = 'release-evidence.json is not an object';
    } catch {
      broken = 'release-evidence.json is not valid JSON';
    }
  }
  if (broken) {
    risk('release evidence', 'orchestrator', broken);
    return RELEASE_ENTRIES.map((name) => `- ${name}: not known: ${cell(broken)}`);
  }
  const top = typeof doc.revision === 'string' && doc.revision.trim() ? doc.revision.trim() : null;
  const pack = typeof doc.package_sha256 === 'string' && /^[0-9a-f]{64}$/i.test(doc.package_sha256) ? doc.package_sha256.toLowerCase() : null;
  const out = [`Tested revision: ${cell(top ?? 'not recorded')} · package sha256: ${pack ?? 'not recorded'}`, ''];
  const missing = [];
  for (const name of RELEASE_ENTRIES) {
    const e = doc[name];
    if (e === undefined) {
      missing.push(name);
      out.push(`- ${name}: not recorded`);
      continue;
    }
    if (!isObject(e)) {
      out.push(`- ${name}: not known: the entry is not an object`);
      risk(`release ${name}`, 'orchestrator', 'not known: the entry is not an object');
      continue;
    }
    const role = typeof e.role === 'string' && e.role.trim() ? e.role.trim() : null;
    const revision = typeof e.revision === 'string' && e.revision.trim() ? e.revision.trim() : null;
    const note = typeof e.note === 'string' ? e.note.trim() : '';
    const where = typeof e.evidence === 'string' ? e.evidence.trim() : '';
    const differs = revision && top ? otherRevision(revision, top) : null;

    let evidence = null;
    let absent = null;
    if (!where) absent = 'no evidence';
    else if (/^https?:\/\//i.test(where)) evidence = `${where} (link not checked)`;
    else {
      const file = where.split('#')[0];
      const found = [path.resolve(sprintDir, file), path.resolve(repoRoot, file)].map((f) => fileWithin(f, [sprintDir, repoRoot])).find(Boolean);
      if (found) evidence = link(path.relative(fs.realpathSync(sprintDir), found).split(path.sep).join('/'), where);
      else absent = `evidence file not found or outside the project: ${where}`;
    }

    let result;
    if (!['pass', 'fail', 'skipped'].includes(e.status)) result = `not known: status "${e.status ?? ''}"`;
    else if (e.status !== 'pass') result = e.status;
    else if (!revision || !top) result = 'not accepted: no tested revision';
    else if (differs) result = `not accepted: passed ${differs}`;
    else if (e.package_sha256 !== undefined && (!pack || String(e.package_sha256).toLowerCase() !== pack)) result = 'not accepted: another package';
    else if (absent) result = `not accepted: ${absent}`;
    else result = 'pass';

    const parts = [`- ${name}: ${cell(result)}`, `role ${cell(role ?? 'not recorded')}`, `revision ${cell(revision ?? 'not recorded')}`, `evidence ${evidence ?? (where ? cell(where) : 'none')}`];
    if (differs && result !== 'pass' && !result.startsWith('not accepted')) parts.push(`recorded ${cell(differs)}`);
    if (note) parts.push(`note: ${cell(note)}`);
    out.push(parts.join(' · '));

    const who = role ?? 'role not recorded';
    if (e.status === 'skipped' || e.status === 'fail') {
      risk(`release ${name} ${result}`, who, `${note || 'risk not recorded'}${differs ? ` (recorded ${differs})` : ''}`);
    } else if (result !== 'pass') risk(`release ${name}`, who, result);
    else if (!role) risk(`release ${name}`, 'role not recorded', 'passed, but no role is recorded');
  }
  if (!pack && missing.length < RELEASE_ENTRIES.length) {
    risk('release package', 'orchestrator', 'package_sha256 is not recorded, so the package that was tested is not known');
  }
  if (missing.length) risk(`release entries not recorded: ${missing.join(', ')}`, 'orchestrator', 'these checks are not known to have run');
  const unknown = [
    ...Object.keys(doc).filter((k) => !['revision', 'package_sha256', ...RELEASE_ENTRIES].includes(k)),
    ...RELEASE_ENTRIES.flatMap((n) => (isObject(doc[n]) ? Object.keys(doc[n]).filter((k) => !['revision', 'status', 'role', 'evidence', 'note', 'package_sha256'].includes(k)).map((k) => `${n}.${k}`) : [])),
  ];
  for (const k of unknown) out.push(`- ${cell(k)}: unknown, ignored`);
  return out;
}

/** Stops recorded by CR-155, through its own reader. No record folder: nothing to say. */
async function recoveryRisks({ repoRoot, sprintDir, sprintId, risk }) {
  const folder = path.join(sprintDir, 'recovery');
  try {
    if (!fs.lstatSync(folder, { throwIfNoEntry: false })) return;
    const own = path.join(repoRoot, '.cleargate', 'sprint-runs', sprintId);
    if (fs.realpathSync(sprintDir) !== fs.realpathSync(own)) throw new Error(`the sprint folder is not ${own}`);
    const { recoveryRecords } = await import('./wave_runner_args.mjs');
    for (const r of recoveryRecords({ root: repoRoot, sprintId })) {
      if (r.status === 'resolved') continue;
      if (r.status !== 'open') risk(`recovery record of ${r.id} cannot be read (${r.file})`, 'orchestrator', 'it may hold an unresolved stop');
      else risk(`${r.id} stopped at ${r.check}, cause ${r.cause}`, r.role, `next stage ${r.next_stage ?? 'none'}`);
    }
  } catch (err) {
    risk('recovery records not read', 'orchestrator', `${folder}: ${reasonOf(err)}`);
  }
}

/** Post-merge tests still due (BUG-176), listed as risks. */
async function dueTestRisks({ repoRoot, sprintId, stories, risk }) {
  if (!insideGit(repoRoot)) return;
  try {
    const { testsDue } = await import('./merge_story.mjs').catch(() => ({}));
    if (typeof testsDue !== 'function') throw new Error('merge_story.mjs cannot say which are due (older than this script, or it does not load)');
    for (const due of testsDue(repoRoot, sprintId)) {
      const done = stories[due.id]?.state === 'Done';
      risk(`${due.id}${done ? ' is Done, but' : ':'} its post-merge test has not passed`, 'orchestrator', done ? 'it was set Done without that test' : 'the merge is not finished');
    }
  } catch (err) {
    risk('due post-merge tests not checked', 'orchestrator', reasonOf(err));
  }
}

/**
 * The report model. `judged` holds close Step 2.9's results by id; an item without one is judged here.
 * A source that throws is shown as `not known` and adds a risk.
 */
export async function buildReportModel({ repoRoot, sprintDir, sprintId, state, reportText, judged = {} }) {
  const risks = [];
  const risk = (what, role, remaining) => risks.push(`- ${cell(what)} · ${cell(role)} · ${cell(remaining)}`);
  const guard = (name, fn, fallback) => {
    try {
      return fn();
    } catch (err) {
      risk(name, 'orchestrator', `not known: ${reasonOf(err)}`);
      return fallback(`not known: ${cell(reasonOf(err))}`);
    }
  };
  const facts = closeFacts(sprintDir, state);
  const stories = isObject(state?.stories) ? state.stories : {};
  const ids = Object.keys(stories).sort();

  let close;
  if (facts.closed) {
    close = `**Close:** closed. ${sprintId} is Completed; ${facts.event ? `the close event is recorded at ${cell(facts.event.ts)}` : 'state.json says so (there is no events.jsonl)'}.`;
  } else {
    const log = facts.log.error ? `events.jsonl cannot be read (${facts.log.error}), so a close event is not known`
      : facts.event ? `the event log records a close at ${facts.event.ts}` : 'no close event is recorded';
    close = `**Close:** provisional. ${sprintId} is ${cell(facts.status ?? 'in an unknown state')}; ${cell(log)}.`;
    if (facts.sign) risk('close state', 'orchestrator', `state.json says ${facts.status ?? 'nothing'}, ${log}`);
  }

  const goal = guard('sprint goal', () => goalRow({ repoRoot, sprintDir, reportText, risk }), (why) => ({ verdict: null, proven: 0, cells: ['Sprint goal', DASH, why, why] }));
  const metrics = guard('measures', () => readMetrics(sprintDir, sprintId), (shown) => ({ shown }));
  const repeats = measureOf(metrics.doc, 'repeats');
  const merge = measureOf(metrics.doc, 'time_to_merge');
  const unseen = named(repeats?.reason, 'later_fixes 0 is not evidence for');
  const noTier = [];
  const unproven = [];

  const rows = ids.map((id) => {
    const item = stories[id] ?? {};
    const itemState = item.state ?? 'not known';
    let tier = DASH;
    let evidence = 'none recorded';
    let result = 'not judged';
    if (itemState !== 'Parking Lot') {
      guard(`${id} proof`, () => {
        const j = judged[id] ?? judgeItem({ repoRoot, sprintDir, id });
        tier = j.tier ?? (j.found ? 'none declared' : 'not known');
        const rel = j.legacy ? `deferred-verify/${id}.json` : `evidence/${id}.json`;
        if (j.legacy) evidence = link(rel);
        else if (j.evidence) {
          const sha = j.evidence.sha ? String(j.evidence.sha).slice(0, 7) : 'sha not recorded';
          evidence = `${link(rel)} @ ${cell(sha)}, ${cell(j.evidence.recorded_at ?? 'time not recorded')}`;
        } else if (fs.existsSync(path.join(sprintDir, rel))) evidence = `${rel} cannot be read`;
        const excused = Array.isArray(j.evidence?.excused_failing) ? j.evidence.excused_failing : [];
        if (!j.found) result = 'item file not found';
        else if (j.legacy) result = 'proven (deferred-verify, CR-082)';
        else if (!j.tier) {
          result = 'none recorded (no proof tier declared)';
          noTier.push(id);
        } else if (j.unproven) result = `not reached at tier ${j.tier} (${j.why})`;
        else result = excused.length ? `proven (excused failures: ${excused.join(', ')})` : j.evidence?.excused ? `proven (excused: ${JSON.stringify(j.evidence.excused)})` : 'proven';
        const later = j.tier && !j.unproven && j.tier !== 'human' ? buildsAfterProof(repoRoot, id, j.evidence?.sha) : [];
        if (later.length) {
          result += ` before ${later.join(', ')}`;
          risk(`${id} was changed after its proof`, 'orchestrator', `${later.join(', ')} not covered by the proof at ${String(j.evidence.sha).slice(0, 7)}; run record_evidence.mjs ${id} on the sprint branch`);
        }
        if (j.unproven) {
          unproven.push(id);
          const role = j.unproven.reason === 'fail' ? 'developer' : j.tier === 'human' ? 'owner' : 'orchestrator';
          risk(`${id} ${itemState === 'Done' ? 'is Done but ' : ''}not proven${j.tier ? ` at tier ${j.tier}` : ''}`, role, j.why ?? j.unproven.reason);
        }
      }, (why) => { result = why; });
    }
    if (itemState === 'Escalated') risk(`${id} is Escalated`, 'owner', 'it needs a decision');

    const file = findItemFile(repoRoot, id);
    const label = (file && readComplexityLabel(file)) || 'not recorded';
    const rep = isObject(repeats?.value) ? repeats.value[id] : null;
    let later = count(rep?.later_fixes);
    if (unseen.includes(id)) later = 'not found in the repositories read';
    let took = 'not known';
    if (isObject(merge?.value)) {
      if (id in merge.value) took = duration(merge.value[id]);
      else if (named(merge.reason, 'not merged').includes(id)) took = 'not merged';
    }
    return [id, tier, evidence, result, itemState, label, `${count(rep?.qa_returns)}/${count(item.arch_bounces)}`, later, took];
  });

  if (noTier.length) risk(`no proof tier declared: ${noTier.join(', ')}`, 'orchestrator', 'completion is the only evidence');
  if (unseen.length) risk(`later fixes of ${unseen.join(', ')}`, 'orchestrator', 'no build commit found in the repositories read, so 0 is not evidence');
  if (goal.verdict === 'met' && unproven.length) risk('verdict met', 'orchestrator', `not proven: ${unproven.join(', ')}`);

  const history = guard('review history', () => historyLines({ log: facts.log, stories, risk }), (why) => [why]);
  const measures = guard('measures', () => measureLines({ ...metrics, ids, risk }), (why) => [why]);
  if (metrics.doc) {
    const newest = Math.max(0, ...facts.log.rows.filter((e) => e.story_id).map((e) => Date.parse(e.ts) || 0));
    const at = Date.parse(metrics.doc.generated_at);
    if (!Number.isFinite(at)) risk('measures', 'orchestrator', 'metrics.json has no time, so it may be stale');
    else if (at < newest) risk('measures are stale', 'orchestrator', `metrics.json is from ${metrics.doc.generated_at}, older than the newest item event`);
  }
  const release = guard('release evidence', () => releaseLines({ repoRoot, sprintDir, risk }), (why) => [why]);
  if (goal.verdict === 'met' && release.some((l) => /^- \w+: fail\b/.test(l))) risk('verdict met', 'orchestrator', 'a release check failed');
  await recoveryRisks({ repoRoot, sprintDir, sprintId, risk });
  await dueTestRisks({ repoRoot, sprintId, stories, risk });

  return { view: facts.closed ? 'closed' : 'review', close, goal: goal.cells, rows, history, measures, release, risks };
}

/** The verdict cells of a rendered block: what a confirmed close compares with the reviewed one. */
function verdictsOf(lines) {
  const out = new Map();
  for (const line of lines) {
    if (line.startsWith('| ') && !TABLE_HEAD.includes(line)) {
      const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
      out.set(cells[0], `${cells[2]} · ${cells[3]}`);
    }
    const release = /^- (cross_item_review|clean_install|upgrade|manual_sync): (.*?)(?: · |$)/.exec(line);
    if (release) out.set(release[1], release[2]);
  }
  return out;
}

/** The lines between the markers. `reviewed`: the inner lines of the review block on disk, or null. */
export function renderReport(model, reviewed = null) {
  const row = (cells) => `| ${cells.map((c, i) => (i === 2 ? c : cell(c))).join(' | ')} |`;
  const out = [
    model.close,
    ...TABLE_HEAD,
    row([...model.goal, DASH, DASH, DASH, DASH, DASH]),
    ...model.rows.map(row),
    ...(model.rows.length ? [] : ['', 'No item in state.json.']),
    '', '#### Review history', '', ...model.history,
    '', '#### Measures', '', ...model.measures,
    '', '#### Release evidence', '', ...model.release,
  ];
  if (reviewed) {
    const before = verdictsOf(reviewed);
    const now = verdictsOf(out);
    const changes = [...new Set([...before.keys(), ...now.keys()])]
      .filter((k) => before.get(k) !== now.get(k))
      .map((k) => `- ${k}: was "${before.get(k) ?? 'not listed'}", now "${now.get(k) ?? 'not listed'}"`);
    if (changes.length) out.push('', '#### Changed since review', '', ...changes);
  }
  out.push('', '#### Outstanding risks', '', ...(model.risks.length ? model.risks : ['None found in the sources above.']));
  return out;
}

// ── Placing the block: what a person wrote is never dropped ─────────────────

const bare = (line) => line.replace(/\r?\n$/, '');
const blockHash = (lines) => createHash('sha256').update(lines.map((l) => l.trimEnd()).join('\n').replace(/\n+$/, '')).digest('hex').slice(0, 12);

/** The report's lines with their endings, the marker lines and headings that are outside code fences. */
function scanReport(text) {
  const lines = String(text).split(/(?<=\n)/);
  const open = [];
  for (let i = 0; i < lines.length; i++) {
    const fence = /^ {0,3}(`{3,}(?!.*`)|~{3,})/.exec(lines[i]); // ```x``` in a line is inline code
    let end = -1;
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence[1][0]}{${fence[1].length},}\\s*$`);
      end = lines.findIndex((l, j) => j > i && close.test(bare(l)));
    }
    if (end >= 0) i = end; // only a fence that is closed hides what is in it
    else open.push(i);
  }
  const all = (re) => open.filter((i) => re.test(bare(lines[i])));
  return { lines, starts: all(START_RE), ends: all(END_RE), heading: all(BLOCK_HEADING_RE)[0] ?? -1, next: all(/^##\s+§2(?!\d)/)[0] ?? -1 };
}

/** The inner lines of a block that is as this script wrote it for review, else null. */
function reviewedBlock(scan) {
  const { lines, starts, ends } = scan;
  if (starts.length !== 1 || ends.length !== 1 || ends[0] <= starts[0]) return null;
  const inner = lines.slice(starts[0] + 1, ends[0]).map(bare);
  const sha = / view=review sha=([0-9a-f]{12}) /.exec(lines[starts[0]])?.[1];
  return sha === blockHash(inner) ? inner : null;
}

/** `text` with the block in place. Lines of an edited block that the new one lacks are kept below it. */
export function placeBlock(text, inner, view) {
  const scan = scanReport(text);
  const { lines, starts, ends, heading, next } = scan;
  const eol = String(text).includes('\r\n') ? '\r\n' : '\n';
  const block = [
    `<!-- cleargate:close-evidence:start view=${view} sha=${blockHash(inner)} -->`,
    ...inner,
    '<!-- cleargate:close-evidence:end -->',
  ].map((l) => l + eol);

  // What a person wrote after a marker on its line stays, on a line of its own.
  const beside = (i) => {
    const rest = bare(lines[i]).replace(/<!--\s*cleargate:close-evidence:(?:start|end)\b.*?-->/g, '').trim();
    return rest ? [rest + eol] : [];
  };

  if (starts.length === 1 && ends.length === 1 && ends[0] > starts[0]) {
    const [s, e] = [starts[0], ends[0]];
    const old = lines.slice(s + 1, e).map(bare);
    const signed = / sha=([0-9a-f]{12}) /.exec(lines[s])?.[1];
    const have = new Set(inner.map((l) => l.trimEnd()));
    const kept = signed === blockHash(old) ? [] : old.filter((l) => l.trim() !== '' && !have.has(l.trimEnd()));
    if (kept.length) {
      const after = lines[e + 1];
      block.push(...['', KEPT_HEADING, '', ...kept, ...(after !== undefined && bare(after).trim() !== '' ? [''] : [])].map((l) => l + eol));
    }
    return [...lines.slice(0, s), ...block, ...beside(s), ...beside(e), ...lines.slice(e + 1)].join('');
  }

  const markers = new Set([...starts, ...ends]);
  let at = heading >= 0 ? heading + 1 : next >= 0 ? next : lines.length;
  const unmarked = (from, to) => lines.slice(from, to).flatMap((l, i) => (markers.has(i + from) ? beside(i + from) : [l]));
  const head = unmarked(0, at);
  const tail = unmarked(at);
  if (head.length && !head.at(-1).endsWith('\n')) head[head.length - 1] += eol;
  if (heading >= 0) return [...head, ...block, ...tail].join('');
  const lead = head.length && bare(head.at(-1)).trim() !== '' ? [eol] : [];
  return [...head, ...lead, `### Close evidence${eol}`, ...block, ...(next >= 0 ? [eol] : []), ...tail].join('');
}

/** A closed report is not rebuilt: its sources (transcripts, evidence) may be gone by now. */
export function isFrozen(text, facts) {
  const scan = scanReport(text);
  return facts.sign && scan.starts.some((i) => / view=closed /.test(scan.lines[i]));
}

/** `reason` of the close event of a sprint that had no Completed status before that close. */
export const FIRST_CLOSE = 'first close';

function setStatus(text, closedAt) {
  const kv = { status: '"Completed"' };
  const span = frontmatterOf(text);
  if (!span) return null;
  if (/^goal_verdict\s*:/m.test(text.slice(span.yamlStart, span.yamlEnd)) && closedAt) kv.goal_verdict_acked_at = `"${closedAt}"`;
  return setFrontmatterKeys(text, kv);
}

/**
 * Bring the sprint's report in line with the close. Never creates the report.
 * `pass`: `prefill` (review, or a closed sprint that still shows a review), `ack` (close's Step 3:
 * the block stays as reviewed until the close event exists), `final` (after the close event;
 * `rerun`: that event was there before this run). Throws when the report cannot be read or written.
 */
export async function updateReport({ repoRoot, sprintDir, sprintId, state, pass, judged, rerun = false, warn = (m) => process.stderr.write(`Warning: ${m}\n`) }) {
  const file = reportFilename(sprintDir, sprintId, { forRead: true });
  if (!fs.existsSync(file)) return { status: 'no-report', file };
  const before = fs.readFileSync(file, 'utf8');
  const facts = closeFacts(sprintDir, state);
  const scan = scanReport(before);
  const marked = scan.starts.length > 0 || scan.ends.length > 0;
  let stamp = null;
  let status = null;
  let hasFrontmatter = false;
  try {
    hasFrontmatter = frontmatterOf(before) !== null;
    stamp = fmValue(before, 'goal_verdict_acked_at');
    status = fmValue(before, 'status');
  } catch (err) {
    warn(`${path.basename(file)}: frontmatter cannot be read (${reasonOf(err)}); status not set`);
  }
  const write = (text) => {
    if (text === before) return { status: 'unchanged', file };
    atomicWrite(file, text);
    return { status: 'updated', file };
  };
  const closedAt = facts.event?.ts ?? stamp ?? new Date().toISOString();
  const finalize = (text, at) => {
    let next;
    try { next = setStatus(text, at); } catch { return text; } // unreadable: warned above
    if (next === null) warn(`${path.basename(file)} has no frontmatter; its status cannot be set`);
    return next ?? text;
  };
  const render = async (view) => {
    const model = await buildReportModel({ repoRoot, sprintDir, sprintId, state, reportText: before, judged });
    const reviewed = view === 'closed' ? reviewedBlock(scan) : null;
    return placeBlock(before, renderReport(model, reviewed), view);
  };

  if (pass === 'final' || (pass === 'prefill' && facts.closed)) {
    // A closed report is only repaired: the status, and a stamp that is not there.
    if (isFrozen(before, facts)) return write(status === 'Completed' && stamp ? before : finalize(before, stamp ? null : closedAt));
    // No block, and Completed before this run by a close that did not mark its event: an old close.
    const old = !marked && (pass === 'prefill' || (rerun && (stamp || facts.event?.reason !== FIRST_CLOSE)));
    if (old) return { status: 'unchanged', file };
    return write(finalize(await render('closed'), closedAt));
  }
  if (isFrozen(before, facts)) return { status: 'unchanged', file };
  // A closed report from before this block existed stays as it is.
  if (facts.closed || (facts.status === 'Completed' && !marked)) return { status: 'unchanged', file };
  let text = before;
  if (facts.open && hasFrontmatter) {
    // A stamp left by a close that stopped is not this sprint's acknowledgement.
    let next = removeFrontmatterKeys(text, ['goal_verdict_acked_at']);
    if (next !== null && status !== null && status !== 'Draft') next = setFrontmatterKeys(next, { status: '"Draft"' });
    text = next ?? text;
  }
  if (pass === 'ack') return write(text);
  const model = await buildReportModel({ repoRoot, sprintDir, sprintId, state, reportText: before, judged });
  return write(placeBlock(text, renderReport(model), 'review'));
}

async function fillTablesStep(sprintId, sprintDir, state) {
  try {
    const { fillReportTables } = await import('./lib/escapes.mjs');
    const sprintRunsDir = process.env.CLEARGATE_SPRINT_RUNS_DIR
      ? path.resolve(process.env.CLEARGATE_SPRINT_RUNS_DIR)
      : path.dirname(sprintDir);
    const repoRoot = process.env.CLEARGATE_REPO_ROOT ? path.resolve(process.env.CLEARGATE_REPO_ROOT) : REPO_ROOT;
    const r = fillReportTables({ sprintId, sprintDir, sprintRunsDir, state, repoRoot });
    const file = path.basename(r.reportPath);
    if (r.status === 'filled') {
      process.stdout.write(`Report tables: filled Escapes and Fit by complexity in ${file}.\n`);
    } else if (r.status === 'unchanged') {
      process.stdout.write(`Report tables: ${file} already current.\n`);
    } else if (r.status === 'no-report') {
      process.stdout.write(`Report tables: ${file} not written yet; Escapes and Fit by complexity are filled on the next close pass.\n`);
    } else {
      process.stdout.write(`Report tables: ${file} has no "${r.missing[0]}" heading and no "### Findings" to insert before; not filled.\n`);
    }
  } catch (err) {
    process.stderr.write(`Warning: report tables not filled: ${err && err.message ? err.message : err}\n`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    process.stderr.write('Usage: node prefill_report.mjs <sprint-id>\n');
    process.exit(2);
  }

  const sprintId = args[0];
  const sprintRunsDir = path.join(REPO_ROOT, '.cleargate', 'sprint-runs');
  const sprintDir = process.env.CLEARGATE_SPRINT_DIR
    ? path.resolve(process.env.CLEARGATE_SPRINT_DIR)
    : path.join(sprintRunsDir, sprintId);

  if (!fs.existsSync(sprintDir)) {
    process.stderr.write(`Error: sprint directory not found: ${sprintDir}\n`);
    process.exit(1);
  }

  // Load state.json
  const stateFile = process.env.CLEARGATE_STATE_FILE
    ? path.resolve(process.env.CLEARGATE_STATE_FILE)
    : path.join(sprintDir, 'state.json');

  if (!fs.existsSync(stateFile)) {
    process.stderr.write(`Error: state.json not found at ${stateFile}\n`);
    process.exit(1);
  }

  let state;
  try {
    state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch (err) {
    process.stderr.write(`Error: failed to parse state.json: ${err.message}\n`);
    process.exit(1);
  }

  const { valid, errors } = validateState(state);
  if (!valid) {
    process.stderr.write('Error: state.json is invalid:\n');
    for (const e of errors) process.stderr.write(`  - ${e}\n`);
    process.exit(1);
  }

  // CR-156: a closed report is not rebuilt, its tables included.
  const repoRoot = process.env.CLEARGATE_REPO_ROOT ? path.resolve(process.env.CLEARGATE_REPO_ROOT) : REPO_ROOT;
  let frozen = false;
  try {
    const file = reportFilename(sprintDir, sprintId, { forRead: true });
    frozen = fs.existsSync(file) && isFrozen(fs.readFileSync(file, 'utf8'), closeFacts(sprintDir, state));
  } catch { /* the steps below report an unreadable report */ }
  if (!frozen) await fillTablesStep(sprintId, sprintDir, state);
  try {
    const pass = process.env.CLEARGATE_CLOSE_PASS === 'ack' ? 'ack' : 'prefill';
    const r = await updateReport({ repoRoot, sprintDir, sprintId, state, pass });
    if (r.status === 'updated') process.stdout.write(`Close evidence: ${path.basename(r.file)} updated.\n`);
  } catch (err) {
    process.stderr.write(`Warning: close evidence not updated in the report: ${err && err.message ? err.message : err}\n`);
  }

  // Load token-ledger.jsonl — build a map of story_id -> commit_sha
  // Rows lacking story_id are attributed to 'unassigned' (per FLASHCARD 2026-04-19 #reporting #hooks #ledger)
  const ledgerFile = path.join(sprintDir, 'token-ledger.jsonl');
  const ledgerRows = parseJsonl(ledgerFile);
  const storyCommits = {};
  for (const row of ledgerRows) {
    const sid = row.story_id || 'unassigned';
    if (sid !== 'unassigned' && row.commit_sha) {
      storyCommits[sid] = row.commit_sha;
    }
  }

  // Find all agent reports in the sprint dir (reports/ subdirectory + top level)
  const reportsDir = path.join(sprintDir, 'reports');
  const reportFiles = [];

  // Check reports subdirectory
  if (fs.existsSync(reportsDir)) {
    for (const f of fs.readdirSync(reportsDir)) {
      if (/^STORY-.*-(dev|qa)\.md$/.test(f)) {
        reportFiles.push(path.join(reportsDir, f));
      }
    }
  }

  // Check sprint dir directly
  for (const f of fs.readdirSync(sprintDir)) {
    if (/^STORY-.*-(dev|qa)\.md$/.test(f)) {
      reportFiles.push(path.join(sprintDir, f));
    }
  }

  if (reportFiles.length === 0) {
    process.stdout.write(`No agent reports found in ${sprintDir}; nothing to prefill.\n`);
    process.exit(0);
  }

  let prefilled = 0;
  let noops = 0;

  for (const reportPath of reportFiles) {
    const filename = path.basename(reportPath);
    // BUG-041: was /^(STORY-\d+-\d+)-(dev|qa)\.md$/, so a report named after a date-form
    // item — `BUG-2026-08-24-slug-dev.md` — matched nothing and its report was skipped
    // silently. Split the role off the end, then let the id half be anything valid.
    const roleMatch = filename.match(/^(.*)-(dev|qa)\.md$/);
    if (!roleMatch) continue;
    const [storyId] = extractWorkItemIds(roleMatch[1]);
    if (!storyId) continue;
    const content = fs.readFileSync(reportPath, 'utf8');
    const { hasFrontmatter, frontmatter, body, fields } = parseFrontmatter(content);

    if (!hasFrontmatter) {
      process.stdout.write(`Skipping ${filename}: no frontmatter found.\n`);
      continue;
    }

    // Determine what needs backfill
    const updates = {};
    let needsUpdate = false;

    if (!fields.story_id) {
      updates.story_id = storyId;
      needsUpdate = true;
    }

    if (!fields.sprint_id) {
      updates.sprint_id = state.sprint_id || sprintId;
      needsUpdate = true;
    }

    if (!fields.commit_sha && storyCommits[storyId]) {
      updates.commit_sha = storyCommits[storyId];
      needsUpdate = true;
    }

    const storyEntry = state.stories && state.stories[storyId];
    if (storyEntry) {
      if (fields.qa_bounces === null || fields.qa_bounces === undefined) {
        updates.qa_bounces = String(storyEntry.qa_bounces || 0);
        needsUpdate = true;
      }
      if (fields.arch_bounces === null || fields.arch_bounces === undefined) {
        updates.arch_bounces = String(storyEntry.arch_bounces || 0);
        needsUpdate = true;
      }
    }

    if (!needsUpdate) {
      noops++;
      process.stdout.write(`No-op: ${filename} already fully prefilled.\n`);
      continue;
    }

    // Merge updates into existing fields
    const mergedFields = Object.assign({}, fields, updates);
    const newFrontmatter = serializeFrontmatter(mergedFields, frontmatter);
    const newContent = `---\n${newFrontmatter}\n---\n${body}`;

    atomicWrite(reportPath, newContent);
    prefilled++;
    process.stdout.write(`Prefilled ${filename}: ${Object.keys(updates).join(', ')}\n`);
  }

  process.stdout.write(`\nDone. prefilled=${prefilled} noops=${noops}\n`);
}

function isMainModule() {
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMainModule()) await main();
