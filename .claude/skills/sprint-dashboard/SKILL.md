---
name: sprint-dashboard
description: |
  Render, serve, or stop the local ClearGate dashboard (`cleargate dashboard`,
  alias `cleargate sprint dashboard`): three tabs, Backlog, Plan and Sprint.
  Use when a human wants to see every open work item, assemble the next sprint
  (`cleargate sprint add|remove`), or follow the running one: story states,
  milestone/wave grouping, token spend by agent, worktrees, and dispatch reports. Triggers: explicit user phrases "show me the
  dashboard", "open the sprint dashboard", "sprint progress view"; started
  automatically (best-effort) after `cleargate sprint init` succeeds. Not for
  CI/automation — this is a human-facing visual surface, not a data source other
  tooling should scrape (use `state.json` / `token-ledger.jsonl` directly for that).
---

# Sprint Dashboard — Backlog, Plan and Sprint (CR-084, CR-097, CR-101, CR-102, EPIC-062)

A self-contained, zero-network HTML page with three tabs. Ships inside the
`cleargate` CLI binary (`src/dashboard/{collect,render,serve,open,daemon,snapshot}.ts`)
— no separate tool file, no payload sync beyond this skill.

## The three tabs

| Tab | Shows | Source |
|---|---|---|
| Backlog | Every work item in `pending-sync/` with its approval and gate badge, filterable by status, type, area, epic and text. The status filter defaults to **Not done**, which hides Completed and Abandoned items. **view** on a row opens the item's full text. | pending-sync frontmatter; bodies load per click from `GET /doc` |
| Plan | Draft sprints and a checklist of candidates; commit adds or removes items. | `SPRINT-*.md` frontmatter plus the §1 Consolidated Deliverables table |
| Sprint | The running sprint, exactly as before: story states, tokens, worktrees, reports. | `state.json`, plan table, ledger |

The Sprint tab follows the `.active` sentinel; with no active sprint the other
two tabs still work.

## The modes

`cleargate dashboard [--open|--serve|--stop|--port <n>]` is the primary command;
`cleargate sprint dashboard` is an alias. Plain `cleargate sprint dashboard`
(no flag) is the snapshot path and still requires an active sprint.

| Command | What it does |
|---|---|
| `cleargate sprint dashboard` | Writes `.cleargate/sprint-runs/<id>/dashboard.html` and exits. Opens nothing. The artifact/CI path, and what the SubagentStop hook calls. |
| `cleargate sprint dashboard --open` | Ensures a **background** dashboard is running, opens it in the browser, exits 0. This is the one you want. |
| `cleargate sprint dashboard --serve` | Runs the server in **this terminal** and blocks until Ctrl-C. The escape hatch. |
| `cleargate sprint dashboard --stop` | Terminates the background dashboard and drops its record. |

`--port <n>` applies to `--open` and `--serve`. Default `4713`.

## It updates itself (CR-101)

The page polls `/data` every ~2s and patches the DOM in place — no reload, no
flicker, scroll position and open modals preserved. Two independent things keep
it current:

- **The live server** re-runs `collect()` on every request, so a served page is
  never stale by more than one poll tick.
- **The snapshot** (`dashboard.html`) is re-rendered whenever its inputs change:
  after `cleargate state update`, and by the SubagentStop token-ledger hook after
  each agent completes. Both are best-effort and can never change an exit code.

**A `file://` snapshot cannot refresh itself** — the poller only fires against a
server (relative fetch URL, deliberate no-op off `file://`). That is why `--open`
starts a server instead of opening the file, and why `sprint init` does too.

## Lifecycle

The dashboard is sprint-independent. It records `{pid, port, root, startedAt}`
in `.cleargate/.dashboard.json` — written by the server itself on `listen`, so a
record only ever exists for a process that actually bound a port. A legacy
per-sprint record is adopted or stopped. `sprint init` still starts the
background dashboard and it opens itself once listening.

The `.active` sentinel exit valve is **gone**: the server survives sprint
changes, and the Sprint tab simply follows `.active`. It stops on any of:

- `cleargate dashboard --stop` (or `cleargate sprint dashboard --stop`)
- `cleargate sprint close` (best-effort teardown)
- 30 minutes with no HTTP request (the idle valve) — override with `CLEARGATE_DASHBOARD_IDLE_MS`

Suppress the whole thing at init with `--no-dashboard` or `CLEARGATE_NO_DASHBOARD=1`.

**Port conflicts.** `/healthz` answers `{service, root, sprintId, pid}`. Reuse
requires **both** `service` and `root` to match, so a *different* ClearGate
checkout's dashboard on 4713 is correctly seen as foreign and the daemon walks
to 4714, 4715, … (10 tries). Before CR-101 the probe checked only `service`, so
a second repo silently adopted the first repo's dashboard and showed another
project's sprint.

