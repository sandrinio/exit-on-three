#!/usr/bin/env node
/**
 * sprint_trends.mjs — findings per category and per step over recent closed sprints (STORY-067-09)
 *
 * Usage: node sprint_trends.mjs <sprint-id>
 *
 * Writes a `## Trends` section (two tables, one column per sprint) into the current sprint's
 * improvement-suggestions.md, replacing any earlier Trends section. Sprints: the last N
 * Completed ones before this sprint, plus this one.
 *
 * Test seams:
 *   CLEARGATE_SPRINT_DIR=<path>      — override sprint dir resolution
 *   CLEARGATE_SPRINT_RUNS_DIR=<path> — override .cleargate/sprint-runs/ root for sibling counting
 *   CLEARGATE_TRENDS_LOOKBACK=<n>    — closed sprints before this one to include (default 3)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trendOver, renderTrendTables, lookbackFromEnv } from './lib/findings-trend.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

function main() {
  const sprintId = process.argv[2];
  if (!sprintId) {
    process.stderr.write('Usage: node sprint_trends.mjs <sprint-id>\n');
    process.exit(2);
  }

  const sprintDir = process.env.CLEARGATE_SPRINT_DIR
    ? path.resolve(process.env.CLEARGATE_SPRINT_DIR)
    : path.join(REPO_ROOT, '.cleargate', 'sprint-runs', sprintId);

  const sprintRunsDir = process.env.CLEARGATE_SPRINT_RUNS_DIR
    ? path.resolve(process.env.CLEARGATE_SPRINT_RUNS_DIR)
    : path.dirname(sprintDir);

  const lookback = lookbackFromEnv();
  const entries = trendOver(sprintRunsDir, sprintId, lookback, { includeCurrent: true });

  const trendsSection = `## Trends\n\n${renderTrendTables(entries)}`;
  const suggestionsFile = path.join(sprintDir, 'improvement-suggestions.md');
  let next;
  if (!fs.existsSync(suggestionsFile)) {
    next = `# Improvement Suggestions — ${sprintId}\n\n${trendsSection}`;
  } else {
    const existing = fs.readFileSync(suggestionsFile, 'utf8');
    const m = /^## Trends[ \t]*$/m.exec(existing);
    if (m) {
      const after = existing.slice(m.index + m[0].length);
      const nx = /^## /m.exec(after);
      const before = existing.slice(0, m.index);
      const tail = nx ? '\n' + after.slice(nx.index) : '';
      next = before + trendsSection + tail;
    } else {
      next = existing.trimEnd() + '\n\n' + trendsSection;
    }
  }
  const tmpFile = `${suggestionsFile}.tmp.${process.pid}`;
  fs.writeFileSync(tmpFile, next, 'utf8');
  fs.renameSync(tmpFile, suggestionsFile);

  process.stdout.write(`sprint_trends: wrote Trends for ${entries.length} sprint(s) to ${suggestionsFile}\n`);
}

main();
