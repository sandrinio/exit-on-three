#!/usr/bin/env node
/**
 * merge_story.mjs — merge one story by script (STORY-066-08, EPIC-066).
 *
 * Usage: node merge_story.mjs <ID> --sprint <SPRINT-NN> [--worktree <path>]
 *
 * Replaces the fixed nine-step DevOps merge: pre-merge check, checkout of the sprint branch,
 * no-ff merge, prebuild, post-merge test, worktree removal, branch delete, state -> Done.
 * stdout is exactly one JSON line { id, step, exit, tail, conflict_files?, post_merge_test?, log?, failing?, failing_count? }.
 * Progress goes to stderr; child output is captured, never inherited.
 * On exit 5 from the prebuild or the post-merge test, the full output is written to
 * `.cleargate/sprint-runs/<SPRINT-ID>/merge-logs/<ID>-post-merge-test.log` (`log`), and the test ids
 * `extractFailing` finds (`failing`, at most 20; `failing_count`) head `tail` as one `failing:` line.
 *
 * A re-run after the merge landed finishes the job: when story/<ID> is not ahead of the sprint branch
 * and the sprint branch's first-parent line holds a `merge(story/<ID>):` merge commit whose second
 * parent is the story tip (or the branch is gone and such a commit exists), the merge is not repeated.
 * A post-merge test that is still due runs again first (below), then teardown and the state update.
 * A merge commit that `git revert` took out again is refused (exit 2, `precondition`), and an item in
 * `Escalated` or `Parking Lot` keeps its state, worktree and branch (exit 2, `state`).
 * An error after the merge names its step (`post-merge-test`, `teardown`, `state`) and the re-run.
 *
 * Before a merge lands with a prebuild or post-merge test to run, `<git common dir>/cleargate-merge/test-due/
 * <SPRINT-ID>.<ID>.json` records that the test is owed (BUG-176). It is removed only when the prebuild and
 * every suite passed or were excused, and counts only for merges that are on the sprint branch and not still
 * taken out by a revert (`stillOutBy`). A record that is there but cannot be read owes every such merge of
 * the item. `testsDue(root, sprintId)` lists the items still owed (`merge: null` for such a record) and
 * throws when the folder cannot be read or the sprint branch is gone. A fresh clone holds no records.
 *
 * A rerun refuses (exit 2, `post-merge-test`) files in no commit, outside `.cleargate/`, that are new or changed
 * since the test last ran: a pass could rest on them. Limits: a first or follow-up merge does not look at
 * them, a fix in an ignored file or under `.cleargate/` is not seen, and an item set to Done by hand stays
 * Done when its rerun fails. A commit that reaches the story branch during the pre-merge check is refused
 * (exit 2, `merge`).
 * Teardown carries ClearGate's runtime files (scan reports, QA packs, ledger lines) out of the worktree.
 * It removes the story branch only at the tip the run judged merged (`git update-ref -d` with that commit),
 * and nothing when the branch moved, is checked out elsewhere, or the worktree holds uncommitted work
 * (exit 2, `teardown`; the same command again goes on). Limits: ignored files, `.cleargate/reports/` and
 * modified `.cleargate/delivery/` items in the worktree still go with it.
 *
 * Each test suite runs on its own, before and after the merge. Before it, the scan's typecheck and pattern
 * checks run first; the scan's `test` check then waits for the suites and records what they said. A run
 * passes on exit 0, or when every failure it names is in baseline.json; known failures followed by an exit
 * code above 125 that baseline.json did not have are a crash. The result tail holds one
 * `test scope <name>: ...` line per suite, with at most 20 names; the log holds the rest. Before the merge a suite with a new failure runs once more, alone;
 * when that passes, the merge goes through with the notice
 * `pre-merge test failed once and passed on rerun: <first failing ids or its last line>` (BUG-167).
 * baseline.json is one list of names, so a new failure that shares its name with a known one is excused.
 *
 * A merge test that stops before running any test the way baseline.json records (judgeTestFailure
 * reason `baseline-unnamed`) is excused only when gate-checks.json `qa.test_waiver` holds a reason
 * (STORY-066-18); without one the merge is refused and the last tail line names the key.
 *
 * The pre-merge suites, their reruns, the prebuild and the post-merge suites each stop at gate-checks.json
 * `qa.timeout_minutes` (default 20); the suites of one stage share it, and one left without time reads
 * `not run`. When `qa.test` is set, the pre-merge scan (typecheck and pattern checks) has the same limit of
 * its own; other spawns keep a fixed limit. A suite or prebuild runs in its own process group, which is
 * ended at the limit and when the merge itself dies. A timeout adds
 * `<step> timed out after N minutes (qa.timeout_minutes)` to the tail and is never excused.
 *
 * gate-checks.json `qa.test_scopes`, when set, narrows the pre-merge test, its rerun and the
 * post-merge test to the suites the story's diff (`<sprint>...<story>`; after the merge, the merges still
 * owed) touches (lib/test-scope.mjs); a
 * path no scope matches selects every scope, and a change made only of `.cleargate/**` and `*.md` runs
 * no suite and reports `NOT TESTED`. Every result tail names the selection. Unset or empty: `qa.test`
 * and `merge.post_test` run unchanged, `qa.test` counting as one suite.
 * run_wave_suite.mjs runs the full `qa.test` once per wave.
 *
 * The tests QA sealed for the item are checked on the merged tree before anything moves (BUG-175,
 * seal_red.mjs `readSeals` and `judgeSeal`): each sealed path must keep its sealed mode and blob. Allowed
 * besides: a seal that already landed, when the merge leaves the sprint branch's version alone and that is not
 * the file as before the seal; and git's own combination with a change on the sprint branch (named). A file
 * kept as sealed over such a change is named too. Else exit 2, step `merge`, with a tail line
 * `sealed test changed:` or `seal record broken:` and what leads out: `seal_red.mjs --restore`, merging the
 * sprint branch, or QA's review and --recover. No seal on record, or lane `fast`, is a notice. What the check
 * says is also written to stderr, heads the tail of a failed prebuild or post-merge test (the verdict lines
 * stay last) and follows on a successful result.
 *
 * Before that, in every lane: a landed merge of this item that a commit on the sprint branch took out (`takenOut`)
 * is exit 2, because git never brings those commits in again. It is read from commits, never from what files hold now:
 * - Asked for every landing of which the story still holds a commit, also after an amend, a reset or a squash; and for
 *   an older one, when it was taken out after such a landing (the same change landed twice, as commits of two versions
 *   of the story). A story that holds no commit that landed is brought in whole by git and needs no answer.
 * - Taken out: the commit is exactly what `git revert` makes of the merge, under any message; or its message says
 *   `This reverts commit <sha>` at the start of a line (also indented), of the merge or a commit it brought, and it changes the same
 *   files. The same for a merge that carried the landing on, as when a closed sprint is merged. A `revert` command
 *   is printed only for a commit that is exactly git's revert of the landing itself: any other may hold other work.
 * - Back: a commit after it that is exactly git's revert of it, on the sprint branch or in the story, and is not
 *   undone again, by itself or with a merge that brought it; or in the story an empty commit whose subject is
 *   `This reverts commit <full sha> (by hand)`.
 *   Whoever writes that line is believed. A change brought back by hand without it is refused once.
 * Limits:
 *  1. Not seen: a revert that is not exact (a part, a solved conflict, several landings in one commit) under a
 *     message without git's sentence, and a part removed by hand, or by a merge solved that way.
 *  2. Not seen: a change of the item that also landed with another item, when it went out with that one.
 *  3. Not seen: a landing that this script did not make.
 *  4. Not seen: what the story itself takes out. Also by a rewrite: squashed or copied to an older commit after it
 *     took the revert in, or with a copy of the revert among its commits.
 *  5. The confirmation line is believed, whoever writes it.
 *  6. Git before 2.40 proves nothing: only the sentence counts, and only the confirmation clears.
 *  7. A commit that changes the same file and starts a line with git's sentence blocks once, revert or not.
 *  8. Between a repair by hand on the sprint branch and its confirmation, the list of tests due (`testsDue`) does
 *     not hold the merge; the item is not Done in that time.
 * In cases 1 to 4 an item can end Done without its implementation. `git reset` is no limit: the merge brings all back.
 *
 * Live run data is never written, moved or locked (BUG-171). The merge commit is built in a
 * temporary detached worktree under `<git common dir>/cleargate-merge/`, the sprint branch's version
 * of every run-data path is put back into it, and the checkout is then fast-forwarded to it; git
 * leaves a dirty file alone when both commits hold the same version. The story's copy stays on the
 * merge's second parent and is named. The commit hooks run in the temporary worktree; post-merge
 * runs in the checkout. One merge at a time (`cleargate-merge/lock`). A run killed during the
 * fast-forward leaves `advance.json` there, and the next run finishes or undoes it. The undo
 * touches only paths that differ from HEAD: a file is moved into `.cleargate-aside/` beside it,
 * checked there, dropped only if it is one side's version, and the HEAD version is written without
 * replacing anything. Anything else, and anything behind a symlinked folder, is named and left. This script never touches the shared git set-aside stack of other worktrees.
 *
 * `.cleargate/sprint-runs/.active` in the checkout being merged into is read, never written (BUG-172). When it
 * names a sprint other than `--sprint`, or cannot be read, the merge stops with exit 2 and a `conflict:` line;
 * a missing or empty marker does not. A merge or branch switch whose paths would replace the file is refused.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extractFailing, commandEnv, lastLine, testTimeout, minutesLabel } from './record_baseline.mjs';
import { sprintBranchFor } from './dispatch_serial.mjs';
import { readSeals, entryAt as sealEntryAt, sameEntry, restoreLines, brokenLines, checkoutOf, sprintSide, judgeSeal, twinsOf, heldBy, qaSteps } from './seal_red.mjs';
import { extractWorkItemIds } from './lib/work-item-id.mjs';
import { acquireLock } from './lib/state-file.mjs';
import { parseTestScopes, selectScopes, formatSelection, notTestedLine, scopeCommand, scopeSteps } from './lib/test-scope.mjs';
import { readItemProof, isProofTier, readEvidence, proofStatus, evidencePath, evidenceCommit, staleDetail } from './lib/proof.mjs';

export const MERGE_EXIT = Object.freeze({ MERGED: 0, PRECONDITION: 2, CHECK_FAILED: 3, CONFLICT: 4, POST_TEST_FAILED: 5 });

export const DERIVED_SPRINT_RUN_FILES = Object.freeze([
  'token-ledger.jsonl',
  'subagent-ledger.jsonl',
  'state.json',
  'events.jsonl',
  'metrics.json',
  'pre-gate.jsonl',
  '.session-totals.json',
]);

const MERGE_LOGS_RE = /^\.cleargate\/sprint-runs\/[^/]+\/(?:merge-logs|recovery)\//;

const USAGE = [
  'Usage: node merge_story.mjs <ID> --sprint <SPRINT-NN> [--worktree <path>]',
  'Exit codes:',
  '  0  merged (a re-run after the merge landed: the post-merge test if still due, then teardown and state)',
  '  2  usage or precondition; or the rerun, teardown or state failed after the merge landed (re-run to finish)',
  '  3  pre-merge check failed',
  '  4  merge conflict',
  '  5  post-merge test failed (fix or revert, then re-run: the test runs again)',
  '',
].join('\n');

const SPAWN_TIMEOUT_MS = 1_200_000;
const MAX_BUFFER = 64 * 1024 * 1024;
const TAIL_LINES = 40;
const FAILING_CAP = 20;

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/**
 * @param {string} relPath  repo-relative, forward slashes
 * @param {{ tracked: boolean }} opts
 * @returns {'derived' | 'authored' | 'ignore'}
 */
export function classifyDirtyPath(relPath, { tracked }) {
  const p = String(relPath).replace(/\\/g, '/');
  if (p.startsWith('.cleargate/wiki/') || p.startsWith('.cleargate/hook-log/')) return 'derived';
  if (p.startsWith('.cleargate/sprint-runs/') && DERIVED_SPRINT_RUN_FILES.includes(path.posix.basename(p))) return 'derived';
  if (MERGE_LOGS_RE.test(p)) return 'derived';
  if (tracked && p === '.cleargate/sprint-runs/.active') return 'derived'; // close commits it empty; init rewrites it (STORY-066-21)
  return tracked ? 'authored' : 'ignore';
}

/** A file a scan, a seal or the QA pack writes under .cleargate/sprint-runs/<seg>/ (STORY-066-21). plans/** is not one. */
function isSprintRunOutput(rel) {
  const m = /^\.cleargate\/sprint-runs\/[^/]+\/(.+)$/.exec(rel);
  if (!m) return false;
  const inner = m[1];
  if (inner.startsWith('reports/')) return true;
  if (inner.includes('/')) return false;
  return /^\.qa-context-.+\.md$/.test(inner) || DERIVED_SPRINT_RUN_FILES.includes(inner);
}

/** Append-only ledgers teardown appends to the sprint root; the other derived files are per-checkout state (STORY-066-21 A1). */
const CARRIED_LEDGERS = Object.freeze(['pre-gate.jsonl', 'token-ledger.jsonl', 'subagent-ledger.jsonl']);

/** The part of isSprintRunOutput that teardown carries: scan reports, QA packs, append-only ledgers. */
function isCarriedOutput(rel) {
  const m = /^\.cleargate\/sprint-runs\/[^/]+\/(.+)$/.exec(rel);
  if (!m) return false;
  const inner = m[1];
  return inner.startsWith('reports/') || /^\.qa-context-.+\.md$/.test(inner) || CARRIED_LEDGERS.includes(inner);
}

/**
 * @param {{ status: string, path: string }} entry  status is the two-character porcelain XY code
 * @returns {boolean}
 */
export function isWorktreeResidue({ status, path: p }) {
  const rel = String(p).replace(/\\/g, '/');
  if (rel.startsWith('.cleargate/reports/')) return true;
  if (rel.startsWith('.cleargate/sprint-runs/') && rel.includes('/.script-incidents/')) return true;
  if (isSprintRunOutput(rel)) return true;
  if (rel.startsWith('.cleargate/delivery/') && String(status).includes('M')) return true;
  return false;
}

/**
 * @param {string} text  a pre-gate scan report
 * @returns {{ fails: { check: string, line: string, tail: string[] }[] }}
 */
export function parseScanReport(text) {
  const fails = [];
  let cur = null;
  for (const line of String(text).split('\n')) {
    const m = /^\[FAIL\] ([^:]+):/.exec(line);
    if (m) {
      cur = { check: m[1].trim(), line, tail: [] };
      fails.push(cur);
    } else if (cur && line.startsWith('  | ')) {
      cur.tail.push(line.slice(4));
    } else {
      cur = null;
    }
  }
  return { fails };
}

/**
 * @param {string} output
 * @param {{ failing?: string[], exit_code?: number, tail?: string[] | string } | null} baseline
 * @param {{ extract?: (o: string) => string[], exitCode?: number }} [seam]
 */
export function judgeTestFailure(output, baseline, { extract = extractFailing, exitCode } = {}) {
  const ids = extract(output);
  if (!baseline || !Array.isArray(baseline.failing)) return { excused: false, ids, new_ids: ids.slice(), reason: 'no-baseline' };
  if (ids.length === 0) {
    const last = lastLine(output);
    const unnamedMatch = baseline.failing.length === 0
      && Number.isInteger(baseline.exit_code) && baseline.exit_code !== 0
      && exitCode === baseline.exit_code
      && last !== '' && last === lastLine(baseline.tail);
    if (unnamedMatch) return { excused: true, ids: [], new_ids: [], reason: 'baseline-unnamed' };
    return { excused: false, ids, new_ids: [], reason: 'unparsed' };
  }
  const newIds = ids.filter((i) => !baseline.failing.includes(i));
  if (newIds.length > 0) return { excused: false, ids, new_ids: newIds, reason: 'new-failures' };
  return { excused: true, ids: ids, new_ids: [], reason: 'excused' };
}

