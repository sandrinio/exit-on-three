// sprint_metrics.mjs — per-item dispatches, rework, wall time and tokens from the host's subagent
// transcripts (via subagent-ledger.mjs, contract C1) and git. Contract C2 (SPRINT-45): frozen keys,
// exit codes (0 runs, 2 usage), the CLEARGATE_SPRINT_DIR override and "not measured" semantics.
// Read-only derivation: never writes events.jsonl or state.json; never fails a close.
//
// Usage: node sprint_metrics.mjs <sprint-id> [--json]
//
// CR-158. A subagent ledger row is counted once per agent_id + tool_use_id (dedupeDispatches: when
// copies differ, the one with the most tokens, then the longest wall_ms, then the first).
// Two keys were added. `measures` holds stage_time, repeats, scope_changes, time_to_merge and
// timeouts, each {value, coverage: {known, total}, reason}. `shared` lists the reviews that name
// several items (they stay in `unattributed`); null when the dispatch data cannot say.
// stage_time is elapsed time from a dispatch's first to its last message, waiting included.
// timeouts knows only the last recorded proof run of an item: a later run overwrites it.
// later_fixes is unknown when no item has a build commit in the repositories read. When only some
// have none, they keep 0, count as known, and `reason` says that their 0 is not evidence.
// An unknown is never 0: it is null, or the key is left out where nothing happened, and `reason`
// names it. later_fixes is git.rework: extra build commits inside the sprint window, including
// one that answers a QA return. `shared` is a list only while the dispatch data is complete.
// Lost data is looked for in three places: sessions that token-ledger.jsonl names and that are
// gone, dispatches the reader's window drops because they have no timestamp, and reader warnings.
// A session named there is lost only when its subagents folder is missing and its transcript is
// gone or shows an Agent, Task or Workflow call: a ledger row alone proves no dispatch.
// Limits, not detected: a session with dispatches that token-ledger.jsonl does not name; an
// unreadable subfolder under subagents/; a transcript deleted from a subagents folder that still
// exists; a subagent transcript or an event log cut at a line boundary; a dispatch made by a tool
// other than the three above whose session folder is gone.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as defaultLedger from './subagent-ledger.mjs';
import { atomicWrite, TERMINAL_SPRINT_STATUSES, DEFECT_IN_VALUES } from './state-events.mjs';
import { extractWorkItemIds } from './lib/work-item-id.mjs';
import { readJsonl, dedupeDispatches } from './lib/ledger-digest.mjs';

/**
 * @typedef {Object} MetricsItem
 * @property {{total: number, by_role: Record<string, number>, by_phase: Record<string, number>}} dispatches
 * @property {{red_corrections: number, dev_reruns: number, verify_reruns: number, total: number, by_defect_in: Record<string, number>}} rework  by_defect_in: qa-bounce events by location (code, red-test, spec, unknown)
 * @property {string} lane  from state.json, `standard` when absent
 * @property {number} interrupted  dispatches with completed false
 * @property {number} post_merge  dispatches starting after the item's first merge(story/<ID>) commit
 * @property {{red_written: number, red_corrected: number, build: number, rework: number, integrate: number, merged: number}} git  commit counts
 * @property {number} wall_ms
 * @property {{input: number, output: number, cache_read: number, cache_creation: number, total: number}} tokens
 * @property {string[]} models
 * @property {{qa_bounces: number, arch_bounces: number}} state_counters
 * @property {boolean} disagrees
 * @property {string} dispatch_source  "not measured" is the only reserved value
 */

/**
 * @typedef {Object} MetricsDocument
 * @property {1} schema
 * @property {string} sprint_id
 * @property {string} generated_at  ISO-8601
 * @property {{sessions: number, dispatches: number, repos: string[], warnings: string[]}} sources
 * @property {Record<string, MetricsItem>} items  keyed by roster ID
 * @property {{dispatches: number, tokens: number}} sprint_level
 * @property {{dispatches: number, tokens: number, share: number}} unattributed  share in [0, 1]
 * @property {{dispatches: number, rework: number, tokens: number, rework_by_defect_in: Record<string, number>}} totals
 * @property {Record<string, {items: number, dispatches: number|string, per_item: number|string}>} by_lane  dispatches per item by lane; `not measured` when no dispatch was measured
 * @property {Record<string, {value: any, coverage: {known: number, total: number}, reason: string|null}>} measures
 * @property {{items: string[], tokens: number|null, wall_ms: number|null}[] | null} shared
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// ---------------------------------------------------------------------------------------------
// Phase / role table (R3, R4). The single place to change a definition if the holdout recount
// shows a gap.
// ---------------------------------------------------------------------------------------------
const NEVER_ROUND_PHASES = new Set([
  'Integrate', 'Pre-verify', 'Prepare', 'Wiring', 'Post-flight', 'Merge', 'Contract', 'Plan',
]);
const PHASE = { red: 'QA-Red', build: 'Build', verify: 'Verify', integrate: 'Integrate' };
const ROLE = { qa: 'qa', developer: 'developer' };
// SC-4: playbook sprint stages, plus `M<N>` milestone labels; agent types that only ever run sprint-level.
const SPRINT_LEVEL_RE = /\b(plan|design review|sdr|reader|synth|preflight|close|report|contract|consolidation|cleanup|simplif|walkthrough|wiki|contradiction)/i;
const MILESTONE_RE = /\bM\d+\b/;
const SPRINT_ONLY_AGENT_TYPES = new Set([
  'architect-reader', 'architect-synth', 'reporter', 'cleargate-wiki-query', 'cleargate-wiki-contradict', 'code-simplifier',
]);
const PRE_RE = /\bpre\b/i;
const RED_RE = /\bqa-?red\b|\bred\b/i;
const VERIFY_RE = /\bverif/i;
const PASS_RE = /\bpass\s+(\d+)\b/i;

const NOT_MEASURED = 'not measured';
const GIT_TIMEOUT_MS = 30000;

const isAlnum = (ch) => ch !== undefined && ch !== '' && /[A-Za-z0-9]/.test(ch);
const isDigit = (ch) => ch !== undefined && ch !== '' && /[0-9]/.test(ch);

// ---------------------------------------------------------------------------------------------
// R3 — attribution
// ---------------------------------------------------------------------------------------------

/**
 * @param {string} description
 * @param {string | null | undefined} phase
 * @param {string[]} roster
 * @param {string} [agentType]  optional; the part after the last ':' is matched (plugin prefixes)
 * @param {{sprintId?: string}} [opts]
 * @returns {{kind: 'item', id: string} | {kind: 'sprint-level'} | {kind: 'unattributed'}}
 */
