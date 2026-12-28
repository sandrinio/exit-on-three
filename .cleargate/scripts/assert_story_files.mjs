#!/usr/bin/env node
/**
 * assert_story_files.mjs — Gate-2 work-item file existence + approval assertion
 *
 * Usage: node assert_story_files.mjs <sprint-file-path>
 *
 * Parses the "## 1. Consolidated Deliverables" section of a sprint file for
 * all six work-item id shapes:
 *   STORY-\d+-\d+, CR-\d+, BUG-\d+, EPIC-\d+, PROPOSAL-\d+ (PROP-\d+ normalised),
 *   HOTFIX-\d+
 * then checks that each has a corresponding pending-sync/<ID>_*.md file under
 * the repo root, and that each present file is approved + structurally non-empty.
 *
 * Only an id leading a table row's first cell or a column-0 bullet selects an item
 * (BUG-154); so does the column a table header names as the id, when the first cell is
 * empty or a row number, or that column is headed ID or Story ID (CR-153). Ids
 * elsewhere in §1 are context. See selectDeliverableIds.
 *
 * Exit 0:  all work-item files present, approved, and non-empty (prints summary to stdout)
 * Exit 1:  one or more missing / unapproved / stub-empty, or §1 names ids but selects none (structured stderr)
 * Exit 2:  usage / parse error
 *
 * Env:
 *   CLEARGATE_REPO_ROOT  override repo root (for test isolation)
 *
 * Returns (from assertWorkItemFiles):
 *   { missing: string[], present: string[], unapproved: string[], empty: string[] }
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Resolve repo root: .cleargate/scripts/ -> ../../ (two levels up)
const REPO_ROOT = process.env.CLEARGATE_REPO_ROOT
  ? path.resolve(process.env.CLEARGATE_REPO_ROOT)
  : path.resolve(__dirname, '..', '..');

function usage() {
  process.stderr.write('Usage: node assert_story_files.mjs <sprint-file-path>\n');
  process.exit(2);
}

/**
 * The "Consolidated Deliverables" section of a sprint plan (§1).
 *
 * CR-153: sectionLines, leadingId and selectDeliverableIds are the JS copy of
 * `readSprintRoster` in the cli's `src/lib/standalone-maintenance.ts` (this script ships
 * alone and cannot import it). A test there pins the two copies equal: change both together.
 */