const DEBUG_EXTENSIONS = ['.js', '.ts', '.mjs', '.cjs'];

/**
 * Debug-pattern hits in files the item changed (vs the sprint branch). Never throws.
 * @returns {{ hits: string[], error: string | null }}
 */
function changedFileDebugHits({ worktree, base, story, patterns }) {
  const d = git(worktree, ['diff', '--name-only', '-z', '--diff-filter=d', `${base}...${story}`]);
  if (d.status !== 0) return { hits: [], error: lines(d.stderr)[0] ?? `git diff exit ${d.status}` };
  const paths = d.stdout.split('\0').filter((p) => p && DEBUG_EXTENSIONS.includes(path.extname(p)));
  if (paths.length === 0) return { hits: [], error: null };
  const hits = [];
  for (const pat of patterns) {
    const g = git(worktree, ['grep', '-n', '-I', '-G', '-e', pat, '--', ...paths]);
    if (g.status === 0) { for (const h of lines(g.stdout)) if (!hits.includes(h)) hits.push(h); }
    else if (g.status !== 1) return { hits: [], error: lines(g.stderr)[0] ?? `git grep exit ${g.status}` };
  }
  return { hits, error: null };
}

/**
 * The order of a tail, at most TAIL_LINES lines: `head`, the end of `output`, `notices`, `must`.
 * `head` and `must` are never cut here; notices shrink to `and N more notices`, output takes what is left.
 */
export function fitTail({ head = [], output = [], notices = [], must = [] }) {
  const room = Math.max(0, TAIL_LINES - head.length - must.length);
  const said = notices.length <= room ? notices : room === 0 ? [] : [...notices.slice(0, room - 1), `and ${notices.length - room + 1} more notices`];
  return [...head, ...output.slice(output.length - Math.min(output.length, room - said.length)), ...said, ...must];
}

/** What one run of one suite says: `ok` (passed, or every failure excused), `retry` (a new failure), and the reason. */
export function judgeRun(run, baseline, waiver) {
  if (run.skipped) return { ok: run.skipped === 'n/a', why: run.skipped };
  if (run.timedOut) return { why: 'timed-out' };
  if (run.overflow) return { why: 'output-limit' };
  if (run.status === 0) return { ok: true, why: 'pass' };
  const v = judgeTestFailure(run.text, baseline, { exitCode: run.status });
  if (v.reason === 'no-baseline') return { why: v.reason, names: v.ids };
  if (v.reason === 'excused' && run.status > 125 && run.status !== baseline.exit_code) return { why: 'crashed', names: v.ids, retry: true };
  if (v.reason === 'excused') return { ok: true, why: v.reason, names: v.ids };
  if (v.reason === 'baseline-unnamed') return { ok: waiver !== '', why: v.reason };
  return { retry: true, why: v.reason, names: v.new_ids };
}

export function buildResult({ id, step, exit, tail, conflict_files, post_merge_test, state, evidence, log, failing }) {
  const result = { id, step, exit, tail: (tail ?? []).slice(-TAIL_LINES) };
  if (state !== undefined) result.state = state;
  if (evidence !== undefined) result.evidence = evidence;
  if (conflict_files !== undefined) result.conflict_files = conflict_files;
  if (post_merge_test !== undefined) result.post_merge_test = post_merge_test;
  if (log !== undefined) result.log = log;
  if (failing !== undefined) {
    result.failing = failing.slice(0, FAILING_CAP);
    result.failing_count = failing.length;
    const head = failing.length === 0
      ? 'failing: none named'
      : `failing: ${failing.slice(0, FAILING_CAP).join(', ')}${failing.length > FAILING_CAP ? ` (+${failing.length - FAILING_CAP} more)` : ''}`;
    result.tail = [head, ...result.tail];
  }
  return result;
}

// ---------------------------------------------------------------------------
// Process helpers
// ---------------------------------------------------------------------------

function run(cmd, args, { cwd, env, input, timeoutMs = SPAWN_TIMEOUT_MS } = {}) {
  const r = spawnSync(cmd, args, {
    cwd, env: env ?? process.env, input, encoding: 'utf8', maxBuffer: MAX_BUFFER, timeout: timeoutMs,
  });
  const stdout = r.stdout ?? '';
  const stderr = r.stderr ?? '';
  return { status: r.status === null ? 1 : r.status, killed: r.status === null, stdout, stderr, text: `${stdout}${stderr}`, error: r.error, timedOut: r.error?.code === 'ETIMEDOUT' };
}

const git = (cwd, args) => run('git', args, { cwd });
const lines = (text) => String(text).split('\n').filter((l, i, a) => !(i === a.length - 1 && l === ''));
const log = (msg) => process.stderr.write(`merge_story: ${msg}\n`);

const KILL_GRACE_MS = 2000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run a shell command with stdout and stderr merged, in its own process group. At the limit the whole
 * group is ended. Descriptor 3 ties the group to this process: when it closes without a line, the group ends itself.
 */
async function shell(cmd, cwd, timeoutMs, { env = commandEnv(), until } = {}) {
  const script = `exec 2>&1\n{ read -r _ <&3 || kill -KILL 0; } >/dev/null 2>&1 &\nexec 3<&-\n(\n${cmd}\n) 2>&1`;
  const child = spawn('bash', ['-c', script], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'ignore', 'pipe'] });
  const chunks = [];
  let size = 0;
  let cut = null; // 'time' or 'output'
  let status = 1;
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  child.stdio[3].on('error', () => {}); // the group is gone already
  child.stdout.on('data', (d) => {
    size += d.length;
    if (size <= MAX_BUFFER) chunks.push(d);
    else if (!cut) { cut = 'output'; stop(); }
  });
  const timer = setTimeout(() => { cut = cut ?? 'time'; stop(); }, Math.min(timeoutMs, 2 ** 31 - 1)); // longer delays fire at once
  until?.then(() => clearTimeout(timer));
  const ended = Promise.all([
    new Promise((resolve) => {
      // A shell ended by a signal reads as 128 + its number, so it is never taken for an ordinary failure.
      child.on('exit', (code, sig) => { status = code ?? 128 + (os.constants.signals[sig] ?? 0); resolve(); });
      child.on('error', (err) => { chunks.push(Buffer.from(`${err.message}\n`)); resolve(); });
    }),
    new Promise((resolve) => { child.stdout.on('close', resolve); }),
  ]);
  await Promise.race([ended, stopped]);
  clearTimeout(timer);
  if (cut) {
    const signal = (name) => { try { process.kill(-child.pid, name); return true; } catch { return false; } };
    signal('SIGTERM');
    for (const end = Date.now() + KILL_GRACE_MS; Date.now() < end && signal(0);) await sleep(50);
    signal('SIGKILL');
    child.stdout.destroy();
    if (status === 0) status = 1;
  }
  child.stdio[3].end('\n');
  return { status, text: Buffer.concat(chunks).toString('utf8'), timedOut: cut === 'time', overflow: cut === 'output' };
}

function parsePorcelainZ(out) {
  const parts = out.split('\0');
  const entries = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    const status = p.slice(0, 2);
    entries.push({ status, path: p.slice(3) });
    if (status[0] === 'R' || status[0] === 'C' || status[1] === 'R' || status[1] === 'C') i++;
  }
  return entries;
}

/** Every changed and untracked path in `cwd`, as parsePorcelainZ entries. */
function statusEntries(cwd) {
  const r = git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (r.status !== 0) throw new Error(`git status in ${cwd}: ${r.stderr.trim() || 'the call was killed'}`); // "clean" would lose or hide work
  return parsePorcelainZ(r.stdout);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/**
 * The newest merge commit on the first-parent line of `sprintBranch` whose subject starts with
 * `merge(story/<id>):` (the subject this script writes) and, when `tip` is given, whose second
 * parent is `tip`. Returns its SHA, or null.
 */
function findStoryMerge(root, sprintBranch, id, tip) {
  return storyMerges(root, sprintBranch, id).find((m) => tip == null || m.second === tip)?.sha ?? null;
}

/** Every such merge as `{ sha, second }`, newest first. `line: []` also finds those of a sprint merged in earlier. */
function storyMerges(root, sprintBranch, id, line = ['--first-parent']) {
  const log = mustGit(root, ['log', '--topo-order', ...line, '--merges', '--format=%H %P%x09%s', sprintBranch, '--']);
  const subject = `merge(story/${id}):`;
  const found = [];
  for (const l of lines(log)) {
    const tab = l.indexOf('\t');
    if (tab < 0 || !l.slice(tab + 1).startsWith(subject)) continue;
    const [sha, , second] = l.slice(0, tab).split(' ');
    found.push({ sha, second });
  }
  return found;
}

/**
 * How the commit `c` relates to `commit`: `exact` when it is what `git revert` makes of `commit` on the first parent of
 * `c`, `partly` when it changes a path that `commit`, or git's revert of it there, changes; else null. Never by message.
 */
function reversal(root, c, commit, paths, made) {
  if (c.files.length === 0) return null;
  const r = made ?? git(root, ['merge-tree', '--write-tree', '--no-messages', `--merge-base=${commit}`, `${c.sha}^1`, `${commit}^1`]);
  if (r.status === 129) return 'partly'; // git before 2.40 has no --merge-base: nothing is proven
  if (r.killed || (r.status !== 0 && r.status !== 1)) throw new Error(`git merge-tree ${c.sha}: ${r.stderr.trim()}`);
  const tree = lines(r.stdout)[0];
  if (r.status === 0 && tree === c.tree) return 'exact';
  const reach = new Set([...paths, ...changedPaths(root, `${c.sha}^1`, tree)]);
  return c.files.some(([, rel]) => reach.has(rel)) ? 'partly' : null;
}

/**
 * The commits after `commit` that lead to `tip`, newest first: `{ sha, first, merge, main, tree, text, files }`.
 * `first`: the first parent. `main`: on the first-parent line. `files`: `[status, path]` against the first parent.
 */
function commitsAfter(root, commit, tip) {
  const range = ['--topo-order', '--ancestry-path', `${commit}..${tip}`, '--'];
  const main = new Set(lines(mustGit(root, ['rev-list', '--first-parent', tip, `^${commit}`])));
  const read = (args) => {
    const r = git(root, ['log', '-z', ...args, ...range]);
    if (r.status !== 0) throw new Error(`git log ${commit}..${tip}: ${r.stderr.trim()}`);
    return r.stdout.split('\0');
  };
  const files = new Map();
  let of = null;
  const names = read(['--format=%H', '--name-status', '--no-renames', '--diff-merges=first-parent']).map((t) => t.replace(/^\n/, ''));
  for (let i = 0; i < names.length; i++) {
    if (/^[0-9a-f]{40,64}$/.test(names[i])) files.set(names[i], of = []);
    else if (names[i]) of.push([names[i], names[++i]]);
  }
  const fields = read(['--format=%H%x00%P%x00%T%x00%B']);
  const out = [];
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [sha, parents, tree, text] = fields.slice(i, i + 4);
    out.push({ sha, parents: parents.split(' '), merge: parents.includes(' '), main: main.has(sha), tree, text, files: files.get(sha) });
  }
  return out;
}

/** git's own sentence at the start of a line, also indented as `git merge --squash` writes it. It only makes a doubtful commit block; alone it proves nothing. */
const saysItReverts = (text, shas) => [...text.matchAll(/^[ \t]*This reverts commit ([0-9a-f]{7,64})\b/gm)].some(([, named]) => shas.some((sha) => sha.startsWith(named)));

/** git's revert of `commit` on the first parent of each of `list`, in one process; null when git cannot do that: ask one by one. */
function revertAll(root, list, commit) {
  if (list.length === 0) return [];
  const r = run('git', ['merge-tree', '--write-tree', '--stdin', '--name-only', '--no-messages'],
    { cwd: root, input: list.map((c) => `${commit} -- ${c.sha}^1 ${commit}^1\n`).join('') });
  if (r.status !== 0) return null;
  const out = [];
  const parts = r.stdout.split('\0'); // per merge: 1 or 0, the tree, the files in conflict, an empty field
  for (let i = 0; i + 1 < parts.length; i = parts.indexOf('', i) + 1) out.push({ status: parts[i] === '1' ? 0 : 1, stdout: parts[i + 1] });
  return out.length === list.length ? out : null;
}

/**
 * The commits up to `tip` that took `commit` out, newest first, as `{ sha, merge, clean }`. `clean`: exactly what
 * `git revert` does, under any message. Else its message names one of `brought`, and it touches the same files.
 */
function undoersOf(root, commit, tip, { skip = new Set(), brought = [commit] } = {}) {
  const paths = new Set(changedPaths(root, `${commit}^1`, commit));
  const after = commitsAfter(root, commit, tip);
  const hits = (c) => c.files.some(([, rel]) => paths.has(rel));
  // A revert changes no more files than the commit did, and the same ones unless one of them was renamed since.
  const renamed = after.some((c) => c.files.some(([status, rel]) => status === 'D' && paths.has(rel)));
  const asked = after.map((c) => ({ c, says: saysItReverts(c.text, brought) })).filter(({ c, says }) => c.files.length > 0
    && !skip.has(c.sha) && !(c.merge && !c.main) // a merge into a story only passes on what others did
    && (says || (c.files.length <= paths.size && (renamed || hits(c)))));
  const made = revertAll(root, asked.map(({ c }) => c), commit);
  const found = [];
  asked.forEach(({ c, says }, i) => {
    if (made && !says && !(made[i].status === 0 && made[i].stdout === c.tree)) return;
    const how = reversal(root, c, commit, paths, made?.[i]);
    if (how === 'exact' || (how && says)) found.push({ sha: c.sha, merge: c.merge, clean: how === 'exact' });
  });
  // A merge that brought such a commit is the same step.
  return found.filter((m) => !m.merge || !found.some((c) => c !== m && lines(mustGit(root, ['rev-list', `${m.sha}^1..${m.sha}`])).includes(c.sha)));
}

/** Is commit `a` part of `b`? */
function isIn(root, a, b) {
  const r = git(root, ['merge-base', '--is-ancestor', a, b]);
  if (r.killed || (r.status !== 0 && r.status !== 1)) throw new Error(`git merge-base --is-ancestor ${a} ${b}: ${r.text.trim()}`);
  return r.status === 0;
}

/** The merges by which `commit` came to `tip`, the last one first: on its first-parent line, then on the line merged there. */
function carriersOf(root, commit, tip) {
  const after = new Map(commitsAfter(root, commit, tip).map((c) => [c.sha, c]));
  const holds = (sha) => sha === commit || after.has(sha);
  const out = [];
  for (let c = after.get(mustGit(root, ['rev-parse', `${tip}^{commit}`])); c;) {
    const next = holds(c.parents[0]) ? c.parents[0] : c.parents.find(holds);
    if (next !== c.parents[0]) out.push(c.sha);
    c = after.get(next);
  }
  return out;
}

/**
 * Is what `by` took out back in `result`? `{ back, doubtful, again }`: `doubtful` is a commit that says so, unproven;
 * `again` lists what took the bringing back out in its turn, itself or with a merge that brought it.
 */
function broughtBack(root, by, result) {
  const confirmed = commitsAfter(root, by, result).filter((c) => !c.main && !c.merge && c.files.length === 0
    && c.text.split('\n')[0] === `This reverts commit ${by} (by hand)`);
  const undoers = undoersOf(root, by, result);
  const again = [];
  for (const { sha } of [...confirmed, ...undoers.filter((u) => u.clean)]) {
    const out = [sha, ...carriersOf(root, sha, result)].flatMap((via) => undoersOf(root, via, result))
      .map((v) => ({ sha: v.sha, ...broughtBack(root, v.sha, result) })).filter((v) => !v.back);
    if (out.length === 0) return { back: true, doubtful: null, again: [] };
    again.push(...out.flatMap((v) => [v.sha, ...v.again]));
  }
  return { back: false, doubtful: undoers.find((u) => !u.clean)?.sha ?? null, again };
}

