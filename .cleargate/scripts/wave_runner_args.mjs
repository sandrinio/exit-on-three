#!/usr/bin/env node
/**
 * wave_runner_args.mjs — builds the `args` object for wave_runner.js (STORY-066-11).
 *
 * The runner is a Workflow script: it cannot read files or import. This helper reads the
 * real inputs (waves.json, state.json, the loop: block of config.yml, segment_stages.mjs)
 * and prints one JSON line the runner takes as `args`.
 *
 *   node wave_runner_args.mjs --sprint <SPRINT-ID> --wave <wave-id> [--item <ID> [--from <stage>] [--issue <text>]] [--validate <verdicts.json>]
 *   node wave_runner_args.mjs --sprint <SPRINT-ID> --recovery <ID>
 *
 * Recovery record (CR-155): --validate is the one writer of sprint-runs/<SPRINT-ID>/recovery/<ID>.json.
 * It records why an item stopped (decideRecovery, segment_stages.mjs) with the revisions git shows, and
 * marks it resolved on a later GREEN verdict or merge. --recovery prints it against what git shows now.
 * The record is a plain file in the checkout: whoever can write it can forge it. Git is only read here.
 *
 * Exit 0 ok; 1 invalid verdicts (--validate) or an unreadable record (--recovery); 2 usage, precondition,
 * a refused retry or a record that cannot be written (nothing on stdout).
 * Node built-ins only; stack-neutral (reads no package.json).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STAGE_NAMES, stagesFor, laneOf, normaliseLane, decideRecovery, applyInputs } from './segment_stages.mjs';
// A namespace import: a copy of seal_red.mjs without the seal reader must read as "unknown", not fail to load.
import * as sealRed from './seal_red.mjs';
import { BOUNCE_CAP } from './constants.mjs';
import { extractFailing } from './record_baseline.mjs';
import {
  mintRunId,
  worktreeAddCommand,
  storyBases,
  integrationReady,
  validateVerdicts,
  loadLockedExecutionProfile,
} from './launch_wave.mjs';
import { sprintBranchFor, resolveRepoRoot } from './dispatch_serial.mjs';
import { extractWorkItemIds, matchesId } from './lib/work-item-id.mjs';
import { withholdHoldouts } from './qa_red_lint.mjs';

// Loaded apart: merge_story.mjs needs more of seal_red.mjs than this file does. When it cannot load, only the question fails.
const merge = await import('./merge_story.mjs').catch((error) => ({ error }));

export const USAGE = `Usage: node .cleargate/scripts/wave_runner_args.mjs --sprint <SPRINT-ID> --wave <wave-id> [--item <ID> [--from <stage>] [--issue <text>]] [--validate <verdicts.json>]
  Prints the args for wave_runner.js as one JSON line (exit 0).
  --sprint <SPRINT-ID> --recovery <ID>  print why that item stopped, checked against git now; writes nothing (no --wave, no other flag)
  --item <ID>  args for that one item of the wave (re-run a blocked item; usage error when it is not in the wave or is Done)
  --from <stage>  needs --item; the agent stage of its lane to start at, never later than qa-verify (after qa-red it reuses the newest qa-red(<ID>) commit on story/<ID>)
  --issue <text>  needs --item; the rework input for the first stage
  --validate <verdicts.json>  check the runner's return with validateVerdicts in serial mode: exit 0 valid, 1 invalid. Takes a bare verdict array, {verdicts} (an object with a verdicts array), the Workflow return {result:{verdicts}} (with its waiting list), one verdict object, or the JSON line merge_story.mjs prints. Records each stop and resolves the record on GREEN
The repo root is ORCHESTRATOR_PROJECT_DIR, else the git top level of the cwd. Usage errors exit 2 with nothing on stdout.
`;

export const SHIPPED_MODEL_DEFAULTS = Object.freeze({
  models_by_lane: Object.freeze({ runtime: Object.freeze({ 'qa-verify': 'opus' }) }),
});

const MODEL_VALUES = ['haiku', 'sonnet', 'opus'];

/**
 * Stage name → execution role (mirrors wave_runner.js's ADAPTERS role mapping;
 * duplicated here because wave_runner.js is a Workflow script with no imports).
 * SPRINT-52 prerequisite §1 (local-only): under a locked execution profile, every
 * stage actually dispatched must map to a role the profile permits, checked before
 * any wave argument — let alone any dispatch — is produced.
 */
const ROLE_FOR_STAGE = Object.freeze({
  'story-plan': 'architect',
  'qa-red': 'qa',
  'architect-tpv': 'architect',
  developer: 'developer',
  'qa-verify': 'qa',
  'architect-review': 'architect',
});

/** The model a locked profile permits for one stage: its override where one applies, else the default. */
function lockedStageModel(profile, lane, stage) {
  const o = profile.overrides ?? {};
  return o[ROLE_FOR_STAGE[stage]] ?? o[`${stage}:${lane}`] ?? profile.model;
}

// Lanes probed only to learn which stage names are agent stages (never to decide what runs).
const PROBE_LANES = ['standard', 'runtime'];
const AGENT_STAGE_NAMES = new Set(
  STAGE_NAMES.filter((n) => PROBE_LANES.some((l) => stagesFor(l).some((s) => s.name === n && s.kind === 'agent'))),
);

/**
 * Dependency-free line scan of the `loop:` block (precedent: close_sprint.mjs readConfigFlag).
 * Pure; bad entries become warnings and are ignored.
 * @param {string} text
 * @returns {{ models: Record<string,string>, models_by_lane: Record<string, Record<string,string>>, warnings: string[] }}
 */
