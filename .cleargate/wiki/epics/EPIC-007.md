---
type: epic
id: "EPIC-007"
parent: ""
children: []
cites: 
  - "[[EPIC-001]]"
  - "[[EPIC-004]]"
cited_by: []
status: "Draft"
remote_id: ""
raw_path: ".cleargate/delivery/pending-sync/EPIC-007_second_adventure_scenario.md"
last_ingest: "2026-12-28T16:54:12.746Z"
last_ingest_commit: ""
repo: "planning"
---

# EPIC-007: Second Adventure Scenario (*Abyssal-4: Deep Sea Station*)

**Status:** Draft · **Sprint:** none · **Gate:** fail: parent-approved, interrogation-resolved, testing-strategy-complete

## Objective
Decouple hardcoded sector8.js imports behind scenarios/registry.js and add a complete second adventure scenario playable across Easy/Medium/Hard.

## Problem & Value
**Why are we doing this?**
Prove that the architecture truly supports multiple adventures and give recurring teams a second escape room with a completely different atmosphere.

**Success Metrics (North Star):**
- Metric 1: Switching adventures in the Lobby updates room palette, signage, clues, and puzzles live for all players with zero server changes per theme.
- Metric 2: *Abyssal-4* is playable end-to-end across all 3 difficulties (`easy`, `medium`, `hard`) and passes the same automated solvability suite as *Sector 8*.

## Scope
**In:**
- [ ] `scenarios/registry.js` exposing `SCENARIOS` map (`sector8`, `abyssal4`) and unified helper interface
- [ ] Refactor `server.js`, `public/world.js`, `public/puzzles.js`, and `public/app.js` to read active scenario metadata via registry instead of direct `sector8.js` imports
- [ ] New `scenarios/abyssal4.js` (4 deep-sea rooms: *Docking Bay*, *Hydro-Lock A/B across viewport*, *Ballast Core*, *Escape Submersible*) with unique accent colors, clue stories, and solutions
- [ ] Lobby **Adventure** picker synced live in real time alongside Difficulty
- [ ] Corresponding locale entries added to `locales/en.json`
**Out:**
- Third-party scenario upload UI or custom 3D `.glb` mesh imports
- Breaking existing *Sector 8* room layouts or solutions

## Architecture rules
- server.js, world.js, puzzles.js, and app.js must resolve scenario data via registry.getScenarioModule(id).
- Reuse existing puzzle primitives (keypad, toggle_matrix, path_grid, sequence_order, waveform_match, logic_quiz, symbol_recall, core_console).
- Keep all player-facing copy in locales/en.json.

## Open questions
- "What theme do you want for the second adventure: *Abyssal-4: Deep Sea Station* (recommended), *Orbital Airlock*, or *Museum Vault*?"

<!-- BEGIN relations -->
## Relations
- Parent: none
- Cites (2): [[EPIC-001]], [[EPIC-004]]
<!-- END relations -->