/**
 * The newest commit on the sprint branch `from` that took `merge` out and is not taken back in `result`, or null.
 * `since`: only a commit that one of these landings does not hold yet; `merge` itself holds none.
 */
function outBy(root, merge, result, from, since = [merge]) {
  const subject = mustGit(root, ['log', '-1', '--format=%s', merge]);
  // What the item itself brought is its own work, not something done to it.
  const own = new Set(storyMerges(root, from, subject.slice('merge(story/'.length, subject.indexOf('):')), [])
    .flatMap((m) => [m.sha, ...lines(mustGit(root, ['rev-list', `${m.sha}^1..${m.sha}`]))]));
  const brought = (m) => lines(mustGit(root, ['rev-list', `${m}^1..${m}`]));
  // The landing, and a later merge that carried it on, as when a closed sprint is merged and the next one starts there.
  const carriers = carriersOf(root, mustGit(root, ['rev-parse', `${merge}^2`]), from).filter((sha) => sha !== merge);
  // The landing first: a commit that is exactly git's revert of it holds no other work, whatever carried it on.
  for (const via of [merge, ...carriers]) {
    for (const u of undoersOf(root, via, from, { skip: own, brought: via === merge ? brought(merge) : [via] })) {
      const { back, doubtful, again } = broughtBack(root, u.sha, result);
      if ([u.sha, ...again].every((by) => since.every((n) => isIn(root, by, n)))) continue;
      // The revert of a carrier holds other items' work: it is never printed.
      if (!back) return { by: u.sha, plain: u.clean && !doubtful && via === merge, viaMerge: u.merge, doubtful, again, via };
    }
  }
  return null;
}

/** The commit that took `merge` out of `result` and is not taken back there, or null. */
export function stillOutBy(root, merge, result) {
  return outBy(root, merge, result, result)?.by ?? null;
}

/**
 * Did a commit on the sprint branch take a landed merge of `id` out, and has nobody brought it back? Read from
 * commits, never from what the files hold now. `from`: the sprint branch; `storyTip`: what the story holds; `result`:
 * the merge commit just built, or the sprint branch when nothing is merged. Null, or `{ merge, by, all }`: the newest
 * such commit, and all of them for `takenOutLines`, newest first, one entry per commit.
 */
export function takenOut({ root, id, from, storyTip, result }) {
  // git brings nothing in again of which the story holds a commit that landed, and a rewritten story often keeps some.
  const landings = storyMerges(root, from, id, []);
  const held = landings.filter((m) => {
    const range = `${m.sha}^1..${m.second}`;
    return lines(mustGit(root, ['rev-list', range, `^${storyTip}`])).length < lines(mustGit(root, ['rev-list', range])).length;
  }).map((m) => m.sha);
  const found = landings
    // A landing after it can hold the same change in a rewritten commit: what is taken out after that one counts too.
    .map((m) => ({ m, since: held.includes(m.sha) ? [m.sha] : held.filter((n) => isIn(root, m.sha, n)) }))
    .filter(({ since }) => since.length > 0)
    .map(({ m, since }) => ({ merge: m.sha, ...outBy(root, m.sha, result, from, since) }))
    .filter(({ by }, i, list) => by && list.findIndex((o) => o.by === by) === i);
  // What another one of them took out for the second time comes back with that one.
  const out = found.filter((o) => !found.some((p) => p.plain && o.again.includes(p.by)));
  if (out.length === 0) return null;
  // Newest first: that is the order in which git can take them back one after the other.
  const order = lines(mustGit(root, ['rev-list', '--topo-order', from]));
  const all = out.sort((a, b) => order.indexOf(a.by) - order.indexOf(b.by));
  return { merge: all[0].merge, by: all[0].by, all };
}

/** Shared by a new merge and a resumed one: CR-155 reads the first line. */
export function takenOutLines({ all, id, sprintBranch, worktree }) {
  const at = `git -C ${shellQuote(worktree)}`;
  const [plain, other] = [all.filter((o) => o.plain), all.filter((o) => !o.plain)];
  const confirm = (list) => list.map(({ by }) => `\`${at} commit --allow-empty -m 'This reverts commit ${by} (by hand)'\``).join(', ');
  const what = all.map(({ merge, by }, i) => `merge commit ${merge} ${i ? '' : `was taken out of ${sprintBranch} `}by ${by}`);
  return [
    `${what.join(', ')}, so ${id} is not merged; to bring it back:`,
    `  ${at} merge --no-edit ${shellQuote(sprintBranch)}`,
    ...(plain.length ? [
      `  ${at} revert --no-edit ${plain.some((o) => o.viaMerge) ? '-m 1 ' : ''}${plain.map((o) => o.by).join(' ')}`,
      `or, only when one of them needed a conflict solved, was brought back by hand, or the owner agreed to leave a part of it out, for that one: ${confirm(plain)}`,
    ] : []),
    ...other.flatMap((o) => [
      `  ${at} diff ${o.by}^1 ${o.by}`,
      o.doubtful
        ? `${o.doubtful} says it reverts ${o.by}, but it is not exactly what git makes of that, so it does not count by itself`
        : `${o.by} ${o.via === o.merge ? 'names' : `reverts ${o.via}, which carried`} ${o.merge} or a commit of it, but is not exactly git's revert of ${o.merge}: it can hold other work, so no command is printed that undoes it`,
      `compare with the diff and bring back by hand what is missing; when nothing is, or the owner agreed to leave a part out: ${confirm([o])}`,
    ]),
    'then retry',
  ];
}

// ---------------------------------------------------------------------------
// The merge commit is built away from the checkout (BUG-171)
// ---------------------------------------------------------------------------

const isWiki = (rel) => rel.startsWith('.cleargate/wiki/');
const MARKER_REL = '.cleargate/sprint-runs/.active';

/** A path other than the marker's own that would take its place: another letter case, under it, or a file at a parent. */
function replacesMarker(rel) {
  const [p, marker] = [rel.toLowerCase(), MARKER_REL.toLowerCase()];
  return rel !== MARKER_REL && (p === marker || p.startsWith(`${marker}/`) || marker.startsWith(`${p}/`));
}

/** The refusal line when the checkout's marker names another sprint or cannot be read; else null (BUG-172). */
function markerConflict(root, sprintId) {
  const file = path.join(root, MARKER_REL);
  let named;
  try {
    named = fs.readFileSync(file, 'utf8').trim();
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    return `conflict: ${shellQuote(file)} cannot be read (${err.code}), so it cannot show that ${sprintId} is the sprint in progress here; ` +
      'make it a readable file holding the sprint id, or delete it, then retry';
  }
  if (!named || named === sprintId) return null;
  return `conflict: ${shellQuote(file)} names ${JSON.stringify(named)}, but this merge is for ${sprintId}; the marker was left as it is. ` +
    `If ${sprintId} is the sprint in progress here, write ${sprintId} to that file, then retry; otherwise leave this item until it is`;
}

/** Run data: what a merge never changes in the checkout. Judged on the paths a commit changes, so ignored files count. */
const isRunData = (rel) => !isWiki(rel) && classifyDirtyPath(rel, { tracked: true }) === 'derived';

function mustGit(cwd, args) {
  const r = git(cwd, args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.killed ? 'the call was killed' : r.text.trim()}`);
  return r.stdout.trim();
}

/** A look-up where exit 1 means "there is none". A killed or failed call says neither, so it throws. */
function lookUp(cwd, args) {
  const r = git(cwd, args);
  if (r.killed || r.status > 1) throw new Error(`git ${args.join(' ')}: ${r.killed ? 'the call was killed' : r.stderr.trim()}`);
  return r;
}

/** The object `rev` names, or null. */
const revParse = (cwd, rev) => lookUp(cwd, ['rev-parse', '--verify', '-q', rev]).stdout.trim() || null;

function changedPaths(cwd, from, to) {
  const d = git(cwd, ['diff', '--name-only', '-z', '--no-renames', from, to]);
  if (d.status !== 0) throw new Error(`git diff ${from} ${to}: ${d.stderr.trim()}`);
  return d.stdout.split('\0').filter(Boolean);
}

const gitPath = (root, name) => path.resolve(root, mustGit(root, ['rev-parse', '--git-path', name]));
const commonDirOf = (root) => fs.realpathSync(path.resolve(root, mustGit(root, ['rev-parse', '--git-common-dir'])));
const mergeDirOf = (root) => path.join(commonDirOf(root), 'cleargate-merge');

/** The object id of the file (or link, or submodule) at `rel` in `rev`; null when there is none. A folder is none. */
function blobAt(cwd, rev, rel) {
  const entry = /^\d+ (?:blob|commit) ([0-9a-f]+)\t/.exec(mustGit(cwd, ['--literal-pathspecs', 'ls-tree', rev, '--', rel]));
  return entry ? entry[1] : null;
}

/** What a merge did not take over from the story, one line per file. */
const keptLines = ({ kept, dropped, storyTip }) => [
  ...kept.map((rel) => `kept the live ${rel}; the story's copy is at ${storyTip}:${rel}`),
  ...dropped.map((rel) => `kept ${rel} tracked; the story's deletion of it was not applied`),
];

/** A path as one shell word. */
const shellQuote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/** Remove the temporary tree and its registration. No other worktree is touched. */
function dropTree(root, dir) {
  const tree = path.join(dir, 'tree');
  const remove = () => git(root, ['worktree', 'remove', '--force', '--force', tree]);
  remove();
  fs.rmSync(tree, { recursive: true, force: true });
  remove(); // a registration still locked by a killed `worktree add`
  const registry = path.join(path.dirname(dir), 'worktrees');
  for (const name of fs.existsSync(registry) ? fs.readdirSync(registry) : []) {
    const entry = path.join(registry, name);
    let link;
    try { link = fs.readFileSync(path.join(entry, 'gitdir'), 'utf8').trim(); } catch { continue; }
    if (path.resolve(entry, link) === path.join(tree, '.git')) fs.rmSync(entry, { recursive: true, force: true });
  }
}

/** The commit hooks of the checkout, by absolute path, so that an untracked hooks folder still runs. */
function writeHooks(root, dir) {
  const real = gitPath(root, 'hooks');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const tools = shellQuote(path.join(root, 'node_modules', '.bin')); // the temporary tree has no installed tools
  for (const name of ['pre-merge-commit', 'prepare-commit-msg', 'commit-msg']) {
    const hook = path.join(real, name);
    try { fs.accessSync(hook, fs.constants.X_OK); } catch { continue; }
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\nPATH=${tools}:"$PATH"\nexport PATH\nexec ${shellQuote(hook)} "$@"\n`, { mode: 0o755 });
  }
}

/**
 * The first folder of `rel` that is not a real folder, or null. Nothing beyond it may be read,
 * written or removed. A file that `replaced` lists is no obstacle: it is checked as a path itself.
 */
function blockedParent(root, rel, replaced) {
  const parts = rel.split('/');
  for (let n = 1; n < parts.length; n++) {
    const name = parts.slice(0, n).join('/');
    let stat;
    try {
      stat = fs.lstatSync(path.join(root, name));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
    if (!stat.isDirectory()) return stat.isFile() && replaced.has(name) ? null : name;
  }
  return null;
}

/** The files and links under the folder `rel`, without following a link; empty when it is no folder. */
function filesUnder(root, rel) {
  let entries;
  try {
    if (!fs.lstatSync(path.join(root, rel)).isDirectory()) return [];
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return [];
    throw err;
  }
  return entries.flatMap((e) => (e.isDirectory() ? filesUnder(root, `${rel}/${e.name}`) : [`${rel}/${e.name}`]));
}

/** Return `rels` to HEAD in the index and the checkout; a path HEAD holds no file at is removed. */
function returnToHead(root, rels) {
  const held = rels.filter((rel) => blobAt(root, 'HEAD', rel));
  const added = rels.filter((rel) => !held.includes(rel));
  // update-index takes exact paths: a folder that now stands at one of them keeps its entries.
  if (added.length) mustGit(root, ['update-index', '--force-remove', '--', ...added]);
  for (const rel of added) {
    const abs = path.join(root, rel);
    try {
      fs.unlinkSync(abs);
      for (let d = path.dirname(abs); d !== root; d = path.dirname(d)) fs.rmdirSync(d);
    } catch {
      // not there, or a folder that still holds something
    }
  }
  if (held.length) mustGit(root, ['--literal-pathspecs', 'checkout', '-q', '--ignore-skip-worktree-bits', 'HEAD', '--', ...held]);
}

/** The object id git would give the file in the checkout; null when there is no file. */
function checkoutBlob(root, rel) {
  let stat;
  try { stat = fs.lstatSync(path.join(root, rel)); } catch { return null; }
  if (stat.isDirectory()) return null;
  if (!stat.isSymbolicLink()) return mustGit(root, ['hash-object', '--', rel]);
  const r = spawnSync('git', ['hash-object', '--stdin'], { cwd: root, encoding: 'utf8', input: fs.readlinkSync(path.join(root, rel)) });
  return r.stdout.trim();
}

/** The entry git holds for `rel` at `rev`: `{ mode, sha }`, or null where it holds no file. */
function entryAt(cwd, rev, rel) {
  const [mode, type, sha] = mustGit(cwd, ['--literal-pathspecs', 'ls-tree', rev, '--', rel]).split(/\s/);
  return sha && type !== 'tree' ? { mode, sha } : null;
}

const lstatOf = (abs) => {
  try {
    return fs.lstatSync(abs);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR' || err.code === 'ENAMETOOLONG') return null;
    throw err;
  }
};

// A file under check is moved into this folder, beside its own place: the same filesystem, and the
// folder's own .gitignore keeps it out of status and out of commits. No stored name equals that
// marker's: each gets `.aside` appended.
const ASIDE = '.cleargate-aside';
const asideOf = (abs) => path.join(path.dirname(abs), ASIDE, `${path.basename(abs)}.aside`);

/** Remove the aside folder beside `abs` once it holds nothing of anyone's. */
function tidyAside(abs) {
  const folder = path.dirname(asideOf(abs));
  if (!lstatOf(folder)?.isDirectory()) return;
  const held = fs.readdirSync(folder);
  if (held.some((name) => name !== '.gitignore')) return;
  if (held.length) fs.unlinkSync(path.join(folder, '.gitignore'));
  fs.rmdirSync(folder);
}

/** Return the file at `aside` to `abs` without replacing anything. False when the place is taken. */
function putBack(aside, abs) {
  const stat = lstatOf(aside);
  try {
    if (stat.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(aside), abs);
    else if (stat.isDirectory()) {
      if (lstatOf(abs)) return false;
      fs.renameSync(aside, abs);
      return true;
    } else {
      try {
        fs.linkSync(aside, abs);
      } catch (err) {
        if (err.code === 'EEXIST') throw err;
        fs.copyFileSync(aside, abs, fs.constants.COPYFILE_EXCL); // no hard links here
      }
    }
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
  fs.unlinkSync(aside);
  return true;
}

const asideLine = (rel, abs) =>
  `  ${rel}: a copy set aside by an interrupted recovery is at ${shellQuote(asideOf(abs))}, and ${shellQuote(abs)} is taken; ` +
  `keep what you need from both, then move ${shellQuote(asideOf(abs))} away`;

const linkLine = (root, parent, rel) =>
  `  ${parent}: a link or a file where a folder was, on the way to ${rel}; move ${shellQuote(path.join(root, parent))} away`;

/** Bring back what a killed recovery left aside. Returns `{ notices, taken }`. */
function rescueAsides(root, paths) {
  const notices = [];
  const taken = [];
  for (const rel of paths) {
    if (blockedParent(root, rel, new Set())) continue; // never through a link; the undo names it
    const abs = path.join(root, rel);
    const aside = asideOf(abs);
    if (!lstatOf(path.dirname(aside))?.isDirectory()) continue;
    const held = lstatOf(aside);
    if (held) {
      const there = lstatOf(abs);
      if (!there && putBack(aside, abs)) notices.push(`put back ${abs}, which an interrupted recovery had set aside`);
      else if (there && there.ino === held.ino && there.dev === held.dev) fs.unlinkSync(aside); // one file under both names
      else taken.push(asideLine(rel, abs));
    }
    tidyAside(abs);
  }
  return { notices, taken };
}

/** Why `rel` is left alone, and the commands that lead out, each naming the checkout. */
function leftLine(root, { rel, now, staged, inHead, known, untouched, skipped }) {
  const literal = /[*?[\\]|^:/.test(rel) ? '--literal-pathspecs ' : '';
  const git = (args) => `\`git -C ${shellQuote(root)} ${literal}${args} -- ${shellQuote(rel)}\``;
  if (inHead) {
    const sparse = skipped ? '--ignore-skip-worktree-bits ' : '';
    // `git checkout --` takes the index's version: only when that is one of ours and HEAD has not moved on.
    const source = untouched && known.includes(staged) ? '' : 'HEAD';
    return `  ${rel}: keep what you need, then ${git(`checkout ${sparse}${source}`.trim())}`;
  }
  const steps = [];
  if (staged && !known.includes(staged)) steps.push(git('reset -q'));
  if (now !== null && !(untouched && known.includes(now))) steps.push(`move ${shellQuote(path.join(root, rel))} away`);
  return `  ${rel}: keep what you need, then ${steps.join(' and ')}`;
}

/** A recovery step that must stop; its message is the line for the person. */
class Left extends Error {}

/**
 * Return one path to HEAD. The file there is moved aside and dropped only if it is one of
 * `accepted`; the HEAD version is written without replacing any file. `done` is called per change.
 */
function returnPath(root, state, done) {
  const { rel, entry, accepted, skipped } = state;
  const abs = path.join(root, rel);
  const guardParent = () => {
    const parent = blockedParent(root, rel, new Set());
    if (parent) throw new Left(linkLine(root, parent, rel));
  };
  guardParent();
  const stat = lstatOf(abs);
  if (stat && !stat.isDirectory()) {
    const aside = asideOf(abs);
    const folder = path.dirname(aside);
    const found = lstatOf(folder);
    if (found && !found.isDirectory()) throw new Left(`  ${rel}: move ${shellQuote(folder)} away`);
    if (lstatOf(aside)) throw new Left(asideLine(rel, abs));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, '.gitignore'), '*\n');
    guardParent();
    try {
      fs.renameSync(abs, aside);
    } catch (err) {
      if (err.code !== 'ENAMETOOLONG') throw err;
      tidyAside(abs);
      throw new Left(`  ${rel}: its name is too long to set aside; keep what you need, then move ${shellQuote(abs)} away`);
    }
    let dropped = false;
    try {
      const held = fs.lstatSync(aside);
      const now = held.isSymbolicLink()
        ? spawnSync('git', ['hash-object', '--stdin'], { cwd: root, encoding: 'utf8', input: fs.readlinkSync(aside) }).stdout.trim()
        : held.isDirectory() ? null : mustGit(root, ['hash-object', `--path=${rel}`, '--', aside]);
      if (accepted.includes(now)) {
        fs.unlinkSync(aside);
        dropped = true;
        done();
      } else {
        state.now = now;
      }
    } finally {
      if (!dropped) {
        guardParent(); // a folder swapped for a link meanwhile: the copy stays where the folder went
        if (!putBack(aside, abs)) throw new Left(asideLine(rel, abs));
      }
      tidyAside(abs);
    }
    if (!dropped) {
      if (isWiki(rel)) return; // a wiki page is rebuilt, and the retried merge replaces it
      throw new Left(leftLine(root, state));
    }
  }
  guardParent();
  if (!entry) {
    mustGit(root, ['update-index', '--force-remove', '--', rel]);
    done();
    try {
      for (let d = path.dirname(abs); d !== root; d = path.dirname(d)) fs.rmdirSync(d);
    } catch {
      // not there, or a folder that still holds something
    }
    return;
  }
  mustGit(root, ['update-index', '--add', '--cacheinfo', `${entry.mode},${entry.sha},${rel}`]);
  done();
  if (skipped) mustGit(root, ['update-index', '--skip-worktree', '--', rel]); // outside the sparse checkout
  if (skipped && !stat) return;
  if (entry.mode === '160000') {
    if (!lstatOf(abs)) fs.mkdirSync(abs, { recursive: true });
    return;
  }
  if (lstatOf(abs)?.isDirectory() && fs.readdirSync(abs).length === 0) fs.rmdirSync(abs);
  guardParent();
  if (skipped) mustGit(root, ['update-index', '--no-skip-worktree', '--', rel]);
  const written = git(root, ['checkout-index', '-u', '--', rel]); // no -f: an existing file is never replaced
  if (skipped) mustGit(root, ['update-index', '--skip-worktree', '--', rel]);
  if (written.status !== 0) {
    if (!lstatOf(abs)) throw new Error(`git checkout-index ${rel}: ${written.text.trim()}`);
    state.now = checkoutBlob(root, rel);
    throw new Left(leftLine(root, state));
  }
}

