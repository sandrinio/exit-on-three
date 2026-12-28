import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DIFFICULTY_IDS,
  DIFFICULTIES,
  ROOMS,
  TOGGLE_SYMBOLS,
  PLAYER_RADIUS,
  formatTemplate,
  getScenario,
  createSeededScenario,
  getRoomObjectiveKey,
  validatePathGrid,
  clampToRoom
} from '../scenarios/sector8.js';

const locales = JSON.parse(fs.readFileSync(new URL('../locales/en.json', import.meta.url), 'utf8'));

test('determinism: identical (difficulty, seed) yields deeply identical scenarios', () => {
  for (const diff of DIFFICULTY_IDS) {
    const a = createSeededScenario(diff, 'RACE42');
    const b = createSeededScenario(diff, 'race42');
    assert.deepEqual(a, b, `Non-deterministic scenario for ${diff}`);
  }
});

test('200-seed property sweep verifies locale completeness, solvability, variety, and zero unresolved placeholders', () => {
  const unresolvedRe = /\{[a-zA-Z0-9_]+\}/;
  for (const diff of DIFFICULTY_IDS) {
    const pins = new Set();
    const labAs = new Set();
    const waves = new Set();
    const seals = new Set();

    assert.ok(locales[DIFFICULTIES[diff].labelKey]);
    assert.ok(locales[DIFFICULTIES[diff].subKey]);
    for (const r of Object.values(ROOMS)) {
      assert.ok(locales[getRoomObjectiveKey(r.id, diff)]);
    }

    for (let i = 0; i < 200; i++) {
      const seed = `S${i.toString(36).toUpperCase().padStart(4, '0')}`;
      const sc = getScenario(diff, seed);

      pins.add(sc.puzzles.puzzle_intake_keypad.solution);
      labAs.add(JSON.stringify(sc.puzzles.puzzle_lab_a_panel.solution));
      seals.add(JSON.stringify(sc.seals));

      // Verify every clue template resolves completely
      for (const c of Object.values(sc.clues)) {
        for (const k of [c.titleKey, c.shortKey, c.bodyKey]) {
          assert.ok(typeof locales[k] === 'string' && locales[k].length > 0, `Missing clue key ${k}`);
          const rendered = formatTemplate(locales[k], c.vars);
          assert.equal(unresolvedRe.test(rendered), false, `Unresolved placeholder in ${k} (${diff}/${seed}): ${rendered}`);
        }
      }

      // Verify every puzzle template, hint, grid witness, quiz bounds, timeline, and wave
      for (const p of Object.values(sc.puzzles)) {
        for (const k of [p.titleKey, p.shortKey, p.promptKey, p.errorKey, p.solvedKey, ...(p.hintKeys || [])]) {
          assert.ok(typeof locales[k] === 'string' && locales[k].length > 0, `Missing puzzle key ${k}`);
          const rendered = formatTemplate(locales[k], p.vars);
          assert.equal(unresolvedRe.test(rendered), false, `Unresolved placeholder in ${k} (${diff}/${seed}): ${rendered}`);
        }

        if (p.type === 'path_grid') {
          assert.equal(validatePathGrid(p, p.witnessPath), true, `Unsolvable power grid ${diff}/${seed}`);
        } else if (p.type === 'sequence_order') {
          assert.equal(p.initialOrder.every((id, idx) => id === p.solution[idx]), false, `Timeline not scrambled ${diff}/${seed}`);
          for (const ev of p.events) assert.ok(locales[ev.shortKey], `Missing ${ev.shortKey}`);
        } else if (p.type === 'waveform_match') {
          waves.add(`${p.target.freq}-${p.target.amp}-${p.target.phase}`);
          assert.equal(p.target.freq === 1 && p.target.amp === 1 && p.target.phase === 0, false, `Wave equals default ${diff}/${seed}`);
        } else if (p.type === 'logic_quiz') {
          for (const q of p.questions) {
            assert.ok(q.answerIndex >= 0 && q.answerIndex < q.options.length, `Invalid quiz answerIndex ${diff}/${seed}`);
          }
        }
      }

      for (const l of Object.values(sc.levers)) {
        for (const k of [l.titleKey, l.shortKey, l.lockedKey]) assert.ok(locales[k]);
      }
    }

    assert.ok(pins.size > 150, `Expected high PIN variety for ${diff}, got ${pins.size}`);
    assert.ok(labAs.size >= 8, `Expected lab switch variety for ${diff}, got ${labAs.size}`);
    assert.ok(seals.size >= 16, `Expected seal order variety for ${diff}, got ${seals.size}`);
    if (diff !== 'easy') assert.ok(waves.size >= 12, `Expected waveform variety for ${diff}, got ${waves.size}`);
  }
  for (const s of TOGGLE_SYMBOLS) assert.ok(locales[s.labelKey]);
});

test('all 5 room spawns lie inside bounds and outside blocking obstacles', () => {
  for (const room of Object.values(ROOMS)) {
    const clamped = clampToRoom(room.id, room.spawn.x, room.spawn.z, PLAYER_RADIUS);
    assert.equal(clamped.x, room.spawn.x, `${room.id} spawn X clamped`);
    assert.equal(clamped.z, room.spawn.z, `${room.id} spawn Z clamped`);
  }
});

test('clampToRoom enforces wall bounds and pushes out of desk obstacle', () => {
  const out = clampToRoom('intake', -99, 99);
  assert.equal(out.x, ROOMS.intake.bounds.minX + PLAYER_RADIUS);
  assert.equal(out.z, ROOMS.intake.bounds.maxZ - PLAYER_RADIUS);

  const insideDesk = clampToRoom('intake', 0, 6.0);
  const desk = ROOMS.intake.obstacles[0];
  const stillInside =
    insideDesk.x > desk.minX - PLAYER_RADIUS &&
    insideDesk.x < desk.maxX + PLAYER_RADIUS &&
    insideDesk.z > desk.minZ - PLAYER_RADIUS &&
    insideDesk.z < desk.maxZ + PLAYER_RADIUS;
  assert.equal(stillInside, false);
});
