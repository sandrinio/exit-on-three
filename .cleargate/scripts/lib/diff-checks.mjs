// diff-checks.mjs — CR-148: past incidents a diff can repeat.
// Parses .cleargate/diff-checks.md, matches entries against a diff, reads a QA CHECKS: block.
// Node built-ins + ./work-item-id.mjs only; no side effects on import.

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { extractWorkItemIds } from './work-item-id.mjs';

const HEADING_RE = /^## (CHK-\d{3,}) (?:—|–|-) (\S.*)$/;
const KEYS = new Set(['when', 'match', 'check', 'source']);

export function parseDiffChecks(text) {
  const errors = [];
  const entries = [];
  const lines = String(text).split('\n');
  const seen = new Map();
  let cur = null;

  const finish = () => {
    if (!cur) return;
    const { id, line, fields } = cur;
    const err = (reason) => errors.push(`diff_checks: ${line}: ${reason}`);
    let when = [];
    if (fields.when === undefined || fields.when === '') {
      err(`${id} has no when line`);
    } else {
      when = fields.when.split(',').map((g) => g.trim()).filter(Boolean);
      if (when.length === 0) err(`${id} when names no glob`);
      for (const g of when) {
        if (g.startsWith('/') || g.startsWith('./')) err(`${id} glob "${g}" is not repo-relative`);
      }
    }
    if (fields.check === undefined || fields.check === '') err(`${id} has no check line`);
    let source = [];
    if (fields.source === undefined || fields.source === '') {
      err(`${id} has no source line`);
    } else {
      source = extractWorkItemIds(fields.source);
      if (source.length === 0) err(`${id} source names no work-item id`);
    }
    let match = null;
    if (fields.match !== undefined && fields.match !== '') {
      try {
        new RegExp(fields.match);
        match = fields.match;
      } catch (e) {
        err(`${id} match is not a valid regex: ${e.message}`);
      }
    }
    for (const k of cur.dupes) err(`${id} has two ${k} lines`);
    for (const k of cur.unknown) err(`${id} has an unknown field "${k}"`);
    if (seen.has(id)) {
      err(`${id} duplicates the id at line ${seen.get(id)}`);
    } else {
      seen.set(id, line);
    }
    entries.push({
      id,
      title: cur.title,
      line,
      when,
      match,
      check: fields.check ?? '',
      source,
    });
    cur = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const text1 = lines[i];
    const lineNo = i + 1;
    if (text1.startsWith('## ')) {
      finish();
      const m = HEADING_RE.exec(text1);
      if (!m) {
        errors.push(`diff_checks: ${lineNo}: heading is not "## CHK-NNN — <title>"`);
        cur = null;
        continue;
      }
      cur = { id: m[1], title: m[2].trim(), line: lineNo, fields: {}, dupes: [], unknown: [] };
      continue;
    }
    if (!cur) continue;
    const f = /^- ([A-Za-z_]+):(.*)$/.exec(text1);
    if (!f) continue;
    const key = f[1];
    if (!KEYS.has(key)) {
      cur.unknown.push(key);
      continue;
    }
    if (cur.fields[key] !== undefined) {
      cur.dupes.push(key);
      continue;
    }
    cur.fields[key] = f[2].trim();
  }
  finish();
  return { entries, errors };
}

export function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (c === '?') {
      out += '[^/]';
    } else {
      out += c.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`);
}

export function parseAddedLines(diffText) {
  const map = new Map();
  let current = null;
  let inHunk = false;
  for (const raw of String(diffText).split('\n')) {
    if (raw.startsWith('diff --git ')) {
      current = null;
      inHunk = false;
      continue;
    }
    if (!inHunk) {
      if (raw.startsWith('+++ ')) {
        let p = raw.slice(4).replace(/\t$/, '');
        if (p === '/dev/null') {
          current = null;
        } else if (p.startsWith('"b/')) {
          current = `"${p.slice(3)}`;
        } else {
          current = p.startsWith('b/') ? p.slice(2) : p;
        }
        continue;
      }
      if (raw.startsWith('@@')) inHunk = true;
      continue;
    }
    if (raw.startsWith('@@')) continue;
    if (raw.startsWith('\\')) continue;
    if (raw.startsWith('+') && current !== null) {
      if (!map.has(current)) map.set(current, []);
      map.get(current).push(raw.slice(1));
    }
  }
  return map;
}

export function matchEntries(entries, { files, addedLines }) {
  return entries.filter((e) => {
    const globs = e.when.map(globToRegExp);
    const hit = files.filter((f) => globs.some((g) => g.test(f)));
    if (hit.length === 0) return false;
    if (e.match === null || e.match === undefined) return true;
    const re = new RegExp(e.match);
    return hit.some((f) => (addedLines.get(f) ?? []).some((l) => re.test(l)));
  });
}

export function evaluateDiffChecks(text, diff) {
  if (text === null || text === undefined) {
    return { status: 'absent', summary: 'no diff-checks file', total: 0, matched: [], errors: [] };
  }
  const { entries, errors } = parseDiffChecks(text);
  if (errors.length > 0) {
    return { status: 'error', summary: errors[0], total: 0, matched: [], errors };
  }
  const matched = matchEntries(entries, diff);
  return {
    status: 'ok',
    summary: `${matched.length} of ${entries.length} checks matched`,
    total: entries.length,
    matched,
    errors: [],
  };
}

function errResult(line) {
  return { status: 'error', summary: line, total: 0, matched: [], errors: [line] };
}

function git(worktree, args) {
  return execFileSync('git', ['-C', worktree, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  });
}

export function runDiffChecks({ file, worktree, base = 'main', files }) {
  try {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (e) {
      if (e && e.code === 'ENOENT') return evaluateDiffChecks(null, { files: [], addedLines: new Map() });
      return errResult(`diff_checks: cannot read ${file}: ${e.message}`);
    }
    const parsed = parseDiffChecks(text);
    if (parsed.errors.length > 0 || parsed.entries.length === 0) {
      return evaluateDiffChecks(text, { files: [], addedLines: new Map() });
    }
    const range = `${base}..HEAD`;
    try {
      const names =
        files ??
        git(worktree, ['diff', '--name-only', range]).split('\n').filter(Boolean);
      const diffText = git(worktree, [
        'diff', '--no-color', '--no-ext-diff', '--no-textconv',
        '--src-prefix=a/', '--dst-prefix=b/', '--unified=0', range,
      ]);
      return evaluateDiffChecks(text, { files: names, addedLines: parseAddedLines(diffText) });
    } catch (e) {
      const stderr = String(e && e.stderr ? e.stderr : e && e.message ? e.message : '');
      const first = stderr.split('\n').map((s) => s.trim()).find(Boolean) ?? 'unknown error';
      return errResult(`diff_checks: git diff ${range} failed: ${first}`);
    }
  } catch (e) {
    return errResult(`diff_checks: ${e && e.message ? e.message : String(e)}`);
  }
}

export function readChecksBlock(reportText, matchedIds) {
  const answers = new Map();
  const re = /^\s*(?:-\s+)?(CHK-\d{3,}):\s*(pass|fail|n\/a)(?=\s|$)/;
  for (const line of String(reportText).split('\n')) {
    const m = re.exec(line);
    if (!m) continue;
    if (!answers.has(m[1]) || m[2] === 'fail') answers.set(m[1], m[2]);
  }
  const missing = matchedIds.filter((id) => !answers.has(id));
  const failed = matchedIds.filter((id) => answers.get(id) === 'fail');
  return { verdict: missing.length || failed.length ? 'fail' : 'pass', missing, failed };
}
