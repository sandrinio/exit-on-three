/**
 * lib/proof.mjs — proof-tier helpers shared by record_evidence.mjs, update_state.mjs,
 * merge_story.mjs, close_sprint.mjs and the prep_* scripts (EPIC-065, contract C1).
 *
 * Small, Node built-ins only, no top-level side effects. Pure except the file readers and the
 * BUG-158 commit check (itemHead, evidenceCommit), which run git.
 *
 * Evidence file: <sprintDir>/evidence/<ID>.json, written only by record_evidence.mjs.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { matchesId } from './work-item-id.mjs';
import { selectScopes } from './test-scope.mjs';

export const PROOF_TIERS = Object.freeze(['unit', 'container', 'live', 'human']);

/** True only for a string exactly equal to a PROOF_TIERS entry. */
export function isProofTier(x) {
  return typeof x === 'string' && PROOF_TIERS.includes(x);
}

/**
 * First non-blank line inside the first fenced block under a `## Proof` heading
 * (the heading is only recognised outside fences). null when there is none, or when
 * that line is a whole `{...}` placeholder.
 */
export function parseProofCommand(content) {
  let inFence = false;
  let inProof = false;
  let inProofFence = false;
  for (const line of content.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      if (inProofFence) return null; // first block closed without a command
      if (!inFence && inProof) {
        inProofFence = true;
      }
      inFence = !inFence;
      continue;
    }
    if (inProofFence) {
      if (line.trim() !== '') {
        const cmd = line.trim();
        return /^\{.*\}$/.test(cmd) ? null : cmd;
      }
      continue;
    }
    if (inFence) continue;
    if (/^##\s+Proof\s*$/.test(line)) inProof = true;
    else if (inProof && /^#{1,2}\s/.test(line)) inProof = false;
  }
  return null;
}

/**
 * The `proof_tier` value of the leading `---` frontmatter block: trimmed, one level of
 * surrounding quotes removed, a trailing ` # comment` dropped. null when the block or key is
 * absent or the value is empty. Does not validate (isProofTier does).
 */
export function readProofTier(content) {
  const lines = String(content).split(/\r?\n/);
  let start = 0;
  while (start < lines.length && lines[start].trim() === '') start++;
  if (start < lines.length && lines[start].trim().startsWith('<instructions>')) {
    let end = start;
    while (end < lines.length && !lines[end].includes('</instructions>')) end++;
    if (end >= lines.length) return null;
    start = end + 1;
    while (start < lines.length && lines[start].trim() === '') start++;
  }
  if (lines[start] === undefined || lines[start].trim() !== '---') return null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '---') return null;
    const m = /^proof_tier\s*:(.*)$/.exec(line);
    if (!m) continue;
    let v = m[1].trim();
    const q = /^(["'])(.*?)\1(?:\s+#.*)?$/.exec(v);
    if (q) {
      v = q[2].trim();
    } else {
      v = v.replace(/\s+#.*$/, '').trim();
      if (v.startsWith('#')) v = '';
    }
    return v === '' ? null : v;
  }
  return null;
}

/** The item file for `id` in pending-sync/ or archive/ (`matchesId`), or null. */
export function findItemFile(repoRoot, id) {
  for (const sub of ['pending-sync', 'archive']) {
    const dir = path.join(repoRoot, '.cleargate', 'delivery', sub);
    let names;
    try {
      names = fs.readdirSync(dir).sort();
    } catch {
      continue;
    }
    const hit = names.find((n) => matchesId(n, id));
    if (hit) return path.join(dir, hit);
  }
  return null;
}

/**
 * Item file and declared tier for `id`: `{ found: false }` when no item file exists (or it is
 * unreadable), else `{ found: true, file, tier }` with `tier` null when none is declared.
 * Tells "item file not found" apart from "found, no proof_tier" (STORY-069-02).
 */
export function readItemProof(repoRoot, id) {
  const file = findItemFile(repoRoot, id);
  if (!file) return { found: false };
  try {
    return { found: true, file, tier: readProofTier(fs.readFileSync(file, 'utf8')) };
  } catch {
    return { found: false };
  }
}

export function evidencePath(sprintDir, id) {
  return path.join(sprintDir, 'evidence', id + '.json');
}

/** Parsed evidence object, or null when missing, unreadable, malformed or of unknown status. Never throws. */
export function readEvidence(sprintDir, id) {
  try {
    const obj = JSON.parse(fs.readFileSync(evidencePath(sprintDir, id), 'utf8'));
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return null;
    if (obj.status !== 'pass' && obj.status !== 'fail' && obj.status !== 'pending') return null;
    return obj;
  } catch {
    return null;
  }
}

/**
 * Pure. Precedence: missing, pending, fail, tier, stale or unchecked, else ok.
 * `current` is evidenceCommit(...).current; false makes an otherwise passing record `stale` (BUG-158),
 * null (the commit could not be checked) makes it `unchecked`.
 */
export function proofStatus(evidence, tier, current = true) {
  const recorded_tier = evidence?.tier ?? null;
  let reason = null;
  if (!evidence) reason = 'missing';
  else if (evidence.status === 'pending') reason = 'pending';
  else if (evidence.status === 'fail') reason = 'fail';
  else if (evidence.tier !== tier) reason = 'tier';
  else if (!current) reason = current === null ? 'unchecked' : 'stale';
  return { ok: reason === null, reason, recorded_tier };
}

/** `git -C root …`, trimmed stdout. `failed` says why git gave no exit status (it could not start, or was killed). */
function git(root, args) {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX']) delete env[k];
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env, maxBuffer: 32 * 1024 * 1024 });
  const failed = r.error ? r.error.message : r.signal ? `killed by ${r.signal}` : null;
  return { status: failed === null ? r.status : null, failed, out: (r.stdout ?? '').trim() };
}

