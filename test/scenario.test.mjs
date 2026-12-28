import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DIFFICULTY_IDS,
  DIFFICULTIES,
  ROOMS,
  TOGGLE_SYMBOLS,
  PLAYER_RADIUS,
  getScenario,
  getRoomObjectiveKey,
  validatePathGrid,
  clampToRoom
} from '../scenarios/sector8.js';

const locales = JSON.parse(fs.readFileSync(new URL('../locales/en.json', import.meta.url), 'utf8'));

test('all scenario locale keys exist across easy, medium, and hard', () => {
  for (const diff of DIFFICULTY_IDS) {
    const sc = getScenario(diff);
    assert.ok(locales[DIFFICULTIES[diff].labelKey], `Missing label for ${diff}`);
    assert.ok(locales[DIFFICULTIES[diff].subKey], `Missing sub for ${diff}`);

    for (const r of Object.values(ROOMS)) {
      assert.ok(locales[r.nameKey], `Missing ${r.nameKey}`);
      assert.ok(locales[r.shortKey], `Missing ${r.shortKey}`);
      assert.ok(locales[r.sealKey], `Missing ${r.sealKey}`);
      assert.ok(locales[getRoomObjectiveKey(r.id, diff)], `Missing objective for ${r.id}/${diff}`);
    }
    for (const c of Object.values(sc.clues)) {
      for (const k of [c.titleKey, c.shortKey, c.bodyKey]) {
        assert.ok(typeof locales[k] === 'string' && locales[k].length > 0, `Missing clue key ${k} (${diff})`);
      }
    }
    for (const p of Object.values(sc.puzzles)) {
      for (const k of [p.titleKey, p.shortKey, p.promptKey, p.errorKey, p.solvedKey, ...(p.hintKeys || [])]) {
        assert.ok(typeof locales[k] === 'string' && locales[k].length > 0, `Missing puzzle key ${k} (${diff})`);
      }
      if (p.events) {
        for (const ev of p.events) {
          assert.ok(locales[ev.labelKey], `Missing event key ${ev.labelKey} (${diff})`);
        }
      }
    }
    for (const l of Object.values(sc.levers)) {
      for (const k of [l.titleKey, l.shortKey, l.lockedKey]) {
        assert.ok(locales[k], `Missing lever key ${k} (${diff})`);
      }
    }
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

test('difficulty progression differs meaningfully between easy, medium, and hard', () => {
  const easy = getScenario('easy');
  const med = getScenario('medium');
  const hard = getScenario('hard');

  assert.deepEqual(easy.roomsOrder, ['intake', 'labs']);
  assert.deepEqual(med.roomsOrder, ['intake', 'labs', 'core', 'airlock']);
  assert.deepEqual(hard.roomsOrder, ['intake', 'labs', 'core', 'airlock']);

  assert.ok(easy.leverWindowMs > med.leverWindowMs && med.leverWindowMs > hard.leverWindowMs);
  assert.equal(easy.puzzles.puzzle_core_power, undefined);
  assert.equal(med.puzzles.puzzle_intake_keypad.solution, '421985');
  assert.equal(hard.puzzles.puzzle_intake_keypad.solution, '851942');
  assert.notDeepEqual(med.puzzles.puzzle_lab_a_panel.solution, hard.puzzles.puzzle_lab_a_panel.solution);
  assert.notDeepEqual(med.puzzles.puzzle_lab_b_panel.solution, hard.puzzles.puzzle_lab_b_panel.solution);
  assert.equal(med.puzzles.puzzle_core_power.size, 3);
  assert.equal(hard.puzzles.puzzle_core_power.size, 4);
  assert.equal(med.puzzles.puzzle_core_timeline.solution.length, 4);
  assert.equal(hard.puzzles.puzzle_core_timeline.solution.length, 5);
  assert.equal(med.puzzles.puzzle_core_waveform.showTargetOverlay, true);
  assert.equal(hard.puzzles.puzzle_core_waveform.showTargetOverlay, false);
  assert.deepEqual(med.puzzles.puzzle_airlock_recall.solution, ['triangle', 'diamond', 'circle', 'square']);
  assert.deepEqual(hard.puzzles.puzzle_airlock_recall.solution, ['square', 'circle', 'diamond', 'triangle']);
});

test('validatePathGrid checks continuity, hazards, and mandatory relay', () => {
  const medPower = getScenario('medium').puzzles.puzzle_core_power;
  // Valid 3x3: (0,0)->(1,0)->(2,0)->(2,1)->(2,2)
  assert.equal(validatePathGrid(medPower, [true, false, false, true, false, false, true, true, true]), true);
  // Disconnected
  assert.equal(validatePathGrid(medPower, [true, false, false, false, false, false, false, false, true]), false);
  // Hits blocked (1,1)
  assert.equal(validatePathGrid(medPower, [true, true, false, false, true, true, false, false, true]), false);

  const hardPower = getScenario('hard').puzzles.puzzle_core_power;
  // Valid 4x4 passing through relay (2,1): (0,0)->(1,0)->(2,0)->(2,1)->(3,1)->(3,2)->(3,3)
  const hardOk = [
    true, false, false, false,
    true, false, false, false,
    true, true, false, false,
    false, true, true, true
  ];
  assert.equal(validatePathGrid(hardPower, hardOk), true);
  // Bypassing relay (2,1) via top/right: (0,0)->(0,1)->... blocked at (0,2), try (0,0)->(1,0)->(2,0)->(2,1) missing
  const missingRelay = [
    true, true, false, false,
    false, false, false, false,
    false, false, false, false,
    false, false, false, true
  ];
  assert.equal(validatePathGrid(hardPower, missingRelay), false);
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
