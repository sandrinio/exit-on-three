#!/usr/bin/env node
/**
 * seal_red.mjs — QA-Red commits its own failing tests and runs the wiring scan (STORY-066-07).
 *
 * Usage: node seal_red.mjs <ID> --worktree <path> --sprint-branch <branch> [--amendment | --format-only] -- <file>...
 *        node seal_red.mjs <ID> --worktree <path> --sprint-branch <branch> --recover "<reason>" -- <file>...
 *        node seal_red.mjs <ID> --worktree <path> --restore
 *        node seal_red.mjs --staged <repo>        (the pre-commit hook)
 *
 * Files come after `--` as separate argv entries; git is run with argv arrays, never a
 * shell string, so spaced paths and zsh-expanded lists reach git unchanged.
 *
 * --amendment (STORY-065-05): seal tests added after the Developer's commit (QA-Verify's holdout
 *   tests, Architect-added red files). Every file must be new and none may be a file a qa-red(<ID>)
 *   commit already sealed; else exit 2 naming the file and nothing is committed. The commit subject
 *   is `qa-red(<ID>): amendment`, R-volume is skipped, and the JSON line carries amendment: true.
 *
 * --format-only (BUG-168): commit a whitespace-only fix (formatter output) to a test this item's own
 *   qa-red(<ID>) commit sealed, after the Developer has started. The file must differ from its sealed
 *   version by nothing `git diff --ignore-all-space --ignore-blank-lines` sees (a space removed inside a
 *   string literal counts as whitespace). A token change, another item's file, an unsealed file, or a call
 *   before any Developer commit exits 2 naming the file; nothing is committed. Subject `qa-red(<ID>): format-only`.
 *
 * What is sealed (BUG-175): for each path, the git mode and blob in the newest seal commit that touched it.
 *   The `mode: seal` lines of sprint-runs/<sprint>/pre-gate.jsonl say which commits are seals; the commit holds
 *   the content. Without a line, the branch's own `qa-red(<ID>)` commits are the seals. `readSeals` is the one
 *   reader, used here, by merge_story.mjs and by the hook. A seal made in a repository other than the log's
 *   carries `repo: <git common folder>`, and a reader uses only the lines of its own repository.
 *   The record is broken when a logged commit is no longer on the branch (reset, rebase, amend, squash) or a
 *   `qa-red(<ID>)` commit of the branch is in no log while the log has seals for the item.
 *
 *   With no line at all, the merge also protects the item's `qa-red(<ID>)` commits already on the sprint branch.
 *
 * One judge (BUG-175, `judgeSeal`) for the hook, the merge and --restore. Accepted: the sealed version, or git's
 *   own combination with the sprint side. The sprint side is what the story already holds of the sprint branch
 *   (`heldBy`: every merge base with the local and remote sprint refs, also of what is being merged; there can be
 *   several, and then no combination is accepted). --restore may write the sealed version where no sprint side
 *   changed the file, or the combination while the seal has not landed. It leaves the file to QA after a conflict,
 *   a deletion, several sides, a later change to a landed seal, or a change from a merge of something that is on
 *   no sprint ref. A result that is gone, or as before the seal, is never a combination: a revert reads so.
 *
 * --recover (BUG-175, QA): replace a broken or outdated record. Makes no commit. Each file must be committed
 *   in HEAD, which is what gets recorded; uncommitted changes to it are noted. Appends a seal line with
 *   `sealed_sha` = HEAD, `recovered` (the reason), `files`, `replaces` (old commits), `before` (per file, what
 *   stood there before its first seal) and `changed` / `unverified` / `released` against the last recorded
 *   version. The newest such line replaces all earlier ones for the item. A plain seal on a branch with a broken
 *   record writes the same fields itself. A line without `before` takes it from the seal commit git still has;
 *   where there is none, no sprint version of that file is accepted and only QA decides. A landed seal without a
 *   log is found on the sprint branch, as the merge and --restore find it. A file that is gone under its sealed
 *   name and stands under a new one takes `before` from the old name when git sees the rename, else unknown.
 *   The merge prints every recovery, oldest first.
 *
 *   In every mode `--worktree` may name a folder inside the checkout: it means the checkout's root.
 *
 * --restore (BUG-175): put the sealed tests of a story checkout back, judged when it runs. Never deletes: what
 *   stands in the way is moved to <git common folder>/cleargate-restore/<ID>-*\/files. Writes from a temporary
 *   index made from HEAD, commits only those paths, the real index last, so a second run after a kill works.
 *   The commit sets SKIP_RED_GATE and SKIP_SURFACE_GATE (never --no-verify) and is compared afterwards with what
 *   was computed; a difference is exit 2 and nothing is undone. In a merge, cherry-pick or revert: staged only.
 *   It first names the folders in which earlier runs kept files, also runs that were stopped.
 *   stdout { id, restored, left, commit, kept }; exit 0, or 2.
 *
 * Limits: not tried on a disk that respects letter case. A story that merged an upstream branch that has not
 *   landed goes to QA. A worktree on another volume than its repository cannot have files moved aside (exit 2).
 *
 * --staged (BUG-175): judge the staged version of the paths this commit changes on a story/<ID> branch.
 *   Exit 0 allowed (stdout: the sealed paths this commit puts back), 3 refused (stderr).
 *
 * stdout: one JSON line { id, sealed_sha, scan_exit, flags, tests, scenarios, resealed?, amendment? }
 *   whenever a commit was made. Exit 0 scan clean, 1 scan flagged, 2 could not run.
 * Records land in the sprint root even when this copy runs inside a story worktree (STORY-066-21).
 * R-volume counts only the tests the item added since it left the sprint branch (STORY-066-22).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { countTests, countScenarios, readBaseText } from './qa_red_lint.mjs';
import { extractWorkItemIds, matchesId } from './lib/work-item-id.mjs';
import { sprintRoot } from './lib/sprint-root.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = sprintRoot(path.resolve(SCRIPT_DIR, '..', '..'));

function appendExpectedRedTrailer(reportFile, entries, rawExit) {
  const body = fs.readFileSync(reportFile, 'utf8');
  const lead = body === '' || body.endsWith('\n') ? '' : '\n';
  const head = `[INFO] expected_red: seal_red.mjs read this typecheck failure as the expected red (only not-yet-written symbols in the sealed red files); seal scan_exit 0 (raw ${rawExit}). Not a flag; no Architect pass.`;
  fs.appendFileSync(reportFile, `${lead}${head}\n${entries.map((e) => `  | ${e}`).join('\n')}\n`);
}

function fail(msg) {
  process.stderr.write(`seal_red: ${msg}\n`);
  process.exit(2);
}

function gitEnv(extra = {}) {
  const e = { ...process.env };
  delete e.GIT_DIR;
  delete e.GIT_WORK_TREE;
  delete e.GIT_INDEX_FILE;
  return { ...e, ...extra };
}

function git(wt, args, extraEnv) {
  return spawnSync('git', ['-C', wt, ...args], { encoding: 'utf8', env: gitEnv(extraEnv), maxBuffer: 64 * 1024 * 1024 });
}

// ---------------------------------------------------------------------------
// The one reader of the seals (BUG-175)
// ---------------------------------------------------------------------------

/** git output, or an Error: a failure to judge is never "nothing is sealed". */
function gitOut(repo, args) {
  const r = git(repo, args, { GIT_NO_REPLACE_OBJECTS: '1' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${repo}: ${String(r.stderr || r.error?.message).trim()}`);
  return r.stdout;
}

const commonDirs = new Map();
/** The git common folder of `dir`, or null outside a repository. */
export function commonDirOf(dir) {
  if (!commonDirs.has(dir)) commonDirs.set(dir, readCommonDir(dir));
  return commonDirs.get(dir);
}
function readCommonDir(dir) {
  const r = git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (r.status !== 0) return null;
  const out = r.stdout.trim();
  try { return fs.realpathSync(out); } catch { return out; }
}

/** `{ mode, sha }` of the file or link at `rel` in `rev`; null where there is none (a folder is none). */
export function entryAt(repo, rev, rel) {
  const [mode, type, sha] = gitOut(repo, ['--literal-pathspecs', 'ls-tree', rev, '--', rel]).split(/\s/);
  return sha && type !== 'tree' ? { mode, sha } : null;
}

export const sameEntry = (a, b) => (a?.mode ?? null) === (b?.mode ?? null) && (a?.sha ?? null) === (b?.sha ?? null);

const UNKNOWN = 'unknown';
const isAncestor = (repo, a, b) => git(repo, ['merge-base', '--is-ancestor', a, b]).status === 0;
const hasCommit = (repo, sha) => git(repo, ['cat-file', '-e', `${sha}^{commit}`]).status === 0;

/** The paths a seal commit wrote: `[path, what it left there, what stood there before]`. */
function commitEntries(repo, sha) {
  const parts = gitOut(repo, ['diff-tree', '-r', '--root', '--no-renames', '--no-commit-id', '-z', sha]).split('\0');
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [was, mode, old, blob] = parts[i].slice(1).split(' ');
    const entry = (m, sha) => (/^0+$/.test(m) ? null : { mode: m, sha });
    out.push([parts[i + 1], entry(mode, blob), entry(was, old)]);
  }
  return out;
}

/** The seal lines of `id` from every sprint log under `roots` that belong to this repository, oldest first. */
function logLines(repo, id, roots) {
  const seen = new Set();
  const out = [];
  for (const root of new Set(roots)) {
    const runs = path.join(root, '.cleargate', 'sprint-runs');
    let sprints;
    try { sprints = fs.readdirSync(runs); } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') continue;
      throw err;
    }
    for (const sprint of sprints.sort()) {
      let text;
      try { text = fs.readFileSync(path.join(runs, sprint, 'pre-gate.jsonl'), 'utf8'); } catch (err) {
        if (err.code === 'ENOENT' || err.code === 'ENOTDIR') continue;
        throw err;
      }
      for (const raw of text.split('\n')) {
        let line;
        try { line = JSON.parse(raw); } catch { continue; } // its commit then counts as unlogged
        if (line?.mode !== 'seal' || line.item !== id || !/^[0-9a-f]{7,64}$/.test(line.sealed_sha)) continue;
        const of = line.repo ?? commonDirOf(root);
        if ((of && of !== commonDirOf(repo)) || seen.has(raw)) continue;
        seen.add(raw);
        out.push({ ...line, sprint });
      }
    }
  }
  return out.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
}

/**
 * What QA sealed for `id` on the branch ending at `tip`. `own` are the `git log` arguments that list this
 * branch's own commits. Returns `{ sealed, paths, broken, recovered, recorded, fast }`:
 * `sealed` is false when nothing is on record; `paths` maps each sealed path to `{ mode, sha, commit }`;
 * `broken` lists `{ sha, why }`; `recorded` holds every commit on record; `extra` the paths of unlogged
 * seal commits when a logged one is gone; `sprint` the sprint whose log was read. With no log line at all,
 * `landed` (the sprint tip) adds the item's seal commits that already reached the sprint branch.
 */
export function readSeals({ repo, id, roots, sprintId = null, own, tip = 'HEAD', landed = null }) {
  const lines = logLines(repo, id, roots);
  const chosen = lines.some((l) => l.sprint === sprintId) ? sprintId : (lines.at(-1)?.sprint ?? sprintId);
  let fast = false;
  for (const root of roots) {
    try {
      const state = JSON.parse(fs.readFileSync(path.join(root, '.cleargate', 'sprint-runs', chosen, 'state.json'), 'utf8'));
      if (state.stories?.[id]) { fast = state.stories[id].lane === 'fast'; break; }
    } catch { /* no state here: the item is checked */ }
  }

  const tag = `qa-red(${id})`;
  const tagged = (args) => gitOut(repo, ['log', '--reverse', '--format=%H%x09%s', ...args, '--']).split('\n')
    .map((l) => l.split('\t'))
    .filter(([sha, ...subject]) => sha && subject.join('\t').startsWith(tag))
    .map(([sha]) => sha);
  const ownSeals = tagged(own);

  // A line of another sprint whose commit is not on this branch is not this branch's business.
  let applicable = lines
    .map((l) => ({ ...l, on: isAncestor(repo, l.sealed_sha, tip) }))
    .filter((l) => l.on || l.sprint === chosen);
  const last = applicable.findLastIndex((l) => typeof l.recovered === 'string');
  const recoveries = applicable.filter((l) => typeof l.recovered === 'string');
  if (last >= 0) applicable = applicable.slice(last);
  const recovery = last >= 0 ? applicable[0] : null;

  // For a recovery record written without `before`: from the oldest seal commit of the file that git still has.
  const derivedBefore = (upTo) => {
    const out = {};
    const missing = new Set(upTo.files);
    for (const line of lines) {
      for (const sha of [...(line.replaces ?? []), line.sealed_sha]) {
        if (!missing.size || !hasCommit(repo, sha) || !gitOut(repo, ['log', '-1', '--format=%s', sha, '--']).startsWith(tag)) continue;
        for (const [rel, , was] of commitEntries(repo, sha)) if (missing.delete(rel)) out[rel] = was;
      }
      if (line === upTo) break;
    }
    // Unverified with every replaced commit still there: the file is new to the record, nothing stood before it.
    const lost = (upTo.replaces ?? []).some((sha) => !hasCommit(repo, sha));
    for (const rel of missing) if (lost || !upTo.unverified?.includes(rel)) out[rel] = UNKNOWN;
    return out;
  };

  const paths = new Map();
  const broken = [];
  let unreadable = false;
  const apply = (sha, files, was) => {
    const entries = files ? files.map((f) => [f, entryAt(repo, sha, f), was?.[f]]) : commitEntries(repo, sha);
    if (files) paths.clear();
    for (const [rel, entry, before] of entries) {
      // `before`: the file as it was before the item's first seal. Undefined: it had no earlier seal. UNKNOWN: a
      // recovery record does not say and git no longer has the seal commit, so no sprint version is accepted.
      if (entry) paths.set(rel, { ...entry, commit: sha, before: paths.has(rel) ? paths.get(rel).before : before });
      else paths.delete(rel);
    }
  };
  if (lines.length === 0) {
    const before = landed ? tagged(['--basic-regexp', `--grep=^${tag}`, landed]).filter((sha) => !ownSeals.includes(sha)) : [];
    const all = [...before, ...ownSeals];
    for (const sha of all) apply(sha);
    return { sealed: all.length > 0, paths, broken, recovered: null, recoveries: [], recorded: all, extra: [], fast, sprint: chosen };
  }
  for (const line of applicable) {
    if (!line.on) broken.push({ sha: line.sealed_sha, why: 'recorded as a seal, not on the branch' });
    const files = Array.isArray(line.files) ? line.files : null;
    if (line.on || hasCommit(repo, line.sealed_sha)) apply(line.sealed_sha, files, files && (line.before ?? derivedBefore(line)));
    else unreadable = true;
  }
  const logged = lines.map((l) => l.sealed_sha);
  const unlogged = ownSeals.filter((sha) => !logged.some((l) => sha.startsWith(l))
    && !(recovery?.on && isAncestor(repo, sha, recovery.sealed_sha)));
  for (const sha of unlogged) broken.push({ sha, why: `a ${tag} commit that no seal log holds` });
  const extra = unreadable ? unlogged.flatMap((sha) => commitEntries(repo, sha).map(([rel]) => rel)) : [];
  return { sealed: true, paths, broken, recovered: recovery?.on ? recovery : null, recoveries, recorded: applicable.map((l) => l.sealed_sha), extra, fast, sprint: chosen };
}

// ---------------------------------------------------------------------------
// A sealed file the sprint branch also changed
// ---------------------------------------------------------------------------

/**
 * What the sprint commit `p`, already held by the story, did to the sealed path `rel`. Null when it holds what
 * the seal started from. Otherwise `accepts(at)` tells whether `at(path)` is git's own clean three-way result
 * of the seal commit and `p`, and `moved` is the new name when the sprint branch renamed the file.
 * `held` is the list of `heldBy`. When several of them changed the file, no combination is accepted.
 */
export function sprintSide(repo, rel, want, held) {
  const sides = touching(repo, rel, want, held);
  if (sides.length === 0) return null;
  if (sides.length > 1) return { moved: null, accepts: () => false, result: null };
  const [{ p, base }] = sides;
  const r = git(repo, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', want.commit, p]);
  if (r.status !== 0 && r.status !== 1) {
    throw new Error(`git merge-tree --write-tree is unavailable (git 2.38 or newer is needed): ${String(r.stderr || r.error?.message).trim().split('\n')[0]}`);
  }
  const [tree, ...rest] = r.stdout.split('\0');
  const conflicted = new Set(rest.slice(0, Math.max(rest.indexOf(''), 0)));
  const entry = entryAt(repo, tree, rel);
  let moved = null;
  if (!entry) {
    const parts = gitOut(repo, ['diff', '--name-status', '-M', '-z', base, p, '--']).split('\0');
    for (let i = 0; i + 1 < parts.length; i += parts[i].startsWith('R') ? 3 : 2) {
      if (parts[i].startsWith('R') && parts[i + 1] === rel) { moved = parts[i + 2]; break; }
    }
  }
  const there = moved ? entryAt(repo, tree, moved) : null;
  // Gone, or as it was before the seal: that is how a reverted merge reads, never a combination.
  const undone = !(entry ?? there) || want.before === UNKNOWN || (want.before !== undefined && sameEntry(entry ?? there, want.before));
  const clean = !undone && !conflicted.has(rel) && !(moved && conflicted.has(moved)) && Boolean(entry || there);
  const result = [[rel, entry], ...(moved ? [[moved, there]] : [])];
  return {
    moved,
    accepts: (at) => clean && result.every(([file, e]) => sameEntry(at(file), e)),
    // Once the seal has landed, a later change and a revert look alike: nothing is written then.
    result: clean && base !== want.commit ? result : null,
  };
}

/** Those of `commits` that changed the sealed path since the seal left them, as `{ p, base }`. */
function touching(repo, rel, want, commits) {
  return commits.map((p) => ({ p, base: mergeBases(repo, want.commit, p)[0] }))
    .filter(({ p, base }) => base && !sameEntry(entryAt(repo, base, rel), entryAt(repo, p, rel)));
}

/**
 * One judge for the hook, the merge and --restore. `at(path)` is the state judged. `ok`: the sealed version, or
 * git's combination with the sprint branch's change (`combined`). Else `to` lists what --restore may write, or is
 * null when only QA can decide: no clean combination, or a merge of something not on the sprint branch changed it.
 */
export function judgeSeal(repo, rel, want, { held, tip, incoming = [], sprints }, at) {
  if (sameEntry(at(rel), want)) return { ok: true };
  const side = sprintSide(repo, rel, want, held);
  if (side?.accepts(at)) return { ok: true, combined: true };
  const merges = gitOut(repo, ['rev-list', '--first-parent', '--merges', '--parents', tip, `^${want.commit}`]).split('\n').filter(Boolean);
  const foreign = [...merges.flatMap((l) => l.split(' ').slice(2)), ...incoming].filter((c) => !sprints.some((s) => isAncestor(repo, c, s)));
  const known = touching(repo, rel, want, foreign).length === 0;
  return { ok: false, moved: side?.moved ?? null, to: known ? (side ? side.result : [[rel, want]]) : null };
}

function mergeBases(repo, ...args) {
  const r = git(repo, ['merge-base', ...args]);
  if (r.status !== 0 && r.status !== 1) throw new Error(`git merge-base failed: ${String(r.stderr || r.error?.message).trim()}`);
  return r.stdout.split('\n').filter(Boolean);
}

/** The sprint commits that `tips` already hold, newest only: there can be more than one. `[]` when there are none. */
export function heldBy(repo, tips, sprints) {
  const all = [tips].flat().flatMap((tip) => [sprints].flat().flatMap((sprint) => mergeBases(repo, '--all', tip, sprint)));
  return all.length > 1 ? mergeBases(repo, '--independent', ...new Set(all)) : all;
}

// ---------------------------------------------------------------------------
// Refusals, shared by the hook and the merge
// ---------------------------------------------------------------------------

/** A path as one shell word. */
const quote = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;
/** A path as one pathspec word of a command that reads patterns. */
const spec = (rel) => quote(/[*?[\\]|^:/.test(rel) ? `:(literal)${rel}` : rel);
const some = (items) => (items.length > 10 ? [...items.slice(0, 10), `  and ${items.length - 10} more`] : items);
// The file-surface gate judges a merge commit by everything it brings; that is its own rule, with its own way on.
const MERGE_NOTE = 'a merge is in progress, so git cannot commit single paths; if the file-surface gate then stops it over files the sprint branch brought in, its message says how to go on';
const merging = (wt) => git(wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).status === 0;

/** The one line that puts sealed tests back. It looks at the checkout when it runs, not when it was printed. */
export const restoreLines = ({ script, id, wt }) => ['put the sealed tests back:', `  node ${quote(script)} ${id} --worktree ${quote(wt)} --restore`];

const recoverLine = ({ script, id, wt, sprintBranch, record }) =>
  `  node ${quote(script)} ${id} --worktree ${quote(wt)} --sprint-branch ${quote(sprintBranch)} --recover "why the record is replaced" -- ${record.map(quote).join(' ')}`;

/** The command that commits what QA reviewed; nothing when there is nothing to commit. */
function reviewCommit(wt, files) {
  const git$ = `  SKIP_RED_GATE=1 git -C ${quote(wt)} commit`;
  if (merging(wt)) return [`${git$} --no-edit`];
  return files.length ? [`${git$} -m 'QA: reviewed sealed test' -- ${files.map(spec).join(' ')}`] : [];
}

/** QA's way for a sealed file the sprint branch also changed: the sealed version is never put back. */
export function qaSteps({ id, wt, sprintBranch, script, record, commit = [] }) {
  return [
    `another branch (${sprintBranch}, or one merged here) also changed these files, so the sealed version is not put back: that would lose its change.`,
    'This is for QA, not the Developer: review the files as they are now, then record the reviewed version:',
    ...(fs.existsSync(wt) && merging(wt) ? [`(${MERGE_NOTE})`, ...reviewCommit(wt, commit)] : commit.length ? reviewCommit(wt, commit) : []),
    recoverLine({ script, id, wt, sprintBranch, record }),
  ];
}

/** The lines for a broken record: what is wrong, what differs, and QA's way out. */
export function brokenLines({ id, seals, repo, rev, wt, sprintBranch, script }) {
  const short = (sha) => sha.slice(0, 7);
  const record = [...new Set([...seals.paths.keys(), ...seals.extra])].filter((rel) => entryAt(repo, rev, rel));
  const differs = [...seals.paths].filter(([rel, want]) => !sameEntry(entryAt(repo, rev, rel), want)).map(([rel]) => rel);
  return [
    `seal record broken: ${id}: the seals on record do not match this branch`,
    ...some(seals.broken.map((b) => `  ${short(b.sha)}: ${b.why}`)),
    ...(differs.length
      ? ['files that differ from their recorded version:', ...some(differs.map((rel) => `  ${rel}${entryAt(repo, rev, rel) ? '' : ' (missing)'}`))]
      : ['the recorded files are unchanged']),
    'QA compares the tests with the ones it wrote (a changed or dropped test needs the owner\'s recorded yes), then records them again:',
    recoverLine({ script, id, wt, sprintBranch, record }),
  ];
}

/** The checkout that has `branch` checked out, or null. */
export function checkoutOf(repo, branch) {
  let dir = null;
  for (const field of gitOut(repo, ['worktree', 'list', '--porcelain', '-z']).split('\0')) {
    if (field.startsWith('worktree ')) dir = field.slice(9);
    else if (field === `branch refs/heads/${branch}`) return dir;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The hook's check
// ---------------------------------------------------------------------------

/** Exit 0: allowed, stdout names the sealed paths this commit puts back. Exit 3: refused. */
function staged(repoArg) {
  const repo = path.resolve(repoArg);
  // The hook's own environment: `git commit <path>` judges a temporary index.
  const index = (args) => {
    const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${String(r.stderr).trim()}`);
    return r.stdout;
  };
  const branch = git(repo, ['symbolic-ref', '-q', '--short', 'HEAD']).stdout.trim();
  if (!branch.startsWith('story/')) return 0;
  // The id as the file-surface gate reads it: `story/<ID>-suffix` is <ID>.
  const name = branch.slice(6);
  const id = extractWorkItemIds(name)[0];
  if (!id || !name.startsWith(id)) return 0;
  const parts = index(['diff', '--cached', '--name-status', '--no-renames', '-z', 'HEAD', '--']).split('\0');
  const changed = new Map();
  for (let i = 0; i + 1 < parts.length; i += 2) changed.set(parts[i + 1], parts[i]);
  if (changed.size === 0) return 0;
  const seals = sealsHere(repo, id);
  if (!seals.sealed || seals.fast) {
    process.stderr.write(seals.fast
      ? `[red-gate] notice: ${id} is in the fast lane; sealed tests are not checked.\n`
      : `[red-gate] notice: no seal of ${id} found on this branch or in the seal logs; the merge checks again.\n`);
    return 0;
  }
  const stagedEntry = (rel) => {
    const [mode, sha] = index(['--literal-pathspecs', 'ls-files', '-s', '-z', '--', rel]).split('\0')
      .find((l) => l.slice(l.indexOf('\t') + 1) === rel)?.split(/\s/) ?? [];
    return sha ? { mode, sha } : null;
  };
  const restored = [];
  const fix = []; // --restore can put these right
  const qa = []; // only QA can
  let sides = null;
  for (const [rel, want] of seals.paths) {
    if (!changed.has(rel)) continue;
    if (!sameEntry(stagedEntry(rel), want)) sides ??= sidesOf(repo, seals); // git calls only when one differs
    const v = judgeSeal(repo, rel, want, sides ?? {}, stagedEntry);
    if (!v.ok) { (v.to ? fix : qa).push({ rel, moved: v.moved }); continue; }
    restored.push(rel, ...(v.combined ? [...changed.keys()].filter((f) => f === sprintSide(repo, rel, want, sides.held)?.moved) : []));
    if (v.combined) process.stderr.write(`[red-gate] notice: sealed ${rel} was combined with a change already on ${sides.name}\n`);
  }
  const twins = twinsOf(seals, [...changed].filter(([, status]) => status === 'A').map(([rel]) => rel));
  if (fix.length === 0 && qa.length === 0 && twins.length === 0) {
    process.stdout.write(restored.map((rel) => `${rel}\n`).join(''));
    return 0;
  }
  const sprintBranch = (sides ?? sidesOf(repo, seals)).name;
  const script = fileURLToPath(import.meta.url);
  const say = [
    `sealed test changed: ${id}: this commit would change what QA sealed`,
    ...some([
      ...[...fix, ...qa].map(({ rel, moved }) => `  ${rel}${moved ? ` (now ${moved})` : ''}`),
      ...twins.map((t) => `  ${t.path} (takes the place of ${t.of})`),
    ]),
  ];
  // --recover records what HEAD holds; what is staged is judged against that record at the next commit.
  if (seals.broken.length) say.push(...brokenLines({ id, seals, repo, rev: 'HEAD', wt: repo, sprintBranch, script }));
  else {
    if (fix.length || twins.length) say.push(...restoreLines({ script, id, wt: repo }));
    if (qa.length) {
      const touched = qa.flatMap(({ rel, moved }) => [rel, ...(moved ? [moved] : [])]);
      const record = [...new Set([...seals.paths.keys(), ...touched])].filter(stagedEntry);
      say.push(...qaSteps({ id, wt: repo, sprintBranch, script, record, commit: touched.filter((rel) => changed.has(rel)) }));
    }
  }
  say.push('REJECT: Developer commits cannot change sealed tests. Bypass: SKIP_RED_GATE=1 (log bypass in sprint §4 Execution Log).');
  process.stderr.write(say.map((l) => `[red-gate] ${l}\n`).join(''));
  return 3;
}

