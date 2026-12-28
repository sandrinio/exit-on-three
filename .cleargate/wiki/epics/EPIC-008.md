---
type: epic
id: "EPIC-008"
parent: ""
children: []
cites: 
  - "[[EPIC-001]]"
  - "[[EPIC-003]]"
cited_by: []
status: "Completed"
remote_id: ""
raw_path: ".cleargate/delivery/pending-sync/EPIC-008_visual_polish_onboarding.md"
last_ingest: "2026-12-28T17:13:12.334Z"
last_ingest_commit: ""
repo: "planning"
---

# EPIC-008: Visual Polish, Minimap & First-Timer Onboarding

**Status:** Completed · **Sprint:** none · **Gate:** fail: testing-strategy-complete

## Objective
Upgrade visual fidelity (baked canvas textures, wayfinding arrows, blinking Core racks, brighter lighting), add a corner 2D minimap, Lobby control warm-up, and Solo Practice mode.

## Problem & Value
**Why are we doing this?**
Make first impressions memorable on corporate laptops, eliminate disorientation for non-gamers, and let hosts demo or preview the game solo in seconds.

**Success Metrics (North Star):**
- Metric 1: Sustains 30–60 FPS on integrated-GPU laptops with zero external textures/models (`devicePixelRatio <= 1.5`).
- Metric 2: A solo user can click **Solo Practice**, walk all 4 rooms, hop between Lab A and Lab B, and practice look/ping controls without a second tab.

## Scope
**In:**
- [ ] Procedural `<canvas>` floor tile textures, subtle wall paneling, and painted floor directional wayfinding arrows in all 4 rooms
- [ ] Blinking server rack columns & indicator LEDs inside Room 3 (`core`)
- [ ] Brighter, better-balanced ambient + rim lighting and softer fog so dark laptop screens read clearly
- [ ] Compact corner 2D `<canvas>` minimap showing current room bounds, obstacles, stations, and colored teammate dots
- [ ] Interactive 30-second Lobby warm-up checklist (*"Drag to look"*, *"Move with WASD"*, *"Press Q to ping"*)
- [ ] **Solo Practice** mode in Lobby allowing 1 player to start immediately and toggle a HUD **Hop Lab A ↔ Lab B** button in Room 2
**Out:**
- External 3D models (`.glb`/`.gltf`), HDR environment maps, or real-time shadow maps
- Changing competitive multiplayer start requirement (`>= 2` players stays default for normal rooms)

## Architecture rules
- Zero external image/model downloads; generate all textures on offscreen &lt;canvas&gt; elements.
- Keep devicePixelRatio capped at 1.5 and avoid real-time shadow maps.
- Solo Practice must be flagged explicitly on room creation (never relax normal 2-player start rule).

## Decisions
- "Should the **Solo Practice** button also allow skipping ahead to any room (`Intake` / `Labs` / `Core` / `Airlock`) for… → Resolved — include both **Hop Lab A ↔ Lab B** and solo-only **Jump to room** demo shortcuts (strictly rejected on normal multiplayer rooms).

<!-- BEGIN relations -->
## Relations
- Parent: none
- Cites (2): [[EPIC-001]], [[EPIC-003]]
<!-- END relations -->
