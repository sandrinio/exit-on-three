---
type: epic
id: "EPIC-006"
parent: ""
children: []
cites: 
  - "[[EPIC-001]]"
cited_by: []
status: "Draft"
remote_id: ""
raw_path: ".cleargate/delivery/pending-sync/EPIC-006_avatar_emotes_presence.md"
last_ingest: "2026-12-28T16:54:10.344Z"
last_ingest_commit: ""
repo: "planning"
---

# EPIC-006: Avatar Emotes & Live Station Presence

**Status:** Draft · **Sprint:** none · **Gate:** fail: parent-approved, interrogation-resolved, testing-strategy-complete

## Objective
Add rate-limited 3D avatar emotes, walking bob animation, and live terminal-presence badges across server.js, world.js, puzzles.js, and app.js.

## Problem & Value
**Why are we doing this?**
Boost team personality and silent coordination so muted colleagues can celebrate, ask for help, or signal what station they are working on without speaking.

**Success Metrics (North Star):**
- Metric 1: Pressing `1–5` or clicking an emote button spawns a floating bubble above the player's avatar visible to all peers (including across the glass wall).
- Metric 2: Opening any puzzle modal broadcasts live station presence to the roster, station dock, and 3D nameplate, clearing automatically when closed or disconnected.

## Scope
**In:**
- [ ] Rate-limited `emote` WebSocket message (`wave`, `thumbs_up`, `celebrate`, `thinking`, `hurry`) mapped to keys `1–5` and compact HUD bar
- [ ] Floating 3D sprite bubble (`depthTest: false`, fades smoothly after 3 seconds) visible through the glass wall
- [ ] Subtle vertical walking-bob animation on moving remote avatars
- [ ] Rate-limited `focus_station` WebSocket event sent when opening/closing a puzzle or clue modal
- [ ] Live presence badges showing active viewers on `#station-list` buttons and a tiny icon on 3D avatar nameplates
**Out:**
- Freeform chat/text inside 3D speech bubbles (use existing Note system in Clue Drawer)
- Custom avatar skins or persistent profile cosmetics

## Architecture rules
- Keep emote sprites lightweight (cached canvas textures per emote ID, zero external assets).
- Reuse existing rate-limit pattern from ping_3d in server.js.
- Clear focus_station presence automatically on modal close, room transition, and socket disconnect.

## Open questions
- "Which emote set and shortcut binding do you prefer: number keys `1–5` while no modal is open (`👋 👍 🎉 🤔 ⚡`), or a single radial/popover menu?"

<!-- BEGIN relations -->
## Relations
- Parent: none
- Cites (1): [[EPIC-001]]
<!-- END relations -->