/** The seals of `id` as the hook and --restore read them; `landed` as in `readSeals`. */
function sealsHere(repo, id, landed = null) {
  const common = commonDirOf(repo);
  return readSeals({
    repo, id,
    roots: [sprintRoot(repo), ...(common ? [path.dirname(common)] : []), ROOT],
    own: ['HEAD', '--not', '--branches=sprint/*', '--remotes=*/sprint/*'],
    landed,
  });
}

/** Added paths that differ from a sealed one only by letter case. */
export function twinsOf(seals, added) {
  const lower = new Map([...seals.paths.keys()].map((rel) => [rel.toLowerCase(), rel]));
  return added.filter((rel) => !seals.paths.has(rel) && lower.has(rel.toLowerCase())).map((rel) => ({ path: rel, of: lower.get(rel.toLowerCase()) }));
}

/** What the checkout `repo` holds of the sprint branch, local and remote, and what is being merged into it. */
function sidesOf(repo, seals) {
  const name = sprintBranchOf(repo, seals);
  const short = name.slice(name.indexOf('sprint/'));
  const sprints = ['refs/heads/', 'refs/remotes/*/'].flatMap((where) => gitOut(repo, ['for-each-ref', '--format=%(refname)', where + short]).split('\n').filter(Boolean));
  let incoming = [];
  try {
    incoming = fs.readFileSync(gitOut(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD']).trim(), 'utf8').split('\n').filter(Boolean);
  } catch (err) { if (err.code !== 'ENOENT') throw err; }
  return { name, sprints, incoming, tip: 'HEAD', held: heldBy(repo, ['HEAD', ...incoming], sprints) };
}

/**
 * --restore: bring the sealed tests of this checkout back to what the merge accepts. Writes only the sealed version
 * or git's own combination with the sprint branch's change. What stands in the way (an edited file, a link, a
 * folder with whatever is in it) is moved into the git folder, never deleted. Commits those paths and nothing else;
 * during a merge, cherry-pick or revert it stages them and leaves the commit to the person.
 */
function restore({ id, wt }) {
  const branch = git(wt, ['symbolic-ref', '-q', '--short', 'HEAD']).stdout.trim();
  if (extractWorkItemIds(branch.slice(6))[0] !== id || !branch.startsWith(`story/${id}`)) fail(`--restore refused: ${wt} is on ${branch || 'no branch'}, not on story/${id}`);
  let seals = sealsHere(wt, id);
  if (!seals.sealed) { // no log at all: the seal may have landed, as the merge also asks
    const name = sprintBranchOf(wt, seals);
    if (hasCommit(wt, name)) seals = sealsHere(wt, id, name);
  }
  if (!seals.sealed) fail(`--restore refused: no seal of ${id} is on record`);
  const sides = sidesOf(wt, seals);
  if (seals.broken.length) fail(`--restore refused\n${brokenLines({ id, seals, repo: wt, rev: 'HEAD', wt, sprintBranch: sides.name, script: fileURLToPath(import.meta.url) }).join('\n')}`);
  const busy = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].some((h) => git(wt, ['rev-parse', '-q', '--verify', h]).status === 0);
  const index = new Map(gitOut(wt, ['ls-files', '-s', '-z']).split('\0').filter(Boolean).map((l) => {
    const [mode, sha, stage] = l.slice(0, l.indexOf('\t')).split(' ');
    return [l.slice(l.indexOf('\t') + 1), stage === '0' ? { mode, sha } : { mode: 'unmerged', sha }];
  }));
  const states = [(rel) => index.get(rel) ?? null, ...(busy ? [] : [(rel) => entryAt(wt, 'HEAD', rel)])];
  const write = new Map();
  const left = [];
  for (const [rel, want] of seals.paths) {
    const bad = states.map((at) => judgeSeal(wt, rel, want, sides, at)).find((v) => !v.ok);
    if (bad?.to) for (const [file, entry] of bad.to) write.set(file, entry);
    else if (bad) left.push(rel);
  }
  const twins = twinsOf(seals, [...index.keys()]).filter((t) => !sides.held.some((p) => entryAt(wt, p, t.path)));
  for (const t of twins) write.set(t.path, null);
  const say = (line) => process.stderr.write(`seal_red: ${line}\n`);
  for (const line of some(keptBefore(wt, id).map((folder) => `an earlier run moved files to ${folder}`))) say(line);
  let sha = null;
  let aside = null;
  if (write.size) {
    // In the common folder: a worktree's own git folder goes with the worktree.
    let place = null;
    const stop = (what) => fail(`--restore stopped: ${what}${place ? `\nwhat stood in the way is in ${place}/files` : ''}\nrun the same command again`);
    let differs = null;
    try {
      const store = path.join(commonDirOf(wt), 'cleargate-restore');
      fs.mkdirSync(store, { recursive: true });
      aside = fs.mkdtempSync(path.join(store, `${id}-`));
      place = aside;
      // The twin of a sealed file is that file itself on a disk that ignores letter case.
      const same = new Set(twins.filter((t) => sameFile(wt, t)).map((t) => t.path));
      for (const file of write.keys()) if (!same.has(file)) moveAside(wt, file, path.join(aside, 'files'));
      const env = { GIT_INDEX_FILE: path.join(aside, 'index') };
      const must = (args, extra) => {
        const r = git(wt, args, extra);
        if (r.status !== 0) stop(`git ${args[0]} failed: ${String(r.stderr || r.stdout || r.error?.message).trim()}`);
        return r.stdout.trim();
      };
      const apply = (extra) => {
        for (const [file, entry] of [...write].sort((a, b) => Boolean(a[1]) - Boolean(b[1]))) {
          must(entry ? ['update-index', '--add', '--replace', '--cacheinfo', `${entry.mode},${entry.sha},${file}`] : ['update-index', '--force-remove', '--', file], extra);
        }
      };
      must(['read-tree', 'HEAD'], env);
      apply(env);
      must(['checkout-index', '-f', '--', ...[...write].filter(([, entry]) => entry).map(([file]) => file)], env);
      const tree = busy ? null : must(['write-tree'], env);
      if (tree && tree !== must(['rev-parse', 'HEAD^{tree}'])) {
        const head = must(['rev-parse', 'HEAD']);
        // Both gates judge what a person staged; this commit holds only what was computed above. Every other
        // hook runs, so the commit is compared with what was computed afterwards.
        must(['commit', '-q', '-m', `restore the sealed tests of ${id}`], { ...env, SKIP_RED_GATE: '1', SKIP_SURFACE_GATE: '1' });
        sha = must(['rev-parse', 'HEAD']);
        say('committed with SKIP_RED_GATE=1 and SKIP_SURFACE_GATE=1: the commit holds only what was computed from the seals, not from the checkout');
        const changed = must(['diff-tree', '-r', '--no-renames', '--name-status', tree, sha]);
        if (changed) differs = `the commit ${sha} is not what --restore computed (status from computed to committed):\n${changed}`;
        else if (must(['rev-parse', `${sha}^`]) !== head) differs = `the parent of the commit ${sha} is not ${head}`;
      }
      apply(); // last: until here a second run finds the same state
      git(wt, ['update-index', '-q', '--refresh']);
      fs.rmSync(env.GIT_INDEX_FILE, { force: true });
    } catch (err) {
      stop(err.message);
    }
    if (differs) fail(`--restore: ${differs}\nnothing was undone; the index still holds what was computed, so look at \`git -C ${quote(wt)} status\` before the next commit${fs.existsSync(path.join(aside, 'files')) ? `; what stood in the way is in ${aside}/files` : ''}`);
    for (const file of write.keys()) say(`${write.get(file) ? 'restored' : 'removed'} ${file}`);
    if (fs.existsSync(path.join(aside, 'files'))) say(`what stood there is kept in ${path.join(aside, 'files')}`);
    else { fs.rmdirSync(aside); aside = null; }
    if (busy && left.length) say('staged, not committed: the commit QA makes takes them along');
    else if (busy) say(`staged, not committed: finish what is in progress with \`git -C ${quote(wt)} commit --no-edit\``);
  } else say('nothing to restore');
  for (const rel of left) say(`left as it is, for QA: ${rel}`);
  process.stdout.write(`${JSON.stringify({ id, restored: [...write.keys()], left, commit: sha, kept: aside })}\n`);
  process.exit(0);
}

/** The folders in which earlier runs of --restore for `id` kept files, also runs that were stopped. */
function keptBefore(wt, id) {
  const store = path.join(commonDirOf(wt), 'cleargate-restore');
  let names;
  try { names = fs.readdirSync(store); } catch { return []; }
  return names.filter((name) => name.slice(0, -6) === `${id}-`).map((name) => path.join(store, name, 'files')).filter((dir) => fs.existsSync(dir)).sort();
}

function sameFile(wt, twin) {
  const ino = (rel) => fs.lstatSync(path.join(wt, rel), { throwIfNoEntry: false })?.ino;
  return ino(twin.path) !== undefined && ino(twin.path) === ino(twin.of);
}

/** Move what stands at `rel`, or a file or link standing where one of its folders belongs, under `to`. */
function moveAside(wt, rel, to) {
  const parts = rel.split('/');
  for (let n = 1; n <= parts.length; n++) {
    const at = parts.slice(0, n).join('/');
    const stat = fs.lstatSync(path.join(wt, at), { throwIfNoEntry: false });
    if (!stat) return;
    if (n < parts.length && stat.isDirectory()) continue;
    fs.mkdirSync(path.dirname(path.join(to, at)), { recursive: true });
    fs.renameSync(path.join(wt, at), path.join(to, at));
    return;
  }
}

/** The sprint branch for a command the hook prints: the nearest `sprint/*` branch of HEAD. */
function sprintBranchOf(repo, seals) {
  const list = (pattern) => gitOut(repo, ['for-each-ref', '--format=%(refname:short)', pattern]).split('\n').filter(Boolean);
  const local = list('refs/heads/sprint/');
  const refs = local.length ? local : list('refs/remotes/*/sprint/*');
  const ahead = (ref) => Number(gitOut(repo, ['rev-list', '--count', `${ref}..HEAD`]).trim());
  const number = String(seals.sprint ?? '').replace(/^SPRINT-/, '');
  return refs.find((r) => number && (r === `sprint/S-${number}` || r.endsWith(`/sprint/S-${number}`))) ?? refs.sort((a, b) => ahead(a) - ahead(b))[0] ?? 'sprint/<branch>';
}

function parseArgs(argv) {
  const id = argv[0];
  let worktree = null;
  let branch = null;
  let amendment = false;
  let formatOnly = false;
  let recover = null;
  let putBack = false;
  const files = [];
  let i = 1;
  for (; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { files.push(...argv.slice(i + 1)); break; }
    if (a === '--worktree') worktree = argv[++i];
    else if (a === '--sprint-branch') branch = argv[++i];
    else if (a === '--amendment') amendment = true;
    else if (a === '--format-only') formatOnly = true;
    else if (a === '--recover') recover = argv[++i] ?? '';
    else if (a === '--restore') putBack = true;
    else fail(`unknown argument: ${a}`);
  }
  return { id, worktree, branch, files, amendment, formatOnly, recover, putBack };
}

function findItemFile(id) {
  for (const sub of ['pending-sync', 'archive']) {
    const dir = path.join(ROOT, '.cleargate', 'delivery', sub);
    let names;
    try { names = fs.readdirSync(dir); } catch { continue; }
    const hit = names.find((n) => matchesId(n, id));
    if (hit) return path.join(dir, hit);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Expected-red classifier (STORY-066-19, finding S7). A red test that only names symbols the
// story has not written yet fails typecheck; that is the expected red state, not a wiring fault.
// ---------------------------------------------------------------------------
const TSC_PAREN = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/;
const TSC_DASH = /^(.+?):(\d+):(\d+) - error (TS\d+): (.*)$/;
const GO_DIAG = /^(?:vet: )?(.+?):(\d+):(\d+): (.*)$/;
const TSC_UNDEFINED = new Set(['TS2304', 'TS2305', 'TS2724', 'TS2307', 'TS2339', 'TS2552']);
const GO_UNDEFINED = [
  /^undefined: \S+$/,
  /^\S+ undefined \(type .* has no field or method \S+\)$/,
];
const NOISE = [
  /^# \[?\S+\]?/,
  /^> /,
  /^npm (ERR!|error|warn)\b/,
  /^make(\[\d+\])?: \*\*\* /,
  /^exit status \d+$/,
  /^Found \d+ errors?/,
  /^Errors\s+Files$/,
  /^\d+\s+\S+:\d+$/,
];

export function classifyExpectedRed(block, sealedFiles, worktree) {
  const lines = String(block).split('\n').map((l) => l.replace(/^ {2}\| ?/, '').replace(/\s+$/, ''));
  if (lines.length >= 40) return null; // tail -n 40: possibly truncated
  const sealed = new Set(sealedFiles.map((f) => path.resolve(worktree, f)));
  const entries = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    let m = TSC_PAREN.exec(line) || TSC_DASH.exec(line);
    if (m) {
      if (!TSC_UNDEFINED.has(m[4]) || !sealed.has(path.resolve(worktree, m[1]))) return null;
      entries.push(line);
      continue;
    }
    m = GO_DIAG.exec(line);
    if (m) {
      if (!GO_UNDEFINED.some((re) => re.test(m[4])) || !sealed.has(path.resolve(worktree, m[1]))) return null;
      entries.push(line.replace(/^vet: /, ''));
      continue;
    }
    if (NOISE.some((re) => re.test(line))) continue;
    return null;
  }
  return entries.length > 0 ? { expectedRed: entries } : null;
}

/** The root of the checkout that `--worktree` names: a folder inside it counts as the checkout. */
function resolveWorktree(worktree) {
  const given = findWorktree(worktree);
  const top = git(given, ['rev-parse', '--show-toplevel']);
  const root = top.status === 0 ? top.stdout.replace(/\n$/, '') : '';
  return root && fs.realpathSync(given) !== fs.realpathSync(root) ? root : given;
}

/** Relative --worktree: cwd first, then the main checkout (B10). */
function findWorktree(worktree) {
  if (path.isAbsolute(worktree)) return path.resolve(worktree);
  let cwd = process.cwd();
  try { cwd = fs.realpathSync(cwd); } catch { /* keep */ }
  const fromCwd = path.resolve(cwd, worktree);
  if (fs.existsSync(fromCwd)) return fromCwd;
  let main = cwd;
  const g = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', env: gitEnv() });
  if (g.status === 0 && g.stdout.trim()) {
    const common = g.stdout.trim();
    main = path.basename(common) === '.git' ? path.dirname(common) : common;
    try { main = fs.realpathSync(main); } catch { /* keep */ }
  }
  const fromMain = path.resolve(main, worktree);
  if (fs.existsSync(fromMain)) return fromMain;
  return fail(`worktree does not exist: tried ${fromCwd} and ${fromMain}`);
}

const relOf = (wt, f) => path.relative(wt, path.resolve(wt, f)).split(path.sep).join('/');

function activeSprint() {
  try { return fs.readFileSync(path.join(ROOT, '.cleargate', 'sprint-runs', '.active'), 'utf8').trim(); } catch { return ''; }
}

/** The log is the record; a failed write never changes the exit (CR-120) but is said out loud. */
function appendSeal(sprint, wt, line) {
  const common = commonDirOf(wt);
  if (common && common !== commonDirOf(ROOT)) line.repo = common;
  try {
    const dir = path.join(ROOT, '.cleargate', 'sprint-runs', sprint || '_off-sprint');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'pre-gate.jsonl'), `${JSON.stringify(line)}\n`);
    return true;
  } catch (err) {
    process.stderr.write(`seal_red: WARNING: the seal of ${line.sealed_sha} was not logged: ${err.message}\n`);
    return false;
  }
}

