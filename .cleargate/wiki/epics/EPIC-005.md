---
type: epic
id: "EPIC-005"
parent: ""
children: []
cites: 
  - "[[EPIC-001]]"
  - "[[EPIC-002]]"
cited_by: []
status: "Draft"
remote_id: ""
raw_path: ".cleargate/delivery/pending-sync/EPIC-005_physical_3d_coop_puzzles.md"
last_ingest: "2026-12-28T16:54:07.565Z"
last_ingest_commit: ""
repo: "planning"
---

# EPIC-005: Physical 3D Co-op Puzzles

**Status:** Draft · **Sprint:** none · **Gate:** fail: parent-approved, interrogation-resolved, testing-strategy-complete

## Objective
Add server-authoritative latching 3D floor tiles in Room 3 (core) and a glass-wall light-sequence relay in Observation Labs (lab_a/lab_b).

## Problem & Value
**Why are we doing this?**
Make avatar movement and visual sightlines across the 3D room genuinely fun and essential to solving, not just a lobby before clicking UI cards.

**Success Metrics (North Star):**
- Metric 1: Stepping on floor tiles in `core` latches them server-side and updates every player's 3D view within 150ms.
- Metric 2: A player in Lab A can decode Lab B's flashing sequence monitor purely by looking through the glass wall (paired with text/symbol labels for colorblind accessibility).

## Scope
**In:**
- [ ] In-world **Latching Floor-Tile Grid** (`3×3` / `4×4` glowing pads in Room 3 `core`) driven by server-validated avatar poses
- [ ] Symbol + color indicator on every floor tile (accessibility pairing) + audio chime on latch/unlatch
- [ ] Optional reset button beside the tile grid (and auto-complete into Core Console or bonus Core lock)
- [ ] In-world **Glass-Wall Light-Sequence Relay** in Observation Labs (`lab_a` triggers a looping 4-step symbol/color beacon visible through the glass; `lab_b` decodes & enters it, and vice versa)
- [ ] Replay trigger button so teams can watch the light sequence again at any time
**Out:**
- Physics pushing/ragdolls or platforming jumps
- Color-only cues without matching symbol shapes/labels

## Architecture rules
- All floor-tile overlap detection runs on the server from clamped player poses (client visuals only reflect server state).
- Pair every color pulse with a distinct symbol glyph (● ▲ ◆ ■) for accessibility.
- Zero external assets; render glowing pads and flashing monitors with procedural Three.js + canvas textures.

## Open questions
- "Should the Server Core floor-tile grid replace one of the existing 4 Core stations or become a 5th lock on the Central Core Console (requiring 5/5)?"

<!-- BEGIN relations -->
## Relations
- Parent: none
- Cites (2): [[EPIC-001]], [[EPIC-002]]
<!-- END relations -->
