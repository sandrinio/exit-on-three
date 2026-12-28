#!/usr/bin/env node
/**
 * lessons.mjs — the lessons register CLI (EPIC-067, contract C2).
 *
 * node lessons.mjs <subcommand> [args]
 * Exit codes: 0 success, 1 refusal or failed check, 2 usage error.
 * Register path: --register <path>, else CLEARGATE_LESSONS_PATH, else <repo root>/.cleargate/lessons.md.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lib from './lib/lessons.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..', '..');

function registerPath(argv) {
  const i = argv.indexOf('--register');
  if (i !== -1 && argv[i + 1]) return path.resolve(argv[i + 1]);
  return lib.resolveRegisterPath(ROOT, process.env.CLEARGATE_LESSONS_PATH);
}

/** Positional args: argv without `--register <path>` (and without any extra flag names given in `flags`, with their values). */
function positional(argv, flags = []) {
  const skip = ['--register', ...flags];
  return argv.filter((a, i) => !skip.includes(a) && !skip.includes(argv[i - 1]));
}

function usage(line) {
  process.stderr.write(`usage: lessons.mjs ${line}\n`);
  return 2;
}

/** Read the register, apply one pure line edit, write it back (temp file plus rename) unless refused. */
function edit(ctx, apply, message) {
  if (!fs.existsSync(ctx.registerPath)) {
    process.stderr.write(`lessons: no register at ${ctx.registerPath}\n`);
    return 1;
  }
  const res = apply(fs.readFileSync(ctx.registerPath, 'utf8'));
  if (res.outcome === 'refused') {
    process.stderr.write(`lessons: ${res.why}\n`);
    return 1;
  }
  if (res.outcome !== 'unchanged') lib.writeRegisterAtomic(ctx.registerPath, res.text);
  process.stdout.write(`${message(res)}\n`);
  return 0;
}

const SUBCOMMANDS = {
  // check: the consumer is `cleargate sprint preflight` (checkLessons). Prints one JSON line:
  // {"register":false,"undecided":[],"errors":[]} with no register, else
  // {"register":true,"undecided":[{id,status,why}],"errors":[{line,message}]}.
  // Exit 1 when either list is non-empty, 0 otherwise, 2 on usage.
  check: (argv, ctx) => {
    const usageOk = argv.length === 0 || (argv.length === 2 && argv[0] === '--register');
    if (!usageOk) {
      process.stderr.write('usage: lessons.mjs check [--register <path>]\n');
      return 2;
    }
    if (!ctx.registerPath || !fs.existsSync(ctx.registerPath)) {
      process.stdout.write('{"register":false,"undecided":[],"errors":[]}\n');
      return 0;
    }
    let rows = [];
    let errors = [];
    let text = null;
    try {
      text = fs.readFileSync(ctx.registerPath, 'utf8');
    } catch (err) {
      errors = [{ line: 0, message: `cannot read ${ctx.registerPath}: ${err && err.code ? err.code : 'error'}` }];
    }
    if (text !== null) {
      const parsed = lib.parseRegister(text);
      errors = parsed.errors;
      rows = lib.undecided(parsed.entries);
    }
    process.stdout.write(JSON.stringify({ register: true, undecided: rows, errors }) + '\n');
    return rows.length > 0 || errors.length > 0 ? 1 : 0;
  },
  // ── STORY-067-07: propose, reopen, dismiss ──
  propose: (argv, ctx) => {
    const [id, source] = positional(argv);
    if (!id || !source) return usage('propose <LES-id> "<source line>"');
    return edit(ctx, (text) => lib.proposeReopen(text, id, source), (r) => (r.outcome === 'proposed' ? `${id} proposed for reopening` : `${id} already has this proposal or dismissal`));
  },
  reopen: (argv, ctx) => {
    const [id] = positional(argv);
    if (!id) return usage('reopen <LES-id>');
    return edit(ctx, (text) => lib.confirmReopen(text, id), () => `${id} reopened`);
  },
  dismiss: (argv, ctx) => {
    const ri = argv.indexOf('--reason');
    const reason = ri !== -1 ? argv[ri + 1] : undefined;
    const [id] = positional(argv, ['--reason']);
    if (!id || !reason || !reason.trim()) return usage('dismiss <LES-id> --reason "<text>"');
    return edit(ctx, (text) => lib.dismissProposal(text, id, reason), () => `${id} proposal dismissed`);
  },
};

const [name, ...rest] = process.argv.slice(2);
const handler = name ? SUBCOMMANDS[name] : undefined;
if (!handler) {
  process.stderr.write(`usage: lessons.mjs <${Object.keys(SUBCOMMANDS).join('|')}> [args]\n`);
  process.exit(2);
}
process.exitCode = handler(rest, { root: ROOT, registerPath: registerPath(rest) }) ?? 0;
