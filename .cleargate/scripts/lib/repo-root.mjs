// Shared "where is the built CLI" helpers (CR-145). BUG-148 adds root order and isMainModule here; never a second file.
// Node built-ins only: scripts import this file from a staged scripts tree.
import fs from 'node:fs';
import path from 'node:path';

/** BUG-114: layouts 1–2 under one root. Returns an absolute path, or null. */
export function localCliDist(repoRoot, rel = 'cli.js') {
  const candidates = [
    path.join(repoRoot, 'cleargate-cli', 'dist', rel),          // meta-repo dogfood
    path.join(repoRoot, 'node_modules', 'cleargate', 'dist', rel), // consumer install
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

/** @type {{ bin: string | null, real: string | null, dist: string | null, version: string } | undefined} */
let pathCliProbe;

/**
 * BUG-114: the first `cleargate` on PATH, in shell order (empty entries, non-files
 * and non-executables are skipped). It is a dist only when its real path is
 * <pkg>/dist/cli.js and <pkg>/package.json names `cleargate`. A wrapper script or
 * shim ends the lookup: later PATH entries are never consulted. Probed once; never throws.
 */
export function probePathCli() {
  if (pathCliProbe !== undefined) return pathCliProbe;
  pathCliProbe = { bin: null, real: null, dist: null, version: 'unknown' };
  for (const dir of String(process.env.PATH ?? '').split(path.delimiter)) {
    if (dir === '') continue;
    const bin = path.join(dir, 'cleargate');
    try {
      if (!fs.statSync(bin).isFile()) continue;
      fs.accessSync(bin, fs.constants.X_OK);
    } catch {
      continue;
    }
    pathCliProbe.bin = bin;
    try {
      const real = fs.realpathSync(bin);
      pathCliProbe.real = real;
      const dist = path.dirname(real);
      if (path.basename(real) === 'cli.js' && path.basename(dist) === 'dist') {
        const pkg = JSON.parse(fs.readFileSync(path.join(dist, '..', 'package.json'), 'utf8'));
        if (pkg && pkg.name === 'cleargate') {
          pathCliProbe.dist = dist;
          if (typeof pkg.version === 'string' && pkg.version !== '') pathCliProbe.version = pkg.version;
        }
      }
    } catch { /* not a dist */ }
    break;
  }
  return pathCliProbe;
}

let pathDistAnnounced = false;

/**
 * Returns an absolute path to <dist>/<rel>, or null when no built CLI holds it.
 * Layouts 1–2 under repoRoot win; the PATH dist is the last resort.
 * announce: a string prefix (print once per process when the PATH dist is returned), or null for silent.
 */
export function resolveCliBin(repoRoot, rel = 'cli.js', announce = null) {
  const local = localCliDist(repoRoot, rel);
  if (local !== null) return local;
  const probe = probePathCli();
  if (probe.dist === null) return null;
  const candidate = path.join(probe.dist, rel);
  if (!fs.existsSync(candidate)) return null;
  if (announce !== null && !pathDistAnnounced) {
    pathDistAnnounced = true;
    process.stdout.write(
      `${announce}: using the cleargate dist behind PATH: ${probe.dist} (cleargate ${probe.version})\n`,
    );
  }
  return candidate;
}
