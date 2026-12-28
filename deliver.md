# Exit on Three — Delivery Plan

**Baseline (already delivered & pushed in `cef86cd`):**
- *Sector 8: Lockdown* playable zero-build 4-room 3D escape game (`Intake`, `Observation Labs A/B` across glass, `The Server Core`, `Escape Airlock`)
- 3 selectable difficulty tiers (`Easy · 2 Rooms`, `Medium · 4 Rooms`, `Hard · Red Alert`)
- 6+ puzzle & quiz types (`keypad`, `toggle_matrix`, `path_grid`, `sequence_order`, `waveform_match`, `logic_quiz`, `symbol_recall`, `core_console`)
- Per-player progressive 3-tier hints with deduplicated Debrief totals
- Verified with `npm test` (9/9 passing) and live two-browser 4-room E2E walkthrough (0 console/network errors)

---

## Recommended Delivery Sequence (Value & Dependency Order)

```mermaid
flowchart LR
    B["Baseline (Done):<br/>4 Rooms + 3 Difficulties"] --> E8["1. EPIC-008<br/>Visual Polish,<br/>Minimap & Solo"]
    E8 --> E4["2. EPIC-004<br/>Randomized<br/>Seeded Puzzles"]
    E4 --> E6["3. EPIC-006<br/>Emotes & Live<br/>Presence"]
    E6 --> E5["4. EPIC-005<br/>Physical 3D<br/>Co-op Puzzles"]
    E5 --> E9["5. EPIC-009<br/>Call Resilience &<br/>EN / RU Switcher"]
    E9 --> E7["6. EPIC-007<br/>2nd Adventure:<br/>Abyssal-4"]
```

| Order | Epic | What It Delivers | Why Here in the Sequence | Open Decision (§6) |
| :---: | :--- | :--- | :--- | :--- |
| **1** | [EPIC-008](.cleargate/delivery/pending-sync/EPIC-008_visual_polish_onboarding.md) — Visual Polish, Minimap & First-Timer Onboarding | Baked `<canvas>` floor tiles, wayfinding arrows, blinking Core racks, brighter lighting, corner 2D minimap, 30s Lobby warm-up, **Solo Practice** mode (+ Lab A↔B hop) | Highest immediate visual and onboarding jump; **Solo Practice** makes testing and demoing every later epic dramatically faster in a single browser tab. | Should Solo Practice stay linear (with Lab A↔B hop) or also include room-jump demo shortcuts? |
| **2** | [EPIC-004](.cleargate/delivery/pending-sync/EPIC-004_randomized_puzzles.md) — Randomized Seeded Puzzles Every Round | Deterministic `createSeededScenario(difficulty, seed)` generating fresh solvable PINs, switches, grids (`validatePathGrid`), timelines, waveforms, quizzes, and seal orders on every round / Play Again | Immediate replayability win, and converts clue/hint copy into parameterized templates **once** — preventing rework before localization (`EPIC-009`) and the 2nd adventure (`EPIC-007`). | Expose an optional Seed input in Lobby for team races, or show seeds only in Debrief? |
| **3** | [EPIC-006](.cleargate/delivery/pending-sync/EPIC-006_avatar_emotes_presence.md) — Avatar Emotes & Live Station Presence | Floating 3D reaction bubbles (`👋 👍 🎉 🤔 ⚡`), avatar walking bob, and live "at terminal" presence badges on the station dock and nameplates | Small, low-risk upgrade with huge payoff in fun and silent coordination on live Zoom/Meet calls. | Trigger emotes via keys `1–5` (while no modal is open) or a compact popover menu? |
| **4** | [EPIC-005](.cleargate/delivery/pending-sync/EPIC-005_physical_3d_coop_puzzles.md) — Physical 3D Co-op Puzzles | Server-authoritative latching **3D floor-tile grid** in Server Core + **glass-wall flashing light-sequence relay** in Observation Labs (symbol + color paired) | Builds directly on the brighter 3D visuals (`EPIC-008`), seeded engine (`EPIC-004`), and presence polish (`EPIC-006`) to finish the full puzzle-primitive engine before adding locales or a second theme. | Should the floor-tile grid be a 5th Core Console lock or replace one of the existing 4 stations? |
| **5** | [EPIC-009](.cleargate/delivery/pending-sync/EPIC-009_call_resilience_i18n.md) — 10–18 Person Call Resilience & EN/RU Switcher | One-click **Step Away / I'm Back**, AFK prompt fallback (never triggered by tab switch/mute), **Cross to Lab A/B** empty-wing rescue, and live **English / Russian (`en` / `ru`)** language switcher | Done **after** `EPIC-004` and `EPIC-005` so all *Sector 8* UI, clue templates, and physical-puzzle labels are final and translated **once** with zero churn. | Default AFK prompt timeout duration (`30s` / `45s` / `60s`)? *(Languages locked to EN & RU only.)* |
| **6** | [EPIC-007](.cleargate/delivery/pending-sync/EPIC-007_second_adventure_scenario.md) — Second Adventure Scenario (*Abyssal-4: Deep Sea Station*) | `scenarios/registry.js`, Lobby Adventure selector, and a second complete 4-room deep-sea adventure reusing the full engine | Comes last so *Abyssal-4* automatically inherits brighter visuals, minimap, Solo Practice, seeded randomization, emotes, physical 3D puzzles, call resilience, and EN/RU localization with zero rework. | Confirm theme (*Abyssal-4* recommended) and whether Easy/Medium/Hard ship together. |

---

## Localization Scope

- **Supported languages (locked):** **English (`locales/en.json`)** and **Russian (`locales/ru.json`)** **only**.
- Do **not** add other locale files or runtime machine-translation APIs.
- All puzzle solutions remain language-neutral (digits, symbols, visual waveforms, orthogonal paths).
- `test/scenario.test.mjs` must enforce **100% key parity** between `locales/en.json` and `locales/ru.json`.

---

## Per-Epic Definition of Done

Before moving to the next epic in sequence:
1. Resolve the epic's single open decision in `§6` and flip `approved: true` (`status: "Active"`).
2. Implement with zero frontend bundler, zero external CDNs, and server-side authority for all state/validation.
3. Pass `npm test` (unit + integration + seed/locale parity checks).
4. Run a live browser E2E check against the new feature(s) with **0 console/page errors** and **0 failed network requests**.
5. Mark the epic `Completed` before starting the next epic in the sequence.