/**
 * Take back what a fast-forward from `from` to `to` wrote before it stopped. Only a path that differs
 * from HEAD is touched, and only a file that is exactly one of the two versions, or is missing, is
 * restored; anything else is someone's work. Returns `{ refusal }` or `{ notices }`. index.lock is
 * never ours to remove.
 */
function undoAdvance(root, { from, to }) {
  const paths = changedPaths(root, from, to);
  const incoming = new Set(paths);
  const rescued = rescueAsides(root, paths); // first: it needs no index, and what was set aside must be seen
  const indexLock = gitPath(root, 'index.lock');
  if (fs.existsSync(indexLock)) {
    return { refusal: [...rescued.notices, `an interrupted merge cannot be undone while ${indexLock} exists; delete that file once no git process is running, then retry`] };
  }
  let changed = rescued.notices.length > 0;
  const refuse = (found) => ({
    refusal: [
      ...rescued.notices,
      changed
        ? 'an interrupted merge is only partly undone; what was already restored stays restored. Do this, then retry:'
        : 'an interrupted merge cannot be undone, and nothing was changed. Do this, then retry:',
      ...found,
    ],
  });
  if (rescued.taken.length) return refuse(rescued.taken);
  const names = (args) => mustGit(root, ['diff', '--name-only', '--no-renames', '-z', ...args]).split('\0').filter(Boolean);
  const differing = new Set([...names(['HEAD']), ...names(['--cached', 'HEAD'])]);
  const sparse = new Set(mustGit(root, ['ls-files', '-v', '-z']).split('\0').filter((l) => l.startsWith('S ')).map((l) => l.slice(2)));
  const work = [];
  const found = new Set();
  for (const rel of paths) {
    const parent = blockedParent(root, rel, incoming);
    if (parent) {
      found.add(linkLine(root, parent, rel));
      continue;
    }
    const now = checkoutBlob(root, rel);
    const staged = revParse(root, `:0:${rel}`);
    const entry = entryAt(root, 'HEAD', rel);
    const inHead = entry?.sha ?? null;
    const [before, after] = [from, to].map((rev) => blobAt(root, rev, rel));
    const submodule = entry?.mode === '160000'; // its folder is git's to keep and is never written into
    const skipped = sparse.has(rel);
    const absent = now === null && (skipped || submodule);
    if (staged === inHead && (absent || (now === inHead && !differing.has(rel)))) continue;
    // Where a later commit changed the path, only a file equal to HEAD is known to be nobody's work.
    const untouched = inHead === before;
    const known = [inHead, before, after].filter(Boolean);
    const left = absent || (untouched ? now === null || now === before || now === after : now === inHead);
    const state = { rel, now, staged, inHead, known, untouched, skipped, entry, accepted: (untouched ? [before, after] : [inHead]).filter(Boolean) };
    if (!left || ![inHead, before, after].includes(staged)) {
      if (!isWiki(rel)) found.add(leftLine(root, state));
      continue;
    }
    const others = entry && !submodule ? filesUnder(root, rel).filter((file) => !incoming.has(file)) : [];
    for (const file of others) found.add(`  ${file}: in a folder that stands where the file ${rel} was; move ${shellQuote(path.join(root, file))} away`);
    work.push(state);
  }
  if (found.size) return refuse(found);
  const notices = [...rescued.notices];
  // Removals first: a folder the story made may stand where a file of HEAD goes.
  for (const state of [...work.filter((w) => !w.entry), ...work.filter((w) => w.entry)]) {
    const missing = state.entry && state.now === null && !state.skipped && state.entry.mode !== '160000';
    try {
      returnPath(root, state, () => { changed = true; });
    } catch (err) {
      if (err instanceof Left) return refuse([err.message]);
      throw err;
    }
    if (missing) notices.push(`restored the missing file ${state.rel}`);
  }
  return { notices };
}

/**
 * Finish or undo what a killed run left in `dir`, in the checkout that run was advancing (`dir` is
 * shared by all linked worktrees). `id` is the item now being merged. Returns `{ refusal }` or `{ notices }`.
 */
function recoverMerge(root, dir, id) {
  const file = path.join(dir, 'advance.json');
  try {
    dropTree(root, dir);
    if (!fs.existsSync(file)) return { notices: [] };
    const record = readJson(file);
    if (!record) return { refusal: [`cannot read ${file}, the record of an interrupted merge`] };
    const here = fs.existsSync(record.root);
    if (here && commonDirOf(record.root) !== commonDirOf(root)) {
      return { refusal: [`${file} records a merge in ${record.root}, which belongs to another git directory; nothing was changed. If this repository is a copy, delete that file, then retry`] };
    }
    const landed = onBranch(root, record.to, record.branch); // a failed call must not undo a merge that landed
    let notices;
    if (landed) {
      const rescued = here ? rescueAsides(record.root, changedPaths(root, record.from, record.to)) : { notices: [], taken: [] };
      if (rescued.taken.length) return { refusal: [...rescued.notices, 'do this, then retry:', ...rescued.taken] };
      notices = [...rescued.notices, ...keptLines(record)];
      if (record.id !== id) notices.push(`${record.id} landed on ${record.branch}; re-run merge_story.mjs ${record.id} --sprint ${record.sprintId} to finish it`);
    } else if (!here) {
      notices = [`dropped the record of an interrupted merge of ${record.id}: its checkout ${record.root} is gone; files there may be half merged and ${ASIDE} folders there may hold your files, so check them before committing anything if it comes back`];
    } else {
      const undone = undoAdvance(record.root, record);
      if (undone.refusal) return undone;
      notices = [`undid the interrupted merge of ${record.id}`, ...undone.notices];
    }
    fs.rmSync(file);
    return { notices };
  } catch (err) {
    return { refusal: [`cannot recover an interrupted merge (record: ${file}): ${err.message}`] };
  }
}

/**
 * Do the tests QA sealed for `id` survive the merge commit `to` of `storyTip` into `from`? (BUG-175)
 * Returns `{ refusal }` or `{ notices }`; a failure to judge throws.
 */
function checkSeals({ root, id, sprintId, sprintBranch, storyBranch, worktree, from, storyTip, to }) {
  const seals = readSeals({ repo: root, id, roots: [root], sprintId, own: [`${from}..${storyTip}`], tip: storyTip, landed: from });
  if (seals.fast) return { notices: [`${id} is in the fast lane: its tests were not checked against a seal`] };
  if (!seals.sealed) return { notices: [`no seal on record for ${id}: its tests were not checked against a seal`] };
  const wt = checkoutOf(root, storyBranch) ?? worktree;
  const checkOut = fs.existsSync(wt) ? [] : [`${storyBranch} has no checkout: \`git -C ${shellQuote(root)} worktree add ${shellQuote(wt)} ${shellQuote(storyBranch)}\``];
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'seal_red.mjs');
  if (seals.broken.length) {
    return { refusal: [...brokenLines({ id, seals, repo: root, rev: storyTip, wt, sprintBranch, script }), ...checkOut, 'then retry'] };
  }
  const held = heldBy(root, storyTip, from);
  const atTip = (file) => sealEntryAt(root, storyTip, file);
  const notices = [];
  const fix = []; // --restore can put these right
  const lost = []; // the story branch holds the sealed one; the merge would not
  const qa = []; // only QA can decide
  for (const [rel, want] of seals.paths) {
    const [merged, ours] = [to, from].map((rev) => sealEntryAt(root, rev, rel));
    // The sprint branch holds the file as it was before the seal: it never had the seal, or lost it again.
    const unknown = want.before === 'unknown'; // not recorded and not to be had: the landed rule does not apply
    const without = !unknown && want.before !== undefined && sameEntry(ours, want.before);
    if (sameEntry(merged, want)) {
      const over = without || sameEntry(ours, want) ? null : sprintSide(root, rel, want, held);
      if (over && !over.accepts(atTip)) notices.push(`sealed ${rel} was kept as sealed; the change on ${sprintBranch} is not in it`);
      continue;
    }
    const landed = git(root, ['merge-base', '--is-ancestor', want.commit, from]).status === 0;
    if (landed && ours && !unknown && !without && sameEntry(merged, ours)) continue; // a file the sprint branch dropped is not kept
    const combined = `sealed ${rel} was combined with a change already on ${sprintBranch}`;
    if (sameEntry(atTip(rel), want)) {
      if (merged && !(landed && without)) notices.push(combined);
      else lost.push(rel);
      continue;
    }
    const v = judgeSeal(root, rel, want, { held, tip: storyTip, sprints: [from] }, atTip);
    if (v.ok) notices.push(combined);
    else (v.to ? fix : qa).push({ rel, moved: v.moved });
  }
  const twins = twinsOf(seals, changedPaths(root, from, to).filter((rel) => !blobAt(root, from, rel) && blobAt(root, to, rel)));
  if (fix.length === 0 && lost.length === 0 && qa.length === 0 && twins.length === 0) {
    for (const r of seals.recoveries) {
      notices.push(`the seal record of ${id} was recovered: ${r.recovered}`);
      for (const kind of ['changed', 'unverified', 'released']) {
        for (const rel of r[kind] ?? []) notices.push(`recovered seal, ${kind}: ${rel}`);
      }
    }
    return { notices };
  }
  const bad = [...[...fix, ...qa].map((b) => (b.moved ? `${b.rel} (now ${b.moved})` : b.rel)), ...lost, ...twins.map((t) => t.path)];
  const refusal = [
    `sealed test changed: ${id}: the merge would not keep what QA sealed`,
    ...(bad.length > 10 ? [...bad.slice(0, 10), `and ${bad.length - 10} more`] : bad).map((rel) => `  ${rel}`),
  ];
  if (fix.length || twins.length) refusal.push(...restoreLines({ script, id, wt }));
  if (lost.length) refusal.push(`${sprintBranch} changed or dropped a file that ${storyBranch} holds as sealed; take that in first:`, `  git -C ${shellQuote(wt)} merge --no-edit ${shellQuote(sprintBranch)}`);
  if (qa.length) {
    const record = [...new Set([...seals.paths.keys(), ...qa.flatMap((b) => (b.moved ? [b.moved] : []))])].filter(atTip);
    refusal.push(...qaSteps({ id, wt, sprintBranch, script, record }));
  }
  return { refusal: [...refusal, ...checkOut, 'then retry'] };
}

/**
 * Merge the story into the checked-out sprint branch. Returns `{ mergeSha, notices }`, or a
 * `{ exit, tail, conflicts? }` refusal that left the branch and the checkout as they were.
 */