const gitFailure = (command, r) => `git ${command} ${r.failed ?? `exit ${r.status}`}`;

/** True when a `.git` entry exists at `root` or above. Without one, git has no answer to give and is not asked. */
function inRepository(root) {
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return true;
    if (dir === path.dirname(dir)) return false;
  }
}

/** itemHead, plus `error` when a git call failed or was killed, so that "not found" is not assumed. */
function findHead(root, id) {
  if (!inRepository(root)) return { head: null, error: null };
  const branch = git(root, ['rev-parse', '--verify', '-q', `refs/heads/story/${id}^{commit}`]);
  if (branch.status === 0 && branch.out) return { head: branch.out, error: null };
  if (branch.status !== 1) return { head: null, error: gitFailure('rev-parse', branch) };
  const log = git(root, ['log', '--merges', '--format=%P%x09%s', 'HEAD', '--']);
  if (log.status !== 0) {
    // A repository with no commit yet has no merge to find.
    const unborn = log.failed === null && git(root, ['rev-parse', '--verify', '-q', 'HEAD']).status === 1;
    return { head: null, error: unborn ? null : gitFailure('log', log) };
  }
  const subject = `merge(story/${id}):`;
  for (const l of log.out.split('\n')) {
    const tab = l.indexOf('\t');
    if (tab >= 0 && l.slice(tab + 1).startsWith(subject)) return { head: l.slice(0, tab).split(' ')[1] || null, error: null };
  }
  return { head: null, error: null };
}

/**
 * BUG-158: the item's head commit in `root`: the tip of `story/<ID>` while that branch exists, else
 * the second parent of the newest `merge(story/<ID>):` merge reachable from HEAD (the subject
 * merge_story.mjs writes). null when neither is found: no git, a squash or hand merge, or a layout
 * whose code lives in another repository.
 */
export function itemHead(root, id) {
  return findHead(root, id).head;
}

/**
 * BUG-158: was `evidence` recorded on code that contains the item's head? `current: false` when the
 * head is known, the evidence names a commit this repository has, and that commit does not contain
 * the head (a pass recorded before the item's last commits). Undecidable stays current: no evidence
 * sha, no repository, no head, or a sha this repository lacks (the nested layout records the code
 * repository's sha). `current: null` with `error` when a git call failed or was killed: nothing was
 * checked, so the pass is not proof. `head` defaults to itemHead(root, id).
 * @returns {{ current: boolean | null, sha: string | null, head: string | null, error?: string }}
 */
export function evidenceCommit(root, id, evidence, head) {
  const sha = typeof evidence?.sha === 'string' && /^[0-9a-f]{7,64}$/.test(evidence.sha) ? evidence.sha : null;
  if (sha === null) return { current: true, sha: null, head: null };
  const found = head === undefined ? findHead(root, id) : { head, error: null };
  if (found.error) return { current: null, sha, head: null, error: found.error };
  const h = found.head;
  if (!h) return { current: true, sha, head: null };
  if (!inRepository(root)) return { current: true, sha, head: h };
  const unchecked = (command, r) => ({ current: null, sha, head: h, error: gitFailure(command, r) });
  // Exit 1 is git's answer "no such commit here"; anything else is no answer.
  const has = git(root, ['rev-parse', '--verify', '-q', `${sha}^{commit}`]);
  if (has.status === 1) return { current: true, sha, head: h };
  if (has.status !== 0) return unchecked('rev-parse', has);
  const contains = git(root, ['merge-base', '--is-ancestor', h, sha]);
  if (contains.status !== 0 && contains.status !== 1) return unchecked('merge-base', contains);
  return { current: contains.status === 0, sha, head: h };
}

/** For a result that is not current: `<sha7> does not contain <head7>`, or what stopped the check. */
export function staleDetail(commit) {
  if (commit.error) return `commit ${String(commit.sha).slice(0, 7)} could not be checked: ${commit.error}`;
  return `${String(commit.sha).slice(0, 7)} does not contain ${String(commit.head).slice(0, 7)}`;
}