const sealsOf = (wt, id, branch) =>
  readSeals({ repo: wt, id, roots: [ROOT], sprintId: activeSprint(), own: [`${branch}..HEAD`] });

/** --recover is printed also where no sprint branch is found; the branch's own commits are then found without it. */
const sealsToRecover = (wt, id, branch) => hasCommit(wt, branch)
  ? readSeals({ repo: wt, id, roots: [ROOT], sprintId: activeSprint(), own: [`${branch}..HEAD`], landed: branch })
  : readSeals({ repo: wt, id, roots: [ROOT], sprintId: activeSprint(), own: ['HEAD', '--not', '--branches=sprint/*', '--remotes=*/sprint/*'] });

/** The fields of a line that replaces the record: `files` at HEAD against the last recorded version. */
function recoveryFields(wt, seals, files, reason) {
  const before = (rel) => seals.paths.get(rel);
  // A recorded commit git no longer has may have held a file that now has no record: its `before` is not known.
  const lost = seals.recorded.some((sha) => !hasCommit(wt, sha));
  // A sealed file that is gone here may stand under a new name. git names it; where it does not, nothing is known.
  const gone = [...seals.paths].filter(([rel]) => !entryAt(wt, 'HEAD', rel));
  const renamed = new Map();
  for (const [rel, want] of gone) {
    const parts = gitOut(wt, ['diff', '--name-status', '-M', '--diff-filter=R', '-z', want.commit, 'HEAD', '--']).split('\0');
    for (let i = 0; i + 2 < parts.length; i += 3) if (parts[i + 1] === rel) renamed.set(parts[i + 2], want.before);
  }
  const was = (rel) => {
    if (before(rel)) return before(rel).before;
    if (renamed.has(rel)) return renamed.get(rel);
    return lost || gone.length > renamed.size ? UNKNOWN : undefined;
  };
  return {
    recovered: reason,
    files,
    replaces: seals.recorded,
    before: Object.fromEntries(files.filter((rel) => was(rel) !== undefined).map((rel) => [rel, was(rel)])),
    changed: files.filter((rel) => before(rel) && !sameEntry(entryAt(wt, 'HEAD', rel), before(rel))),
    unverified: files.filter((rel) => !before(rel)),
    released: [...seals.paths.keys()].filter((rel) => !files.includes(rel)),
  };
}

