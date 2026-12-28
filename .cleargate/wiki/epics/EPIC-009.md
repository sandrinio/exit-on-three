---
type: epic
id: "EPIC-009"
parent: ""
children: []
cites: 
  - "[[EPIC-001]]"
  - "[[EPIC-002]]"
  - "[[EPIC-003]]"
cited_by: []
status: "Draft"
remote_id: ""
raw_path: ".cleargate/delivery/pending-sync/EPIC-009_call_resilience_i18n.md"
last_ingest: "2026-12-28T17:05:43.910Z"
last_ingest_commit: ""
repo: "planning"
---

# EPIC-009: 10–18 Person Call Resilience & Multi-Language Switcher

**Status:** Draft · **Sprint:** none · **Gate:** fail: parent-approved, interrogation-resolved, testing-strategy-complete

## Objective
Add Step Away/Return, AFK prompt fallback, empty-lab Cross to Lab transfer, and a live locale switcher backed by locales/&lt;lang&gt;.json.

## Problem & Value
**Why are we doing this?**
Prevent one distracted or disconnected colleague from soft-locking 17 teammates, and unlock international remote teams with zero puzzle rewrites.

**Success Metrics (North Star):**
- Metric 1: Emptying Lab A or Lab B surfaces a **Cross to Lab** button within 1 second of grace-period expiry so the remaining players can finish both sides.
- Metric 2: Switching language updates 100% of HUD, lobby, clues, puzzles, and hints without changing any puzzle code or solution.

## Scope
**In:**
- [ ] One-click **Step Away / I'm Back** HUD button excluding `away` players from Lobby ready checks and Airlock launch requirements
- [ ] Stalled-check AFK prompt + configurable timeout that temporarily marks unanswered players `away` (with one-click return; tab switching/muting never triggers it)
- [ ] Automatic **Cross to Lab A/B** HUD button when one wing in Room 2 has 0 active (connected & non-away) players
- [ ] Pause banner when active players drop below 2 (in non-solo rooms) with clear Return / Wait status
- [ ] Live **Language Switcher** supporting **English (`locales/en.json`) and Russian (`locales/ru.json`) only**, changing UI/clue copy without altering puzzle solutions
**Out:**
- Any languages other than English (`en`) and Russian (`ru`)
- Machine-translation API calls at runtime
- Removing or kicking players permanently for inactivity

## Architecture rules
- Never treat document visibilitychange or audio mute as AFK.
- Cross to Lab must be rejected server-side unless the target lab has 0 active (connected && !away) players.
- Support only English (locales/en.json) and Russian (locales/ru.json); enforce 100% key parity in test/scenario.test.mjs.

## Decisions
- "Which languages should ship?" → Resolved — **English (`en`) and Russian (`ru`) only**.

## Open questions
- "What AFK prompt timeout duration do you want (`30s` vs. `45s` vs. `60s`)?"

<!-- BEGIN relations -->
## Relations
- Parent: none
- Cites (3): [[EPIC-001]], [[EPIC-002]], [[EPIC-003]]
<!-- END relations -->
