/**
 * sprint-finish.mjs — STORY-066-17. The sprint finish run by close_sprint.mjs: its plan at
 * Step 2.8 (read-only; also the Gate 4 prompt's "On --assume-ack close will: …" line) and the
 * finish itself at Step 7.8 on the ack.
 *
 * One sequence for both layouts:
 *   plain    — close runs in the checkout on sprint/S-NN and no checkout has main: commit
 *              there, merge in a temporary worktree (the checkout never leaves sprint/S-NN
 *              while the merge runs), then `git checkout main` there and delete the branch,
 *              or keep it and stay (--keep-branch / sprint_close.keep_branch).
 *   worktree — close runs in a worktree on sprint/S-NN and the parent checkout has main:
 *              commit in the worktree, `git -C <parent> merge`, keep the branch (the session
 *              worktree still has it checked out) and print its delete command.
 *
 * BUG-140/BUG-159: the commit stages only the paths it is given (stagePaths, `commit --only`): close passes the
 * files it wrote plus the closing sprint's run record (sprintRecordPaths: no markers, no sentinels); ignored
 * files are skipped. Other dirty files stay uncommitted; the warning names up to ten and skips per-run markers of any sprint.
 *
 * Exports: listWorktrees(root), planFinish({ root, sprintBranch, keepBranch }), runFinish(plan, { sprintId, paths }),
 * stagePaths(root, paths), isRunMarker(rel), sprintRecordPaths(root, sprintDirRel), branchFate(...), snapshotDirty(root), changedPaths(before, after).
 * git runs through spawnSync argv arrays, with GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE dropped
 * (a hook-exported GIT_DIR would retarget `git -C`). Nothing here throws. Never --no-verify.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const MAIN = 'main';
const GIT_ENV_DROP = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX'];
const MAX_BUFFER = 32 * 1024 * 1024;
const TMP_WORKTREE = 'a temporary worktree';

/**
 * @typedef {{ path: string, head: string | null, branch: string | null, detached: boolean, bare: boolean }} Worktree
 * @typedef {{
 *   ok: boolean, unavailable: boolean, error: string | null, details: string[], resolve: string | null,
 *   warnings: string[], root: string, sprintBranch: string, rootBranch: string | null,
 *   mainAt: string | null, mergeIn: string | null, keepBranch: boolean, fate: string, checkoutMain: boolean,
 *   merged: boolean, keepAt: string | null, active: string | null, text: string,
 * }} FinishPlan
 * @typedef {{
 *   ok: boolean, lines: string[], warnings: string[], errors: string[], commitSha: string | null,
 *   mergeSha: string | null, keptAt: string | null, kept: boolean, branchDeleted: boolean,
 * }} FinishResult
 */

/** `git -C <cwd> <args>`; never throws. */
function git(cwd, args, input) {
  const env = { ...process.env };
  for (const k of GIT_ENV_DROP) delete env[k];
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env, maxBuffer: MAX_BUFFER, ...(input === undefined ? {} : { input }) });
  const stdout = r.stdout ?? '';
  const stderr = r.stderr ?? '';
  return { status: r.error ? 127 : (r.status ?? 1), stdout, stderr, text: stdout + stderr };
}

/** Real path when it exists (git prints real paths: /tmp → /private/tmp), else resolved. */
function real(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** Non-empty lines with trailing whitespace trimmed; a leading space is kept (porcelain ` M x`). */
function lines(s) {
  return String(s).split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l !== '');
}

/**
 * `git status --porcelain=v1 -z` output as `{ xy, path }` entries; a rename or copy's origin path
 * (the field after it) is skipped.
 */
function parsePorcelainZ(out) {
  const fields = out.split('\0');
  const entries = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.length < 4) continue;
    const xy = f.slice(0, 2);
    entries.push({ xy, path: f.slice(3) });
    if (/[RC]/.test(xy)) i++;
  }
  return entries;
}

/** `sprint/S-01` → `SPRINT-01` (the derivation close_sprint.mjs Step 2.8 inverts). */
function sprintIdOf(sprintBranch) {
  const m = /^sprint\/S-(\d{2,3})$/.exec(sprintBranch);
  return m ? `SPRINT-${m[1]}` : null;
}

function readActive(root) {
  try {
    return fs.readFileSync(path.join(root, '.cleargate', 'sprint-runs', '.active'), 'utf8').trim();
  } catch {
    return null;
  }
}