export function readLoopConfig(text) {
  const out = { models: {}, models_by_lane: {}, warnings: [] };
  const lines = String(text ?? '').split('\n');
  let inLoop = false;
  let section = null;
  let lane = null;
  const okModel = (where, v) => {
    const m = v.toLowerCase();
    if (MODEL_VALUES.includes(m)) return m;
    out.warnings.push(`loop.${where}: '${v}' is not one of ${MODEL_VALUES.join(' | ')}; ignored`);
    return null;
  };
  const okStage = (where, s) => {
    if (AGENT_STAGE_NAMES.has(s)) return true;
    out.warnings.push(`loop.${where}: '${s}' is not an agent stage name; ignored`);
    return false;
  };
  for (const raw of lines) {
    const isTop = /^\S/.test(raw) && !/^#/.test(raw);
    if (!inLoop) {
      if (/^loop:\s*(#.*)?$/.test(raw)) inLoop = true;
      continue;
    }
    if (isTop) break;
    if (raw.trim() === '' || /^\t/.test(raw) || /^\s*#/.test(raw)) continue;
    const line = raw.replace(/\s+#.*$/, '').replace(/\s+$/, '');
    const m = /^( *)([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const indent = m[1].length;
    const key = m[2];
    const val = m[3].replace(/^["']|["']$/g, '').trim();
    if (indent === 2) {
      section = key === 'models' || key === 'models_by_lane' ? key : null;
      lane = null;
    } else if (indent === 4 && section === 'models') {
      if (val === '' || !okStage(`models.${key}`, key)) continue;
      const mv = okModel(`models.${key}`, val);
      if (mv) out.models[key] = mv;
    } else if (indent === 4 && section === 'models_by_lane') {
      if (normaliseLane(key) !== key) {
        out.warnings.push(`loop.models_by_lane.${key}: not a known lane; ignored`);
        lane = null;
      } else lane = key;
    } else if (indent === 6 && section === 'models_by_lane' && lane) {
      if (val === '' || !okStage(`models_by_lane.${lane}.${key}`, key)) continue;
      const mv = okModel(`models_by_lane.${lane}.${key}`, val);
      if (mv) (out.models_by_lane[lane] ??= {})[key] = mv;
    }
  }
  return out;
}

/** models_by_lane[lane][stage] (user over shipped default), then models[stage], then null. */
export function resolveModel(cfg, lane, stage) {
  return (
    cfg?.models_by_lane?.[lane]?.[stage] ??
    SHIPPED_MODEL_DEFAULTS.models_by_lane?.[lane]?.[stage] ??
    cfg?.models?.[stage] ??
    null
  );
}

/**
 * @param {{ plan: object, state: object|null, sprintId: string, waveId: string, configText?: string, findFile?: (id: string) => string|null, findView?: (id: string, file: string|null) => string|null,
 *   item?: string|null, from?: string|null, issue?: string|null, worktreeExists?: (id: string) => boolean,
 *   sealedRed?: (id: string) => string|null, branchTip?: (id: string) => string|null, planExists?: (id: string) => boolean,
 *   executionProfile?: { model: string, roles: string[] } | null }} o
 *   `executionProfile` (SPRINT-52 prerequisite §1, local-only): the result of `loadLockedExecutionProfile`
 *   (already proven against a host-proof file by the caller). When given, every agent stage's dispatch
 *   model is forced to the exact locked model id (or its fixed override) — config.yml's `loop:` block and the shipped runtime-QA
 *   default are both ignored, never blended with the lock — and a stage whose mapped role is outside
 *   `executionProfile.roles` throws before any item is built. `null`/absent leaves today's resolution
 *   order (`models_by_lane` → shipped default → `models` → null) completely unaffected.
 */
export function buildWaveArgs({
  plan,
  state,
  sprintId,
  waveId,
  configText = '',
  findFile = () => null,
  findView = (id, file) => file,
  item = null,
  from = null,
  issue = null,
  worktreeExists = () => false,
  sealedRed = () => null,
  branchTip = () => null,
  planExists = () => true,
  executionProfile = null,
  stopped = [],
  sealCheck = () => {},
}) {
  const sprintBranch = sprintBranchFor(sprintId);
  const wave = (plan?.waves ?? []).find((w) => w && w.wave === waveId);
  if (!wave) throw new Error(`unknown wave '${waveId}'`);
  const bases = storyBases(plan);
  const cfg = readLoopConfig(configText);
  const merged = Object.entries(state?.stories ?? {})
    .filter(([, v]) => v && (v.state === 'Done' || v.state === 'Sprint Review'))
    .map(([id]) => id)
    .sort();
  const mergedSet = new Set(merged);
  const held = item ? [] : (wave.stories ?? []).filter((id) => !mergedSet.has(id) && stopped.includes(id));
  let ids = (wave.stories ?? []).filter((id) => !mergedSet.has(id) && !held.includes(id));
  if (item) {
    if (!(wave.stories ?? []).includes(item)) throw new Error(`--item ${item} is not in wave '${waveId}'`);
    if (mergedSet.has(item)) throw new Error(`--item ${item} is already merged (${state?.stories?.[item]?.state})`);
    ids = [item];
  }
  const items = ids.map((id) => {
    const lane = normaliseLane(laneOf(id, { state, plan }));
    const upstream = plan.stories?.[id]?.upstream ?? [];
    const base =
      upstream.length > 0 && upstream.every((u) => mergedSet.has(u)) ? sprintBranch : (bases[id] ?? sprintBranch);
    const stages = stagesFor(lane);
    const models = {};
    for (const s of stages) {
      if (s.kind !== 'agent') continue;
      if (executionProfile) {
        const role = ROLE_FOR_STAGE[s.name];
        if (!role || !executionProfile.roles.includes(role)) {
          throw new Error(
            `execution profile: role "${role ?? 'unknown'}" for stage "${s.name}" is not permitted under the locked profile (locked roles: ${executionProfile.roles.join(', ')})`,
          );
        }
        models[s.name] = lockedStageModel(executionProfile, lane, s.name);
      } else {
        models[s.name] = resolveModel(cfg, lane, s.name);
      }
    }
    return {
      id,
      lane,
      base,
      upstream,
      stages: JSON.parse(JSON.stringify(stages)),
      models,
      runId: mintRunId(id, sprintId),
      file: findFile(id),
      view_file: findView(id, findFile(id)),
    };
  });
  if (item) {
    const it = items[0];
    if (from) {
      const agentNames = it.stages.filter((s) => s.kind === 'agent').map((s) => s.name);
      if (!agentNames.includes(from)) {
        throw new Error(`--from ${from} is not an agent stage of lane '${it.lane}' (${agentNames.join(', ')})`);
      }
      const names = it.stages.map((s) => s.name);
      const at = names.indexOf(from);
      const qv = names.indexOf('qa-verify');
      const sp = names.indexOf('story-plan');
      if (qv >= 0 && at > qv) throw new Error(`--from ${from} would skip qa-verify; start at qa-verify or earlier`);
      if (sp >= 0 && at > sp && !planExists(item)) {
        throw new Error(`--from ${from} would skip story-plan but plans/${item}.md does not exist`);
      }
      it.startAt = from;
      const red = names.indexOf('qa-red');
      const dev = names.indexOf('developer');
      if (red >= 0 && at > red) {
        it.qaSha = sealedRed(item);
        if (!it.qaSha) throw new Error(`no qa-red(${item}) commit on story/${item}`);
      }
      if (dev >= 0 && at > dev) {
        it.devSha = branchTip(item);
        if (!it.devSha || it.devSha === it.qaSha) throw new Error(`no Developer commit on story/${item}`);
        sealCheck(item);
      }
    }
    if (issue) it.issue = issue;
  }
  const worktreeCommands = items
    .filter((it) => !worktreeExists(it.id))
    .filter((it) => (plan.stories?.[it.id] ? integrationReady(plan, it.id, merged) : true))
    .map((it) => worktreeAddCommand(it.id, it.base));
  return {
    sprintId,
    sprintBranch,
    bounceCap: BOUNCE_CAP,
    merged,
    worktreeCommands,
    items,
    ...(held.length > 0 ? { stopped: held } : {}),
    executionProfile: executionProfile
      ? {
          model: executionProfile.model,
          roles: executionProfile.roles,
          ...(executionProfile.overrides ? { overrides: executionProfile.overrides } : {}),
        }
      : null,
  };
}

// ── Recovery record (CR-155) ─────────────────────────────────────────────────

const RECORD_VERSION = 1;
const SHA_40 = /^[0-9a-f]{40}$/;

/** Read-only git in the project: trimmed stdout, or null on any failure. */
function gitReader(root, env) {
  const run = (args) => {
    try {
      return execFileSync('git', args, { cwd: root, env: { ...env, GIT_NO_REPLACE_OBJECTS: '1' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  };
  return {
    out: (...args) => run(args)?.trim() || null,
    ok: (...args) => run(args) !== null,
    raw: (...args) => run(args),
  };
}

const lines = (text) => String(text ?? '').split('\n').filter(Boolean);
const short = (sha) => sha ?? 'missing';

/** Everything the record needs of one sprint. `plan` is waves.json. */
export function recoveryContext({ root, env = process.env, sprintId, plan = null, state = null }) {
  const dir = path.join(root, '.cleargate', 'sprint-runs', sprintId);
  const waves = plan ?? readJson(path.join(dir, 'plans', 'waves.json'), 'waves.json');
  let current = state;
  if (current === null) {
    try {
      current = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    } catch {
      current = null;
    }
  }
  const merged = new Set(
    Object.entries(current?.stories ?? {})
      .filter(([, v]) => v && (v.state === 'Done' || v.state === 'Sprint Review'))
      .map(([id]) => id),
  );
  return {
    root,
    env,
    sprintId,
    dir,
    plan: waves,
    state: current,
    merged,
    sprintBranch: sprintBranchFor(sprintId),
    bases: storyBases(waves),
    git: gitReader(root, env),
  };
}

const laneIn = (ctx, id) => normaliseLane(laneOf(id, { state: ctx.state, plan: ctx.plan }));
const storyRef = (id) => `refs/heads/story/${id}`;
const head = (ctx, ref) => ctx.git.out('rev-parse', '--verify', '-q', `${ref}^{commit}`);
/** A git call whose failure is not an answer: throws when git was killed or failed. */
function gitRead(ctx, ...args) {
  const r = spawnSync('git', args, { cwd: ctx.root, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw Object.assign(new Error(`git ${args.join(' ')}: ${r.stderr?.trim() || r.error?.message || 'the call was killed'}`), { status: r.status, code: r.error?.code });
  return r.stdout.trim();
}
/** Like `head`, but null only says that there is no such branch, no repository or no git. */
function branchHead(ctx, ref) {
  try {
    return gitRead(ctx, 'rev-parse', '--verify', '-q', `${ref}^{commit}`);
  } catch (e) {
    if (e.status === 1 || e.code === 'ENOENT' || (e.status === 128 && /not a git repository/.test(e.message))) return null;
    throw e;
  }
}
const isAncestor = (ctx, a, b) => ctx.git.ok('merge-base', '--is-ancestor', a, b);

/** The planned base of an item, the one in effect now, and its contract branch if it has one. */
function basesOf(ctx, id) {
  const planned = ctx.bases[id] ?? ctx.sprintBranch;
  const upstream = ctx.plan.stories?.[id]?.upstream ?? [];
  const landed = upstream.length > 0 && upstream.every((u) => ctx.merged.has(u));
  const contract = (ctx.plan.contracts ?? []).some((c) => c && c.branch === planned) ? planned : null;
  return { planned, effective: landed ? ctx.sprintBranch : planned, landed, contract };
}

/** The first parent of the merge on the sprint branch that brought `tip` in, or null. */
function landedOn(ctx, tip) {
  for (const line of lines(ctx.git.out('log', '--first-parent', '--merges', '--format=%P', `refs/heads/${ctx.sprintBranch}`, '--'))) {
    const [first, ...others] = line.split(' ');
    if (others.includes(tip)) return first;
  }
  return null;
}

/**
 * The Developer's commit: the newest first-parent, non-merge commit of the story's own that is not a
 * `qa-red(<ID>)` commit, judged by its subject. What the planned base holds (a contract's skeleton, an
 * upstream story) is not the story's own.
 */
function developerCommit(ctx, id) {
  const tip = head(ctx, storyRef(id));
  if (!tip) return null;
  const not = [ctx.sprintBranch, basesOf(ctx, id).planned].map((b) => head(ctx, `refs/heads/${b}`)).filter(Boolean);
  const own = (excluded) =>
    lines(ctx.git.out('log', '--first-parent', '--no-merges', '--format=%H%x09%s', tip, ...(excluded.length ? ['--not', ...excluded] : []), '--'))
      .map((l) => l.split('\t'))
      .find(([, ...subject]) => !subject.join('\t').startsWith(`qa-red(${id})`))?.[0] ?? null;
  const found = own(not);
  if (found) return found;
  // After a landed merge nothing is left beside the sprint branch: read from where the merge started.
  const first = landedOn(ctx, tip);
  return first ? own([first]) : null;
}

/** The `qa-red(<ID>)` commits of the story branch, newest first. No base limit: it still reads after a landed merge. */
function sealCommits(ctx, id) {
  const tag = `qa-red(${id})`;
  return lines(ctx.git.out('log', '--basic-regexp', `--grep=^${tag}`, '--format=%H%x09%s', storyRef(id), '--'))
    .map((l) => l.split('\t'))
    .filter(([, ...subject]) => subject.join('\t').startsWith(tag))
    .map(([sha]) => sha);
}

/** What one commit changed against its first parent. */
function commitChanges(ctx, sha) {
  const out = ctx.git.raw('diff-tree', '-r', '--no-renames', '--no-commit-id', '-z', `${sha}^1`, sha);
  if (out === null) throw new Error(`cannot read the changes of ${sha}`);
  const parts = out.split('\0');
  const changes = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode, newMode, , , status] = parts[i].slice(1).split(' ');
    changes.push({ status, oldMode, newMode, path: parts[i + 1] });
  }
  return changes;
}

/** What BUG-175's recovery recorded for this item; null when there is none or it cannot be read. */
function recordedRecovery(ctx, id) {
  if (typeof sealRed.readSeals !== 'function') return null;
  try {
    return readStorySeals(ctx, id).recovered ?? null;
  } catch {
    return null;
  }
}

/** The exports of BUG-175's seal reader this file calls. A copy without them judges nothing here. */
const hasSealReader = () => ['readSeals', 'entryAt', 'heldBy', 'judgeSeal'].every((name) => typeof sealRed[name] === 'function');

const readStorySeals = (ctx, id) =>
  sealRed.readSeals({
    repo: ctx.root,
    id,
    roots: [ctx.root],
    sprintId: ctx.sprintId,
    own: [`refs/heads/${ctx.sprintBranch}..${storyRef(id)}`],
    tip: storyRef(id),
    landed: head(ctx, `refs/heads/${ctx.sprintBranch}`),
  });

/**
 * Sealed files that a commit other than QA's changed, judged by BUG-175's one judge, as the merge does: the
 * story tip holds the sealed entry, or git's clean combination with what the sprint branch did. `qa` marks a
 * file only QA can decide; those come first. With a broken record that is every file: the merge asks for the record
 * before the files. A path whose newest commit since its seal is a `qa-red(<ID>)` one belongs to the corrected-seal
 * rule. Throws when the reader does.
 * @returns {{ sha: string, path: string, qa: boolean }[]}
 */
function editedSeals(ctx, id) {
  const seals = readStorySeals(ctx, id);
  if (seals.fast || !seals.sealed) return [];
  const tip = head(ctx, storyRef(id));
  const sprint = `refs/heads/${ctx.sprintBranch}`;
  const held = sealRed.heldBy(ctx.root, tip, sprint);
  const at = (rel) => sealRed.entryAt(ctx.root, tip, rel);
  const bad = [];
  for (const [rel, want] of seals.paths) {
    const verdict = sealRed.judgeSeal(ctx.root, rel, want, { held, tip, sprints: [sprint] }, at);
    if (verdict.ok) continue;
    const touched = ctx.git.out('--literal-pathspecs', 'log', '-1', '--first-parent', '--format=%H%x09%s', `${want.commit}..${tip}`, '--', rel);
    const [sha, ...subject] = (touched ?? `${tip}\t`).split('\t');
    if (!subject.join('\t').startsWith(`qa-red(${id})`)) bad.push({ sha, path: rel, qa: seals.broken.length > 0 || !verdict.to });
  }
  return bad.sort((a, b) => b.qa - a.qa);
}

/**
 * The landed merge of `id` that a commit took out and the story has not taken back: `{ merge, by }`, or null.
 * The merge asks this first, before the seal record and the files, in every lane. Throws when git cannot
 * answer: a killed or failed call is never read as "not taken out".
 */
function undoneBy(ctx, id) {
  // Beside a seal_red.mjs without the seal reader the merge cannot run either, so there is nothing it would ask.
  if (merge.error && !hasSealReader()) return null;
  if (merge.error) throw merge.error;
  const sprint = branchHead(ctx, `refs/heads/${ctx.sprintBranch}`);
  const tip = branchHead(ctx, storyRef(id));
  if (!sprint || !tip) return null;
  // The merge asks this of its result, which holds both branches: what either of them brought back is back. The
  // commit that the merge prints for "by hand" counts on the story side only, so on the bare story tip it is read here.
  const outOf = (result) => merge.takenOut({ root: ctx.root, id, from: sprint, storyTip: tip, result })?.all ?? [];
  const story = outOf(tip);
  if (story.length === 0) return null;
  const landed = outOf(sprint);
  const byHand = gitRead(ctx, 'log', '--no-merges', '--name-only', '--format=%x00%s', `${sprint}..${tip}`, '--').split('\0').map((c) => c.trim());
  return story.find(({ by }) => landed.some((o) => o.by === by) && !byHand.includes(`This reverts commit ${by} (by hand)`)) ?? null;
}

/**
 * Seal commits made after `developer` that are not corrected seals: each must add a new file or change
 * only whitespace, unless the seal reader's recorded recovery covers it.
 * @returns {{ sha: string, path: string }[]}
 */
function uncorrectedSeals(ctx, id, developer, notices) {
  const seals = sealCommits(ctx, id);
  const bad = [];
  let recovery;
  seals.forEach((sha, i) => {
    if (!developer || sha === developer || !isAncestor(ctx, developer, sha)) return;
    const held = new Set(seals.slice(i + 1).flatMap((older) => commitChanges(ctx, older).map((c) => c.path)));
    for (const c of commitChanges(ctx, sha)) {
      const added = c.status === 'A' && !held.has(c.path);
      const format =
        c.status === 'M' &&
        c.oldMode === c.newMode &&
        ctx.git.ok('--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--ignore-all-space', '--ignore-blank-lines', '--quiet', `${sha}^1`, sha, '--', c.path);
      if (added || format) continue;
      recovery ??= recordedRecovery(ctx, id);
      const covered =
        recovery &&
        isAncestor(ctx, sha, recovery.sealed_sha) &&
        [...(recovery.files ?? []), ...(recovery.released ?? [])].includes(c.path);
      if (covered) notices?.push(`${id}: ${c.path} changed in ${sha}; QA recorded it with a seal recovery: ${recovery.recovered}`);
      else bad.push({ sha, path: c.path });
    }
  });
  return bad;
}

/** The revisions git shows for an item. A commit the verdict names that left the branch is kept, as lost. */
function revisionsOf(ctx, id, result = null) {
  const tip = head(ctx, storyRef(id));
  const named = (value, found) => {
    if (typeof value !== 'string' || value === '') return found;
    const sha = head(ctx, value);
    if (sha) return tip && !isAncestor(ctx, sha, tip) ? sha : found;
    return SHA_40.test(value) ? value : found;
  };
  const { effective, contract } = basesOf(ctx, id);
  let base = null;
  if (tip && head(ctx, `refs/heads/${effective}`)) {
    let sha = ctx.git.out('merge-base', tip, `refs/heads/${effective}`);
    if (sha === tip) sha = landedOn(ctx, tip) ? ctx.git.out('merge-base', tip, landedOn(ctx, tip)) : sha;
    if (sha) base = { branch: effective, sha };
  }
  const contractTip = contract ? head(ctx, `refs/heads/${contract}`) : null;
  return {
    tip,
    developer: named(result?.devSha, developerCommit(ctx, id)),
    seal: named(result?.qaSha, sealCommits(ctx, id)[0] ?? null),
    base,
    contract: contractTip ? { branch: contract, sha: contractTip } : null,
  };
}

/** Compare the revisions on record with what git shows now. Reads only. */
export function readInputs(ctx, id, record) {
  const rev = record.revisions ?? {};
  const tip = branchHead(ctx, storyRef(id));
  const changes = [];
  const add = (input, recorded, now, effect) => changes.push({ input, recorded: short(recorded), now: short(now), effect });
  let next = null; // the stage that has to act first
  let role = null; // who acts, when what git shows now says it
  if (!tip) {
    // Teardown is done, or nothing was ever built: there is nothing to compare.
    if (record.next_stage === 'merge' || (!rev.developer && !rev.seal)) return { state: 'not checked', changes };
    if (rev.developer) add('developer', rev.developer, null, 'refused: the story branch is gone');
    if (rev.seal) add('seal', rev.seal, null, 'refused: the story branch is gone');
  } else {
    const developer = developerCommit(ctx, id);
    if (rev.developer && !isAncestor(ctx, rev.developer, tip)) {
      add('developer', rev.developer, tip, 'refused: the recorded commit is no longer on the story branch');
    } else if (developer && developer !== rev.developer) {
      add('developer', rev.developer, developer, 'changed: reviews no longer count');
    }

    const seal = sealCommits(ctx, id)[0] ?? null;
    if (rev.seal && !isAncestor(ctx, rev.seal, tip)) {
      add('seal', rev.seal, tip, 'refused: the recorded seal is no longer on the story branch');
    } else if (seal && seal !== rev.seal) {
      const bad = developer
        ? uncorrectedSeals(ctx, id, developer).filter((b) => !rev.seal || !isAncestor(ctx, b.sha, rev.seal))
        : [];
      if (bad.length > 0) add('seal', rev.seal, seal, `refused: ${bad[0].path} changed in ${bad[0].sha} and is not a corrected seal`);
      else add('seal', rev.seal, seal, 'changed: reviews no longer count');
    }

    // The merge's questions in the merge's order: a merge taken out, then the seal record, then the files.
    let undone = null;
    try {
      undone = undoneBy(ctx, id);
    } catch (e) {
      add('merge', null, tip, `changed: whether a landed merge was taken out cannot be read: ${e.message}`);
      next = 'developer';
    }
    if (undone) {
      add('merge', undone.merge, undone.by, `changed: ${undone.by} took the merge of ${id} out; bring that back first`);
      next = 'developer';
      role = 'developer';
    }

    const fast = laneIn(ctx, id) === 'fast';
    if (!undone && hasSealReader() && !fast && !changes.some((c) => c.input === 'seal' && c.effect.startsWith('refused'))) {
      try {
        const [edited] = editedSeals(ctx, id);
        if (edited?.qa) {
          add('seal', rev.seal, edited.sha, `changed: ${edited.path} differs from its seal since ${edited.sha}; only QA can decide, and records it with seal_red.mjs --recover`);
        } else if (edited) {
          add('seal', rev.seal, edited.sha, `changed: ${edited.path} was changed by ${edited.sha}, which is not QA's commit`);
          next = 'developer';
        }
      } catch (e) {
        add('seal', rev.seal, tip, `changed: the sealed tests cannot be read: ${e.message}`);
        next = 'developer';
      }
    }

    const { planned, effective, landed, contract } = basesOf(ctx, id);
    if (!rev.base) {
      const now = head(ctx, `refs/heads/${effective}`);
      add('base', null, now, now ? 'changed: no base was recorded' : `refused: the base branch ${effective} is missing`);
    } else {
      const now = head(ctx, `refs/heads/${effective}`);
      if (rev.base.branch !== planned && rev.base.branch !== effective) {
        add('base', rev.base.sha, head(ctx, `refs/heads/${planned}`), `refused: waves.json now plans the base ${planned}, not ${rev.base.branch}`);
      } else if (!now || !isAncestor(ctx, rev.base.sha, now) || !isAncestor(ctx, rev.base.sha, tip)) {
        add('base', rev.base.sha, now, `refused: the recorded base is not in ${now ? effective : `the missing branch ${effective}`} and the story branch`);
      } else {
        const shared = ctx.git.out('merge-base', tip, `refs/heads/${effective}`);
        if (shared && shared !== tip && shared !== rev.base.sha && isAncestor(ctx, rev.base.sha, shared)) {
          add('base', rev.base.sha, shared, 'changed: the base was merged into the story; reviews no longer count');
        } else if (now !== rev.base.sha) {
          add('base', rev.base.sha, now, 'noted: the base moved forward');
        }
      }
    }
    // Content that no commit chosen above explains: a merge, or an amended merge commit.
    if (rev.tip && rev.tip !== tip && !changes.some((c) => !c.effect.startsWith('noted'))) {
      add('tip', rev.tip, tip, 'changed: the story branch holds other content; reviews no longer count');
    }
    const verified = stagesFor(laneIn(ctx, id)).some((s) => s.name === 'qa-verify');
    if (record.source === 'merge' && verified && rev.reviewed !== tip && !changes.some((c) => c.effect.startsWith('changed'))) {
      add('review', rev.reviewed, tip, 'changed: QA-Verify has not passed on this commit');
    }
    if (contract && !landed) {
      const now = head(ctx, `refs/heads/${contract}`);
      if (!now || !isAncestor(ctx, now, tip)) {
        add('contract', rev.contract?.sha ?? null, now, `refused: the story branch does not hold the tip of ${contract}`);
      }
    }
  }
  const has = (word) => changes.some((c) => c.effect.startsWith(word));
  return { state: has('refused') ? 'invalid' : has('changed') ? 'changed' : 'unchanged', changes, ...(next ? { next } : {}), ...(role ? { role } : {}) };
}

const recordPath = (ctx, id) => path.join(ctx.dir, 'recovery', `${id}.json`);

/**
 * @returns {{ status: 'none'|'damaged'|'ok', file: string, record?: object }} damaged: not a plain
 *   file, not JSON, not an object, another item or sprint, or a schema this copy does not know.
 */
export function loadRecord(ctx, id) {
  const file = recordPath(ctx, id);
  let record;
  try {
    if (!fs.lstatSync(file).isFile()) return { status: 'damaged', file };
    record = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return { status: e.code === 'ENOENT' ? 'none' : 'damaged', file };
  }
  const valid =
    record !== null &&
    typeof record === 'object' &&
    record.schema_version === RECORD_VERSION &&
    record.item === id &&
    record.sprint === ctx.sprintId &&
    (record.status === 'open' || record.status === 'resolved') &&
    typeof record.revisions === 'object' &&
    record.revisions !== null &&
    ['cause', 'check', 'role'].every((key) => typeof record[key] === 'string') &&
    ['after-fix', 'owner', 'blocked'].includes(record.retry) &&
    (record.next_stage === null || STAGE_NAMES.includes(record.next_stage)) &&
    Number.isInteger(record.stops) &&
    record.stops >= 1 &&
    Array.isArray(record.runs);
  return valid ? { status: 'ok', file, record } : { status: 'damaged', file };
}

function writeRecord(ctx, id, record) {
  const file = recordPath(ctx, id);
  const tmp = path.join(path.dirname(file), `.${id}.${process.pid}.tmp`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function resumeCommand(ctx, id, wave, { next_stage, retry }) {
  if (retry === 'blocked') return null; // way_out says what comes first
  if (next_stage === 'merge') return `node .cleargate/scripts/merge_story.mjs ${id} --sprint ${ctx.sprintId}`;
  return (
    `node .cleargate/scripts/wave_runner_args.mjs --sprint ${ctx.sprintId} --wave ${wave} --item ${id}` +
    (next_stage ? ` --from ${next_stage}` : '') +
    (retry === 'owner' ? ' --issue "<the owner\'s answer>"' : '')
  );
}

const seven = (value) => (SHA_40.test(value) ? value.slice(0, 7) : value);

function summaryOf(id, r, inputs) {
  const moved = (inputs?.changes ?? []).filter((c) => !c.effect.startsWith('noted'));
  const since = moved.length > 0 ? ` Changed since: ${moved.map((c) => `${c.input} ${seven(c.recorded)} -> ${seven(c.now)}`).join(', ')}.` : '';
  return `${id} stopped at ${r.check} with cause ${r.cause}; role ${r.role}, next stage ${r.next_stage ?? 'none'}.${since}`;
}

/** The merge names the tip it had checked when the branch moved on: nobody reviewed what came after. */
const MOVED = /^\S+ moved (?:during the pre-merge check|after this run judged it merged), from (?:([0-9a-f]{40,64})|no branch) to /;

/** A stop after the merge landed names the merge commit; its second parent is what that merge had checked. */
const LANDED = /^merge commit ([0-9a-f]{40,64}) has landed on /;

/** The story tip a merge stop is about, as far as its line says it; else `tip`, the story tip now. */
function mergeChecked(ctx, result, tip) {
  if (result.exit !== 2 && result.exit !== 5) return tip;
  const found = (pattern) => result.tail.map((l) => pattern.exec(String(l))).find(Boolean);
  const moved = found(MOVED);
  // A rewound branch holds nothing the merge had not checked.
  if (moved) return moved.input.includes('It was rewound') ? tip : (moved[1] ?? null);
  const landed = found(LANDED);
  return landed ? head(ctx, `${landed[1]}^2`) : tip;
}

const quoted = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;

/**
 * The lines that lead out of a blocked retry, one group for each refused input. Command lines start with
 * `git`, `node` or `rm` and run as printed; nothing here is run by this script.
 */
function wayOut(ctx, record, inputs) {
  const id = record.item;
  const rev = record.revisions;
  const root = quoted(ctx.root);
  const wtDir = path.join(ctx.root, '.worktrees', id);
  const wt = quoted(wtDir);
  const branch = `story/${id}`;
  const tip = head(ctx, storyRef(id));
  const { planned, effective, contract } = basesOf(ctx, id);
  const out = [];
  // A folder deleted by hand stays registered, so `worktree add` needs -f; one set of commands adds it once.
  let folder = fs.existsSync(wtDir);
  const addFolder = () => {
    if (folder) return [];
    folder = true;
    return [`git -C ${root} worktree add -f ${wt} ${branch}`];
  };
  const onBranch = (sha) => Boolean(tip && sha && isAncestor(ctx, sha, tip));
  const refused = inputs.changes.filter((x) => x.effect.startsWith('refused'));
  // Every lost commit comes back in one step, to a recorded commit that holds them all.
  const lost = refused
    .filter((c) => (c.input === 'developer' || c.input === 'seal') && rev[c.input] && !onBranch(rev[c.input]))
    .map((c) => ({ input: c.input, sha: rev[c.input] }));
  const goBack = () => {
    const present = lost.filter((l) => head(ctx, l.sha));
    for (const l of lost) if (!present.includes(l)) out.push(`${l.input}: the commit ${l.sha} is gone; the owner decides`);
    if (present.length === 0) return;
    const names = present.map((l) => l.input).join(' and ');
    const sha = [rev.tip, rev.seal, rev.developer].find((c) => c && head(ctx, c) && present.every((l) => isAncestor(ctx, l.sha, c)));
    if (!sha) return out.push(`${names}: no recorded commit holds ${present.map((l) => l.sha).join(' and ')}; the owner decides`);
    if (!tip) {
      const back = folder ? `git -C ${wt} switch -c ${branch} ${sha}` : `git -C ${root} worktree add -f -b ${branch} ${wt} ${sha}`;
      folder = true;
      return out.push(`${names}: the branch ${branch} is gone; bring it back:`, back);
    }
    if (isAncestor(ctx, tip, sha)) return out.push(`${names}: ${branch} was reset; bring the recorded commit back:`, ...addFolder(), `git -C ${wt} merge --ff-only ${sha}`);
    return out.push(
      `${names}: keep the commits ${branch} holds now, then go back:`,
      ...addFolder(),
      `git -C ${wt} switch -c kept/${id}-${tip.slice(0, 7)}`,
      `git -C ${wt} branch -f ${branch} ${sha}`,
      `git -C ${wt} switch ${branch}`,
    );
  };
  if (lost.length > 0) goBack();
  for (const c of refused) {
    if (lost.some((l) => l.input === c.input)) continue;
    if (c.input === 'seal') {
      // A recovery replaces the whole record, so every sealed file that is still there is named.
      const sealed = new Set(sealCommits(ctx, id).flatMap((sha) => commitChanges(ctx, sha).map((x) => x.path)));
      const files = [...sealed].filter((rel) => ctx.git.out('--literal-pathspecs', 'ls-tree', tip, '--', rel)).sort();
      const script = quoted(path.join(ctx.root, '.cleargate', 'scripts', 'seal_red.mjs'));
      out.push(
        `seal: QA reviews the files and, with the owner's yes for a changed test, records them:`,
        ...addFolder(),
        `node ${script} ${id} --worktree ${wt} --sprint-branch ${ctx.sprintBranch} --recover "<reason>" -- ${files.map(quoted).join(' ')}`,
      );
    } else if (c.input === 'contract' && c.now !== 'missing') out.push(`contract: merge it into the story:`, ...addFolder(), `git -C ${wt} merge ${contract}`);
    else if (c.input === 'contract') out.push(`contract: restore the branch ${contract}, then retry`);
    else if (c.input === 'base' && !head(ctx, `refs/heads/${effective}`)) out.push(`base: restore the branch ${effective}, then retry`);
    else if (c.input === 'base') {
      const target = rev.base && rev.base.branch !== planned && rev.base.branch !== effective ? planned : effective;
      out.push(`base: take ${target} into the story, then remove the record as below:`, ...addFolder(), `git -C ${wt} merge ${target}`);
    }
  }
  out.push('only if the change was wanted: the owner agrees, then:', `rm -- ${quoted(recordPath(ctx, id))}`);
  return out;
}

/** An open record against what git shows now: next stage, retry, resume and summary follow the check. */
export function recoveryView(ctx, record) {
  const id = record.item;
  const inputs = readInputs(ctx, id, record);
  // 'blocked' is what git showed when the stop was recorded; only git as it is now can still say it.
  const stored = record.retry === 'blocked' ? { ...record, retry: record.stops >= BOUNCE_CAP ? 'owner' : 'after-fix' } : record;
  const now = applyInputs(stored, inputs, laneIn(ctx, id));
  return {
    ...now,
    resume: resumeCommand(ctx, id, record.wave, now),
    summary: summaryOf(id, now, inputs),
    inputs,
    ...(now.retry === 'blocked' ? { way_out: wayOut(ctx, record, inputs) } : {}),
  };
}

/**
 * Every recovery record of a sprint, for other readers. Reads files only: no git, no waves.json.
 * @returns {object[]} sorted by id; a damaged record has null in every field after `status`
 */
export function recoveryRecords({ root, sprintId }) {
  const ctx = { sprintId, dir: path.join(root, '.cleargate', 'sprint-runs', sprintId) };
  let names;
  try {
    names = fs.readdirSync(path.join(ctx.dir, 'recovery'));
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const fields = ['check', 'cause', 'role', 'next_stage', 'retry', 'stops', 'detail', 'summary', 'recorded_at'];
  return names
    .filter((n) => n.endsWith('.json') && extractWorkItemIds(n.slice(0, -5))[0] === n.slice(0, -5))
    .map((n) => n.slice(0, -5))
    .sort()
    .map((id) => {
      const { status, file, record } = loadRecord(ctx, id);
      return {
        id,
        file,
        status: status === 'ok' ? record.status : 'damaged',
        ...Object.fromEntries(fields.map((key) => [key, record?.[key] ?? null])),
      };
    });
}

/** `--validate` input that is one merge_story.mjs line. */
const isMergeLine = (v) =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && 'id' in v && typeof v.step === 'string' && Number.isInteger(v.exit) && Array.isArray(v.tail);

/**
 * Why this GREEN does not cover the story branch as it is now, or null. A GREEN covers its Developer
 * commit, or the tip its launch started from (`start_tip`), and corrected seals made after that.
 */
function notCovered(ctx, id, result, prior, tip) {
  if (prior.runs.includes(result.runId)) return 'was counted before';
  if (!tip) return prior.revisions.developer || prior.revisions.seal ? 'names a story branch that is gone' : null;
  if (readInputs(ctx, id, prior).state === 'invalid') return 'cannot stand in for the lost inputs';
  const dev = head(ctx, result.devSha ?? '');
  if (!dev || !isAncestor(ctx, dev, tip)) return 'names a Developer commit that is not on the story branch';
  const start = result.start_tip ? head(ctx, result.start_tip) : null;
  const from = start && isAncestor(ctx, dev, start) && isAncestor(ctx, start, tip) ? start : dev;
  // Read strictly: a killed call must not look like "nothing newer", which would close the record.
  const later = lines(gitRead(ctx, 'log', '--first-parent', '--format=%s', `${from}..${tip}`, '--'));
  if (later.some((s) => !s.startsWith(`qa-red(${id})`)) || uncorrectedSeals(ctx, id, from).length > 0) return 'is older than the newest commits; if its review started after them, add their tip as start_tip (§C.8)';
  if (prior.status === 'open' && prior.source === 'merge' && !start && prior.revisions.reviewed === tip) {
    return 'carries no start_tip and the merge stopped on a commit that was reviewed already; add the tip its review started from as start_tip (§C.8)';
  }
  return null;
}

/**
 * The one writer of recovery records. `results` are well-formed verdicts, or merge result lines.
 * Throws when a record cannot be written; running it again is safe.
 */
function recordResults(ctx, waveId, waveIds, results, note) {
  for (const result of results) {
    const merge = typeof result.verdict !== 'string';
    const id = merge ? result.id : result.storyId;
    if (!waveIds.includes(id)) {
      note(`no recovery record: ${JSON.stringify(id)} is not an item of wave '${waveId}'`);
      continue;
    }
    let found = loadRecord(ctx, id);
    const green = merge ? result.exit === 0 : result.verdict === 'GREEN';
    const damaged = found.status === 'damaged';
    if (damaged) {
      const kept = path.join(path.dirname(found.file), `${id}.damaged.json`);
      fs.renameSync(found.file, kept);
      note(`the recovery record of ${id} could not be read; kept as ${kept}`);
      found = { status: 'none' };
    }
    const prior = found.record ?? null;
    const open = prior?.status === 'open';
    const tip = head(ctx, storyRef(id));
    const resolved = () => ({ status: 'resolved', resolved_at: new Date().toISOString(), resolved_by: merge ? 'merge' : `verdict ${result.runId}` });

    if (green) {
      if (!prior) continue;
      if (merge) {
        // A merge also ends a stop count that a GREEN verdict only paused.
        if (open || (prior.source === 'merge' && prior.resolved_by !== 'merge')) {
          writeRecord(ctx, id, { ...prior, ...resolved(), revisions: { ...prior.revisions, reviewed: tip ?? prior.revisions.reviewed } });
        }
        continue;
      }
      const why = notCovered(ctx, id, result, prior, tip);
      if (why) {
        note(`the recovery record of ${id} stays ${prior.status}: the GREEN of ${result.runId} ${why}`);
        continue;
      }
      writeRecord(ctx, id, {
        ...prior,
        ...(open ? resolved() : {}),
        revisions: { ...prior.revisions, reviewed: tip },
        runs: [...prior.runs, result.runId],
      });
      continue;
    }

    if (!merge && prior?.runs.includes(result.runId)) {
      note(`the recovery record of ${id} holds the verdict ${result.runId} already; it changes nothing`);
      continue;
    }
    // A lost commit stays on record until it is back; a review still owed stays owed.
    const lost = open && readInputs(ctx, id, prior).state === 'invalid';
    const checked = merge ? mergeChecked(ctx, result, tip) : null;
    const revisions = lost
      ? prior.revisions
      : {
          ...revisionsOf(ctx, id, merge ? null : result),
          reviewed: !merge || damaged ? null : prior ? (prior.revisions.reviewed ?? null) : checked,
        };
    const again = open || (prior?.source === 'merge' && prior.resolved_by !== 'merge');
    const stops = again ? prior.stops + 1 : 1;
    const named =
      merge && !(result.failing?.length > 0)
        ? { ...result, failing: extractFailing(result.tail.map((l) => String(l).replace(/^  \| /, '')).join('\n')) }
        : result;
    const given = { lane: laneIn(ctx, id), sealed: revisions.seal !== null, result: named, stops, cap: BOUNCE_CAP };
    const inputs = readInputs(ctx, id, { revisions, source: merge ? 'merge' : 'verdict', next_stage: merge ? 'merge' : null });
    const decision = decideRecovery({ ...given, inputs });
    // What the owner has to answer stays the owner's after the inputs are back.
    const stored = decision.retry === 'blocked' && decideRecovery(given).retry === 'owner' ? 'owner' : decision.retry;
    // The same merge line on the same commits is the same stop; after a GREEN it is a new one.
    if (merge && prior?.source === 'merge' && (open || prior.resolved_by === 'merge') && prior.check === decision.check &&
        prior.detail === decision.detail && ['tip', 'developer', 'seal'].every((k) => prior.revisions[k] === revisions[k])) {
      if (!open) note(`the recovery record of ${id} is resolved; the same merge result changes nothing`);
      continue;
    }
    const tasks = [
      ...new Set([...(open ? (prior.tasks_done ?? []) : []), ...(Array.isArray(result.tasks_done) ? result.tasks_done : [])]),
    ].filter((t) => typeof t === 'string' && /^T\d+$/.test(t));
    const { check, cause, role, next_stage, detail } = decision;
    writeRecord(ctx, id, {
      schema_version: RECORD_VERSION,
      item: id,
      sprint: ctx.sprintId,
      wave: waveId,
      status: 'open',
      source: merge ? 'merge' : 'verdict',
      check,
      cause,
      role,
      next_stage,
      retry: stored,
      detail,
      run_id: merge ? null : result.runId,
      runs: [...(prior?.runs ?? []), ...(merge ? [] : [result.runId])],
      stops,
      revisions,
      tasks_done: tasks,
      summary: summaryOf(id, decision, inputs),
      resume: resumeCommand(ctx, id, waveId, decision),
      recorded_at: new Date().toISOString(),
      resolved_at: null,
      resolved_by: null,
    });
  }
}

/**
 * Why `--item <ID>` may not start now, or null. Refusals move no ref; the commits stay where they are.
 * @returns {string|null}
 */
function retryRefusal(ctx, item, { from, issue }) {
  const { id } = item;
  const refuse = (reason) => `retry refused: ${id}: ${reason}`;
  const found = loadRecord(ctx, id);
  if (found.status === 'damaged') return refuse(`the recovery record cannot be read: ${found.file}`);
  const { effective, landed, contract } = basesOf(ctx, id);
  const now = head(ctx, `refs/heads/${effective}`);
  if (found.record?.status !== 'open') {
    if (!from) return null;
    // Without a record there is nothing to compare: the base must exist, and a contract be contained.
    if (!now) return refuse(`the base branch ${effective} is missing`);
    const tip = head(ctx, storyRef(id));
    if (!tip || !contract || landed) return null;
    return isAncestor(ctx, now, tip) ? null : refuse(`the story branch does not hold the tip of ${contract}; recorded none, now ${now}`);
  }
  const record = found.record;
  const view = recoveryView(ctx, record);
  if (view.inputs.state === 'invalid') {
    const why = view.inputs.changes
      .filter((c) => c.effect.startsWith('refused'))
      .map((c) => `${c.input} ${c.effect.replace(/^refused: /, '')}; recorded ${c.recorded}, now ${c.now}`);
    return refuse([...why, ...view.way_out].join('\n'));
  }
  if (from && !now) return refuse(`the base branch ${effective} is missing`);
  if (view.retry === 'owner' && !issue) {
    return refuse(`${view.summary} This is the owner's decision: pass the answer with --issue "<the owner's answer>".`);
  }
  if (from && view.next_stage && view.next_stage !== 'merge') {
    const names = item.stages.filter((s) => s.kind === 'agent').map((s) => s.name);
    // The recorded next stage counts as skipped also when it runs only on a flagged scan: it was needed.
    const skipped = item.stages
      .filter((s) => s.kind === 'agent' && (s.when === 'always' || s.name === view.next_stage))
      .map((s) => s.name)
      .filter((n) => names.indexOf(n) >= names.indexOf(view.next_stage) && names.indexOf(n) < names.indexOf(from));
    const newer = (now, recorded) => now !== null && now !== recorded;
    const done = (name) =>
      name === 'developer'
        ? newer(developerCommit(ctx, id), record.revisions.developer)
        : name === 'qa-red'
          ? newer(sealCommits(ctx, id)[0] ?? null, record.revisions.seal)
          : name === 'story-plan' && fs.existsSync(path.join(ctx.dir, 'plans', `${id}.md`));
    const missing = skipped.find((n) => !done(n));
    if (missing) return refuse(`--from ${from} would skip ${missing}, which made no newer commit; start at ${view.next_stage}`);
  }
  return null;
}

/** `--recovery <ID>`: print the record, checked against git now. Writes nothing. */
function printRecovery(root, env, sprintId, id) {
  const ctx = recoveryContext({ root, env, sprintId });
  const known = (ctx.plan.waves ?? []).some((w) => (w?.stories ?? []).includes(id));
  const ids = extractWorkItemIds(String(id));
  if (ids.length !== 1 || ids[0] !== id || !known) return usageFail(`--recovery ${id}: not an item of a wave of ${sprintId}`);
  const found = loadRecord(ctx, id);
  if (found.status === 'damaged') {
    process.stderr.write(`wave_runner_args.mjs: the recovery record cannot be read: ${found.file}\n`);
    return 1;
  }
  const out =
    found.status === 'none'
      ? { item: id, sprint: sprintId, status: 'none' }
      : found.record.status === 'open'
        ? recoveryView(ctx, found.record)
        : found.record;
  process.stdout.write(`${JSON.stringify(out)}\n`);
  return 0;
}

function readJson(file, what) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new Error(`cannot read ${what} (${file}): ${e.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${what} is not valid JSON (${file}): ${e.message}`);
  }
}

function parseFlags(argv) {
  const f = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') f.help = true;
    else if (a === '--sprint' || a === '--wave' || a === '--validate' || a === '--item' || a === '--from' || a === '--issue' || a === '--recovery') {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
      f[a.slice(2)] = v;
    } else throw new Error(`unknown argument '${a}'`);
  }
  return f;
}

function usageFail(reason) {
  process.stderr.write(`wave_runner_args.mjs: ${reason}\n${USAGE}`);
  return 2;
}

export function main(argv = process.argv.slice(2), env = process.env) {
  let flags;
  try {
    flags = parseFlags(argv);
  } catch (e) {
    return usageFail(e.message);
  }
  if (flags.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!flags.sprint) return usageFail('missing --sprint');
  if (flags.recovery) {
    if (Object.keys(flags).some((k) => k !== 'sprint' && k !== 'recovery')) return usageFail('--recovery takes --sprint only');
  } else if (!flags.wave) return usageFail('missing --wave');
  if ((flags.from || flags.issue) && !flags.item) return usageFail('--from and --issue need --item');
  try {
    const root = resolveRepoRoot(env);
    sprintBranchFor(flags.sprint);
    // SPRINT-52 prerequisite §1 (local-only): absent → null, unaffected default
    // behavior. Present → throws (caught by usageFail below, exit 2, nothing on
    // stdout) on a malformed profile or on missing/mismatched host proof — an
    // unproven host must stop here, before waves.json or state.json are even read.
    const executionProfile = loadLockedExecutionProfile(root);
    if (flags.recovery) return printRecovery(root, env, flags.sprint, flags.recovery);
    const sprintDir = path.join(root, '.cleargate', 'sprint-runs', flags.sprint);
    const plan = readJson(path.join(sprintDir, 'plans', 'waves.json'), 'waves.json');
    let state = null;
    try {
      state = JSON.parse(fs.readFileSync(path.join(sprintDir, 'state.json'), 'utf8'));
    } catch {
      state = null;
    }
    let configText = '';
    try {
      configText = fs.readFileSync(path.join(root, '.cleargate', 'config.yml'), 'utf8');
    } catch {
      configText = '';
    }
    const findFile = (id) => {
      for (const dir of ['pending-sync', 'archive']) {
        const abs = path.join(root, '.cleargate', 'delivery', dir);
        let names = [];
        try {
          names = fs.readdirSync(abs).sort();
        } catch {
          continue;
        }
        const hit = names.find((n) => matchesId(n, id));
        if (hit) return `.cleargate/delivery/${dir}/${hit}`;
      }
      return null;
    };
    const wave = (plan.waves ?? []).find((w) => w && w.wave === flags.wave);
    if (!wave) throw new Error(`unknown wave '${flags.wave}'`);
    for (const id of wave.stories ?? []) {
      const found = extractWorkItemIds(String(id));
      if (found.length !== 1 || found[0] !== id) throw new Error(`wave item '${id}' is not exactly one work-item id`);
    }
    if (flags.validate) {
      // SPRINT-52 prerequisite §1 (local-only): under a locked profile, --validate has no
      // authenticated transcript channel proving the verdicts came from the locked host — static
      // schema validation alone is not acceptance evidence. Fail closed before reading the
      // verdicts file, even when the profile itself is fully proven (loadLockedExecutionProfile
      // above already covers the missing/mismatched-proof diagnostic).
      if (executionProfile) {
        throw new Error(
          'execution profile: locked verdict acceptance has no authenticated transcript channel yet — refusing to validate pending trusted host integration',
        );
      }
      const parsed = readJson(flags.validate, 'verdicts file');
      const mergeLine = isMergeLine(parsed);
      let results = [parsed];
      if (!mergeLine) {
        results = Array.isArray(parsed)
          ? parsed
          : typeof parsed?.verdict === 'string'
            ? [parsed]
            : (parsed?.verdicts ?? parsed?.result?.verdicts);
        try {
          validateVerdicts(results, { mode: 'serial' });
        } catch (e) {
          process.stderr.write(`wave_runner_args.mjs: ${e.message}\n`);
          return 1;
        }
      }
      const ctx = recoveryContext({ root, env, sprintId: flags.sprint, plan, state });
      recordResults(ctx, flags.wave, wave.stories ?? [], results, (text) => process.stderr.write(`wave_runner_args.mjs: ${text}\n`));
      process.stdout.write(`${JSON.stringify({ valid: true, count: results.length })}\n`);
      return 0;
    }
    const ctx = recoveryContext({ root, env, sprintId: flags.sprint, plan, state });
    // A launch of a whole wave leaves out items that stopped; each starts again only through --item.
    const stopped = flags.item
      ? []
      : (wave.stories ?? []).filter((id) => {
          if (ctx.merged.has(id)) return false;
          const found = loadRecord(ctx, id);
          return found.status === 'damaged' || found.record?.status === 'open';
        });
    let record = null;
    const notices = [];
    if (flags.item && (wave.stories ?? []).includes(flags.item) && !ctx.merged.has(flags.item)) {
      // Judged before --from reads any commit, so a lost one is reported as lost.
      const lane = laneIn(ctx, flags.item);
      const refusal = retryRefusal(ctx, { id: flags.item, stages: stagesFor(lane) }, { from: flags.from, issue: flags.issue });
      if (refusal) {
        process.stderr.write(`wave_runner_args.mjs: ${refusal}\n`);
        return 2;
      }
      const found = loadRecord(ctx, flags.item);
      if (found.record?.status === 'open') record = found.record;
    }
    const args = buildWaveArgs({
      plan,
      state,
      sprintId: flags.sprint,
      waveId: flags.wave,
      configText,
      findFile,
      findView: (id, file) => {
        if (!file) return file;
        let body;
        try {
          body = fs.readFileSync(path.join(root, file), 'utf8');
        } catch {
          return file;
        }
        const view = withholdHoldouts(body);
        if (view === null) return file;
        const rel = `.cleargate/sprint-runs/${flags.sprint}/.item-view-${id}.md`;
        fs.writeFileSync(path.join(root, rel), view);
        return rel;
      },
      item: flags.item ?? null,
      from: flags.from ?? null,
      issue: flags.issue ?? null,
      worktreeExists: (id) => fs.existsSync(path.join(root, '.worktrees', id)),
      sealedRed: (id) => sealCommits(ctx, id)[0] ?? null,
      branchTip: (id) => developerCommit(ctx, id),
      stopped,
      sealCheck: (id) => {
        const undone = undoneBy(ctx, id);
        if (undone) throw new Error(`${undone.by} took the merge of ${id} out; bring that back first: start at developer`);
        if (laneIn(ctx, id) !== 'fast') {
          if (!hasSealReader()) {
            notices.push('sealed tests are not checked against Developer commits: seal_red.mjs has no seal reader');
          } else {
            const edited = editedSeals(ctx, id);
            if (edited.length > 0) {
              const way = edited[0].qa ? 'only QA can decide: it records the file first with seal_red.mjs --recover' : 'start at developer';
              throw new Error(`a commit that is not QA's changed a sealed test: ${edited.map((b) => `${b.path} in ${b.sha}`).join(', ')}; ${way}`);
            }
          }
        }
        const bad = uncorrectedSeals(ctx, id, developerCommit(ctx, id), notices);
        if (bad.length > 0) {
          const named = bad.map((b) => `${b.path} in ${b.sha}`).join(', ');
          throw new Error(`a sealed file changed after the Developer and is not a corrected seal: ${named}`);
        }
      },
      planExists: (id) => fs.existsSync(path.join(root, '.cleargate', 'sprint-runs', flags.sprint, 'plans', id + '.md')),
      executionProfile,
    });
    if (record) {
      const [it] = args.items;
      it.revisions = revisionsOf(ctx, it.id);
      if (record.tasks_done?.length) it.tasks = record.tasks_done;
    }
    if (args.stopped) {
      notices.push(`left out, stopped: ${args.stopped.join(', ')}; see --sprint ${flags.sprint} --recovery <ID>`);
    }
    for (const n of notices) process.stderr.write(`wave_runner_args.mjs: ${n}\n`);
    for (const w of readLoopConfig(configText).warnings) process.stderr.write(`wave_runner_args.mjs: warning: ${w}\n`);
    process.stdout.write(`${JSON.stringify(args)}\n`);
    return 0;
  } catch (e) {
    return usageFail(e.message);
  }
}

function isEntry() {
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}
if (isEntry()) process.exitCode = main();