function landMerge({ root, dir, id, sprintId, sprintBranch, storyBranch, worktree, testDue, checked }) {
  const refuse = (tail, exit = MERGE_EXIT.PRECONDITION, extra = {}) => ({ exit, tail, ...extra });
  const from = mustGit(root, ['rev-parse', `refs/heads/${sprintBranch}`]);
  const storyTip = mustGit(root, ['rev-parse', `refs/heads/${storyBranch}`]);
  if (storyTip !== checked) return refuse([`${storyBranch} moved during the pre-merge check, from ${checked} to ${storyTip}; nothing was merged, retry`]);
  const tree = path.join(dir, 'tree');
  const hooks = path.join(dir, 'hooks');
  writeHooks(root, hooks);
  const withHooks = ['-c', `core.hooksPath=${hooks}`];
  let to;
  let kept = [];
  let dropped = [];
  let said = []; // what the seal check has to say
  try {
    const add = git(root, [...withHooks, 'worktree', 'add', '-q', '--detach', tree, from]);
    if (add.status !== 0) return refuse(lines(add.text));
    log(`merging ${storyBranch} into ${sprintBranch}`);
    const m = git(tree, [...withHooks, 'merge', '--no-ff', '--no-edit', '-m', `merge(story/${id}): ${id}`, storyTip]);
    if (m.status !== 0) {
      const conflicts = lines(git(tree, ['diff', '--name-only', '--diff-filter=U']).stdout);
      return conflicts.length ? refuse(lines(m.text), MERGE_EXIT.CONFLICT, { conflicts }) : refuse(lines(m.text));
    }
    to = mustGit(tree, ['rev-parse', 'HEAD']);
    // Before the run data is put back: that step drops a story file under the marker without a word.
    const replacing = changedPaths(tree, from, to).filter(replacesMarker);
    if (replacing.length) {
      return refuse([
        `${storyBranch} would replace the active-sprint marker ${shellQuote(path.join(root, MARKER_REL))}; take these paths out of the branch:`,
        // Another letter case can be the same file on disk as the marker's own: only its index entry goes.
        ...replacing.map((rel) => `  ${rel}: \`git -C ${shellQuote(worktree)} --literal-pathspecs rm -q ${
          rel.toLowerCase() === MARKER_REL ? '--cached ' : ''}-- ${shellQuote(rel)}\``),
        `then commit with \`git -C ${shellQuote(worktree)} commit\`, and retry`,
      ]);
    }
    let seals;
    try {
      // Before the seal check, because it names the cause: a reverted merge of this item that is still out.
      const out = takenOut({ root, id, from, storyTip, result: to });
      if (out) return refuse(takenOutLines({ ...out, id, sprintBranch, worktree }));
      seals = checkSeals({ root, id, sprintId, sprintBranch, storyBranch, worktree, from, storyTip, to });
    } catch (err) {
      return refuse([`the landed merges or the sealed tests of ${id} could not be checked, so nothing was merged: ${err.message}`]);
    }
    if (seals.refusal) return refuse(seals.refusal);
    said = seals.notices;
    const runData = changedPaths(tree, from, to).filter(isRunData);
    if (runData.length) {
      dropped = runData.filter((rel) => blobAt(tree, from, rel) && !blobAt(tree, to, rel));
      const message = mustGit(tree, ['log', '-1', '--format=%B', to]);
      mustGit(tree, ['--literal-pathspecs', 'reset', '-q', from, '--', ...runData]);
      const sign = git(root, ['config', '--bool', 'commit.gpgsign']).stdout.trim() === 'true' ? ['-S'] : [];
      to = mustGit(tree, ['commit-tree', ...sign, mustGit(tree, ['write-tree']), '-p', from, '-p', storyTip, '-m', message]);
      kept = runData.filter((rel) => blobAt(root, storyTip, rel));
    }
  } finally {
    dropTree(root, dir);
  }

  const incoming = new Set(changedPaths(root, from, to));
  const dirty = parsePorcelainZ(git(root, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all']).stdout)
    .map((e) => e.path.replace(/\/$/, ''));
  // Also a change at a folder of an incoming path, or under an incoming path that was a folder.
  const onTheWay = (rel) => [...incoming].some((p) => p === rel || p.startsWith(`${rel}/`) || rel.startsWith(`${p}/`));
  const inTheWay = dirty.filter((rel) => !isWiki(rel) && onTheWay(rel));
  if (inTheWay.length) return refuse(['uncommitted or untracked files in the main checkout would be overwritten; commit or move them first:', ...inTheWay.map((rel) => `  ${rel}`)]);
  if (git(root, ['branch', '--show-current']).stdout.trim() !== sprintBranch || revParse(root, 'HEAD') !== from) {
    return refuse([`the main checkout moved during the merge (expected ${sprintBranch} at ${from}); retry`]);
  }
  const indexLock = gitPath(root, 'index.lock');
  if (fs.existsSync(indexLock)) return refuse([`${indexLock} exists; retry once no git process is running`]);
  const conflict = markerConflict(root, sprintId);
  if (conflict) return refuse([conflict]);
  const wiki = dirty.filter((rel) => isWiki(rel) && incoming.has(rel) && !blockedParent(root, rel, incoming));

  const record = { id, sprintId, root, branch: sprintBranch, from, to, storyTip, kept, dropped };
  const file = path.join(dir, 'advance.json');
  if (testDue) writeDue(root, dir, { id, sprintId, branch: sprintBranch, to }); // before the merge can land
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(record));
  fs.renameSync(`${file}.tmp`, file);
  returnToHead(root, wiki); // the merged page wins; nothing but the fast-forward comes after
  const ff = git(root, ['-c', 'merge.autoStash=false', 'merge', '--ff-only', '-q', to]);
  // Landed means the branch holds the commit: a hook or another process may have committed on top.
  if (git(root, ['merge-base', '--is-ancestor', to, `refs/heads/${sprintBranch}`]).status !== 0) {
    const undone = recoverMerge(root, dir, id);
    return refuse([...lines(ff.text), ...(undone.refusal ?? undone.notices), `${storyBranch} was not merged; retry`]);
  }
  fs.rmSync(file);
  return { mergeSha: to, notices: keptLines(record), said };
}

/** The post-merge test of `id` that is still owed: written before its merge lands, removed when the test passes. */
const dueFile = (dir, sprintId, id) => path.join(dir, 'test-due', `${sprintId}.${id}.json`);
/** Is `sha` on `branch`? Not when git no longer has that commit or that branch. A killed call says nothing, so it throws: "no" would drop an owed test. */
function onBranch(root, sha, branch) {
  if (typeof sha !== 'string') return false;
  const r = git(root, ['merge-base', '--is-ancestor', sha, `refs/heads/${branch}`]);
  if (r.killed || (r.status > 1 && revParse(root, `${sha}^{commit}`) !== null && revParse(root, `refs/heads/${branch}`) !== null)) {
    throw new Error(`git merge-base --is-ancestor ${sha} ${branch}: ${r.killed ? 'the call was killed' : r.stderr.trim()}`);
  }
  return r.status === 0;
}

/** The bytes of a due record, null when there is none; anything else that stands there, or bars the way, throws. */
function dueText(dir, sprintId, id) {
  const file = dueFile(dir, sprintId, id);
  const there = (p) => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;
  if (!there(path.dirname(file))) return null;
  fs.readdirSync(path.dirname(file));
  return there(file) ? fs.readFileSync(file, 'utf8') : null;
}

/** `{ merges, damaged, untracked }`: the merges on the branch whose test is owed (all of the item's when the record cannot be read), or null. */
function readDue(root, dir, sprintId, id, branch, result = `refs/heads/${branch}`) {
  let record;
  try {
    const text = dueText(dir, sprintId, id);
    if (text === null) return null;
    record = JSON.parse(text);
  } catch { /* damaged */ }
  const damaged = !Array.isArray(record?.merges) || record.merges.length === 0 || !record.merges.every((m) => /^[0-9a-f]{40,64}$/.test(m));
  const all = damaged ? storyMerges(root, branch, id).map((m) => m.sha).reverse() : record.merges;
  const merges = all.filter((sha) => onBranch(root, sha, branch) && !stillOutBy(root, sha, result));
  return merges.length || damaged ? { merges, damaged, untracked: record?.untracked ?? {} } : null;
}

/** Files in no commit, outside .cleargate/, with the time each last changed; nested repositories are left out. */
function untrackedFiles(root) {
  return Object.fromEntries(statusEntries(root).filter((e) => e.status === '??' && !e.path.startsWith('.cleargate/') && !e.path.endsWith('/'))
    .map((e) => [e.path, fs.lstatSync(path.join(root, e.path), { throwIfNoEntry: false })?.ctimeMs ?? 0]));
}

/** Adds the merge `to`, when given, and notes the untracked files there are now. */
function writeDue(root, dir, { id, sprintId, branch, to }) {
  const file = dueFile(dir, sprintId, id);
  const merges = [...(readDue(root, dir, sprintId, id, branch, to)?.merges ?? []), ...(to ? [to] : [])];
  if (!merges.length) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ id, sprintId, root, branch, merges, untracked: untrackedFiles(root), recorded_at: new Date().toISOString() }));
  fs.renameSync(`${file}.tmp`, file);
}

/**
 * The items of `sprintId` whose merge is on the sprint branch and whose post-merge test has not passed,
 * as `[{ id, merge, file }]`; `merge` is null when the record cannot be read. For sprint close.
 */
export function testsDue(root, sprintId) {
  const dir = mergeDirOf(root);
  const folder = path.join(dir, 'test-due');
  if (!fs.lstatSync(folder, { throwIfNoEntry: false })) return [];
  const prefix = `${sprintId}.`;
  const names = fs.readdirSync(folder).filter((name) => name.startsWith(prefix) && name.endsWith('.json')).sort();
  if (names.length === 0) return [];
  const branch = sprintBranchFor(sprintId);
  if (revParse(root, `refs/heads/${branch}`) === null) throw new Error(`branch ${branch} does not exist`);
  return names.flatMap((name) => {
    const id = name.slice(prefix.length, -'.json'.length);
    const due = readDue(root, dir, sprintId, id, branch);
    return due ? [{ id, merge: due.damaged ? null : due.merges.at(-1), file: dueFile(dir, sprintId, id) }] : [];
  });
}