const ID_HEADERS = new Set(['storyid', 'id', 'item', 'workitem', 'story']);
/** Heading preference: the template's own line, then any numbered `## 1.`, then the wider forms. */
const SECTION_HEADING_RES = [
  /^(##) 1\.? Consolidated Deliverables\b/m,
  /^(##)[ \t]+1\.?[ \t]*Consolidated Deliverables\b/im,
  /^(#{2,3})[ \t]+(?:\d+\.?[ \t]*)?Consolidated Deliverables\b/im,
];
/** A first cell that is empty or a row number (`1`, `2.`, `#3`). */
const ROW_NUMBER_RE = /^[^\p{L}\p{N}]*(?:\d+[^\p{L}\p{N}]*)?$/u;

/**
 * Sub-section headings inside §1 that describe work which is NOT in scope.
 * A sprint plan that records what it deferred — and why — is doing the right
 * thing; before this filter existed, every ID named in such a table was
 * scanned as though it were selected, so documenting a deferral produced
 * spurious "file not found" / "not ready" preflight failures for items that
 * were deliberately archived, backlogged, or pushed to a later sprint.
 */
const EXCLUDED_SUBSECTION_RE =
  /(not\s+selected|not\s+in\s+(this\s+)?(scope|sprint)|out\s+of\s+scope|moved\s+(to|out)|deferred|explicitly\s+not|considered\s+and\s+not|parking\s+lot)/i;

/*
 * Spans that name an ID without selecting it:
 *   - `~~STORY-001-01~~`  strikethrough = withdrawn from scope by convention
 *   - anything between <!-- cleargate:ignore-ids --> and its closing marker,
 *     the explicit escape hatch for prose that must cite a deferred ID.
 */
const IGNORE_IDS_RE = /<!--\s*cleargate:ignore-ids\s*-->[\s\S]*?<!--\s*\/\s*cleargate:ignore-ids\s*-->/g;
const STRIKE_RE = /~~[\s\S]*?~~/g;
/** Marks a removed span. */
const GONE = '\u0001';
/** Marks a line end that a removed span took with it. */
const JOINED = '\u0002';

/**
 * The section's lines outside excluded `###` subsections; null when there is no section.
 * Code fences are ordinary text, so they never hide a row. An `#` line does not end it.
 * The cuts are made with `^` in `m` mode, as `sprint init` has always made them, so a heading
 * also counts after a lone CR, U+2028 or U+2029.
 */
function sectionLines(content) {
  // The two marks used below cannot come from the plan itself.
  const text = content.replace(/[\u0001\u0002]/g, '\u0000');
  const at = SECTION_HEADING_RES.map((re) => re.exec(text)).find((m) => m !== null);
  if (!at) return null;
  const rest = text.slice(at.index);
  const next = rest.slice(at[1].length).search(at[1] === '##' ? /^## /m : /^#{2,3} /m);
  const body = (next < 0 ? rest : rest.slice(0, next + at[1].length)).replace(/^[^\n]*\n/, '');
  return body
    .split(/^(?=### )/m)
    .filter((chunk) => !(chunk.startsWith('### ') && EXCLUDED_SUBSECTION_RE.test(chunk.split('\n', 1)[0])))
    .join('')
    .split(/\r?\n/);
}

/**
 * Extract deduplicated work-item IDs from a text block.
 *
 * ID shapes (longest-alternative-first to avoid prefix collisions):
 *   STORY-\d+-\d+         (e.g. STORY-022-07)
 *   CR-\d+                (e.g. CR-008)
 *   BUG-\d+               (e.g. BUG-007)
 *   EPIC-\d+              (e.g. EPIC-013)
 *   HOTFIX-\d+            (e.g. HOTFIX-001)
 *   PROPOSAL-\d+          (e.g. PROPOSAL-013)
 *   PROP-\d+              normalised to PROPOSAL-NNN post-extract (BUG-009 lesson)
 *
 * STORY before CR/BUG/EPIC/HOTFIX, PROPOSAL before PROP — BUG-010 longest-first rule.
 */
import { extractWorkItemIds, normaliseId, matchesId } from './lib/work-item-id.mjs';
export { extractWorkItemIds };

/**
 * BUG-154: the id leading a table row's first cell or a column-0 bullet, after
 * markup (one checkbox, then backticks, **, [[, [, an arrow, {). Returns the id or null.
 */
function leadingId(text) {
  const rest = text.replace(/^\s*\[[ xX]\]\s+/, '').replace(/^[^A-Za-z0-9]*/, '');
  const [first] = extractWorkItemIds(rest);
  if (!first) return null;
  return rest.startsWith(first) || normaliseId(rest).startsWith(first) ? first : null;
}

/** Split one table row into trimmed cells; `\|` is text, not a cell boundary. */
function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (c === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * BUG-154: split §1 into the ids that select a work item and the ids that are
 * only mentioned. An id is selected when it leads a table row's id cell (see the header
 * of this file) or a column-0 bullet. The three opt-outs (excluded `###` subsections,
 * strike-through, cleargate:ignore-ids) are removed first. `selected` is in row order
 * (CR-153).
 *
 * @param {string} content full sprint-plan markdown
 * @returns {{ selected: string[], unselected: string[] } | null} null when §1 is absent
 */
export function selectDeliverableIds(content) {
  const section = sectionLines(content);
  if (section === null) return null;
  // A span across lines joins them, as removing it does in Markdown.
  const cut = (m) => GONE + m.replace(/[^\n\u0002]+/g, '').replace(/\n/g, JOINED);
  const strip = (text) => text.replace(IGNORE_IDS_RE, cut).replace(STRIKE_RE, cut);
  const clean = (text) => text.split(GONE).join('').split(JOINED).join('');
  const marked = strip(section.join('\n'))
    .split('\n')
    .filter((s) => !(s.includes(GONE) && clean(s).trim() === ''));
  const lines = marked.map(clean);

  // An id counts only where the text shows it as a word of its own: `_BUG-1_` is not one.
  const words = new Set(extractWorkItemIds(lines.join('\n')));
  const leads = (text) => {
    const id = leadingId(text);
    return id !== null && words.has(id) ? id : null;
  };
  const found = [];
  const isSep = (cells) => cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*\|/.test(lines[i])) {
      let end = i;
      while (end < lines.length && /^\s*\|/.test(lines[end])) end++;
      const cells = lines.slice(i, end).map(splitTableRow);
      const hasHeader = cells.length > 1 && isSep(cells[1]) && cells[0].every((c) => leadingId(c) === null);
      const idCol = hasHeader
        ? cells[0].findIndex((h) => ID_HEADERS.has(h.toLowerCase().replace(/[^a-z]/g, '')))
        : -1;
      const idHeaded = idCol >= 0 && /^(story)?id$/.test(cells[0][idCol].toLowerCase().replace(/[^a-z]/g, ''));
      for (let j = hasHeader ? 1 : 0; j < cells.length; j++) {
        const row = cells[j];
        if (isSep(row) || row.every((c) => c === '')) continue;
        const first = row[0] ?? '';
        // A first cell that leads with an id wins, as `sprint init` has always read it: up to the
        // first pipe, escaped or not. A cell that lost a struck or ignored span is a withdrawn
        // row, not an empty one, so it never hands over to the named column.
        // What was removed before the row's first pipe is not part of that cell.
        const struck = splitTableRow(marked[i + j].replace(/^[^|]*/, ''))[0].includes(GONE);
        const named = idCol >= 0 && !struck && (idHeaded || ROW_NUMBER_RE.test(first)) ? (row[idCol] ?? '') : '';
        const id = leads(lines[i + j].split('|')[1] ?? '') ?? leads(named);
        if (id !== null) found.push({ id, table: true });
      }
      i = end - 1;
      continue;
    }
    const bullet = /^[-*+]\s+(.*)/.exec(lines[i]);
    const id = bullet ? leads(bullet[1]) : null;
    if (id !== null) found.push({ id, table: false });
  }

  // A bullet repeating a table id is a note on that row, so the table gives its place.
  const inTables = new Set(found.filter((r) => r.table).map((r) => r.id));
  const selected = new Set(found.filter((r) => r.table || !inTables.has(r.id)).map((r) => r.id));
  return {
    selected: [...selected],
    unselected: [...words].filter((id) => !selected.has(id)),
  };
}

function unselectedLine(ids) {
  return `UNSELECTED (${ids.length}): ${ids.join(', ')} — §1 names these ids but selects none; list each deliverable as a table row's first cell, in the table column headed as the id (first cell empty or a row number), or at the start of a top-level bullet\n`;
}


/**
 * Check whether pending-sync OR archive contains a file matching <ID>_*.md
 * Returns the matching absolute path or null.
 */
export function findWorkItemFile(repoRoot, workItemId) {
  const searchDirs = [
    path.join(repoRoot, '.cleargate', 'delivery', 'pending-sync'),
    path.join(repoRoot, '.cleargate', 'delivery', 'archive'),
  ];
  // BUG-041, the larger half: this required `${id}_`, but `-` is the slug separator for
  // 100% of date-form ids and 59% of numeric multi-segment ones — 789 of 1,464 items in a
  // production repo (54%) were unreachable regardless of any regex fix. The separator is
  // still REQUIRED, so `STORY-152-3` cannot claim `STORY-152-33_Foo.md`.
  const matches = (entry) => matchesId(entry, workItemId);
  for (const dir of searchDirs) {
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    const match = entries.find(matches);
    if (match) return path.join(dir, match);
  }
  return null;
}

/**
 * BUG-090: position-independent frontmatter fence locator.
 *
 * A line-for-line JS port of `linesOf`, `isFenceStart` and `locateFrontmatter`
 * from the cli's `src/lib/frontmatter-locator.ts` ([[BUG-067]]). This script
 * ships standalone in `scaffold/core` and cannot import the cli's TypeScript,
 * so it carries its own copy; `test/scripts/frontmatter-fence-parity.red.node.test.ts`
 * pins both implementations to one fixture table (same span, same null, same
 * throw message).
 *
 * Every template `cleargate new` writes opens with an `<instructions>` block
 * (CR-108), so a regex anchored at offset 0 misreads every freshly scaffolded
 * item as having no frontmatter. `close_sprint.mjs` imports this export too.
 */

/** Split raw into lines without normalizing: each line keeps its own EOL marker (or ''). */
function linesOf(raw) {
  const lines = [];
  let start = 0;
  for (let i = 0; i < raw.length;) {
    if (raw[i] === '\r' && raw[i + 1] === '\n') {
      lines.push({ text: raw.slice(start, i), start, end: i, eol: '\r\n' });
      start = i += 2;
    } else if (raw[i] === '\n') {
      lines.push({ text: raw.slice(start, i), start, end: i, eol: '\n' });
      start = ++i;
    } else {
      i++;
    }
  }
  if (start < raw.length || raw.length === 0) {
    lines.push({ text: raw.slice(start), start, end: raw.length, eol: '' });
  }
  return lines;
}

function isFenceStart(line) {
  return line.match(/^ {0,3}(`{3,}|~{3,})/);
}

/**
 * Find the first eligible, column-zero `---` header. `<instructions>` blocks
 * and Markdown fenced examples appearing before it are opaque — their content
 * (including embedded `---` or `<instructions>` lines) can never become the
 * document header. Returns `null` only for genuinely absent frontmatter;
 * throws for physically malformed framing (unterminated header, unterminated
 * protected preamble) so callers cannot mistake "cannot locate" for "none".
 *
 * @param {string} raw
 * @returns {{start: number, end: number, yamlStart: number, yamlEnd: number, eol: '\n'|'\r\n'} | null}
 */
export function locateFrontmatterFence(raw) {
  const lines = linesOf(raw);
  let instructions = false;
  let fence = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // A leading BOM only affects recognition of line 0; it is preamble, never
    // part of the header itself (see the offset adjustment below).
    const text = i === 0 ? line.text.replace(/^﻿/, '') : line.text;

    // A fenced example is opaque, including instruction-looking or delimiter-
    // looking lines inside it. While fenced, only its matching closer counts.
    if (fence) {
      const close = text.match(/^ {0,3}(`+|~+)\s*$/);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      continue;
    }
    if (instructions) {
      if (text === '</instructions>') instructions = false;
      continue;
    }
    if (text === '<instructions>') {
      instructions = true;
      continue;
    }
    const openedFence = isFenceStart(text);
    if (openedFence) {
      fence = { char: openedFence[1][0], length: openedFence[1].length };
      continue;
    }
    if (text !== '---') continue;
    if (line.eol === '') throw new Error('locateFrontmatter: missing closing ---');

    for (let j = i + 1; j < lines.length; j++) {
      const close = lines[j];
      if (close.text === '---') {
        return {
          start: line.start + (i === 0 && line.text.startsWith('﻿') ? 1 : 0),
          end: close.end,
          yamlStart: line.end + line.eol.length,
          yamlEnd: close.start,
          eol: line.eol,
        };
      }
    }
    throw new Error('locateFrontmatter: missing closing ---');
  }

  if (instructions) throw new Error('locateFrontmatter: unterminated <instructions> block');
  if (fence) throw new Error('locateFrontmatter: unterminated Markdown fence');
  return null;
}

/**
 * Inline YAML frontmatter extractor.
 * Returns { approved: boolean, has_heading: boolean } plus `approved_via: <EPIC-ID>` when the
 * story was approved through an epic (EPIC-070); the key is absent otherwise.
 *
 * - approved: the located frontmatter contains `approved: true` (quoted or unquoted).
 * - has_heading: body after frontmatter contains at least one "## " line. The
 *   body starts after the closing fence, so a leading `<instructions>` block
 *   (guidance, not content) never counts.
 *
 * Fails closed: no frontmatter, or framing the locator cannot read (it throws),
 * gives approved=false with has_heading per a whole-file scan.
 */
export function assertWorkItemApproved(filePath) {
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return { approved: false, has_heading: false };
  }

  let body = content;
  let approved = false;
  let approved_via = null;

  let span = null;
  try {
    span = locateFrontmatterFence(content);
  } catch {
    span = null;
  }
  if (span) {
    const fmBlock = content.slice(span.yamlStart, span.yamlEnd);
    body = content.slice(span.end);

    // Look for `approved: true` (unquoted) or `approved: "true"` (quoted)
    const approvedMatch = fmBlock.match(/^approved:\s*["']?(true)["']?\s*$/m);
    approved = approvedMatch !== null;
    const viaMatch = fmBlock.match(/^approved_via:\s*["']?([A-Za-z0-9-]+)["']?\s*(?:#.*)?$/m);
    approved_via = viaMatch && !/^(null|~)$/i.test(viaMatch[1]) ? viaMatch[1] : null;
  }

  // has_heading: body contains at least one "## " markdown heading
  const has_heading = /^## /m.test(body);

  return approved_via ? { approved, has_heading, approved_via } : { approved, has_heading };
}

/**
 * BUG-169: the one approval rule `sprint init` and `sprint preflight` share.
 * `res` is assertWorkItemApproved's result for the item's file. Returns { id } when the
 * item is not approved, { id, approved_via } when it is approved through an epic that is
 * missing or no longer approved: true, otherwise null.
 */
function approvalProblem(repoRoot, id, res) {
  if (!res.approved) return { id };
  if (res.approved_via) {
    const viaFile = findWorkItemFile(repoRoot, res.approved_via);
    if (!viaFile || !assertWorkItemApproved(viaFile).approved) {
      return { id, approved_via: res.approved_via };
    }
  }
  return null;
}

/**
 * CR-153: `sprint init` keeps refusing every section 1 heading it refused before the wider
 * roster reader (owner: the start checks do not change).
 */
function initRefusesHeading(content) {
  return !/^## 1\.? Consolidated Deliverables\b/m.test(content);
}

/**
 * Main assertion logic.
 * Returns { missing: string[], present: string[], unapproved: string[], empty: string[] }
 *
 * - missing:    id referenced in §1 with no file in pending-sync/ or archive/
 * - present:    id with a file found
 * - unapproved: present but approved: false in frontmatter, or approved through an epic
 *               (`approved_via`, EPIC-070) that is missing or no longer approved: true
 * - empty:      present + approved but body has no ## heading (stub)
 */
function assertWorkItemFiles(sprintFilePath, repoRoot) {
  let content;
  try {
    content = fs.readFileSync(sprintFilePath, 'utf8');
  } catch (err) {
    process.stderr.write(`Error: cannot read sprint file: ${err.message}\n`);
    process.exit(2);
  }

  const sel = selectDeliverableIds(content);
  if (sel === null || initRefusesHeading(content)) {
    process.stderr.write(
      'Error: "## 1. Consolidated Deliverables" section not found in sprint file\n'
    );
    process.exit(2);
  }

  const workItemIds = sel.selected;
  if (workItemIds.length === 0 && sel.unselected.length > 0) {
    process.stderr.write(unselectedLine(sel.unselected));
    process.exit(1);
  }
  if (workItemIds.length === 0) {
    process.stderr.write('Warning: no work-item IDs found in §1 Consolidated Deliverables\n');
    // Return empty — no files to check, nothing is missing
    return { missing: [], present: [], unapproved: [], empty: [] };
  }

  const missing = [];
  const present = [];
  const unapproved = [];
  const empty = [];

  for (const id of workItemIds) {
    const found = findWorkItemFile(repoRoot, id);
    if (found) {
      present.push(id);
      const res = assertWorkItemApproved(found);
      const p = approvalProblem(repoRoot, id, res);
      if (p) {
        unapproved.push(
          p.approved_via ? `${id} (approved via ${p.approved_via}, which is not approved: true)` : id
        );
      } else if (!res.has_heading) {
        empty.push(id);
      }
    } else {
      missing.push(id);
    }
  }

  return { missing, present, unapproved, empty };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0].startsWith('--')) usage();

  const sprintFilePath = path.resolve(args[0]);

  // CR-027: --emit-json flag — extract work-item IDs and print JSON to stdout.
  // Used by sprint.ts checkPerItemReadinessGates (path-a shell-out protocol).
  // When this flag is present, skip the file-presence/approval triage and exit 0,
  // or 1 when §1 names ids but selects none (BUG-154).
  // BUG-169: on success, also lists `unapproved` (init's approval rule) when non-empty.
  if (args.includes('--emit-json')) {
    let content;
    try {
      content = fs.readFileSync(sprintFilePath, 'utf8');
    } catch (err) {
      process.stderr.write(`Error: cannot read sprint file: ${err.message}\n`);
      process.exit(2);
    }
    const sel = selectDeliverableIds(content);
    if (sel === null) {
      // No §1 section found — emit empty list (not an error for this flag)
      process.stdout.write(JSON.stringify({ workItemIds: [] }) + '\n');
      process.exit(0);
    }
    if (sel.selected.length === 0 && sel.unselected.length > 0) {
      process.stderr.write(unselectedLine(sel.unselected));
      process.stdout.write(JSON.stringify({ workItemIds: [], unselected: sel.unselected }) + '\n');
      process.exit(1);
    }
    const unapprovedItems = [];
    for (const id of sel.selected) {
      const f = findWorkItemFile(REPO_ROOT, id);
      if (!f) continue; // missing is a separate category, never listed here
      const p = approvalProblem(REPO_ROOT, id, assertWorkItemApproved(f));
      if (p) unapprovedItems.push(p);
    }
    const out = { workItemIds: sel.selected };
    if (unapprovedItems.length > 0) out.unapproved = unapprovedItems;
    process.stdout.write(JSON.stringify(out) + '\n');
    process.exit(0);
  }

  const { missing, present, unapproved, empty } = assertWorkItemFiles(sprintFilePath, REPO_ROOT);

  const hasProblems = missing.length > 0 || unapproved.length > 0 || empty.length > 0;

  if (!hasProblems) {
    process.stdout.write(
      `OK: all ${present.length} work-item file(s) present, approved, and non-empty in pending-sync/ or archive/\n`
    );
    process.exit(0);
  }

  // Build structured stderr output
  if (missing.length > 0) {
    process.stderr.write(`MISSING (${missing.length}): ${missing.join(', ')}\n`);
  }
  if (unapproved.length > 0) {
    process.stderr.write(`UNAPPROVED (${unapproved.length}): ${unapproved.join(', ')}\n`);
  }
  if (empty.length > 0) {
    process.stderr.write(`STUB-EMPTY (${empty.length}): ${empty.join(', ')}\n`);
  }

  process.exit(1);
}

// BUG-041: `main()` used to run on import, which made extractWorkItemIds and
// findWorkItemFile structurally unimportable — and is why neither had a test.
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