## Planning a sprint

`cleargate sprint add|remove <sprint-id> <ids…> [--expect <sha256>] [--json]` is
the single write path for sprint membership. Ids route by prefix (EPIC, STORY,
BUG, CR, PROPOSAL) into the matching frontmatter list, and the item's
`sprint_cleargate_id` follows. Refusals touch nothing: an Active or Completed
sprint, an unknown id, an id claimed by another open sprint, or a stale
`--expect` hash. Exit codes: 0 done, 1 refused, 3 the sprint file changed.

Unready items (not approved, a failing readiness gate, an epic with none of its
stories in the sprint) are warned about, not blocked.

On the Plan tab, pick a sprint, tick or untick candidates (current members are
pre-ticked), and press Commit. The page sends `POST /plan`, which calls the same
handler in-process, so the result matches the command exactly. If the sprint
file changed after the page loaded, the server answers 409 "sprint file changed
— reload" and writes nothing.

Membership edits change frontmatter only. When the §1 Consolidated Deliverables
table no longer matches, the tab shows a "plan body out of date" banner: ask the
agent to refresh §1 and the Sprint Design Review. The command never edits the body.

**Security.** The server binds loopback only. Every route first checks that the
`Host` header is `127.0.0.1:<port>` or `localhost:<port>`; anything else gets 403
`forbidden: bad host` before any data is read. `POST /plan` also needs the
per-launch token embedded in the page (never in `/data`), a loopback `Origin`,
`Content-Type: application/json`, and a body of at most 64 KiB; anything else is
403 and nothing is written. No other route accepts a write. `GET /doc?id=` serves
only ids the Backlog lists, and 404s everything else.

## Data sources

All best-effort — a missing or malformed input degrades to an empty panel, never
a crash, and anything that made the page less true than it looks is reported in
the accuracy-warning block under the header (CR-097).

- pending-sync frontmatter — the Backlog tab's items, approval and gate badges.
- `SPRINT-*.md` frontmatter plus its §1 table — the Plan tab's sprints and membership.
- `state.json` — story states → done/active/blocked/queued counts.
- the sprint plan's pipe-table (`pending-sync/` then `archive/`) — story titles +
  milestone/wave grouping.
- `token-ledger.jsonl` — token spend by agent (sums `delta.*`, never
  `session_total` — the latter double-counts across rows). Frequently absent;
  an empty panel is normal, not an error.
- `sprint-context.md` — the `## Sprint Goal` paragraph, shown as the subtitle.
- `git worktree list` — active `.worktrees/STORY-*` checkouts.
- `reports/` — per-story and per-role dispatch-report counts.
- `SPRINT-NN_REPORT.md` presence — a flag surfaced in the Reports panel.

## Visual system (CR-102) — do not "fix" this back

The dashboard uses **flat, hairline-bordered, square-cornered cards**, a
**monospace register for all data** (ids, counts, labels, timestamps), uppercase
letter-spaced section heads, and a dense item grid. There are **no shadows and no
border-radius** on structural elements; the one round thing is the in-progress
state dot.

This is deliberate and per-surface: the dashboard is a dense, read-only
instrument, and the hairline *is* the structure (the stat grid's 1px gap is the
rule). The admin console keeps its rounded, shadowed cards — this divergence does
not extend to it.

The **ClearGate palette is unchanged** — all sixteen `--cg-*` colour tokens carry
their `design-guide.md` values byte-for-byte, and a test asserts it. Adding a
colour token, a shadow, or a non-zero radius fails `cr102.node.test.ts`.

There is intentionally **no dark theme**. Its absence is a decision, not an
oversight.

## Troubleshooting

**Blank story titles, or every story lumped under a single "All stories" group**
⇒ the sprint plan's pipe-table column headers don't match what the collector
looks for (`Story ID` + `Title` cells in the header row, optionally `Milestone`
or `Wave` for grouping — parsed by header **name**, not position, so column order
and extra columns are fine). Everything else (state, counts, tokens, worktrees,
reports) still renders correctly from `state.json` regardless. Fix by renaming
the plan table's header row to include `Title` and (`Milestone` or `Wave`) cells.

**Commit refused: "sprint file changed — reload"** ⇒ the sprint file was edited
(by you or an agent) after the page loaded it. Press Reload on the notice, re-tick,
and commit again.

**The browser tab shows a different project's sprint** ⇒ you are on a build older
than CR-101. Upgrade, or pass `--port` explicitly.

**`--open` printed a URL but no tab appeared** ⇒ the daemon was already running
and your browser reused an existing tab. `--stop` then `--open` forces a fresh one.

**Port 4713 in use by something that isn't us** ⇒ the daemon scans up to 4722;
if all ten are taken it errors. Pass `--port <n>`.