/** Carry untracked sprint-run outputs from a story worktree to the same paths in the sprint root (STORY-066-21). */
function carryRuntimeFiles(entries, worktree, root) {
  let carried = 0;
  const kept = [];
  const dropped = [];
  for (const e of entries) {
    if (!isSprintRunOutput(e.path)) continue;
    if (!isCarriedOutput(e.path)) { if (!e.status.includes('D')) dropped.push(e.path); continue; }
    if (e.status !== '??') continue;
    const src = path.join(worktree, e.path);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(root, e.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (e.path.endsWith('.jsonl')) {
      const add = fs.readFileSync(src, 'utf8');
      if (add !== '') {
        const have = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : '';
        const lead = have !== '' && !have.endsWith('\n') ? '\n' : '';
        fs.appendFileSync(dest, `${lead}${add}${add.endsWith('\n') ? '' : '\n'}`);
      }
      carried++;
    } else if (!fs.existsSync(dest)) {
      fs.copyFileSync(src, dest);
      carried++;
    } else if (!fs.readFileSync(src).equals(fs.readFileSync(dest))) {
      kept.push(e.path);
    }
  }
  return { carried, kept, dropped };
}

// ---------------------------------------------------------------------------
// Nested integration guard (SPRINT-52 prerequisite §2, local-only, opt-in).
//
// Wires scripts/nested-workspace-guard.mjs (a dev-only tool living outside this
// scaffold, never shipped into an installed project) into a locked local
// verification path for a nested candidate: it binds one exact candidate sha
// and one exact base revision to the actual merge-tree RESULT computed in a
// disposable nested checkout, checks that whole prospective tree against an
// approved-path roster and sealed-file set, and only then seals the verdict.
//
// This guard never performs the outer `git merge` itself, and `mergeStory`
// gives it no outer fallback: when a project opts in (an execution-model lock
// or a local guard setting present), `mergeStory` blocks its own legacy merge
// in the outer checkout EARLY — before any outer side effect — and returns a
// non-landing result whether the guard refuses or seals a clean candidate,
// because landing a sealed nested verdict into the outer checkout requires a
// Workflow authorization step this prerequisite does not implement. A project
// that opts into neither mechanism never calls any of the functions below —
// `mergeStory` runs exactly as it did before they existed (SPRINT-52 §2:
// "Keep ordinary unlocked merges exactly unchanged").
// ---------------------------------------------------------------------------

const EXECUTION_PROFILE_RELATIVE = path.join('.cleargate', 'execution-profile.json');
const NESTED_GUARD_CONFIG_RELATIVE = path.join('.cleargate', 'nested-integration-guard.json');

export class NestedIntegrationGuardError extends Error {}

/**
 * Opt-in only: the guard is required when either SPRINT-52 §1's execution-model
 * lock is in force for this project, or a local guard setting opts this project
 * in on its own. Neither file present → false, and the guard never runs.
 */
export function isNestedIntegrationGuardRequired(root) {
  return (
    fs.existsSync(path.join(root, EXECUTION_PROFILE_RELATIVE)) ||
    fs.existsSync(path.join(root, NESTED_GUARD_CONFIG_RELATIVE))
  );
}

/**
 * Load the external binding this merge must use: where the disposable nested
 * checkout lives (`repoPath`) and where its approved-path/seal record lives
 * (`recordPath`, itself kept outside that checkout per nested-workspace-guard.mjs's
 * own `assertRecordOutsideWorkspace`).
 *
 * Returns `null` only when the file is absent. A caller that already knows the
 * guard is required must treat `null` as a refusal, never as "nothing to guard" —
 * `enforceNestedIntegrationGuard` does exactly that. Throws
 * `NestedIntegrationGuardError` on anything present but malformed.
 */
export function loadNestedIntegrationGuardConfig(root) {
  const configPath = path.join(root, NESTED_GUARD_CONFIG_RELATIVE);
  let raw;
  try {
    raw = fs.readFileSync(configPath, 'utf8');
  } catch {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new NestedIntegrationGuardError(`${configPath}: invalid JSON (${err.message})`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new NestedIntegrationGuardError(`${configPath}: must be a JSON object`);
  }
  const { enabled, repoPath, recordPath } = parsed;
  if (enabled !== true) {
    throw new NestedIntegrationGuardError(`${configPath}: "enabled" must be exactly true`);
  }
  if (typeof repoPath !== 'string' || repoPath.trim() === '') {
    throw new NestedIntegrationGuardError(`${configPath}: "repoPath" must be a non-empty string`);
  }
  if (typeof recordPath !== 'string' || recordPath.trim() === '') {
    throw new NestedIntegrationGuardError(`${configPath}: "recordPath" must be a non-empty string`);
  }
  return { configPath, repoPath, recordPath };
}

/**
 * Prove the configured `repoPath` is an actual, distinct nested checkout before
 * trusting anything it reports: it must exist, be its own git checkout, and never
 * resolve (lexically or through a symlink) to the outer repo itself. The outer
 * worktree may never substitute for the nested layout this guard protects.
 */
export function assertNestedLayoutProven(root, repoPath) {
  let resolvedRoot;
  try {
    resolvedRoot = fs.realpathSync(root);
  } catch {
    resolvedRoot = path.resolve(root);
  }
  let resolvedRepo;
  try {
    resolvedRepo = fs.realpathSync(repoPath);
  } catch {
    throw new NestedIntegrationGuardError(
      `nested integration guard: repoPath does not exist: ${repoPath} — refusing rather than merging the outer checkout as a substitute`,
    );
  }
  if (resolvedRepo === resolvedRoot) {
    throw new NestedIntegrationGuardError(
      `nested integration guard: repoPath resolves to the outer checkout itself (${repoPath}) — the outer repo may never substitute for the nested layout`,
    );
  }
  const probe = git(repoPath, ['rev-parse', '--git-dir']);
  if (probe.status !== 0) {
    throw new NestedIntegrationGuardError(`nested integration guard: repoPath is not a git checkout: ${repoPath}`);
  }
}

/** Dynamic — never statically bundled into a scaffolded install that lacks the dev-only guard tool. */
async function loadNestedWorkspaceGuardModule(scriptDir) {
  const guardModulePath = path.resolve(scriptDir, '..', '..', '..', '..', 'scripts', 'nested-workspace-guard.mjs');
  try {
    return await import(pathToFileURL(guardModulePath).href);
  } catch (err) {
    throw new NestedIntegrationGuardError(
      `nested integration guard: required but scripts/nested-workspace-guard.mjs could not be loaded (${guardModulePath}): ${err.message}`,
    );
  }
}

/**
 * Resolve `ref` to an immutable commit sha, once, refusing if it cannot be
 * resolved. Every later check in this guard must use the returned sha (never
 * the possibly-mutable ref name) — otherwise a ref that moves between two
 * checks could let them disagree about what "the candidate" or "the base"
 * actually was.
 */
function resolveRefSha(repoPath, ref, label) {
  const result = git(repoPath, ['rev-parse', ref]);
  if (result.status !== 0) {
    throw new NestedIntegrationGuardError(
      `nested integration guard: cannot resolve ${label} ${ref} in ${repoPath} (exit ${result.status}):\n${result.text.trim()}`,
    );
  }
  return result.stdout.trim();
}

const resolveCandidateSha = (repoPath, candidateRef) => resolveRefSha(repoPath, candidateRef, 'candidate ref');

/** Refuse if `ref` no longer resolves to the exact sha it was pinned to — binds every later step to the one sha/base this guard already checked. */
function assertRevisionUnmoved(repoPath, ref, expectedSha, label) {
  const actual = resolveRefSha(repoPath, ref, label);
  if (actual !== expectedSha) {
    throw new NestedIntegrationGuardError(
      `nested integration guard: ${label} ${ref} moved from ${expectedSha} to ${actual} — refusing a moved ${label}`,
    );
  }
}

/**
 * Compute the exact prospective merge of the candidate's pinned commit sha onto
 * the record's `baseRef`, using git's own three-way merge (`merge-tree
 * --write-tree`) in the nested checkout — never assumed clean from the
 * roster/seal recheck's diff alone. Returns the resulting tree's sha; throws if
 * the merge itself conflicts.
 */
function computeMergeTreeSha({ repoPath, baseRef, candidateSha }) {
  const result = git(repoPath, ['merge-tree', '--write-tree', baseRef, candidateSha]);
  if (result.status !== 0) {
    throw new NestedIntegrationGuardError(
      `nested integration guard: prospective merge-tree of ${candidateSha} onto ${baseRef} in ${repoPath} is not clean (exit ${result.status}):\n${result.text.trim()}`,
    );
  }
  const treeSha = lines(result.stdout)[0];
  if (!treeSha) {
    throw new NestedIntegrationGuardError(
      `nested integration guard: merge-tree produced no tree sha for ${candidateSha} onto ${baseRef} in ${repoPath}`,
    );
  }
  return treeSha;
}

/**
 * The composed, opt-in nested-integration gate — the ONLY locked local path a
 * nested candidate can be verified through. A no-op (`{ active: false }`)
 * unless `isNestedIntegrationGuardRequired` says the project opted in. Once
 * active: load the external config (refusing if missing), prove the nested
 * layout, run nested-workspace-guard.mjs's mandatory integration gate (hook
 * verification plus the roster/seal/mode recheck over baseRef..candidateSha),
 * reconfirm neither the candidate nor the base moved, compute the EXACT
 * prospective merge-tree result for that same pinned sha/base pair, check the
 * ENTIRE resulting tree (not just the candidate's own diff) against the roster
 * and seals, reconfirm neither moved once more, and only then seal the verdict.
 *
 * This function never merges anything, in either repository, and has no outer
 * fallback: a refusal here (or the absence of this guard's config when it is
 * required) must stop `mergeStory` before its own `git merge` in the outer
 * checkout ever runs — see `mergeStory`'s early nested-guard block, which is
 * the only caller and never falls back to the legacy outer merge for a project
 * this guard is required for.
 */
export async function enforceNestedIntegrationGuard({ root, scriptDir, id, candidateRef }) {
  if (!isNestedIntegrationGuardRequired(root)) return { active: false };

  const config = loadNestedIntegrationGuardConfig(root);
  if (!config) {
    throw new NestedIntegrationGuardError(
      `nested integration guard: required (an execution profile or local guard setting is present) but ${NESTED_GUARD_CONFIG_RELATIVE} is missing`,
    );
  }
  assertNestedLayoutProven(root, config.repoPath);

  // Pin the candidate to an exact commit sha BEFORE the roster/seal recheck runs
  // (the recheck itself still takes `candidateRef` — a bare sha would fail its
  // own branch check, per nested-workspace-guard.mjs's `resolveBranchNameOrNull`).
  const candidateSha = resolveCandidateSha(config.repoPath, candidateRef);

  const guard = await loadNestedWorkspaceGuardModule(scriptDir);
  const record = guard.loadGuardRecord(config.recordPath);
  const baseShaBefore = resolveRefSha(config.repoPath, record.baseRef, 'base');
  const gateResult = guard.runMandatoryIntegrationGate({
    repoPath: config.repoPath,
    recordPath: config.recordPath,
    candidateRef,
    itemId: id,
  });
  if (!gateResult.ok) {
    throw new NestedIntegrationGuardError(
      `nested integration guard: refused for ${id}:\n${gateResult.violations.map((v) => `  ${v.code}: ${v.detail}`).join('\n')}`,
    );
  }

  // The gate above proved the tree over baseRef..candidateSha clean against the
  // roster and seals. Before trusting that proof for anything else, confirm the
  // candidate still resolves to that exact sha AND the recorded base is still
  // where it was AND is still the base this record was issued against — a clean
  // gate can never vouch for a DIFFERENT sha or a moved base than the one it
  // actually checked.
  assertRevisionUnmoved(config.repoPath, candidateRef, candidateSha, 'candidate');
  assertRevisionUnmoved(config.repoPath, record.baseRef, baseShaBefore, 'base');
  if (baseShaBefore !== record.baseRevision) {
    throw new NestedIntegrationGuardError(
      `nested integration guard: ${record.baseRef} is at ${baseShaBefore}, not the recorded base ${record.baseRevision} — refusing a moved base`,
    );
  }

  // Compute the EXACT prospective merge result for the pinned candidate sha
  // onto the pinned base, then check the ENTIRE resulting tree — not just the
  // candidate's own baseRef..candidateSha diff — against the roster and seals,
  // directly from the merge-tree's own blobs and modes.
  const mergeTreeSha = computeMergeTreeSha({ repoPath: config.repoPath, baseRef: record.baseRef, candidateSha });
  const treeResult = guard.evaluateGuard({
    record,
    changes: guard.collectRangeChanges(config.repoPath, record.baseRef, mergeTreeSha),
    readBlob: (p) => guard.readRefBlob(config.repoPath, mergeTreeSha, p),
    readMode: (p) => guard.readRefMode(config.repoPath, mergeTreeSha, p),
  });
  if (!treeResult.ok) {
    throw new NestedIntegrationGuardError(
      `nested integration guard: the prospective merge tree itself is refused for ${id}:\n${treeResult.violations.map((v) => `  ${v.code}: ${v.detail}`).join('\n')}`,
    );
  }

  // Seal: reconfirm, immediately before accepting, that neither the candidate
  // nor the base moved while the merge-tree computation and tree-wide check ran.
  assertRevisionUnmoved(config.repoPath, candidateRef, candidateSha, 'candidate');
  assertRevisionUnmoved(config.repoPath, record.baseRef, record.baseRevision, 'base');

  return {
    active: true,
    sealed: {
      itemId: id,
      branch: record.branch,
      repoPath: config.repoPath,
      baseRef: record.baseRef,
      baseRevision: record.baseRevision,
      candidateSha,
      mergeTreeSha,
    },
  };
}

// ---------------------------------------------------------------------------
// The merge
// ---------------------------------------------------------------------------

async function mergeStory({ id, sprintId, worktreeArg, env }) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const notices = [];
  const fail = (step, exit, tail, extra = {}) => buildResult({ id, step, exit, tail: [...(tail ?? []), ...notices], ...extra });
  const pre = (tail) => fail('precondition', MERGE_EXIT.PRECONDITION, tail);

  // 1. Resolve.
  const guess = env.ORCHESTRATOR_PROJECT_DIR || path.resolve(scriptDir, '..', '..');
  const top = git(guess, ['rev-parse', '--show-toplevel']);
  if (top.status !== 0) return pre([`not a git checkout: ${guess}`]);
  const root = top.stdout.trim();
  const sprintBranch = sprintBranchFor(sprintId);
  const storyBranch = `story/${id}`;
  const sprintDir = path.join(root, '.cleargate', 'sprint-runs', sprintId);
  const stateFile = path.join(sprintDir, 'state.json');
  const worktree = path.resolve(worktreeArg ?? path.join(root, '.worktrees', id));

  // Full output of a failed merge test (BUG-143): saved verbatim; names the failing tests it holds.
  const failureOutput = (text) => {
    const failing = extractFailing(text);
    const logFile = path.join(sprintDir, 'merge-logs', `${id}-post-merge-test.log`);
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.writeFileSync(logFile, text);
      return { log: logFile, failing };
    } catch (err) {
      notices.push(`full output not saved: ${err.message}`);
      return { failing };
    }
  };

  let said = []; // the seal check's notices: never after a verdict line

  // 6 and 7. Teardown and state, shared by a fresh merge and a resumed one (Requirement 3). Anything
  // that fails here happens after the merge landed: name the step and the re-run (Requirement 2).
  const rerunCommand = `merge_story.mjs ${id} --sprint ${sprintId}${worktreeArg ? ` --worktree ${worktreeArg}` : ''}`;
  const landedLine = (mergeSha, what) => `merge commit ${mergeSha} has landed on ${sprintBranch}; re-run ${rerunCommand} to ${what}`;
  // The reason stays first and the landed line last: notices give way to both (CR-155 reads them).
  const stopped = (step, tail, mergeSha, what) => buildResult({
    id, step, exit: MERGE_EXIT.PRECONDITION, tail: fitTail({ head: tail, notices, must: [landedLine(mergeSha, what)] }),
  });
  const realPath = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

  /**
   * Why the story branch must stay: it is no longer at `judged`, the tip this run judged merged (null: there was no
   * branch). Says what arrived and how to go on, or null when the branch is as judged or gone.
   */
  const movedLines = (judged) => {
    const now = revParse(root, `refs/heads/${storyBranch}`);
    if (now === null || now === judged) return null;
    const added = judged ? lines(mustGit(root, ['log', '--format=%h %s', `${judged}..${now}`, '--'])) : [];
    const first = `${storyBranch} moved after this run judged it merged, from ${judged ?? 'no branch'} to ${now}; it was not deleted`;
    if (judged && added.length === 0) return [`${first}. It was rewound: set it back to ${judged} or delete it by hand, then run the same command again`];
    return [
      `${first}, and ${judged ? `${added.length} commit(s) on it are` : 'what it holds is'} not merged or tested:`,
      ...added.slice(0, 10).map((c) => `  ${c}`),
      ...(added.length > 10 ? [`  and ${added.length - 10} more`] : []),
      ...(fs.existsSync(worktree) ? [] : ['give the branch its checkout again:', `  git -C ${shellQuote(root)} worktree add ${shellQuote(worktree)} ${shellQuote(storyBranch)}`]),
      'then run the same command again: it merges and tests what is new',
    ];
  };

  /** What to do when the worktree folder is no git checkout any more (repository moved, registration pruned), else null. */
  const brokenLink = () => (git(worktree, ['rev-parse', '--git-dir']).status !== 128 ? null : [
    `${worktree} has lost its link to this repository, so uncommitted work in it cannot be seen:`,
    `  git -C ${shellQuote(root)} worktree repair ${shellQuote(worktree)}`,
    'if that does not help: move what you need out of that folder, delete it, and give the branch its checkout again:',
    `  git -C ${shellQuote(root)} worktree add -f ${shellQuote(worktree)} ${shellQuote(storyBranch)}`,
    'then run the same command again',
  ]);

  // `{ tip, merge }` of a rerun not finished yet. A tip that is no merge's second parent (the sprint branch merged
  // into the story) is otherwise found only through the due record, which goes once the test has passed.
  const rerunFile = () => path.join(mergeDir, 'rerun', `${sprintId}.${id}.json`);

  const finish = ({ mergeSha, resumed, judged, branchGone = false, repeated = '', postMerge = 'skipped', post = { output: [], must: [] } }) => {
    const after = (step, tail, what = 'finish teardown and state') => stopped(step, [...tail, ...post.must], mergeSha, what);
    const kept = (tail) => after('teardown', tail, 'merge what is new, or finish teardown and state');
    const conflict = markerConflict(root, sprintId);
    if (conflict) return after('teardown', [conflict]);
    let step = 'teardown';
    const proofInfo = { state: 'Done', evidence: null, tail: [] };
    try {
      log(resumed ? `${storyBranch} already merged (${mergeSha}); teardown and state only` : 'teardown');
      // Both checks come before anything is removed. `update-ref -d` below would not refuse a checked-out branch.
      const moved = movedLines(judged);
      if (moved) return kept(moved);
      const holder = checkoutOf(root, storyBranch);
      if (holder && fs.existsSync(holder) && realPath(holder) !== realPath(worktree)) {
        return after('teardown', [`${storyBranch} is checked out in ${holder}; switch that checkout to another branch, then run the same command again`]);
      }
      if (fs.existsSync(worktree)) {
        let rm = git(root, ['worktree', 'remove', worktree]);
        if (rm.status !== 0) {
          const broken = brokenLink();
          if (broken) return after('teardown', broken);
          const entries = statusEntries(worktree);
          const real = entries.filter((e) => !isWorktreeResidue(e));
          if (real.length) {
            return after('teardown', ['worktree holds uncommitted work:', ...real.map((e) => `  ${e.status} ${e.path}`),
              `commit it in ${worktree} (the same command then merges and tests it) or move it out, then run the same command again`]);
          }
          for (const e of entries) {
            if (!e.path.includes('/.script-incidents/') || !e.path.endsWith('.json')) continue;
            const src = path.join(worktree, e.path);
            if (!fs.existsSync(src)) continue; // deleted or moved out of the worktree: residue, nothing to copy
            const dest = path.join(sprintDir, '.script-incidents');
            fs.mkdirSync(dest, { recursive: true });
            fs.copyFileSync(src, path.join(dest, path.basename(e.path)));
          }
          const files = carryRuntimeFiles(entries, worktree, root);
          if (files.carried > 0) notices.push(`carried from the worktree: ${files.carried} file(s)`);
          for (const rel of files.kept) notices.push(`not carried (the sprint dir has its own): ${rel}`);
          for (const rel of files.dropped) notices.push(`not carried (per-checkout state, removed with the worktree): ${rel}`);
          rm = git(root, ['worktree', 'remove', '--force', worktree]);
          if (rm.status !== 0) return after('teardown', lines(rm.text));
        }
      } else {
        git(root, ['worktree', 'prune']); // a deleted worktree directory still registered blocks the branch delete
      }
      if (!branchGone && revParse(root, `refs/heads/${storyBranch}`) !== null) {
        // git compares and deletes in one step: a commit that arrives at any moment before it keeps the branch.
        const bd = git(root, ['update-ref', '-d', `refs/heads/${storyBranch}`, judged]);
        if (bd.status !== 0) return kept(movedLines(judged) ?? lines(bd.text));
        fs.rmSync(rerunFile(), { force: true }); // a new branch of this name must not pass for the finished one
        git(root, ['config', '--remove-section', `branch.${storyBranch}`]); // as `git branch -d` does; none is fine
      }
      step = 'state';
      // STORY-065-03 (R1/R1a): a tiered item moves to Done only on passing evidence at its tier;
      // otherwise it waits in Sprint Review. An untiered item goes to Done as before.
      const item = readItemProof(root, id);
      const tier = item.found ? item.tier : null;
      const ev = readEvidence(sprintDir, id);
      proofInfo.evidence = ev ? evidencePath(sprintDir, id) : null;
      if (!item.found) {
        // STORY-069-02: a missing item file is never "untiered".
        proofInfo.state = 'Sprint Review';
        proofInfo.tail = ['awaiting proof: item file not found'];
      } else if (isProofTier(tier)) {
        // STORY-069-02 (Requirement 7) / BUG-158: the pass must be recorded on code that contains the
        // head of the branch just merged (the merge commit's second parent; the branch is deleted by now).
        const head = git(root, ['rev-parse', '--verify', '-q', `${mergeSha}^2`]).stdout.trim();
        const commit = evidenceCommit(root, id, ev, head || undefined);
        const ps = proofStatus(ev, tier, commit.current);
        if (!ps.ok) {
          proofInfo.state = 'Sprint Review';
          proofInfo.tail = [ps.reason === 'stale'
            ? `awaiting proof: stale evidence (${staleDetail(commit)})`
            : `awaiting proof: ${tier} (${ps.reason === 'tier' ? `tier ${ps.recorded_tier}` : ps.reason === 'unchecked' ? staleDetail(commit) : ps.reason})`];
        }
      }
      const late = markerConflict(root, sprintId);
      if (late) return after('state', [late]);
      const up = run('node', [path.join(scriptDir, 'update_state.mjs'), id, proofInfo.state], { cwd: root, env: { ...env, CLEARGATE_STATE_FILE: stateFile } });
      if (up.status !== 0) return after('state', lines(up.text));
    } catch (err) {
      return after(step, [`unexpected error: ${err.message}`]);
    }
    notices.push(...said);
    if (resumed) {
      return buildResult({
        id, step: 'done', exit: MERGE_EXIT.MERGED, post_merge_test: postMerge,
        state: proofInfo.state, evidence: proofInfo.evidence,
        tail: fitTail({ output: post.output, notices, must: [...post.must, `resumed: ${storyBranch} was already merged into ${sprintBranch}; ${repeated || 'teardown and state only'}`, ...proofInfo.tail] }),
      });
    }
    return buildResult({ id, step: 'done', exit: MERGE_EXIT.MERGED, tail: fitTail({ output: post.output, notices, must: [...post.must, ...proofInfo.tail] }), post_merge_test: postMerge, state: proofInfo.state, evidence: proofInfo.evidence });
  };

  /** Lines for authored changes in the checkout, or null. */
  const authoredChanges = () => {
    const authored = statusEntries(root).filter((e) => classifyDirtyPath(e.path, { tracked: e.status !== '??' }) === 'authored');
    return authored.length ? ['authored changes in the main checkout; commit or revert them first:', ...authored.map((e) => `  ${e.status} ${e.path}`)] : null;
  };

  /** Lines for untracked files that are new or changed since the test that is due last ran: a pass could rest on them. */
  const looseFix = ({ untracked }) => {
    const loose = Object.entries(untrackedFiles(root)).filter(([rel, at]) => untracked[rel] !== at).map(([rel]) => `  ?? ${rel}`);
    return loose.length ? [`files in no commit are new or changed since the test last ran, so a pass would not count for ${sprintBranch}:`,
      ...(loose.length > 10 ? [...loose.slice(0, 10), `  and ${loose.length - 10} more`] : loose),
      `if they are the fix, commit them on ${sprintBranch}; if not, ask their owner to move them out of the checkout`] : null;
  };

  /** Check out the sprint branch when the checkout is elsewhere. Returns the lines of a refusal, or null. */
  const toSprintBranch = () => {
    const conflict = markerConflict(root, sprintId);
    if (conflict) return [conflict];
    if (git(root, ['branch', '--show-current']).stdout.trim() === sprintBranch) return null;
    const switched = changedPaths(root, 'HEAD', sprintBranch);
    const replacing = switched.filter(replacesMarker);
    const runData = [...new Set([...switched.filter(isRunData), ...(replacing.length ? [MARKER_REL, ...replacing] : [])])];
    if (runData.length) return [`checking out ${sprintBranch} would replace run data; check it out yourself after saving these files:`, ...runData.map((rel) => `  ${rel}`)];
    const co = git(root, ['checkout', sprintBranch]);
    return co.status === 0 ? null : [`cannot check out ${sprintBranch}`, ...lines(co.text)];
  };

  /** What gate-checks.json and baseline.json say about the tests, or `{ error }`. */
  const readConfig = () => {
    const gate = readJson(path.join(scriptDir, 'gate-checks.json')) ?? {};
    const text = (v) => String(v ?? '').trim();
    const parsed = parseTestScopes(gate.qa);
    let limit;
    try { limit = testTimeout(gate.qa); } catch (err) { return { error: err.message }; }
    if (parsed.error) return { error: `${parsed.error} (.cleargate/scripts/gate-checks.json)` };
    const qaTest = text(gate.qa?.test);
    return {
      gate, limit, parsed, qaTest, baseline: readJson(path.join(sprintDir, 'baseline.json')), prebuild: text(gate.merge?.prebuild), postTest: text(gate.merge?.post_test) || qaTest,
      waiver: typeof gate.qa?.test_waiver === 'string' ? gate.qa.test_waiver.trim() : '', scopesOn: parsed.scopes.length > 0,
    };
  };

  /** The scopes the changes of `ranges` touch together. */
  const select = ({ parsed }, ranges) => {
    const paths = new Set();
    for (const range of ranges) {
      const d = git(root, ['diff', '--name-only', '-z', '--no-renames', range]);
      if (d.status !== 0) return selectScopes(null, parsed.scopes, { error: lines(d.stderr)[0] ?? `git diff exit ${d.status}` });
      for (const p of d.stdout.split('\0')) if (p) paths.add(p);
    }
    return selectScopes([...paths], parsed.scopes, { untested: parsed.untested });
  };
  const tellSelection = (sel) => {
    for (const line of [formatSelection(sel), ...(sel.scopes.length ? [] : [notTestedLine(sel.untested)])]) {
      if (!notices.includes(line)) notices.push(line);
      log(line);
    }
  };

  const labelOf = (stage, name) => (name ? `${stage} test (${name})` : `${stage} test`);
  const timedOutLine = (what, limit) => `${what} timed out after ${minutesLabel(limit.minutes)} (qa.timeout_minutes)`;

  /** Run each step on its own under one shared budget; judge it. A step that finds the budget spent is not run. */
  const runSteps = async (stage, steps, cwd, { limit, baseline, waiver }) => {
    const deadline = Date.now() + limit.ms;
    const runs = [];
    for (const step of steps) {
      const left = deadline - Date.now();
      const skipped = step.missing ? 'n/a' : left <= 0 ? 'not run' : undefined;
      const run = skipped ? { ...step, skipped, status: null, text: '' } : { ...step, ...(await shell(step.command, cwd, left)) };
      run.verdict = judgeRun(run, baseline, waiver);
      log(`${labelOf(stage, step.name)}: exit ${run.status}`);
      if (run.verdict.why !== 'pass' && !run.skipped) log(`baseline judgement${step.name ? ` (${step.name})` : ''}: ${run.verdict.why}`);
      if (run.verdict.ok && run.verdict.why === 'baseline-unnamed') {
        notices.push(`NOT TESTED (${stage}): "${step.command}" stopped before running any test (exit ${run.status}; exit code and last line match baseline.json); excused under waiver "${waiver}"`);
      }
      runs.push(run);
    }
    return runs;
  };

  /** One verdict line per run; a run that must be explained adds its fixed line after it. */
  const verdictLines = (stage, runs, limit, logFile) => {
    const each = runs.map((run) => {
      const { why, names = [] } = run.verdict;
      const shown = names.slice(0, FAILING_CAP);
      const list = shown.length ? `: ${shown.join('; ')}${names.length > shown.length ? ` (+${names.length - shown.length} more, see ${logFile})` : ''}` : '';
      const said = {
        pass: '', excused: `, excused, already in baseline.json${list}`, 'n/a': `not run, ${run.missing} is not in the worktree`,
        'not run': `not run, the ${minutesLabel(limit.minutes)} of qa.timeout_minutes were used up before it`,
        'new-failures': `, new failure${list}`, unparsed: ', failed and named no test', 'no-baseline': `, failed and there is no baseline.json to excuse it${list}`,
        'timed-out': ', stopped at the limit', 'output-limit': `, stopped after ${MAX_BUFFER / 1048576} MB of output`, crashed: `, crashed after known failures${list}`,
        'baseline-unnamed': run.verdict.ok ? ', excused under the waiver' : ', stopped before running any test',
      }[why];
      const head = run.name ? `test scope ${run.name}: ` : `${stage} test: `;
      return {
        run,
        why,
        lines: [
          ...(why === 'pass' && !run.name ? [] : [run.skipped ? `${head}${said}` : `${head}exit ${run.status}${said}`]),
          ...(why === 'timed-out' ? [timedOutLine(labelOf(stage, run.name), limit)] : []),
          ...(why === 'baseline-unnamed' && !run.verdict.ok ? [`not excused: "${run.command}" stopped before running any test and no qa.test_waiver is recorded in gate-checks.json`] : []),
        ],
      };
    });
    if (runs.length <= 10) return each.flatMap((e) => e.lines);
    // Many suites: the passed ones share a line, and the others stop where the tail would have no room left.
    const passed = each.filter((e) => e.why === 'pass').map((e) => e.run.name);
    const out = passed.length ? [`test scopes passed: ${passed.join(', ')}`] : [];
    const rest = each.filter((e) => e.why !== 'pass');
    let shown = 0;
    for (let used = 0; shown < rest.length && (used += rest[shown].lines.length) <= 25; shown++) out.push(...rest[shown].lines);
    if (shown < rest.length) out.push(`and ${rest.length - shown} more test scopes: see ${logFile}`);
    return out;
  };
  // A scope that passed says so in its verdict line; its output is not repeated.
  const outputOf = (runs) => runs.filter((r) => r.verdict.why !== 'pass' || !r.name).flatMap((r) => lines(r.text));
  const logText = (runs) => runs.map((r) => (r.name ? `== test scope ${r.name} (${r.skipped ?? `exit ${r.status}`})\n${r.text}` : r.text)).join('\n');

  /**
   * Prebuild and post-merge test on the checked-out sprint branch; `repeatedAt` is the tip a rerun tests.
   * Returns `{ outcome }` on a failure, else clears the record of a due test and returns `{ postMerge, post }`.
   */
  const testLandedNow = async ({ mergeSha, merges, config, repeatedAt }) => {
    const { prebuild, postTest, limit, scopesOn } = config;
    const sel = scopesOn ? select(config, merges.map((m) => `${m}^1...${m}^2`)) : null;
    if (sel) tellSelection(sel);
    const steps = scopeSteps(sel ? sel.scopes : null, postTest);
    const revert = `git -C ${shellQuote(root)} revert --no-edit -m 1 ${[...new Set([mergeSha, ...[...merges].reverse()])].join(' ')}`;
    const failed = (output, verdicts, extra) => {
      try {
        writeDue(root, mergeDir, { id, sprintId, branch: sprintBranch });
      } catch (err) {
        notices.push(`the record of the due test could not be renewed: ${err.message}`);
      }
      return { outcome: buildResult({
        id, step: 'post-merge-test', exit: MERGE_EXIT.POST_TEST_FAILED, ...extra,
        tail: fitTail({
          head: said, output, notices,
          must: [
            landedLine(mergeSha, `repeat this test; ${id} is not Done until it passes. Commit a fix on ${sprintBranch} or ${storyBranch} first, or take the merge out with \`${revert}\``),
            ...(repeatedAt ? [`post-merge test repeated at ${repeatedAt}`] : []),
            ...verdicts,
          ],
        }),
      }) };
    };
    const none = { postMerge: 'skipped', post: { output: [], must: [] } };
    if (!prebuild && steps.length === 0) {
      if (!readDue(root, mergeDir, sprintId, id, sprintBranch)) return none;
      return failed([], ['the post-merge test is due, but gate-checks.json now selects nothing to run; restore the test command'], { post_merge_test: 'fail' });
    }
    if (prebuild) {
      log('prebuild');
      const b = await shell(prebuild, root, limit.ms);
      if (b.status !== 0) {
        const why = b.timedOut ? [timedOutLine('prebuild', limit)] : b.overflow ? [`prebuild stopped after ${MAX_BUFFER / 1048576} MB of output`] : [];
        return failed(lines(b.text), why, failureOutput(b.text));
      }
    }
    if (steps.length) log('post-merge test');
    const runs = await runSteps('post-merge', steps, root, config);
    const logFile = path.join(sprintDir, 'merge-logs', `${id}-post-merge-test.log`);
    const must = verdictLines('post-merge', runs, limit, logFile);
    if (runs.some((r) => !r.verdict.ok)) return failed(outputOf(runs), must, { post_merge_test: 'fail', ...failureOutput(logText(runs)) });
    if (runs.some((r) => r.verdict.names?.length > FAILING_CAP)) failureOutput(logText(runs)); // the cut line names this file
    try {
      fs.rmSync(dueFile(mergeDir, sprintId, id), { force: true });
    } catch (err) {
      notices.push(`the post-merge test passed, but its record could not be removed: ${err.message}`);
    }
    return { postMerge: steps.length === 0 ? 'skipped' : runs.some((r) => r.verdict.why !== 'pass') ? 'excused' : 'pass', post: { output: outputOf(runs), must } };
  };

  /** Any throw after the merge landed names the step, the landed merge and the way on; the record stays. */
  const testLanded = async (what) => {
    try {
      // A first run names no merges: they are the ones the record owes, the new one among them.
      const owed = what.merges ?? readDue(root, mergeDir, sprintId, id, sprintBranch)?.merges ?? [];
      return await testLandedNow({ ...what, merges: owed.length ? owed : [what.mergeSha] });
    } catch (err) {
      return { outcome: stopped('post-merge-test', [`the post-merge test could not run: ${err.message}`], what.mergeSha, 'repeat its post-merge test and finish') };
    }
  };

  /** A run after the merge landed: the post-merge test first when it is still due, then teardown and state. */
  const resume = async ({ mergeSha, judged = null, branchGone = false }) => {
    const out = takenOut({ root, id, from: sprintBranch, storyTip: `${mergeSha}^2`, result: `refs/heads/${sprintBranch}` });
    if (out) {
      const wt = checkoutOf(root, storyBranch) ?? worktree;
      const [first, ...rest] = takenOutLines({ ...out, id, sprintBranch, worktree: wt });
      const add = fs.existsSync(wt) ? [] : [`  git -C ${shellQuote(root)} worktree add -f ${branchGone ? `-b ${shellQuote(storyBranch)} ${shellQuote(wt)} ${revParse(root, `${mergeSha}^2`)}` : `${shellQuote(wt)} ${shellQuote(storyBranch)}`}`];
      return pre([first, ...add, ...rest]);
    }
    if (judged) {
      try {
        fs.mkdirSync(path.dirname(rerunFile()), { recursive: true });
        fs.writeFileSync(rerunFile(), JSON.stringify({ tip: judged, merge: mergeSha }));
      } catch (err) {
        notices.push(`the note of this rerun could not be written: ${err.message}`);
      }
    }
    // An item a person set aside stays set aside: its test can pass, its state is theirs.
    const settle = (post = {}) => {
      const now = readJson(stateFile)?.stories?.[id]?.state;
      if (now !== 'Escalated' && now !== 'Parking Lot') return finish({ mergeSha, resumed: true, judged, branchGone, ...post });
      return stopped('state', [`${id} is in state "${now}" and stays there${post.postMerge ? `; its post-merge test result is ${post.postMerge}` : ''}; to finish it, first run update_state.mjs ${id} "QA Passed"`, ...(post.post?.must ?? [])], mergeSha, 'finish teardown and state');
    };
    const due = readDue(root, mergeDir, sprintId, id, sprintBranch);
    if (!due) return settle();
    const config = readConfig();
    const blocked = config.error ? [config.error]
      : revParse(root, 'MERGE_HEAD') !== null ? ['a merge is already in progress in the main checkout']
        : authoredChanges() ?? looseFix(due) ?? toSprintBranch();
    if (blocked) return stopped('post-merge-test', blocked, mergeSha, 'repeat its post-merge test and finish');
    if (due.damaged) notices.push(`the record of the due test could not be read, so the suites of every merge of ${id} were run: ${dueFile(mergeDir, sprintId, id)}`);
    const at = revParse(root, 'HEAD');
    const t = await testLanded({ mergeSha, merges: due.merges.length ? due.merges : [mergeSha], config, repeatedAt: at });
    return t.outcome ?? settle({ repeated: `post-merge test repeated at ${at}, then teardown and state`, ...t });
  };

  // 2. One merge at a time, then finish or undo what a killed one left, then the preconditions.
  const mergeDir = mergeDirOf(root);
  fs.mkdirSync(mergeDir, { recursive: true });
  const lockPath = path.join(mergeDir, 'lock');
  try {
    acquireLock(lockPath, { maxAgeMs: Infinity, hint: `; if that pid is not a merge, delete ${lockPath}` });
  } catch (err) {
    return pre([err.message]);
  }
  const recovered = recoverMerge(root, mergeDir, id);
  if (recovered.refusal) return pre(recovered.refusal);
  notices.push(...recovered.notices);
  const state = readJson(stateFile);
  if (!state || !state.stories || !state.stories[id]) return pre([`${stateFile} is missing or has no entry for ${id}`]);
  const hasBranch = (b) => lookUp(root, ['show-ref', '--verify', '--quiet', `refs/heads/${b}`]).status === 0;
  if (!hasBranch(sprintBranch)) return pre([`branch ${sprintBranch} does not exist`]);
  let due;
  try {
    due = readDue(root, mergeDir, sprintId, id, sprintBranch);
  } catch (err) {
    return fail('merge', MERGE_EXIT.PRECONDITION, [`the landed merges of ${id} could not be checked, so nothing was merged: ${err.message}`]);
  }
  if (!hasBranch(storyBranch)) {
    const landedSha = findStoryMerge(root, sprintBranch, id, null) ?? due?.merges.at(-1); // a run that failed at `state` deleted the branch
    if (landedSha) return resume({ mergeSha: landedSha, branchGone: true });
    return pre([`branch ${storyBranch} does not exist`]);
  }
  // Read once: teardown removes the branch only while it is still here.
  const tip = revParse(root, `refs/heads/${storyBranch}`);
  const ahead = Number(mustGit(root, ['rev-list', '--count', `${sprintBranch}..${tip}`]));
  if (!(ahead > 0)) {
    const noted = readJson(rerunFile());
    const landedSha = (tip ? findStoryMerge(root, sprintBranch, id, tip) : null) ?? due?.merges.at(-1)
      ?? (tip && noted?.tip === tip && onBranch(root, noted.merge, sprintBranch) ? noted.merge : null);
    if (landedSha) return resume({ mergeSha: landedSha, judged: tip });
    return pre([`${storyBranch} is not ahead of ${sprintBranch}`]);
  }
  // A person set it aside: a first or follow-up merge must not lift that either (a rerun keeps it in `settle`).
  const setAside = state.stories[id].state;
  if (setAside === 'Escalated' || setAside === 'Parking Lot') {
    return pre([`${id} is in state "${setAside}" and stays there, so nothing was merged; when the owner wants it merged, first run update_state.mjs ${id} "QA Passed"`]);
  }
  const atStart = markerConflict(root, sprintId);
  if (atStart) return pre([atStart]);
  if (revParse(root, 'MERGE_HEAD') !== null) return pre(['a merge is already in progress in the main checkout']);
  if (!fs.existsSync(worktree) || !fs.statSync(worktree).isDirectory()) return pre([`worktree does not exist: ${worktree}`]);

  const authored = authoredChanges();
  if (authored) return pre(authored);
  const broken = brokenLink();
  if (broken) return pre(broken);
  const wtReal = statusEntries(worktree).filter((e) => !isWorktreeResidue(e));
  if (wtReal.length) return pre(['uncommitted work in the worktree:', ...wtReal.map((e) => `  ${e.status} ${e.path}`)]);

  // Nested integration guard (opt-in): when required, block the legacy outer
  // merge EARLY — before checking out sprintBranch, before the
  // pre-merge scan — so a project that opts into this guard gets no outer
  // fallback and no outer side effects, ever, regardless of the gate's verdict.
  // A refusal fails the check; a pass has nothing yet to land it (no Workflow
  // authorization step is implemented by this prerequisite), so it stops here
  // too, naming the sealed, non-landing verified candidate it prepared.
  if (isNestedIntegrationGuardRequired(root)) {
    let gate;
    try {
      gate = await enforceNestedIntegrationGuard({ root, scriptDir, id, candidateRef: storyBranch });
    } catch (err) {
      return fail('nested-integration-guard', MERGE_EXIT.CHECK_FAILED, [err.message]);
    }
    const s = gate.sealed;
    return fail('nested-integration-guard', MERGE_EXIT.PRECONDITION, [
      `nested integration guard verified candidate ${s.candidateSha} (${s.branch}) for ${s.itemId} against base ${s.baseRevision} (${s.baseRef}); merge-tree ${s.mergeTreeSha}`,
      'no Workflow authorization step is configured to land this candidate — refusing the legacy outer merge (no outer fallback, no outer side effects) until one is',
    ]);
  }

  const config = readConfig();
  if (config.error) return pre([config.error]);
  const { baseline, gate, qaTest, prebuild, postTest, limit, scopesOn } = config;
  const checked = revParse(root, `refs/heads/${storyBranch}`);
  const sel = scopesOn ? select(config, [`${sprintBranch}...${checked}`]) : null;
  if (sel) tellSelection(sel);

  // 3. Pre-merge check: each suite on its own, then the scan (typecheck, patterns), which records what the suites said.
  log(`pre-merge check for ${id}`);
  const reportFile = path.join(worktree, '.cleargate', 'reports', 'pre-qa-scan.txt');
  fs.rmSync(reportFile, { force: true });
  const testLog = path.join(worktree, '.cleargate', 'reports', 'pre-merge-test.txt');
  fs.rmSync(testLog, { force: true });
  const saveLog = (text) => { fs.mkdirSync(path.dirname(testLog), { recursive: true }); fs.writeFileSync(testLog, text); };
  const steps = scopeSteps(sel ? sel.scopes : null, qaTest).map((s) => ({ ...s, missing: missingTarget(worktree, s.command) }));
  // The scan starts first: typecheck may build what the tests need. Its last check, `test`, waits for what the suites
  // say instead of running them again. When none can run it gets the command itself.
  const relayed = steps.some((s) => !s.missing);
  const relay = path.join(path.dirname(testLog), 'pre-merge-test.sh');
  const [ready, done] = [`${relay}.ready`, `${relay}.exit`];
  const scanEnv = { ...env, CLEARGATE_SCAN_NO_LANE_ROUTING: '1' };
  delete scanEnv.CLEARGATE_QA_TEST_COMMAND;
  if (relayed) {
    for (const f of [ready, done]) fs.rmSync(f, { force: true });
    fs.mkdirSync(path.dirname(relay), { recursive: true });
    fs.writeFileSync(relay, `: > ${shellQuote(ready)}\nwhile [ ! -e ${shellQuote(done)} ]; do sleep 0.1; done\ncat ${shellQuote(testLog)}\nexit "$(cat ${shellQuote(done)})"\n`);
    scanEnv.CLEARGATE_QA_TEST_COMMAND = `sh ${shellQuote(relay)}`;
  } else if (scopesOn) scanEnv.CLEARGATE_QA_TEST_COMMAND = scopeCommand(sel.scopes); // empty = run no test (NOT TESTED)
  let over = false;
  const reached = (async () => { while (!over && !fs.existsSync(ready)) await sleep(50); })();
  const scanning = shell(`bash ${[path.join(scriptDir, 'pre_gate_runner.sh'), 'qa', worktree, storyBranch].map(shellQuote).join(' ')}`, root,
    // the scan only runs a long command when a test command is set (G6)
    (scopesOn ? sel.scopes.length > 0 : qaTest) ? limit.ms : SPAWN_TIMEOUT_MS, { env: scanEnv, until: relayed ? reached : undefined })
    .finally(() => { over = true; });
  const early = relayed ? await Promise.race([scanning, reached.then(() => null)]) : await scanning;
  const cannot = early && (early.timedOut || early.overflow || early.status > 1);
  let runs = [];
  let firstVerdicts = [];
  try {
    runs = cannot ? steps.map((s) => ({ ...s, skipped: s.missing ? 'n/a' : 'not run', status: null, text: '', verdict: { why: s.missing ? 'n/a' : 'not run' } })) : await runSteps('pre-merge', steps, worktree, config);
    firstVerdicts = verdictLines('pre-merge', runs, limit, testLog);
    if (steps.length) saveLog(`${logText(runs)}\n${firstVerdicts.join('\n')}\n`);
  } finally {
    const bad = runs.find((r) => r.status !== 0 && r.skipped !== 'n/a');
    if (relayed) { fs.writeFileSync(`${done}.tmp`, String(runs.length === 0 ? 1 : bad ? bad.status ?? 1 : 0)); fs.renameSync(`${done}.tmp`, done); }
  }
  const scan = await scanning;
  const refused = (output, must) => buildResult({ id, step: 'pre-merge', exit: MERGE_EXIT.CHECK_FAILED, tail: fitTail({ output, notices, must }) });
  if (scan.timedOut) return refused(lines(scan.text), [...firstVerdicts, timedOutLine('pre-merge scan', limit)]);
  if (scan.status !== 0 && scan.status !== 1) return pre([`the pre-merge scan could not run (exit ${scan.status})`, ...lines(scan.text)]);
  let fails = [];
  let unread = false; // the scan failed and its report names no check
  if (scan.status === 1) {
    fails = parseScanReport(fs.existsSync(reportFile) ? fs.readFileSync(reportFile, 'utf8') : '').fails;
    unread = fails.length === 0;
  }
  const dbgIdx = fails.findIndex((f) => f.check === 'debug_patterns');
  const patterns = Array.isArray(gate.qa?.debug_patterns) ? gate.qa.debug_patterns.filter((p) => typeof p === 'string' && p !== '') : [];
  if (dbgIdx >= 0 && patterns.length > 0) {
    const { hits, error } = changedFileDebugHits({ worktree, base: sprintBranch, story: storyBranch, patterns });
    if (error) {
      fails[dbgIdx] = { ...fails[dbgIdx], tail: [...fails[dbgIdx].tail, `changed-file check could not run: ${error}`] };
    } else if (hits.length === 0) {
      fails = fails.filter((_, i) => i !== dbgIdx);
    } else {
      fails[dbgIdx] = {
        check: 'debug_patterns',
        line: `[FAIL] debug_patterns: hits in files this item changed (vs ${sprintBranch})`,
        tail: hits.slice(0, 10),
      };
    }
  }
  // The scan's own `test` result only counts when it ran the command itself; else the verdicts below decide.
  const others = fails.filter((f) => !(relayed && f.check === 'test'));
  // A suite with a new failure runs once more, alone; one that found the budget spent gets its first run here.
  const again = others.length || unread ? [] : runs.filter((r) => r.verdict.retry || r.skipped === 'not run');
  const second = again.length ? await runSteps('pre-merge', again.map(({ name, command }) => ({ name, command })), worktree, config) : [];
  const final = runs.map((r) => second[again.indexOf(r)] ?? r);
  if (second.length) saveLog(`${logText(runs)}\n${firstVerdicts.join('\n')}\n== rerun\n${logText(second)}\n`);
  const testFailed = final.some((r) => !r.verdict.ok);
  if (unread || others.length || testFailed) {
    const names = [...new Set([...others.map((f) => f.check), ...(testFailed ? ['test'] : [])])].join(', ') || 'scan';
    const must = [
      ...others.map((f) => f.line),
      ...(testFailed ? [`[FAIL] test: see ${testLog}`] : []),
      ...(second.length ? verdictLines('pre-merge', final, limit, testLog) : firstVerdicts),
    ];
    if (state.stories[id].lane === 'fast') {
      const d = run('node', [path.join(scriptDir, 'update_state.mjs'), id, '--lane-demote', `pre-merge check failed: ${names}`], {
        cwd: root, env: { ...env, CLEARGATE_STATE_FILE: stateFile },
      });
      if (d.status !== 0) must.push(`lane demotion failed (exit ${d.status}): ${d.text.trim()}`);
    }
    return refused(unread ? lines(scan.text) : [...others.flatMap((f) => f.tail.map((l) => `  | ${l}`)), ...outputOf(final)], must);
  }
  // Said once for the merge, and only when it goes ahead: the suites that failed on something new and then did not.
  const flaky = again.filter((r) => r.verdict.retry);
  if (flaky.length) {
    const ids = flaky.flatMap((r) => r.verdict.names);
    const named = flaky.map((r) => r.name).filter(Boolean);
    const which = named.length === 1 ? ` (${named[0]})` : named.length > 1 ? ` (rerun: ${named.join(', ')})` : '';
    notices.push(`pre-merge test failed once and passed on rerun${which}: ${ids.length ? ids.slice(0, 3).join('; ') : lastLine(flaky[0].text) || 'no failing id named'}`);
  }

  // 4 and 5. Check out the sprint branch, merge, build, test.
  const blocked = toSprintBranch();
  if (blocked) return pre(blocked);
  const testDue = prebuild !== '' || (scopesOn ? sel.scopes.length > 0 : postTest !== '');
  const landed = landMerge({ root, dir: mergeDir, id, sprintId, sprintBranch, storyBranch, worktree, testDue, checked });
  if (!landed.mergeSha) {
    return fail('merge', landed.exit, landed.tail, landed.conflicts ? { conflict_files: landed.conflicts } : {});
  }
  notices.push(...landed.notices);
  said = landed.said;
  for (const line of said) log(line);
  const tested = await testLanded({ mergeSha: landed.mergeSha, config });
  return tested.outcome ?? finish({ mergeSha: landed.mergeSha, resumed: false, judged: checked, ...tested });
}