export function matchItem(description, phase, roster, agentType, opts = {}) {
  const text = String(description ?? '');
  const candidates = itemsNamed(text, roster);
  if (candidates.size === 1) return { kind: 'item', id: [...candidates][0] };
  if (candidates.size > 1) return { kind: 'unattributed' };

  if (SPRINT_LEVEL_RE.test(String(phase ?? '')) || SPRINT_LEVEL_RE.test(text) || MILESTONE_RE.test(text)) return { kind: 'sprint-level' };
  if (opts.sprintId && text.includes(opts.sprintId)) return { kind: 'sprint-level' };
  if (SPRINT_ONLY_AGENT_TYPES.has(roleName(agentType))) return { kind: 'sprint-level' };
  return { kind: 'unattributed' };
}

const roleName = (agentType) => { const r = String(agentType ?? ''); return r.slice(r.lastIndexOf(':') + 1); };

/** The roster items a description names, by full or short id. */
function itemsNamed(text, roster) {
  const rosterSet = new Set(roster);
  const full = extractWorkItemIds(text).filter((id) => rosterSet.has(id));
  const candidates = new Set(full);
  for (const id of roster) {
    const dash = id.indexOf('-');
    if (dash < 0) continue;
    const short = id.slice(dash + 1);
    if (!short.includes('-')) continue;
    let from = 0;
    for (;;) {
      const at = text.indexOf(short, from);
      if (at < 0) break;
      from = at + 1;
      const before = text[at - 1];
      const after = text[at + short.length];
      if (isAlnum(before) || before === '-') continue;
      if (isAlnum(after)) continue;
      if (after === '-' && isDigit(text[at + short.length + 1])) continue;
      candidates.add(id);
      break;
    }
  }
  return candidates;
}

// ---------------------------------------------------------------------------------------------
// R4 — rework
// ---------------------------------------------------------------------------------------------

/**
 * @param {object} row  DispatchRow (contract C1)
 * @returns {'red' | 'build' | 'verify' | null}
 */
export function roundKind(row) {
  if (row.completed === false) return null;
  const phase = row.workflow_phase ?? null;
  if (phase !== null && NEVER_ROUND_PHASES.has(phase)) return null;
  const description = String(row.description ?? '');
  if (row.agent_type === ROLE.qa) {
    if (phase === PHASE.red) return 'red';
    if (phase === PHASE.verify) return PRE_RE.test(description) ? null : 'verify';
    if (PRE_RE.test(description)) return null;
    if (RED_RE.test(description)) return 'red';
    if (VERIFY_RE.test(description)) return 'verify';
    return null;
  }
  if (row.agent_type === ROLE.developer) {
    return phase === null || phase === PHASE.build ? 'build' : null;
  }
  return null;
}

const ms = (iso) => Date.parse(iso);

function passOf(row) {
  const m = PASS_RE.exec(String(row.description ?? ''));
  return m ? Number(m[1]) : 1;
}

/**
 * @param {object[]} itemRows
 * @param {{mergedAt: string | null}} opts
 */
export function computeRework(itemRows, { mergedAt } = { mergedAt: null }) {
  const rows = [...itemRows].sort((a, b) => ms(a.started_at) - ms(b.started_at));
  const mergedMs = mergedAt ? ms(mergedAt) : null;
  const isPostMerge = (r) => mergedMs !== null && !Number.isNaN(mergedMs) && ms(r.started_at) > mergedMs;
  const postMerge = rows.filter(isPostMerge);
  const interrupted = rows.filter((r) => r.completed === false).length;
  const live = rows.filter((r) => !isPostMerge(r));

  const reds = live.filter((r) => roundKind(r) === 'red');
  const builds = live.filter((r) => roundKind(r) === 'build');
  const integrates = live.filter((r) => r.workflow_phase === PHASE.integrate && r.completed !== false);
  const verifies = live.filter((r) => {
    if (roundKind(r) !== 'verify') return false;
    const t = ms(r.started_at);
    const lastIntegrate = integrates.filter((i) => ms(i.started_at) <= t).pop();
    if (!lastIntegrate) return true;
    const lastBuild = builds.filter((b) => ms(b.started_at) <= t).pop();
    // Planned post-integration verify: an Integrate sits after the latest Build (or there is no Build).
    return !(!lastBuild || ms(lastIntegrate.started_at) > ms(lastBuild.started_at));
  });

  const itemPasses = new Set([...reds, ...builds].map(passOf)).size;
  const red_corrections = Math.max(0, reds.length - itemPasses);
  const dev_reruns = Math.max(0, builds.length - itemPasses);
  const verify_reruns = Math.max(0, verifies.length - 1);
  return {
    red_corrections,
    dev_reruns,
    verify_reruns,
    total: red_corrections + dev_reruns + verify_reruns,
    interrupted,
    post_merge: postMerge.length,
  };
}

// ---------------------------------------------------------------------------------------------
// R5 — git classification
// ---------------------------------------------------------------------------------------------

const emptyGit = () => ({ red_written: 0, red_corrected: 0, build: 0, rework: 0, integrate: 0, merged: 0 });

/**
 * @param {{date: string, subject: string, repo: string}[]} commits
 * @param {string[]} roster
 * @param {{start: string, end: string} | null} window
 * @returns {Record<string, object>}
 */