function recoverSeals({ id, wt, branch, files, reason }) {
  if (!reason.trim()) fail('--recover needs a reason: --recover "<reason>"');
  const rels = files.map((f) => relOf(wt, f));
  for (const rel of rels) {
    if (!entryAt(wt, 'HEAD', rel)) fail(`--recover refused: ${rel} is not committed in ${wt}; the record holds what HEAD holds`);
    if (git(wt, ['--literal-pathspecs', 'diff', '--quiet', 'HEAD', '--', rel]).status !== 0
      || git(wt, ['--literal-pathspecs', 'diff', '--cached', '--quiet', 'HEAD', '--', rel]).status !== 0) {
      process.stderr.write(`seal_red: note: ${rel} has changes that are not committed; the record holds the committed version\n`);
    }
  }
  const seals = sealsToRecover(wt, id, branch);
  if (!seals.sealed) fail(`--recover refused: no seal of ${id} is on record; seal the tests instead`);
  const sha = gitOut(wt, ['rev-parse', 'HEAD']).trim();
  const fields = recoveryFields(wt, seals, rels, reason);
  const line = { ts: new Date().toISOString(), mode: 'seal', item: id, exit: 0, raw_exit: 0, flagged_checks: [], sealed_sha: sha, ...fields };
  if (!appendSeal(activeSprint(), wt, line)) fail('--recover failed: the record could not be written');
  process.stdout.write(`${JSON.stringify({ id, sealed_sha: sha, ...fields })}\n`);
  process.exit(0);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--staged') {
    if (!argv[1]) fail('usage: seal_red.mjs --staged <repo>');
    try {
      process.exitCode = staged(argv[1]);
    } catch (err) {
      process.stderr.write(`[red-gate] REJECT: the sealed tests could not be checked: ${err.message}. Bypass: SKIP_RED_GATE=1.\n`);
      process.exitCode = 3;
    }
    return;
  }
  const { id, worktree, branch, files, amendment, formatOnly, recover, putBack } = parseArgs(argv);
  if (putBack && id && !id.startsWith('--') && worktree) return restore({ id, wt: resolveWorktree(worktree) });
  if (!id || id.startsWith('--') || !worktree || !branch || (files.length === 0 && recover === null)) {
    fail('usage: seal_red.mjs <ID> --worktree <path> --sprint-branch <branch> [--amendment | --format-only | --recover "<reason>"] -- <file>...\n       seal_red.mjs <ID> --worktree <path> --restore');
  }
  if (recover !== null && (amendment || formatOnly)) fail('--recover cannot be combined with --amendment or --format-only');
  if (amendment && formatOnly) {
    fail('--amendment and --format-only cannot be combined');
  }
  const wt = resolveWorktree(worktree);
  for (const f of files) {
    if (!fs.existsSync(path.resolve(wt, f))) fail(`file does not exist in worktree: ${f}`);
  }
  if (recover !== null) recoverSeals({ id, wt, branch, files, reason: recover });

  // Re-seal rule (C-15): only qa-red( commits may follow the first qa-red( commit.
  const log = git(wt, ['log', '--format=%s', `${branch}..HEAD`]);
  if (log.status !== 0) fail(`git log failed: ${log.stderr.trim()}`);
  const subjects = log.stdout.split('\n').filter(Boolean).reverse(); // oldest first
  const firstRed = subjects.findIndex((s) => s.startsWith('qa-red('));
  let resealed = false;
  if (formatOnly) {
    if (firstRed < 0) fail(`--format-only refused: no qa-red(${id}) commit on this branch`);
    if (!subjects.slice(firstRed).some((s) => !s.startsWith('qa-red('))) {
      fail('--format-only refused: no Developer commit yet; the sealed test can still be re-sealed without --format-only');
    }
    const sealers = new Map(); // rel path -> [item ids that sealed it]
    const sl = git(wt, ['log', '--format=%x01%s', '--name-only', `${branch}..HEAD`]).stdout;
    for (const chunk of sl.split('\x01').slice(1)) {
      const [subject, ...names] = chunk.split('\n');
      const m = /^qa-red\(([^)]+)\)/.exec(subject);
      if (!m) continue;
      for (const n of names.filter(Boolean)) sealers.set(n, [...(sealers.get(n) ?? []), m[1]]);
    }
    const sealedNow = sealsOf(wt, id, branch).paths;
    for (const f of files) {
      const rel = relOf(wt, f);
      const by = sealers.get(rel) ?? (sealedNow.has(rel) ? [id] : null);
      if (!by) fail(`--format-only refused: ${rel} was not sealed by any qa-red commit`);
      if (!by.includes(id)) fail(`--format-only refused: ${rel} was sealed by ${by[0]}, not ${id}`);
      const sealSha = sealedNow.get(rel)?.commit
        ?? git(wt, ['log', '-1', '--format=%H', '--basic-regexp', `--grep=^qa-red(${id})`, `${branch}..HEAD`, '--', rel]).stdout.trim();
      const d = git(wt, ['diff', '--ignore-all-space', '--ignore-blank-lines', '--quiet', sealSha, '--', rel]);
      if (d.status !== 0) fail(`--format-only refused: ${rel} differs from its sealed version by more than whitespace`);
    }
    const addF = git(wt, ['add', '--', ...files]);
    if (addF.status !== 0) fail(`git add failed: ${addF.stderr.trim()}`);
    const cf = git(wt, ['commit', '-m', `qa-red(${id}): format-only`, '--', ...files], { SKIP_RED_GATE: '1' });
    if (cf.status !== 0) fail(`git commit failed: ${cf.stderr.trim()} ${cf.stdout.trim()}`);
    const fsha = git(wt, ['rev-parse', 'HEAD']).stdout.trim();
    appendSeal(activeSprint(), wt, { ts: new Date().toISOString(), mode: 'seal', item: id, exit: 0, raw_exit: 0, flagged_checks: [], sealed_sha: fsha, format_only: true });
    process.stdout.write(`${JSON.stringify({ id, sealed_sha: fsha, scan_exit: 0, flags: [], format_only: true })}\n`);
    process.exit(0);
  }
  if (amendment) {
    if (firstRed < 0) fail(`--amendment refused: no qa-red(${id}) commit on this branch to amend`);
    const sealedFiles = new Set(
      git(wt, ['log', '--format=', '--name-only', '--basic-regexp', `--grep=^qa-red(${id})`, `${branch}..HEAD`])
        .stdout.split('\n').filter(Boolean),
    );
    for (const f of files) {
      const rel = path.relative(wt, path.resolve(wt, f)).split(path.sep).join('/');
      if (sealedFiles.has(rel)) fail(`--amendment refused: ${rel} was already sealed by a qa-red(${id}) commit`);
      if (git(wt, ['cat-file', '-e', `HEAD:${rel}`]).status === 0) fail(`--amendment refused: ${rel} is not a new file`);
    }
  } else if (firstRed >= 0) {
    if (subjects.slice(firstRed).some((s) => !s.startsWith('qa-red('))) {
      fail('re-seal refused: a non-qa-red commit follows the first qa-red commit (Developer has started)');
    }
    resealed = true;
  }

  // Read before the commit: a rebuilt branch (the recorded seal is not on it) records its tests anew.
  const prior = amendment ? null : sealsOf(wt, id, branch);

  // Volume base (STORY-066-22): tests this branch added since it left the sprint branch.
  const mb = git(wt, ['merge-base', branch, 'HEAD']);
  const redBase = mb.status === 0 ? mb.stdout.trim() : '';
  const rels = files.map((f) => path.relative(wt, path.resolve(wt, f)).split(path.sep).join('/'));

  const add = git(wt, ['add', '--', ...files]);
  if (add.status !== 0) fail(`git add failed: ${add.stderr.trim()}`);
  const commit = git(
    wt,
    ['commit', '-m', amendment ? `qa-red(${id}): amendment` : `qa-red(${id}): write failing tests`, '--', ...files],
    resealed || amendment ? { SKIP_RED_GATE: '1' } : { CLEARGATE_SEAL_COMMIT: '1' },
  );
  if (commit.status !== 0) fail(`git commit failed: ${commit.stderr.trim()} ${commit.stdout.trim()}`);
  const sha = git(wt, ['rev-parse', 'HEAD']).stdout.trim();

  // Counts.
  let tests = 0;
  files.forEach((f, k) => {
    const text = fs.readFileSync(path.resolve(wt, f), 'utf8');
    tests += redBase
      ? Math.max(0, countTests(f, text) - countTests(f, readBaseText(wt, redBase, rels[k])))
      : countTests(f, text);
  });
  const itemFile = findItemFile(id);
  const scenarios = itemFile ? countScenarios(fs.readFileSync(itemFile, 'utf8'), { excludeHoldout: true }) : 0;

  // Scan.
  const scanEnv = { ...process.env };
  if (scenarios > 0 && !amendment) {
    scanEnv.CLEARGATE_RED_FILES = rels.join('\n');
    scanEnv.CLEARGATE_RED_SCENARIOS = String(scenarios);
    if (redBase) scanEnv.CLEARGATE_RED_BASE = redBase;
    else delete scanEnv.CLEARGATE_RED_BASE;
  } else {
    delete scanEnv.CLEARGATE_RED_FILES;
    delete scanEnv.CLEARGATE_RED_SCENARIOS;
    delete scanEnv.CLEARGATE_RED_BASE;
  }
  const scan = spawnSync('bash', [path.join(SCRIPT_DIR, 'pre_gate_runner.sh'), 'arch', wt, branch], {
    encoding: 'utf8',
    env: scanEnv,
  });
  const scanExit = scan.status ?? 2;

  // Report: parse flags, then move it out of the worktree.
  const sprint = activeSprint();
  const reportFile = path.join(wt, '.cleargate', 'reports', 'pre-arch-scan.txt');
  let flags = [];
  let scanExitFinal = scanExit;
  let expectedRed = null;
  if (fs.existsSync(reportFile)) {
    const reportLines = fs.readFileSync(reportFile, 'utf8').split('\n');
    const fails = [];
    for (const line of reportLines) {
      const m = /^\[(FAIL|WARN)\] ([^:]+):/.exec(line);
      if (m && !flags.includes(m[2])) flags.push(m[2]);
      if (m && m[1] === 'FAIL' && !fails.includes(m[2])) fails.push(m[2]);
    }
    if (scanExit === 1 && fails.length === 1 && fails[0] === 'typecheck') {
      const at = reportLines.findIndex((l) => /^\[FAIL\] typecheck:/.test(l));
      const blk = [];
      for (let i = at + 1; i < reportLines.length && reportLines[i].startsWith('  | '); i++) blk.push(reportLines[i]);
      const c = classifyExpectedRed(blk.join('\n'), files, wt);
      if (c) {
        expectedRed = c.expectedRed;
        flags = flags.filter((f) => f !== 'typecheck');
        scanExitFinal = 0;
        appendExpectedRedTrailer(reportFile, c.expectedRed, scanExit);
      }
    }
    if (sprint) {
      const dest = path.join(ROOT, '.cleargate', 'sprint-runs', sprint, 'reports', `${id}-pre-arch-scan.txt`);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      try { fs.renameSync(reportFile, dest); } catch {
        fs.copyFileSync(reportFile, dest);
        fs.rmSync(reportFile, { force: true });
      }
    } else {
      fs.rmSync(reportFile, { force: true });
    }
  }

  const sealLine = { ts: new Date().toISOString(), mode: 'seal', item: id, exit: scanExitFinal, raw_exit: scanExit, flagged_checks: flags, sealed_sha: sha };
  if (amendment) sealLine.amendment = true;
  if (expectedRed) sealLine.expected_red = expectedRed;
  if (prior?.broken.length) {
    const held = [...prior.paths.keys()].filter((rel) => entryAt(wt, 'HEAD', rel));
    Object.assign(sealLine, recoveryFields(wt, prior, [...new Set([...held, ...rels])], 're-sealed on a branch whose recorded seal was missing'));
  }
  appendSeal(sprint, wt, sealLine);

  const out = { id, sealed_sha: sha, scan_exit: scanExitFinal, flags, tests, scenarios };
  if (expectedRed) { out.expected_red = expectedRed; out.scan_exit_raw = scanExit; }
  if (resealed) out.resealed = true;
  if (amendment) out.amendment = true;
  process.stdout.write(`${JSON.stringify(out)}\n`);
  if (scanExitFinal === 0) process.exit(0);
  if (scanExitFinal === 1) process.exit(1);
  process.stderr.write(`seal_red: scan exited ${scanExit}\n`);
  process.exit(2);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) main();
