#!/usr/bin/env node
/**
 * execution_profile_loader.mjs — SPRINT-52 prerequisite §1 (local-only) execution-model lock.
 *
 * Split out of launch_wave.mjs so the role vocabulary here (which includes 'developer',
 * a role name that collides with the stage-name literal 'developer' in segment_stages.mjs)
 * never appears in launch_wave.mjs or dispatch_serial.mjs (segment-stages.red.node.test.ts
 * Sc2 guard). No Workflow globals here — this file is a plain ES module, so it reads
 * `.cleargate/` directly rather than importing the compiled TS lib (src/lib/execution-profile.ts),
 * which these scaffold scripts never do. The validation rules mirror that lib exactly;
 * `execution-profile.ts`'s own tests cover the TS copy.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

const EXECUTION_ROLES = ['parent', 'architect', 'developer', 'qa', 'devops', 'reporter'];

/** SPRINT-52 prerequisite §1: the only model id a locked profile may name as its default. */
const LOCKED_MODEL = 'claude-sonnet-5-6';
/** The only model id an override may name, and the only places one may apply (owner decision 2026-12-22). */
const LOCKED_OPUS_MODEL = 'claude-opus-5-6';
const OVERRIDE_KEYS = ['architect', 'qa-verify:runtime'];
/** A misspelled key (`override`) must be refused: ignoring it would run a role on the wrong model. */
const PROFILE_KEYS = ['model', 'roles', 'allowFallback', 'overrides'];

function readJsonFileIfExists(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return undefined;
    throw new Error(`${file}: cannot be read (${e.message})`);
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error(`${file}: invalid JSON (${e.message})`);
  }
}

/**
 * Load and fully prove the opt-in project-local execution-model lock.
 *
 * Returns `null` when `.cleargate/execution-profile.json` is absent — not opted
 * in, shipped defaults apply unchanged. When present, this ALSO requires
 * `.cleargate/execution-profile-host-proof.json` to exist and to record, for the
 * exact locked model id, a proven identity resolution (the literal id dispatched
 * resolves to itself on this host) — a disposable run's live evidence that
 * dispatching the literal model id is actually honored, not merely requested.
 * Missing or mismatched proof throws: an unproven host must stop dispatch here,
 * before any worktree is created or any segment runs, never synthesize success.
 *
 * @param {string} root
 * @returns {{ model: string, roles: string[], overrides?: Record<string,string>, hostProof: { model: string, verifiedAt: string, resolutions: Record<string,string> } } | null}
 */
export function loadLockedExecutionProfile(root) {
  const profilePath = path.join(root, '.cleargate', 'execution-profile.json');
  const raw = readJsonFileIfExists(profilePath);
  if (raw === undefined) return null;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${profilePath}: must be a JSON object`);
  }
  for (const k of Object.keys(raw)) {
    if (!PROFILE_KEYS.includes(k)) {
      throw new Error(`${profilePath}: unknown key ${JSON.stringify(k)} — expected one of ${PROFILE_KEYS.join(', ')}`);
    }
  }
  const model = raw.model;
  if (typeof model !== 'string' || model.trim() === '') {
    throw new Error(`${profilePath}: "model" must be a non-empty string`);
  }
  if (model !== LOCKED_MODEL) {
    throw new Error(`${profilePath}: "model" must be exactly "${LOCKED_MODEL}" — got ${JSON.stringify(model)}`);
  }
  const rolesRaw = raw.roles;
  if (!Array.isArray(rolesRaw) || rolesRaw.length === 0) {
    throw new Error(`${profilePath}: "roles" must be a non-empty array`);
  }
  const roles = [];
  for (const r of rolesRaw) {
    if (typeof r !== 'string' || !EXECUTION_ROLES.includes(r)) {
      throw new Error(`${profilePath}: unknown role ${JSON.stringify(r)} — expected one of ${EXECUTION_ROLES.join(', ')}`);
    }
    roles.push(r);
  }
  if (raw.allowFallback !== undefined && raw.allowFallback !== false) {
    throw new Error(`${profilePath}: "allowFallback" must be false or absent — this profile disables fallback`);
  }

  let overrides;
  if (raw.overrides !== undefined) {
    if (typeof raw.overrides !== 'object' || raw.overrides === null || Array.isArray(raw.overrides)) {
      throw new Error(`${profilePath}: "overrides" must be an object`);
    }
    overrides = {};
    for (const [k, v] of Object.entries(raw.overrides)) {
      if (!OVERRIDE_KEYS.includes(k)) {
        throw new Error(`${profilePath}: unknown override ${JSON.stringify(k)} — expected one of ${OVERRIDE_KEYS.join(', ')}`);
      }
      if (v !== LOCKED_OPUS_MODEL) {
        throw new Error(`${profilePath}: override "${k}" must be exactly "${LOCKED_OPUS_MODEL}" — got ${JSON.stringify(v)}`);
      }
      overrides[k] = v;
    }
  }

  const proofPath = path.join(root, '.cleargate', 'execution-profile-host-proof.json');
  const proofRaw = readJsonFileIfExists(proofPath);
  if (proofRaw === undefined) {
    throw new Error(
      `execution profile: no recorded host proof (${proofPath}) — an unproven host must stop dispatch, not synthesize success`,
    );
  }
  if (typeof proofRaw !== 'object' || proofRaw === null || Array.isArray(proofRaw)) {
    throw new Error(`${proofPath}: must be a JSON object`);
  }
  const proofModel = proofRaw.model;
  if (typeof proofModel !== 'string' || proofModel.trim() === '') {
    throw new Error(`${proofPath}: "model" must be a non-empty string`);
  }
  const verifiedAt = proofRaw.verifiedAt;
  if (typeof verifiedAt !== 'string' || verifiedAt.trim() === '') {
    throw new Error(`${proofPath}: "verifiedAt" must be a non-empty string`);
  }
  const resolutionsRaw = proofRaw.resolutions;
  if (resolutionsRaw === undefined || typeof resolutionsRaw !== 'object' || resolutionsRaw === null || Array.isArray(resolutionsRaw)) {
    throw new Error(`${proofPath}: "resolutions" must be an object recording at least the locked model's identity resolution`);
  }
  const resolutions = {};
  for (const [k, v] of Object.entries(resolutionsRaw)) {
    if (typeof v !== 'string' || v.trim() === '') {
      throw new Error(`${proofPath}: resolution ${JSON.stringify(k)} must map to a non-empty string`);
    }
    resolutions[k] = v;
  }

  if (proofModel !== model) {
    throw new Error(
      `execution profile: host proof is for model "${proofModel}", locked profile requires "${model}" — refusing an unproven mismatch`,
    );
  }
  for (const m of new Set([model, ...Object.values(overrides ?? {})])) {
    if (resolutions[m] !== m) {
      throw new Error(
        `execution profile: host proof does not confirm that dispatching the literal model id "${m}" resolves to itself on this host — refusing an unproven resolution`,
      );
    }
  }

  return Object.freeze({ model, roles, ...(overrides ? { overrides: Object.freeze(overrides) } : {}), hostProof: Object.freeze({ model: proofModel, verifiedAt, resolutions }) });
}