/**
 * Every worktree of the repository that holds `root`, from `git worktree list --porcelain`.
 * `branch` is the short name (`main`, `sprint/S-01`), null when detached; paths are real paths.
 * @param {string} root
 * @returns {Worktree[] | null} null when git fails
 */
export function listWorktrees(root) {
  const r = git(root, ['worktree', 'list', '--porcelain']);
  if (r.status !== 0) return null;
  /** @type {Worktree[]} */
  const out = [];
  /** @type {Worktree | null} */
  let cur = null;
  for (const line of r.stdout.split('\n')) {
    if (line.startsWith('worktree ')) {
      cur = { path: real(line.slice('worktree '.length)), head: null, branch: null, detached: false, bare: false };
      out.push(cur);
    } else if (cur && line.startsWith('HEAD ')) {
      cur.head = line.slice('HEAD '.length);
    } else if (cur && line.startsWith('branch ')) {
      cur.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
    } else if (cur && line === 'detached') {
      cur.detached = true;
    } else if (cur && line === 'bare') {
      cur.bare = true;
    }
  }
  return out;
}

/**
 * Step 2.8 (read-only): can the finish run, where does it commit and merge, and the Gate 4 text.
 * `unavailable` = git or a ref is missing (close fails open, as before). `ok: false` without
 * `unavailable` = a refusal: `error`, `details` (one line each) and `resolve` name it.
 * @param {{ root: string, sprintBranch: string, keepBranch?: boolean }} args  sprintBranch is the short name, e.g. `sprint/S-01`
 * @returns {FinishPlan}
 */
export function planFinish({ root, sprintBranch, keepBranch = false }) {
  const rootReal = real(root);
  /** @type {FinishPlan} */
  const plan = {
    ok: false, unavailable: false, error: null, details: [], resolve: null, warnings: [],
    root: rootReal, sprintBranch, rootBranch: null, mainAt: null, mergeIn: null,
    keepBranch, fate: 'delete', checkoutMain: false, merged: false, keepAt: null, active: null, text: '',
  };
  const unavailable = (error) => Object.assign(plan, { unavailable: true, error });
  const refuse = (error, details, resolve) => Object.assign(plan, { error, details, resolve });

  const top = git(rootReal, ['rev-parse', '--show-toplevel']);
  if (top.status !== 0 || real(top.stdout.trim()) !== rootReal) {
    return unavailable(`${rootReal} is not the top of a git checkout`);
  }
  for (const ref of [`refs/heads/${sprintBranch}`, `refs/heads/${MAIN}`]) {
    if (git(rootReal, ['rev-parse', '--verify', '--quiet', ref]).status !== 0) return unavailable(`${ref} not found`);
  }
  const wts = listWorktrees(rootReal);
  if (wts === null) return unavailable('git worktree list failed');

  const here = wts.find((w) => w.path === rootReal);
  plan.rootBranch = here ? here.branch : null;
  const mainWt = wts.find((w) => w.branch === MAIN);
  plan.mainAt = mainWt ? mainWt.path : null;
  // null mergeIn = a temporary worktree (plain layout: no checkout has main).
  plan.mergeIn = plan.mainAt;
  const holder = wts.find((w) => w.branch === sprintBranch);
  plan.fate = branchFate({ keepBranch, root: rootReal, mainAt: plan.mainAt, holder: holder ? holder.path : null });
  // switch-delete: after the merge root checks out main, so root stops holding the branch.
  plan.checkoutMain = plan.fate === 'switch-delete';
  plan.keepAt = plan.fate === 'keep-held' ? holder.path : null;
  plan.active = readActive(rootReal);

  // 1. Mergeability: already an ancestor, else a clean merge-tree.
  const anc = git(rootReal, ['merge-base', '--is-ancestor', `refs/heads/${sprintBranch}`, `refs/heads/${MAIN}`]);
  if (anc.status === 0) {
    plan.merged = true;
  } else if (anc.status !== 1) {
    return unavailable(`git merge-base exited ${anc.status}${lines(anc.stderr)[0] ? `: ${lines(anc.stderr)[0]}` : ''}`);
  } else {
    const mt = git(rootReal, ['merge-tree', '--write-tree', '--name-only', '--no-messages', `refs/heads/${MAIN}`, `refs/heads/${sprintBranch}`]);
    const out = lines(mt.stdout);
    if (mt.status === 1 && /^[0-9a-f]{40,64}$/.test(out[0] ?? '')) {
      return refuse(
        `${sprintBranch} does not merge cleanly into ${MAIN}; conflicting paths:`,
        [...new Set(out.slice(1))],
        `merge ${MAIN} into ${sprintBranch} and resolve the conflicts`,
      );
    }
    if (mt.status !== 0) {
      plan.warnings.push(
        `git merge-tree --write-tree is unavailable (git 2.38 or newer; ${lines(mt.text)[0] ?? `exit ${mt.status}`}); ` +
        'the mergeability pre-check is skipped and Step 7.8 aborts the merge on a conflict',
      );
    }
  }

  // 2. The checkout that receives the merge, when it is not the one close commits in first (D-2).
  if (plan.mainAt !== null && plan.mainAt !== rootReal) {
    if (!fs.existsSync(plan.mainAt)) {
      return refuse(`${plan.mainAt} has ${MAIN} checked out but no longer exists`, [], 'run git worktree prune');
    }
    const st = git(plan.mainAt, ['status', '--porcelain', '--untracked-files=no']);
    if (st.status !== 0) return unavailable(`git status failed in ${plan.mainAt}`);
    const dirty = lines(st.stdout);
    if (dirty.length > 0) {
      return refuse(
        `${plan.mainAt} has ${MAIN} checked out and receives the merge, but it has tracked changes:`,
        dirty,
        `commit or discard the changes in ${plan.mainAt}`,
      );
    }
  }

  // 3. Where the close artefacts are committed (D-3).
  if (plan.rootBranch === null) {
    return refuse(
      `${rootReal} is on a detached HEAD; the finish commits the close artefacts on ${sprintBranch} or ${MAIN}`,
      [],
      `check out ${sprintBranch} in ${rootReal}`,
    );
  }
  if (plan.rootBranch !== sprintBranch && plan.rootBranch !== MAIN) {
    return refuse(
      `${rootReal} is on ${plan.rootBranch}; the finish commits the close artefacts on ${sprintBranch} or ${MAIN}`,
      [],
      `check out ${sprintBranch} in ${rootReal}`,
    );
  }

  plan.ok = true;
  plan.text = finishText(plan);
  return plan;
}