export function classifyCommits(commits, roster, window) {
  const rosterSet = new Set(roster);
  const startMs = window ? ms(window.start) : null;
  const endMs = window ? ms(window.end) : null;
  const sorted = commits
    .filter((c) => {
      const t = ms(c.date);
      if (Number.isNaN(t)) return false;
      if (startMs !== null && t < startMs) return false;
      if (endMs !== null && t > endMs) return false;
      return true;
    })
    .sort((a, b) => ms(a.date) - ms(b.date));

  /** @type {Record<string, any>} */
  const out = {};
  const subjectRepo = new Map();
  for (const c of sorted) {
    const subject = String(c.subject ?? '');
    // The same subject committed in a second repo (an outer and a cli commit for one change) counts once.
    if (subjectRepo.has(subject) && subjectRepo.get(subject) !== c.repo) continue;
    subjectRepo.set(subject, c.repo);

    const ids = extractWorkItemIds(subject).filter((id) => rosterSet.has(id));
    if (ids.length === 0) continue;
    for (const id of ids) {
      const g = (out[id] ??= { ...emptyGit(), first_merge_at: null });
      if (subject.startsWith('qa-red(')) {
        if (g.red_written === 0) g.red_written += 1;
        else g.red_corrected += 1;
      } else if (subject.startsWith('merge(story/')) {
        g.merged += 1;
        if (g.first_merge_at === null) g.first_merge_at = c.date;
      } else if (subject.startsWith('integrate(') || (subject.startsWith('merge(sprint/') && subject.includes('integrate'))) {
        g.integrate += 1;
      } else if (subject.startsWith('merge(')) {
        // other merges are neither builds nor rework
      } else if (subject.startsWith('feat(') || subject.startsWith('fix(') || subject.includes('(rework)')) {
        if (g.build === 0) g.build += 1;
        else g.rework += 1;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// R6 — repo list and git reading
// ---------------------------------------------------------------------------------------------

function unquote(s) {
  return s.trim().replace(/^["']|["']$/g, '').trim();
}

/** Line-scan `wiki.brief.release_repos` (block or flow list). No YAML dependency. */
function scanReleaseRepos(text) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)release_repos:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const inline = m[2].replace(/\s+#.*$/, '').trim();
    if (inline.startsWith('[')) {
      return inline.replace(/^\[/, '').replace(/\].*$/, '').split(',').map(unquote).filter(Boolean);
    }
    const entries = [];
    for (let j = i + 1; j < lines.length; j++) {
      const item = /^\s*-\s+(.*)$/.exec(lines[j]);
      if (item) { entries.push(unquote(item[1].replace(/\s+#.*$/, ''))); continue; }
      if (lines[j].trim() === '' || lines[j].trim().startsWith('#')) continue;
      break;
    }
    return entries.filter(Boolean);
  }
  return [];
}

function realOrResolved(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

/**
 * @param {string} projectRoot
 * @returns {string[]}  entries as written, "." first, de-duplicated by resolved path
 */
export function readRepoList(projectRoot) {
  let configured = [];
  try {
    configured = scanReleaseRepos(fs.readFileSync(path.join(projectRoot, '.cleargate', 'config.yml'), 'utf8'));
  } catch { /* no config: default list */ }
  const seen = new Set();
  const list = [];
  for (const entry of ['.', ...configured]) {
    const key = realOrResolved(path.resolve(projectRoot, entry));
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(entry);
  }
  return list;
}

function gitEnv() {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}

function runGit(cwd, args) {
  return spawnSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024 });
}

/**
 * @param {string} projectRoot
 * @param {string[]} repos
 * @returns {{commits: {date: string, subject: string, repo: string}[], repos: string[], warnings: string[], complete: boolean}}
 */
export function readGitCommits(projectRoot, repos) {
  const commits = [];
  const read = [];
  const warnings = [];
  let failed = 0;
  for (const repo of repos) {
    const abs = path.resolve(projectRoot, repo);
    if (!fs.existsSync(abs)) { warnings.push(`repo ${repo}: path not found, skipped`); continue; }
    const top = runGit(abs, ['rev-parse', '--show-toplevel']);
    if (top.error || top.status !== 0 || realOrResolved(String(top.stdout).trim()) !== realOrResolved(abs)) {
      warnings.push(`repo ${repo}: not a git repository, skipped`);
      continue;
    }
    const log = runGit(abs, ['log', '--all', '--format=%aI%x1f%s']);
    read.push(repo);
    if (log.error || log.status !== 0) { failed += 1; continue; }
    if (String(runGit(abs, ['rev-parse', '--is-shallow-repository']).stdout).trim() === 'true') failed += 1;
    for (const line of String(log.stdout).split('\n')) {
      const cut = line.indexOf('\x1f');
      if (cut < 0) continue;
      commits.push({ date: line.slice(0, cut), subject: line.slice(cut + 1), repo });
    }
  }
  if (read.length === 0) warnings.push('git data: not measured');
  return { commits, repos: read, warnings, complete: failed === 0 && read.length === repos.length };
}

// ---------------------------------------------------------------------------------------------
// R7 — window
// ---------------------------------------------------------------------------------------------

/**
 * @param {{ts?: string}[]} events
 * @param {{sprint_status?: string} | null} state
 * @param {Date} now
 * @returns {{start: string, end: string} | null}
 */
export function sprintWindow(events, state, now) {
  const times = (events ?? []).map((e) => ms(e?.ts)).filter((t) => !Number.isNaN(t));
  if (times.length === 0) return null;
  const start = Math.min(...times);
  const latest = Math.max(...times);
  const terminal = TERMINAL_SPRINT_STATUSES.includes(state?.sprint_status);
  const end = terminal ? latest : now.getTime();
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

// ---------------------------------------------------------------------------------------------
// R8-R10 — assembly
// ---------------------------------------------------------------------------------------------

const rowTokens = (u) => (u?.input ?? 0) + (u?.output ?? 0) + (u?.cache_read ?? 0) + (u?.cache_creation ?? 0);

const zeroSplit = () => ({ code: 0, 'red-test': 0, spec: 0, unknown: 0 });

function emptyItem(counters, git, lane = 'standard') {
  return {
    lane,
    dispatches: { total: 0, by_role: {}, by_phase: {} },
    rework: { red_corrections: 0, dev_reruns: 0, verify_reruns: 0, total: 0, by_defect_in: zeroSplit() },
    interrupted: 0,
    post_merge: 0,
    git,
    wall_ms: 0,
    tokens: { input: 0, output: 0, cache_read: 0, cache_creation: 0, total: 0 },
    models: [],
    state_counters: counters,
    disagrees: false,
    dispatch_source: NOT_MEASURED,
  };
}

/**
 * @returns {MetricsDocument}
 */
export function buildMetrics({ sprintId, now, roster, counters, rows, gitByItem, gitMeasured, sessions, repos, warnings, defectByItem = {}, laneByItem = {} }) {
  const measured = rows.length > 0;
  const byItem = new Map(roster.map((id) => [id, []]));
  let sprintLevel = { dispatches: 0, tokens: 0 };
  let unattributed = { dispatches: 0, tokens: 0 };
  let totalTokens = 0;

  for (const r of rows) {
    const tokens = rowTokens(r.usage);
    totalTokens += tokens;
    const m = matchItem(r.description, r.workflow_phase, roster, r.agent_type, { sprintId });
    if (m.kind === 'item') byItem.get(m.id).push(r);
    else if (m.kind === 'sprint-level') { sprintLevel.dispatches += 1; sprintLevel.tokens += tokens; }
    else { unattributed.dispatches += 1; unattributed.tokens += tokens; }
  }

  const items = {};
  let reworkTotal = 0;
  const reworkSplit = zeroSplit();
  for (const id of roster) {
    const g = gitByItem[id] ?? { ...emptyGit(), first_merge_at: null };
    const git = { red_written: g.red_written, red_corrected: g.red_corrected, build: g.build, rework: g.rework, integrate: g.integrate, merged: g.merged };
    const c = counters[id];
    const item = emptyItem(c, git, laneByItem[id] || 'standard');
    const split = { ...zeroSplit(), ...(defectByItem[id] ?? {}) };
    const gitRework = git.red_corrected + git.rework;
    const counterRework = c.qa_bounces + c.arch_bounces;
    if (measured) {
      const itemRows = byItem.get(id);
      const rw = computeRework(itemRows, { mergedAt: g.first_merge_at });
      item.rework = { red_corrections: rw.red_corrections, dev_reruns: rw.dev_reruns, verify_reruns: rw.verify_reruns, total: rw.total, by_defect_in: split };
      item.interrupted = rw.interrupted;
      item.post_merge = rw.post_merge;
      const roles = {}; const phases = {}; const models = new Set();
      for (const r of itemRows) {
        roles[r.agent_type] = (roles[r.agent_type] ?? 0) + 1;
        const ph = r.workflow_phase ?? '(none)';
        phases[ph] = (phases[ph] ?? 0) + 1;
        if (r.model) models.add(r.model);
        item.wall_ms += r.wall_ms ?? 0;
        item.tokens.input += r.usage?.input ?? 0;
        item.tokens.output += r.usage?.output ?? 0;
        item.tokens.cache_read += r.usage?.cache_read ?? 0;
        item.tokens.cache_creation += r.usage?.cache_creation ?? 0;
      }
      item.tokens.total = item.tokens.input + item.tokens.output + item.tokens.cache_read + item.tokens.cache_creation;
      item.dispatches = { total: itemRows.length, by_role: roles, by_phase: phases };
      item.models = [...models].sort();
      item.dispatch_source = 'transcripts';
      item.disagrees = rw.total !== counterRework || (gitMeasured && rw.total !== gitRework);
    } else {
      item.rework = { red_corrections: git.red_corrected, dev_reruns: git.rework, verify_reruns: 0, total: gitRework, by_defect_in: split };
      item.disagrees = gitMeasured && gitRework !== counterRework;
    }
    reworkTotal += item.rework.total;
    for (const k of Object.keys(reworkSplit)) reworkSplit[k] += split[k];
    items[id] = item;
  }

  const laneAcc = {};
  for (const it of Object.values(items)) {
    const a = (laneAcc[it.lane] ??= { items: 0, dispatches: 0 });
    a.items += 1;
    a.dispatches += it.dispatches.total;
  }
  const by_lane = {};
  for (const lane of Object.keys(laneAcc).sort()) {
    const a = laneAcc[lane];
    by_lane[lane] = measured
      ? { items: a.items, dispatches: a.dispatches, per_item: Math.round((a.dispatches / a.items) * 100) / 100 }
      : { items: a.items, dispatches: NOT_MEASURED, per_item: NOT_MEASURED };
  }

  return {
    schema: 1,
    sprint_id: sprintId,
    generated_at: now.toISOString(),
    sources: { sessions, dispatches: rows.length, repos, warnings },
    items,
    sprint_level: sprintLevel,
    unattributed: { ...unattributed, share: totalTokens > 0 ? unattributed.tokens / totalTokens : 0 },
    totals: { dispatches: rows.length, rework: reworkTotal, tokens: totalTokens, rework_by_defect_in: reworkSplit },
    by_lane,
  };
}

// ---------------------------------------------------------------------------------------------
// CR-158 — measures and shared reviews
// ---------------------------------------------------------------------------------------------

const MERGED_STATES = new Set(['Done', 'Sprint Review']);
const REVIEW_ROLES = new Set(['qa', 'architect']);
const REVIEW_RE = /\b(review|verif)/i;

/** `value` is kept only while something is known. */
const measure = (value, known, total, notes, anything = known > 0) =>
  ({ value: anything ? value : null, coverage: { known, total }, reason: notes.filter(Boolean).join('; ') || (anything ? null : 'nothing to measure') });

const note = (label, ids) => (ids.length ? `${label}: ${ids.join(', ')}` : '');

/** The dispatch's duration in ms, or null when its timestamps do not support one. */
function duration(row, partialAgents) {
  const span = ms(row.ended_at) - ms(row.started_at);
  const wall = row.wall_ms;
  if (partialAgents.has(row.agent_id) || !Number.isFinite(wall) || !(wall > 0) || !(span > 0) || wall > span + 1000) return null;
  return wall;
}

/** The four usage fields summed, or null: no dispatch costs nothing. */
function measuredTokens(usage) {
  const parts = ['input', 'output', 'cache_read', 'cache_creation'].map((k) => usage?.[k] ?? 0);
  if (!parts.every((n) => Number.isFinite(n) && n >= 0)) return null;
  return parts.reduce((a, b) => a + b, 0) || null;
}

const DISPATCH_TOOLS = new Set(['Agent', 'Task', 'Workflow']);
// Files of other hosts, which subagent-ledger.mjs does not read.
const OTHER_HOST_RE = /[\\/]\.(codex|copilot)[\\/]|[\\/](events|rollout-[^\\/]*)\.jsonl$/;

/** 'present', 'absent', or 'unreadable' when the folder cannot be looked into. */
function folderState(dir) {
  try { fs.readdirSync(dir); return 'present'; } catch (err) {
    return err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 'absent' : 'unreadable';
  }
}

/**
 * What a session without a subagents folder was, from its transcript. A ledger row alone proves
 * no dispatch. 'lost': the transcript is gone, or records a dispatch tool call. 'healthy': it
 * records none. 'unknown': another host, or a file that cannot be read as a transcript.
 */
function folderlessSession(transcript) {
  if (OTHER_HOST_RE.test(transcript)) return 'unknown';
  let text;
  try { text = fs.readFileSync(transcript, 'utf8'); } catch (err) { return err.code === 'ENOENT' ? 'lost' : 'unknown'; }
  let known = false;
  for (const line of text.split('\n')) {
    if (known && !line.includes('"tool_use"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // e.g. a cut-off last line
    if ((entry?.type !== 'user' && entry?.type !== 'assistant') || !entry.message) continue;
    known = true;
    const content = entry.type === 'assistant' && Array.isArray(entry.message.content) ? entry.message.content : [];
    if (content.some((c) => c?.type === 'tool_use' && DISPATCH_TOOLS.has(c.name))) return 'lost';
  }
  return known ? 'healthy' : 'unknown';
}

/**
 * The sessions token-ledger.jsonl names against what is on disk. A row may name the session
 * transcript or one of its subagent files.
 * @returns {{lost: number, unreadableFolders: number, unchecked: string}}  unchecked: why nothing
 *   lost cannot be ruled out
 */
function sessionGaps(sprintDir) {
  const gaps = { lost: 0, unreadableFolders: 0, unchecked: '' };
  let log;
  try { log = readJsonl(path.join(sprintDir, 'token-ledger.jsonl')); } catch { return { ...gaps, unchecked: 'token-ledger.jsonl is unreadable' }; }
  const sessions = new Map(); // session transcript -> named directly, so the reader looks at it
  for (const row of log.rows) {
    const t = row?.transcript;
    if (typeof t !== 'string' || !t.endsWith('.jsonl')) continue;
    const inner = /[\\/]subagents[\\/]/.exec(t);
    const own = inner ? `${t.slice(0, inner.index)}.jsonl` : t;
    sessions.set(own, sessions.get(own) || !inner);
  }
  let unknown = 0;
  for (const [transcript, direct] of sessions) {
    const state = folderState(path.join(path.dirname(transcript), path.basename(transcript, '.jsonl'), 'subagents'));
    if (state === 'unreadable') gaps.unreadableFolders += 1;
    else if (state === 'present') { if (!direct) unknown += 1; }
    else {
      const was = folderlessSession(transcript);
      if (was === 'lost') gaps.lost += 1;
      else if (was === 'unknown') unknown += 1;
    }
  }
  gaps.unchecked = [
    sessions.size === 0 ? 'no token-ledger.jsonl session list to compare with' : '',
    log.bad ? 'token-ledger.jsonl has unusable lines' : '',
    unknown ? `${unknown} session(s) named in token-ledger.jsonl cannot be checked (another host, or a transcript this reader does not read)` : '',
  ].filter(Boolean).join('; ');
  return gaps;
}

/** A description that names work items or a sprint, none of them this one's. */
function otherSprints(row, roster, sprintId) {
  const text = String(row.description ?? '');
  const ids = extractWorkItemIds(text);
  return ids.length > 0 && !ids.includes(sprintId) && itemsNamed(text, roster).size === 0;
}

/** A dispatch whose meta file the reader could not read: nothing says what it was. */
const nameless = (row) => !row.description && row.agent_type === 'unknown';

/** What the reader could not read: transcripts that are missing whole, and those read in part. */
function dispatchGaps(readerWarnings) {
  const partialAgents = new Set();
  let unreadable = 0;
  let other = 0;
  for (const w of readerWarnings) {
    const partial = /^agent-(.+)\.jsonl: skipped/.exec(w);
    if (partial) partialAgents.add(partial[1]);
    else if (/\.jsonl unreadable \(/.test(w)) unreadable += 1;
    // A session without subagents is judged by sessionGaps, from the same ledger list.
    else if (!w.endsWith(': no subagents directory')) other += 1;
  }
  return { partialAgents, unreadable, other };
}

function stageTime(dispatches, gaps, conflicts) {
  const stages = new Map(); // id -> stage -> ms, or null when one of its dispatches is unmeasured
  let known = 0;
  // A lost session, or a subagents folder that cannot be read, held at least one dispatch.
  let total = gaps.unreadable + gaps.lost + gaps.unreadableFolders;
  let unassigned = 0;
  let untimed = 0;
  for (const { row, match } of dispatches) {
    if (match.kind === 'sprint-level') continue;
    total += 1;
    if (match.kind !== 'item') { unassigned += 1; continue; }
    const wall = duration(row, gaps.partialAgents);
    const stage = roundKind(row) ?? 'other';
    const item = stages.get(match.id) ?? new Map();
    stages.set(match.id, item);
    const sum = item.has(stage) ? item.get(stage) : 0;
    item.set(stage, wall === null || sum === null ? null : sum + wall);
    if (wall === null) untimed += 1;
    else known += 1;
  }
  const value = {};
  for (const [id, item] of stages) value[id] = [...item.values()].every((v) => v === null) ? null : Object.fromEntries(item);
  return measure(value, known, total, [
    unassigned ? `${unassigned} dispatch(es) name no single item` : '',
    untimed ? `${untimed} dispatch(es) without a usable duration, their stage is null` : '',
    gaps.untimedExtra ? `${gaps.untimedExtra} of the dispatches have no timestamp, so they may belong to another sprint` : '',
    gaps.lost ? `${gaps.lost} session(s) named in token-ledger.jsonl are gone: how many dispatches they held is not known, so stage sums may be too small` : '',
    gaps.unreadableFolders ? `${gaps.unreadableFolders} subagents folder(s) cannot be read, so their dispatches are not known` : '',
    gaps.unchecked ? `${gaps.unchecked}, so lost dispatches cannot be ruled out` : '',
    gaps.nameless ? `${gaps.nameless} dispatch(es) without a readable meta file` : '',
    gaps.unreadable ? `${gaps.unreadable} transcript(s) unreadable, so stage sums may be too small` : '',
    gaps.partialAgents.size ? `${gaps.partialAgents.size} transcript(s) read only in part` : '',
    gaps.other ? 'the dispatch reader reported other problems (sources.warnings)' : '',
    conflicts ? `${conflicts} dispatch(es) had differing duplicate rows, the row with the most tokens was counted` : '',
    total === 0 ? 'no item dispatch data' : '',
  ]);
}

/** Why the event log cannot be used for a count or a time, or ''. */
function eventsGap(log) {
  if (log.unreadable) return 'events.jsonl is unreadable';
  if (!log.present) return 'no events.jsonl';
  return log.bad ? `events.jsonl has ${log.bad} unusable line(s)` : '';
}

function repeatedWork({ roster, counters, log, eventsById, defectByItem, gitByItem, gitMeasured, gitComplete }) {
  const value = {};
  const noReturns = [];
  const differ = [];
  const logGap = eventsGap(log);
  // The git window comes from the event times, so later_fixes needs all of them.
  const windowGap = logGap
    || (log.rows.length === 0 ? 'events.jsonl has no events' : '')
    || (log.rows.some((e) => Number.isNaN(ms(e.ts))) ? 'events.jsonl has an event without a timestamp' : '');
  const gitGap = !gitMeasured ? 'git was not read' : !gitComplete ? 'not every configured repository was read in full' : windowGap;
  // With no build commit of any item, the work is not in what was read: 0 would say none.
  const noBuild = gitGap ? [] : roster.filter((id) => !gitByItem[id]?.build);
  const unseen = noBuild.length > 0 && noBuild.length === roster.length;
  let known = 0;
  let anything = false;
  for (const id of roster) {
    const counted = Object.values(defectByItem[id] ?? {}).reduce((a, b) => a + b, 0);
    const recorded = counters[id].qa_bounces;
    let qa_returns = null;
    if (!logGap && eventsById.has(id)) {
      // Fewer events than state.json records means lost events: the count would be too small.
      if (counted >= recorded) qa_returns = counted;
      if (counted !== recorded) differ.push(`${id} (events ${counted}, state.json ${recorded})`);
    }
    const later_fixes = gitGap || unseen ? null : (gitByItem[id]?.rework ?? 0);
    if (qa_returns === null) noReturns.push(id);
    if (qa_returns !== null && later_fixes !== null) known += 1;
    const some = qa_returns !== null || later_fixes !== null;
    anything ||= some;
    value[id] = some ? { qa_returns, later_fixes } : null;
  }
  return measure(value, known, roster.length, [
    note(`qa_returns unknown${logGap ? ` (${logGap})` : ''}`, noReturns),
    gitGap ? `later_fixes unknown: ${gitGap}` : '',
    unseen ? 'later_fixes unknown: the repositories read hold no build commit of any item'
      : note('no build commit found in the repositories read, so later_fixes 0 is not evidence for', noBuild),
    note('QA return sources differ', differ),
    'later_fixes counts extra build commits in the repositories read, inside the sprint window',
    'no input records manual workarounds, missed failures or lost events',
  ], anything);
}

/** From an item's first transition to its first Done or Sprint Review. An item never merged is left out. */
function timeToMerge(roster, log, eventsById) {
  const value = {};
  const unmerged = [];
  const unknown = [];
  const logGap = eventsGap(log);
  let known = 0;
  for (const id of roster) {
    const moves = (eventsById.get(id) ?? []).filter((e) => (e.kind ?? 'transition') === 'transition');
    const merge = moves.find((e) => MERGED_STATES.has(e.to));
    if (!logGap && moves.length && !merge) { unmerged.push(id); continue; }
    // A first event that is already merged (a sprint adopted late) gives no start.
    const took = !logGap && merge && merge !== moves[0] ? ms(merge.ts) - ms(moves[0].ts) : NaN;
    value[id] = took > 0 ? took : null;
    if (took > 0) known += 1;
    else unknown.push(id);
  }
  return measure(value, known, roster.length, [
    'runs from the first transition: no input holds the approval time, so approval-to-merge is unavailable',
    note('not merged', unmerged),
    note(`not known${logGap ? ` (${logGap})` : ''}`, unknown),
  ]);
}

function timeouts(roster, sprintDir) {
  const value = { timed_out: [], failed: [] };
  const unknown = [];
  let known = 0;
  for (const id of roster) {
    const record = readJson(path.join(sprintDir, 'evidence', `${id}.json`));
    const ran = record?.status === 'pass' || record?.status === 'fail';
    if (ran && record.timed_out === true && record.status === 'fail') value.timed_out.push(id);
    else if (ran && record.timed_out !== true && Number.isInteger(record.exit_code)) {
      if (record.status === 'fail') value.failed.push(id);
    } else { unknown.push(id); continue; }
    known += 1;
  }
  return measure(value, known, roster.length, [note('no readable evidence record with an exit reason, so not known whether they timed out or failed', unknown)]);
}

const scopeChanges = (total) => measure(null, 0, total, ['no input records scope changes'], false);

/** Reviews naming several items. null when the dispatch data cannot say the list is complete. */
function sharedReviews(dispatches, roster, gaps) {
  const out = [];
  let outsideUnattributed = false;
  for (const { row, match, untimed } of dispatches) {
    if (match.kind !== 'unattributed') continue;
    if (!REVIEW_ROLES.has(roleName(row.agent_type)) && !REVIEW_RE.test(String(row.description ?? ''))) continue;
    const items = [...itemsNamed(String(row.description ?? ''), roster)];
    const tokens = gaps.partialAgents.has(row.agent_id) ? null : measuredTokens(row.usage);
    if (items.length < 2) continue;
    // Found only without the window: the existing keys do not count it, so it cannot be listed.
    if (untimed) outsideUnattributed = true;
    else out.push({ items, tokens, wall_ms: duration(row, gaps.partialAgents) });
  }
  const incomplete = dispatches.length === 0 || gaps.unreadable || gaps.other || gaps.lost || gaps.unreadableFolders || gaps.unchecked || gaps.nameless || outsideUnattributed;
  return incomplete ? null : out;
}

const MEASURE_NAMES = ['stage_time', 'repeats', 'scope_changes', 'time_to_merge', 'timeouts'];

/** All five measures unavailable for one reason. */
const unavailable = (why) => Object.fromEntries(MEASURE_NAMES.map((name) => [name, measure(null, 0, 0, [why], false)]));

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/**
 * I/O shell (R1). `ledger` is the test seam: any object with discoverSessions and readDispatches.
 * Never throws for degraded sources.
 */
export function runSprintMetrics(sprintId, opts = {}) {
  const now = opts.now ?? new Date();
  const sprintDir = opts.sprintDir;
  const ledger = opts.ledger ?? defaultLedger;
  const projectRoot = opts.projectRoot ?? process.cwd();
  const warnings = [];

  const state = readJson(path.join(sprintDir, 'state.json'));
  if (!state || typeof state !== 'object') warnings.push('state.json missing or unreadable: empty roster');
  const stories = state && typeof state.stories === 'object' && state.stories ? state.stories : {};
  const rosterKnown = stories === state?.stories && !Array.isArray(stories);
  const roster = Object.keys(stories);
  const counters = {};
  for (const id of roster) {
    counters[id] = { qa_bounces: Number(stories[id]?.qa_bounces) || 0, arch_bounces: Number(stories[id]?.arch_bounces) || 0 };
  }

  let log = { present: false, rows: [], bad: 0 };
  try { log = readJsonl(path.join(sprintDir, 'events.jsonl')); } catch { log = { ...log, unreadable: true }; }
  const events = log.rows;
  const window = sprintWindow(events, state, now);

  // STORY-066-10: qa-bounce events by defect location (roster items only, run_id-deduped; a
  // missing or invalid location counts as `unknown`) and each item's lane.
  const defectByItem = {};
  const seenRuns = new Set();
  const eventsById = new Map();
  for (const ev of events) {
    if (typeof ev?.story_id === 'string') {
      const own = eventsById.get(ev.story_id) ?? [];
      own.push(ev);
      eventsById.set(ev.story_id, own);
    }
    if (ev?.run_id != null) {
      if (seenRuns.has(ev.run_id)) continue;
      seenRuns.add(ev.run_id);
    }
    if (ev?.kind !== 'qa-bounce' || !(ev.story_id in counters)) continue;
    const loc = DEFECT_IN_VALUES.includes(ev.defect_in) ? ev.defect_in : 'unknown';
    const split = (defectByItem[ev.story_id] ??= zeroSplit());
    split[loc] += 1;
  }
  const laneByItem = {};
  for (const id of roster) {
    const l = stories[id]?.lane;
    laneByItem[id] = typeof l === 'string' && l ? l : 'standard';
  }

  let gitByItem = {};
  let gitMeasured = false;
  let gitComplete = false;
  let repos = [];
  try {
    const list = readRepoList(projectRoot);
    const g = readGitCommits(projectRoot, list);
    warnings.push(...g.warnings);
    repos = g.repos;
    gitMeasured = g.repos.length > 0;
    gitComplete = g.complete;
    gitByItem = classifyCommits(g.commits, roster, window);
  } catch (err) {
    warnings.push(`git data: not measured (${err instanceof Error ? err.message : String(err)})`);
  }

  let rows = [];
  let sessions = 0;
  let conflicts = 0;
  let readerWarnings = [];
  let untimed = [];
  try {
    const report = { warnings: [] };
    const found = ledger.discoverSessions(sprintDir, { report });
    sessions = Array.isArray(found) ? found.length : 0;
    const read = ledger.readDispatches(found, { window: window ?? report.window ?? null, report });
    ({ rows, conflicts } = dedupeDispatches(Array.isArray(read) ? read : []));
    if (window ?? report.window) {
      // The window drops a dispatch without timestamps. Read again without it to count those.
      const all = ledger.readDispatches(found, { window: null, report: { warnings: [] } });
      const read2 = dedupeDispatches(Array.isArray(all) ? all : []).rows;
      untimed = read2.filter((r) => Number.isNaN(ms(r.started_at))
        && !rows.some((x) => x.agent_id === r.agent_id && x.tool_use_id === r.tool_use_id)
        && !otherSprints(r, roster, sprintId));
    }
    readerWarnings = (report.warnings ?? []).map(String);
    warnings.push(...readerWarnings);
  } catch (err) {
    readerWarnings = [`dispatch reader failed: ${err instanceof Error ? err.message : String(err)}`];
    warnings.push(...readerWarnings);
    rows = [];
  }
  if (rows.length === 0) warnings.push(`dispatch data: ${NOT_MEASURED}`);

  const doc = buildMetrics({ sprintId, now, roster, counters, rows, gitByItem, gitMeasured, sessions, repos, warnings, defectByItem, laneByItem });
  const attributed = (row) => ({ row, match: matchItem(row.description, row.workflow_phase, roster, row.agent_type, { sprintId }) });
  const dispatches = [...rows.map(attributed), ...untimed.map((row) => ({ ...attributed(row), untimed: true }))];
  const gaps = {
    ...dispatchGaps(readerWarnings),
    ...sessionGaps(sprintDir),
    untimedExtra: untimed.length,
    nameless: dispatches.filter((d) => nameless(d.row)).length,
  };
  doc.measures = rosterKnown ? {
    stage_time: stageTime(dispatches, gaps, conflicts),
    repeats: repeatedWork({ roster, counters, log, eventsById, defectByItem, gitByItem, gitMeasured, gitComplete }),
    scope_changes: scopeChanges(roster.length),
    time_to_merge: timeToMerge(roster, log, eventsById),
    timeouts: timeouts(roster, sprintDir),
  } : unavailable('not known: state.json is missing or unreadable, so the items are unknown');
  doc.shared = rosterKnown ? sharedReviews(dispatches, roster, gaps) : null;

  if (fs.existsSync(sprintDir)) {
    try { atomicWrite(path.join(sprintDir, 'metrics.json'), doc); } catch (err) {
      doc.sources.warnings.push(`metrics.json not written: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    doc.sources.warnings.push('sprint directory not found: metrics.json not written');
  }
  return doc;
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------

function formatTable(doc) {
  const lines = [];
  for (const [id, it] of Object.entries(doc.items)) {
    const nm = it.dispatch_source === NOT_MEASURED;
    const disp = nm ? NOT_MEASURED : String(it.dispatches.total);
    const rw = nm
      ? `${it.rework.total} (git)`
      : `${it.rework.total} (r${it.rework.red_corrections}/d${it.rework.dev_reruns}/v${it.rework.verify_reruns})`;
    const tokens = nm ? NOT_MEASURED : String(it.tokens.total);
    lines.push(
      `${id}  lane=${it.lane}  dispatches=${disp}  rework=${rw}  git_rework=${it.git.red_corrected + it.git.rework}  ` +
      `interrupted=${nm ? NOT_MEASURED : it.interrupted}  post_merge=${nm ? NOT_MEASURED : it.post_merge}  ` +
      `tokens=${tokens}  source=${it.dispatch_source}  disagrees=${it.disagrees}`,
    );
  }
  for (const [lane, b] of Object.entries(doc.by_lane ?? {})) {
    lines.push(`by lane: ${lane} items=${b.items} dispatches=${b.dispatches} per_item=${b.per_item}`);
  }
  lines.push(`sprint-level: ${doc.sprint_level.dispatches} dispatches, ${doc.sprint_level.tokens} tokens`);
  lines.push(`unattributed: ${doc.unattributed.dispatches} dispatches, ${doc.unattributed.tokens} tokens, share ${doc.unattributed.share.toFixed(3)}`);
  lines.push(`totals: ${doc.totals.dispatches} dispatches, rework ${doc.totals.rework}, ${doc.totals.tokens} tokens`);
  return lines.join('\n') + '\n';
}

function projectRootFor(sprintDir) {
  const parts = path.resolve(sprintDir).split(path.sep);
  const n = parts.length;
  if (n >= 4 && parts[n - 2] === 'sprint-runs' && parts[n - 3] === '.cleargate') {
    return parts.slice(0, n - 3).join(path.sep) || path.sep;
  }
  return process.cwd();
}

function main() {
  const args = process.argv.slice(2);
  const sprintId = args.find((a) => !a.startsWith('--'));
  const jsonMode = args.includes('--json');

  if (!sprintId || args[0]?.startsWith('--')) {
    process.stderr.write('Usage: node sprint_metrics.mjs <sprint-id> [--json]\n');
    process.exit(2);
  }

  const sprintDir = process.env.CLEARGATE_SPRINT_DIR
    ? path.resolve(process.env.CLEARGATE_SPRINT_DIR)
    : path.join(REPO_ROOT, '.cleargate', 'sprint-runs', sprintId);

  let doc;
  try {
    doc = runSprintMetrics(sprintId, { sprintDir, projectRoot: projectRootFor(sprintDir) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    doc = {
      schema: 1,
      sprint_id: sprintId,
      generated_at: new Date().toISOString(),
      sources: { sessions: 0, dispatches: 0, repos: [], warnings: [`sprint_metrics failed: ${message}`, `dispatch data: ${NOT_MEASURED}`] },
      items: {},
      sprint_level: { dispatches: 0, tokens: 0 },
      unattributed: { dispatches: 0, tokens: 0, share: 0 },
      totals: { dispatches: 0, rework: 0, tokens: 0, rework_by_defect_in: zeroSplit() },
      by_lane: {},
      measures: unavailable('sprint_metrics failed'),
      shared: null,
    };
  }

  for (const w of doc.sources.warnings) process.stderr.write(`sprint_metrics: warning: ${w}\n`);
  process.stdout.write(jsonMode ? JSON.stringify(doc) + '\n' : formatTable(doc));
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