/**
 * The command a proof runs: the item's `## Proof` command, else gate-checks `proof.<tier>`, else (unit
 * only) `qa.test`. First non-blank value, trimmed; null when none. Shared by record_evidence.mjs and
 * prep_qa_context.mjs so the recorder and QA-Verify name the same command.
 */
export function resolveProofCommand(content, tier, gateChecks) {
  const blank = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
  const fromItem = typeof content === 'string' ? blank(parseProofCommand(content)) : null;
  if (fromItem) return fromItem;
  const gc = gateChecks && typeof gateChecks === 'object' ? gateChecks : {};
  if (tier && gc.proof && typeof gc.proof === 'object') {
    const v = blank(gc.proof[tier]);
    if (v) return v;
  }
  if (tier === 'unit' && gc.qa && typeof gc.qa === 'object') return blank(gc.qa.test);
  return null;
}

/**
 * Does a scoped default proof apply? True only when the proof would run `qa.test`: a `unit` item whose
 * `## Proof` names no command of its own, with gate-checks `proof.unit` blank, when `qa.test_scopes`
 * holds at least one scope (lib/test-scope.mjs). An item command, a configured `proof.unit` and every
 * other tier (a `container` proof must run in its container) keep resolveProofCommand's answer.
 */
export function scopedProofApplies(content, tier, scopes, gateChecks) {
  if (tier !== 'unit') return false;
  if (!Array.isArray(scopes) || scopes.length === 0) return false;
  const own = typeof content === 'string' ? parseProofCommand(content) : null;
  if (typeof own === 'string' && own.trim() !== '') return false;
  const qa = gateChecks && typeof gateChecks === 'object' && gateChecks.qa && typeof gateChecks.qa === 'object' ? gateChecks.qa : {};
  const qaTest = typeof qa.test === 'string' ? qa.test.trim() : '';
  return qaTest !== '' && resolveProofCommand(content, tier, gateChecks) === qaTest;
}

/**
 * The scopes a scoped proof runs: selectScopes over `git diff --name-only -z --no-renames <base>...HEAD`
 * in `cwd` (`untested`: parseTestScopes' `untested`). A null `base` or a git error selects every scope. Shared by
 * record_evidence.mjs and prep_qa_context.mjs so the recorder and QA-Verify pick the same scopes.
 */
export function selectProofScopes({ cwd, base, scopes, untested }) {
  if (!base) return selectScopes(null, scopes, { error: 'no sprint branch' });
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX']) delete env[k];
  const d = spawnSync('git', ['-C', cwd, 'diff', '--name-only', '-z', '--no-renames', `${base}...HEAD`], { encoding: 'utf8', env, maxBuffer: 32 * 1024 * 1024 });
  if (d.error || d.status !== 0) return selectScopes(null, scopes, { error: d.error?.message ?? `git diff exit ${d.status}` });
  return selectScopes(String(d.stdout).split('\0').filter((x) => x), scopes, { untested });
}

const JS_TEST_WORD = /\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
const PY_TEST_WORD = /(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$/;

/** Split a command line into words, honouring single and double quotes (quotes are dropped). */
function shellWords(segment) {
  const words = [];
  let cur = null;
  let quote = null;
  for (const ch of segment) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur = cur ?? '';
    } else if (/\s/.test(ch)) {
      if (cur !== null) words.push(cur);
      cur = null;
    } else {
      cur = (cur ?? '') + ch;
    }
  }
  if (cur !== null) words.push(cur);
  return words;
}

/**
 * The test files a proof command names that are not on disk (BUG-163). A word counts when it ends in
 * `.test.`/`.spec.` plus a JS/TS extension, or is a Python `test_*.py` / `*_test.py`. Words with a glob
 * character (`* ? [ {`), a `$` or a backtick are not judged. The command is split on `&&`, `||`, `;`, `|`;
 * a `cd <dir>` segment changes the directory later segments resolve against. Returns [{ file, dir }].
 */
export function missingTestFiles(cmd, runDir) {
  const out = [];
  if (typeof cmd !== 'string') return out;
  let dir = runDir;
  for (const segment of cmd.split(/&&|\|\||;|\|/)) {
    const words = shellWords(segment);
    if (words.length === 0) continue;
    if (words[0] === 'cd' && words.length >= 2) {
      dir = path.resolve(dir, words[1]);
      continue;
    }
    for (const w of words) {
      if (/[*?[{$`]/.test(w)) continue;
      if (!JS_TEST_WORD.test(w) && !PY_TEST_WORD.test(w)) continue;
      if (!fs.existsSync(path.resolve(dir, w))) out.push({ file: w, dir });
    }
  }
  return out;
}