/**
 * What the finish does with sprint/S-NN: keep-asked (--keep-branch), delete (nobody holds it),
 * switch-delete (root holds it and no checkout has main: root checks out main, then the branch is
 * deleted), keep-held (another checkout holds it, or root does and main is checked out elsewhere).
 * @param {{ keepBranch: boolean, root: string, mainAt: string | null, holder: string | null }} a
 * @returns {'keep-asked' | 'keep-held' | 'switch-delete' | 'delete'}
 */
export function branchFate({ keepBranch, root, mainAt, holder }) {
  if (keepBranch) return 'keep-asked';
  if (holder === null) return 'delete';
  if (holder === root && mainAt === null) return 'switch-delete';
  return 'keep-held';
}

/** The Gate 4 line (Requirement 5). */
function finishText(p) {
  const where = p.mainAt ?? TMP_WORKTREE;
  const id = sprintIdOf(p.sprintBranch);
  const active = p.active === null
    ? 'leave .active (absent)'
    : p.active === id
      ? `clear .active (reads ${id})`
      : `leave .active (reads ${p.active === '' ? 'nothing' : p.active})`;
  const branch = p.fate === 'keep-asked'
    ? `keep (asked) ${p.sprintBranch}`
    : p.fate === 'keep-held'
      ? `keep (checked out at ${p.keepAt ?? p.root}) ${p.sprintBranch}`
      : p.fate === 'switch-delete'
        ? `check out ${MAIN} in ${p.root}, then delete ${p.sprintBranch}`
        : `delete ${p.sprintBranch}`;
  return `On --assume-ack close will: commit close artefacts on ${p.rootBranch} in ${p.root}; ` +
    `merge ${p.sprintBranch} into ${MAIN} in ${where}; ${active}; ${branch}.`;
}

