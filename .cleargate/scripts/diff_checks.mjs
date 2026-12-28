#!/usr/bin/env node
// diff_checks.mjs — CR-148 CLI over lib/diff-checks.mjs.
//   node diff_checks.mjs match <worktree> [--base <ref>] [--file <path>]
//   node diff_checks.mjs lint [--file <path>]
// Exit: 0 ok · 1 invalid file / git failure / missing worktree · 2 usage.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDiffChecks, runDiffChecks } from './lib/diff-checks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const USAGE =
  'Usage: node diff_checks.mjs match <worktree> [--base <ref>] [--file <path>] | lint [--file <path>]\n';

function usage() {
  process.stderr.write(USAGE);
  process.exit(2);
}

const [sub, ...rest] = process.argv.slice(2);
if (sub !== 'match' && sub !== 'lint') usage();

let base = 'main';
let file = path.join(REPO_ROOT, '.cleargate', 'diff-checks.md');
const positionals = [];
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a === '--base' && sub === 'match') {
    if (rest[i + 1] === undefined) usage();
    base = rest[++i];
  } else if (a === '--file') {
    if (rest[i + 1] === undefined) usage();
    file = rest[++i];
  } else if (a.startsWith('--')) {
    usage();
  } else {
    positionals.push(a);
  }
}

function fail(lines) {
  process.stderr.write(lines.join('\n') + '\n');
  process.exit(1);
}

if (sub === 'match') {
  if (positionals.length !== 1) usage();
  const worktree = positionals[0];
  if (!fs.existsSync(worktree)) fail([`diff_checks: worktree not found: ${worktree}`]);
  const result = runDiffChecks({ file, worktree, base });
  if (result.status === 'error') fail(result.errors);
  process.stdout.write(JSON.stringify({ file, ...result }) + '\n');
  process.exit(0);
}

if (positionals.length !== 0) usage();
let text;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (e) {
  if (e && e.code === 'ENOENT') {
    process.stdout.write('diff_checks: no diff-checks file\n');
    process.exit(0);
  }
  fail([`diff_checks: cannot read ${file}: ${e.message}`]);
}
const { entries, errors } = parseDiffChecks(text);
if (errors.length > 0) fail(errors);
process.stdout.write(`diff_checks: ${entries.length} entries, no errors\n`);
process.exit(0);
