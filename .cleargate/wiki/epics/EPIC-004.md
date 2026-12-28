---
type: epic
id: "EPIC-004"
parent: ""
children: []
cites: 
  - "[[EPIC-001]]"
  - "[[EPIC-002]]"
cited_by: 
  - "[[EPIC-007]]"
status: "Completed"
remote_id: ""
raw_path: ".cleargate/delivery/pending-sync/EPIC-004_randomized_puzzles.md"
last_ingest: "2026-12-28T17:27:12.003Z"
last_ingest_commit: ""
repo: "planning"
---

# EPIC-004: Randomized Seeded Puzzles Every Round

**Status:** Completed · **Sprint:** none · **Gate:** fail: testing-strategy-complete

## Objective
Add deterministic seeded puzzle generation to scenarios/sector8.js and wire dynamic seed-aware clue rendering through server.js, world.js, and puzzles.js.

## Problem & Value
**Why are we doing this?**
Replaying a team escape room with memorized answers kills replayability after one session.

**Success Metrics (North Star):**
- Metric 1: Two consecutive rounds generate distinct solutions across all active puzzle types while remaining 100% solvable from in-room clues.
- Metric 2: Property tests across 200 random seeds pass `validatePathGrid`, clue-to-solution parity, and locale template checks with 0 failures.

## Scope
**In:**
- [ ] Deterministic PRNG helper and `createSeededScenario(difficulty, seed)` in `scenarios/sector8.js`
- [ ] Fresh random generation for Intake visitor arrival times & badge PINs (including revoked badge on Hard)
- [ ] Fresh Lab A/B override switch patterns (with Hard inversion rule preserved automatically)
- [ ] Fresh Core power-grid hazard/relay layouts guaranteed solvable by `validatePathGrid`
- [ ] Fresh Core waveform targets (`freq`, `amp`, `phase`), timeline event orders, quiz arithmetic values, and Room Seal orders
- [ ] Dynamic clue-board `<canvas>` signage and modal body interpolation driven by the active seed
- [ ] Display the round `seed` in Debrief and rotate seed on `play_again` / `back_to_lobby`
**Out:**
- Custom user-authored puzzle editor or external database persistence
- Changing core room geometry or 3D layout per seed

## Architecture rules
- Never emit a solution without regenerating its matching clue text, signLines, and hint values from the same seed.
- Reuse validatePathGrid() to prove every generated power grid is solvable.
- Keep client and server deterministic: server sends only room.seed (never precomputed solutions unless already implicit in public client bundle).

## Decisions
- "Should the Lobby expose an optional Seed input so two different teams can race the exact same puzzle set, or… → Resolved — include an optional **Seed** input + Apply/Randomize controls in the Lobby for team races, and display the round seed in Debrief.

<!-- BEGIN relations -->
## Relations
- Parent: none
- Cites (2): [[EPIC-001]], [[EPIC-002]]
- Cited by (1): [[EPIC-007]]
<!-- END relations -->