/**
 * Stage exactly `paths` (repo-relative; what close wrote). Drops duplicates, absolute and `..` paths,
 * paths that neither exist nor are known to git (a never-created or already-removed-and-untracked file
 * fails `git add`), and untracked paths git ignores (`git add` exits 1 on them). A path in HEAD only
 * (not on disk, not in the index: its deletion is already staged) skips `git add` but stays in `staged`.
 * @param {string} root
 * @param {string[]} paths
 * @returns {{ ok: boolean, staged: string[], skipped: string[], error: string | null, out: string }}
 */
export function stagePaths(root, paths) {
  const skipped = [];
  const cand = [];
  for (const p of [...new Set(paths)]) {
    if (typeof p !== 'string' || p === '' || path.isAbsolute(p) || p.split(/[\\/]/).includes('..')) skipped.push(p);
    else cand.push(p);
  }
  if (cand.length === 0) return { ok: true, staged: [], skipped, error: null, out: '' };
  const inIndex = new Set(git(root, ['ls-files', '-z', '--cached', '--']).stdout.split('\0').filter(Boolean));
  const inHead = new Set();
  const head = git(root, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--']);
  if (head.status === 0) for (const p of head.stdout.split('\0')) if (p) inHead.add(p);
  const present = [];
  const stagedDeletions = [];
  for (const p of cand) {
    let exists = false;
    try {
      fs.lstatSync(path.join(root, p));
      exists = true;
    } catch { /* absent */ }
    if (exists || inIndex.has(p)) present.push(p);
    else if (inHead.has(p)) stagedDeletions.push(p);
    else skipped.push(p);
  }
  const untracked = present.filter((p) => !inIndex.has(p));
  const ignored = new Set();
  if (untracked.length > 0) {
    const ci = git(root, ['check-ignore', '-z', '--stdin'], untracked.join('\0') + '\0');
    if (ci.status === 0) for (const p of ci.stdout.split('\0')) if (p) ignored.add(p);
  }
  const toAdd = present.filter((p) => !ignored.has(p));
  for (const p of present) if (ignored.has(p)) skipped.push(p);
  const staged = [...toAdd, ...stagedDeletions];
  if (toAdd.length === 0) return { ok: true, staged, skipped, error: null, out: '' };
  const add = git(root, ['--literal-pathspecs', 'add', '-A', '--', ...toAdd]);
  if (add.status !== 0) return { ok: false, staged: [], skipped, error: 'git add failed', out: add.text };
  return { ok: true, staged, skipped, error: null, out: '' };
}

const RUN_MARKER_RE = /^\.cleargate\/sprint-runs\/[^/]+\/(?:\.processed-[^/]*|\.item-view-[^/]*|\.qa-context-[^/]*|\.script-incidents(?:\/.*)?)$/;
const RUN_SENTINEL_RE = /^\.cleargate\/sprint-runs\/[^/]+\/(?:\.pending-task-[^/]*|\.dispatch-[^/]*)$/; // private

/** BUG-159: a per-run marker (repo-relative '/' path). Sentinels are NOT markers. */
export function isRunMarker(rel) {
  return typeof rel === 'string' && RUN_MARKER_RE.test(rel);
}

/**
 * BUG-159: the closing sprint's own record: what git shows modified, staged or untracked under
 * sprintDirRel, minus markers and sentinels. Sorted repo-relative paths; [] on bad input or git failure.
 * @param {string} root
 * @param {string} sprintDirRel
 * @returns {string[]}
 */
export function sprintRecordPaths(root, sprintDirRel) {
  if (typeof sprintDirRel !== 'string') return [];
  const dir = sprintDirRel.replace(/\/+$/, '');
  if (dir === '' || path.isAbsolute(dir) || dir.split(/[\\/]/).includes('..')) return [];
  const out = new Set();
  const ls = git(root, ['--literal-pathspecs', 'ls-files', '-z', '-m', '-o', '--exclude-standard', '--', dir]);
  if (ls.status !== 0) return [];
  for (const p of ls.stdout.split('\0')) if (p) out.add(p);
  const cached = git(root, ['--literal-pathspecs', 'diff', '--cached', '--name-only', '-z', '--no-renames', '--', dir]);
  if (cached.status === 0) for (const p of cached.stdout.split('\0')) if (p) out.add(p);
  return [...out].filter((p) => !isRunMarker(p) && !RUN_SENTINEL_RE.test(p)).sort();
}

/**
 * Dirty paths under .cleargate as a Map of path to `XY:<blob|->`, so a path an earlier snapshot already
 * showed dirty still reads as changed when a child step rewrites it. null when git fails.
 * @param {string} root
 * @returns {Map<string, string> | null}
 */
export function snapshotDirty(root) {
  const st = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.cleargate']);
  if (st.status !== 0) return null;
  const entries = parsePorcelainZ(st.stdout);
  const existing = entries.filter((e) => fs.existsSync(path.join(root, e.path)));
  const blobs = new Map();
  if (existing.length > 0) {
    const h = git(root, ['hash-object', '--stdin-paths'], existing.map((e) => path.join(root, e.path)).join('\n') + '\n');
    if (h.status === 0) {
      const hs = lines(h.stdout);
      existing.forEach((e, i) => blobs.set(e.path, hs[i] ?? '-'));
    }
  }
  const m = new Map();
  for (const e of entries) m.set(e.path, `${e.xy}:${blobs.get(e.path) ?? '-'}`);
  return m;
}

/**
 * Paths whose snapshot value differs, appears or disappears between two snapshotDirty maps.
 * @param {Map<string, string> | null} before
 * @param {Map<string, string> | null} after
 * @returns {string[]}
 */
export function changedPaths(before, after) {
  if (!before || !after) return [];
  const out = [];
  for (const [p, v] of after) if (before.get(p) !== v) out.push(p);
  for (const p of before.keys()) if (!after.has(p)) out.push(p);
  return out;
}

/**
 * Step 7.8 on the ack: commit → merge → verify → branch. Never throws; never --no-verify.
 * The commit holds only `paths` (the files close wrote plus the closing sprint's run record), minus ignored files; the merge runs in the checkout that has main,
 * or in a temporary worktree when none does, so root never leaves the sprint branch during it.
 * @param {FinishPlan} plan  an ok plan from planFinish
 * @param {{ sprintId: string, paths?: string[] }} opts
 * @returns {FinishResult}
 */
export function runFinish(plan, { sprintId, paths = [] }) {
  /** @type {FinishResult} */
  const res = {
    ok: false, lines: [], warnings: [], errors: [], commitSha: null,
    mergeSha: null, keptAt: null, kept: false, branchDeleted: false,
  };
  const fail = (msg, out) => {
    res.errors.push(msg, ...lines(out ?? '').map((l) => `| ${l}`));
    return res;
  };
  if (!plan || !plan.ok) return fail('no finish plan: Step 2.8 did not pass');
  const { root, sprintBranch } = plan;

  // a. Commit the paths close wrote in the checkout close runs in.
  const head = git(root, ['symbolic-ref', '-q', '--short', 'HEAD']);
  if (head.status !== 0) return fail(`${root} is on a detached HEAD; check out ${sprintBranch} and re-run the ack pass`);
  const onBranch = head.stdout.trim();
  const sp = stagePaths(root, paths);
  if (!sp.ok) return fail(`${sp.error} in ${root}`, sp.out);
  const staged = sp.staged;
  const quiet = staged.length === 0
    ? { status: 0, text: '' }
    : git(root, ['--literal-pathspecs', 'diff', '--cached', '--quiet', '--', ...staged]);
  if (quiet.status === 1) {
    const c = git(root, ['--literal-pathspecs', 'commit', '--only', '-m', `chore(${sprintId}): close — sprint_status Completed, close artefacts`, '--', ...staged]);
    if (c.status !== 0) {
      return fail(`git commit failed in ${root} (a pre-commit hook?); fix the cause and re-run the ack pass, never with --no-verify`, c.text);
    }
    res.commitSha = git(root, ['rev-parse', 'HEAD']).stdout.trim();
    res.lines.push(`Step 7.8: committed close artefacts on ${onBranch} at ${res.commitSha}`);
  } else if (quiet.status === 0) {
    res.lines.push(`Step 7.8: no close artefacts to commit on ${onBranch}`);
  } else {
    return fail(`git diff --cached failed in ${root}`, quiet.text);
  }
  const st = git(root, ['status', '--porcelain=v1', '-z']);
  if (st.status === 0) {
    const mine = new Set(staged);
    const left = parsePorcelainZ(st.stdout).map((e) => e.path).filter((p) => !mine.has(p) && !isRunMarker(p));
    if (left.length > 0) {
      res.warnings.push(
        `files close did not write were left uncommitted: ${left.slice(0, 10).join(', ')}` +
        (left.length > 10 ? ` (+${left.length - 10} more)` : ''),
      );
    }
  }

  // b. Merge in the checkout that has main; with none, in a temporary worktree (root stays put).
  let into = plan.mergeIn;
  let tmp = null;
  let m;
  const cleanup = () => {
    if (tmp === null) return;
    const rm = git(root, ['worktree', 'remove', '--force', tmp]);
    if (rm.status !== 0) {
      try {
        fs.rmSync(tmp, { recursive: true, force: true });
      } catch { /* best effort */ }
      git(root, ['worktree', 'prune']);
    }
  };
  const where = plan.mergeIn ?? TMP_WORKTREE;
  try {
    if (into === null) {
      tmp = real(fs.mkdtempSync(path.join(os.tmpdir(), 'cleargate-finish-')));
      const add = git(root, ['worktree', 'add', '--quiet', tmp, MAIN]);
      if (add.status !== 0) {
        try {
          fs.rmSync(tmp, { recursive: true, force: true });
        } catch { /* best effort */ }
        tmp = null;
        return fail(`git worktree add for the ${MAIN} merge failed in ${root}`, add.text);
      }
      into = tmp;
    }
    m = git(into, ['merge', '--no-ff', '-m', `merge: ${sprintBranch} → ${MAIN}`, sprintBranch]);
    if (m.status !== 0) {
      const files = lines(git(into, ['diff', '--name-only', '--diff-filter=U']).stdout);
      if (git(into, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).status === 0) git(into, ['merge', '--abort']);
      return fail(
        files.length > 0
          ? `merging ${sprintBranch} into ${MAIN} in ${where} conflicted on: ${files.join(', ')} (merge aborted)`
          : `merging ${sprintBranch} into ${MAIN} in ${where} failed`,
        m.text,
      );
    }
  } finally {
    cleanup();
  }

  // c. Verify.
  if (git(root, ['merge-base', '--is-ancestor', `refs/heads/${sprintBranch}`, `refs/heads/${MAIN}`]).status !== 0) {
    return fail(`${sprintBranch} is not an ancestor of ${MAIN} after the merge in ${where}`);
  }
  res.mergeSha = git(root, ['rev-parse', `refs/heads/${MAIN}`]).stdout.trim();
  res.lines.push(`Step 7.8: ${sprintBranch} merged to ${MAIN} at ${res.mergeSha} (in ${where})`);

  // d. Branch, by the plan's fate (holders re-listed: the temporary worktree is gone).
  const holder = (listWorktrees(root) ?? []).find((w) => w.branch === sprintBranch);
  const fate = branchFate({ keepBranch: plan.keepBranch === true, root, mainAt: plan.mainAt, holder: holder ? holder.path : null });
  const del = () => {
    const d = git(root, ['branch', '-d', sprintBranch]);
    if (d.status === 0) {
      res.branchDeleted = true;
      res.lines.push(`Step 7.8: ${sprintBranch} deleted`);
    } else {
      res.warnings.push(`git branch -d ${sprintBranch} failed (${lines(d.text)[0] ?? `exit ${d.status}`}); delete it by hand: git branch -d ${sprintBranch}`);
    }
  };
  if (fate === 'keep-asked') {
    res.kept = true;
    res.lines.push(`Step 7.8: ${sprintBranch} kept (asked). Delete it later: git branch -d ${sprintBranch}`);
  } else if (fate === 'keep-held') {
    res.keptAt = holder.path;
    res.lines.push(`Step 7.8: ${sprintBranch} kept — checked out at ${holder.path}. After leaving it: git branch -d ${sprintBranch}`);
  } else if (fate === 'switch-delete') {
    const co = git(root, ['checkout', MAIN]);
    if (co.status === 0) {
      res.lines.push(`Step 7.8: ${root} checked out ${MAIN}`);
      del();
    } else {
      res.kept = true;
      res.keptAt = root;
      res.warnings.push(
        `git checkout ${MAIN} failed in ${root} (${lines(co.text)[0] ?? `exit ${co.status}`}); ${sprintBranch} kept: ` +
        `git -C ${root} checkout ${MAIN} && git branch -d ${sprintBranch}`,
      );
    }
  } else {
    del();
  }
  res.ok = true;
  return res;
}
