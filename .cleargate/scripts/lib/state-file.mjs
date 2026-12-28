/**
 * lib/state-file.mjs — resolve the active sprint's state.json (BUG-110).
 *
 * activeStateFile(repoRoot, env): the CLEARGATE_STATE_FILE path when set and non-blank, else
 * <sprintRoot(repoRoot)>/.cleargate/sprint-runs/<trimmed .active>/state.json, else null.
 * Never checks that state.json exists; never throws.
 *
 * acquireLock(lockPath, opts): the writer lock of state.json (BUG-044) and the one-merge-at-a-time
 * lock of merge_story.mjs (BUG-171). Returns the release function.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { sprintRoot } from './sprint-root.mjs';

export const STATE_FILE_UNRESOLVED =
  'CLEARGATE_STATE_FILE env var not set; cannot resolve state.json (no .cleargate/sprint-runs/.active either)';

export function activeStateFile(repoRoot, env = process.env) {
  try {
    const envFile = env.CLEARGATE_STATE_FILE;
    if (envFile && envFile.trim()) return path.resolve(envFile);
    const root = sprintRoot(repoRoot);
    const active = fs.readFileSync(path.join(root, '.cleargate', 'sprint-runs', '.active'), 'utf8').trim();
    if (!active) return null;
    return path.join(root, '.cleargate', 'sprint-runs', active, 'state.json');
  } catch {
    return null;
  }
}

// The retry budget is per holder: it restarts when the lock changes hands, so a queue of writers
// all get a turn while one stuck live holder is still refused after its own budget.
const LOCK_RETRY_BUDGET_MS = 2000;
// Backstop steal for a lock whose dead writer's pid has been reused by another process.
const LOCK_STALE_AGE_MS = 5 * 60 * 1000;
const LOCK_POLL_INTERVAL_MS = 25;

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Signal 0 only probes. ESRCH is gone; anything else (EPERM included) counts as alive. */
function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return !(err && err.code === 'ESRCH');
  }
}

/** The lock's content; null when there is no file, '' when there is one that cannot be read. */
function readLock(lockPath) {
  try {
    return fs.readFileSync(lockPath, 'utf8');
  } catch (err) {
    return err.code === 'ENOENT' ? null : '';
  }
}

function parseHolder(raw) {
  try {
    const info = JSON.parse(raw);
    return Number.isInteger(info?.pid) && info.pid > 0 ? info : null;
  } catch {
    return null;
  }
}

/**
 * Create `file` holding `payload`, unless it exists. The content is written first and then linked
 * to the name, so the file is never visible while empty.
 */
function createExclusive(file, payload) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.rmSync(tmp, { force: true }); // a killed process with our pid may have left it linked to `file`
  fs.writeFileSync(tmp, payload);
  try {
    fs.linkSync(tmp, file);
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    try {
      fs.writeFileSync(file, payload, { flag: 'wx' }); // a filesystem without hard links
      return true;
    } catch (fallbackErr) {
      if (fallbackErr.code === 'EEXIST') return false;
      throw fallbackErr;
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * Take the lock at `lockPath`, sleeping synchronously while a live process holds it; throws when
 * that holder outlasts its budget. The release also runs on process exit.
 *
 * A lock is taken over only from a dead holder, or one older than `maxAgeMs`, and only by the
 * process that creates `<lock>.takeover`, so a lock taken meanwhile is never removed. A lock that
 * cannot be read is never taken over.
 *
 * @param {string} lockPath
 * @param {{ maxAgeMs?: number, hint?: string }} [opts]  `hint` ends the refusal of a held lock
 * @returns {() => void}
 */
export function acquireLock(lockPath, { maxAgeMs = LOCK_STALE_AGE_MS, hint = '' } = {}) {
  const payload = JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: randomUUID() });
  const guard = `${lockPath}.takeover`;
  let waitingOn = null;
  let deadlineAt = 0;
  const waitFor = (key, refusal) => {
    if (key !== waitingOn) {
      waitingOn = key;
      deadlineAt = Date.now() + LOCK_RETRY_BUDGET_MS;
    }
    if (Date.now() >= deadlineAt) throw new Error(refusal);
    sleepSync(LOCK_POLL_INTERVAL_MS);
  };

  while (!createExclusive(lockPath, payload)) {
    const raw = readLock(lockPath);
    if (raw === null) continue; // released meanwhile
    const holder = parseHolder(raw);
    if (!holder) {
      waitFor(`unreadable:${raw}`, `cannot read the lock ${lockPath}; nothing was recorded. Delete that file if no process is writing, then retry`);
    } else if (isPidAlive(holder.pid) && !(Date.now() - Date.parse(holder.at) > maxAgeMs)) {
      waitFor(raw, `could not acquire lock ${lockPath} -- held by pid ${holder.pid}; nothing was recorded, retry the command${hint}`);
    } else if (createExclusive(guard, payload)) {
      try {
        if (readLock(lockPath) === raw) fs.unlinkSync(lockPath);
      } finally {
        fs.rmSync(guard, { force: true });
      }
    } else {
      waitFor(`guard:${readLock(guard)}`, `${guard} is left from a takeover of a dead lock that has not finished; nothing was recorded. Delete that file if no other process is running, then retry`);
    }
  }

  const release = () => {
    try {
      if (readLock(lockPath) === payload) fs.unlinkSync(lockPath);
    } catch {
      // already removed
    }
  };
  process.on('exit', release);
  return release;
}