/** The folder a command needs and the worktree lacks (the rule of resolve_check_target in pre_gate_common.sh), or ''. */
function missingTarget(worktree, cmd) {
  const dir = (/(?:^|\s)--prefix\s+(\S+)/.exec(cmd) ?? /^\s*cd\s+(\S+)\s*&&/.exec(cmd))?.[1] ?? '';
  if (!dir || /^\/|[$"'\\]/.test(dir)) return '';
  return fs.statSync(path.join(worktree, dir), { throwIfNoEntry: false })?.isDirectory() ? '' : dir;
}

function parseArgs(argv) {
  let id = null;
  let sprint = null;
  let worktree;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--sprint') sprint = argv[++i];
    else if (a === '--worktree') worktree = argv[++i];
    else if (a.startsWith('--') || id !== null) return null;
    else id = a;
  }
  if (!id || !sprint) return null;
  const ids = extractWorkItemIds(id);
  if (ids.length !== 1 || ids[0] !== id) return null;
  try { sprintBranchFor(sprint); } catch { return null; }
  return { id, sprintId: sprint, worktreeArg: worktree };
}

async function main(argv) {
  const args = parseArgs(argv);
  if (!args) {
    process.stderr.write(USAGE);
    process.stdout.write(`${JSON.stringify(buildResult({ id: null, step: 'precondition', exit: MERGE_EXIT.PRECONDITION, tail: USAGE.trimEnd().split('\n') }))}\n`);
    return MERGE_EXIT.PRECONDITION;
  }
  let result;
  // Reached only before the merge: after it, finish() catches and names its step.
  try {
    result = await mergeStory({ ...args, env: process.env });
  } catch (err) {
    result = buildResult({ id: args.id, step: 'precondition', exit: MERGE_EXIT.PRECONDITION, tail: [`unexpected error: ${err.message}`] });
  }
  await new Promise((done) => { process.stdout.write(`${JSON.stringify(result)}\n`, done); }); // process.exit cuts a pipe at 64 KB
  return result.exit;
}

function isMainModule() {
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  // A caller that stops reading must not turn the merge's exit code into a crash.
  for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
