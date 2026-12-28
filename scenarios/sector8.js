// Data-driven multi-difficulty scenario definition for Sector 8: Lockdown.
// Shared identically between server.js (authority + validation + AABB clamp) and public/world.js / public/puzzles.js.

export const SCENARIO_ID = 'sector8-v2';
export const MAX_PLAYERS = 18;
export const MIN_PLAYERS_TO_START = 2;
export const PLAYER_RADIUS = 0.35;
export const EYE_HEIGHT = 1.65;
export const WALL_HEIGHT = 4.0;
export const INTERACT_RANGE = 3.6;
export const PING_DURATION_MS = 6000;
export const AIRLOCK_HOLD_MS = 2000;

export const DIFFICULTY_IDS = ['easy', 'medium', 'hard'];

export const DIFFICULTIES = {
  easy: {
    id: 'easy',
    labelKey: 'difficulty.easy.label',
    subKey: 'difficulty.easy.sub',
    roomsOrder: ['intake', 'labs'],
    leverWindowMs: 12000
  },
  medium: {
    id: 'medium',
    labelKey: 'difficulty.medium.label',
    subKey: 'difficulty.medium.sub',
    roomsOrder: ['intake', 'labs', 'core', 'airlock'],
    leverWindowMs: 8000
  },
  hard: {
    id: 'hard',
    labelKey: 'difficulty.hard.label',
    subKey: 'difficulty.hard.sub',
    roomsOrder: ['intake', 'labs', 'core', 'airlock'],
    leverWindowMs: 6000
  }
};

export const AVATAR_PALETTE = [
  { color: '#38bdf8', symbol: '●' },
  { color: '#f59e0b', symbol: '▲' },
  { color: '#34d399', symbol: '◆' },
  { color: '#f472b6', symbol: '■' },
  { color: '#a78bfa', symbol: '★' },
  { color: '#fb7185', symbol: '✚' },
  { color: '#2dd4bf', symbol: '⬟' },
  { color: '#facc15', symbol: '⬢' },
  { color: '#60a5fa', symbol: '◈' },
  { color: '#fb923c', symbol: '◉' },
  { color: '#4ade80', symbol: '⬣' },
  { color: '#e879f9', symbol: '✧' },
  { color: '#22d3ee', symbol: '▼' },
  { color: '#fda4af', symbol: '◐' },
  { color: '#a3e635', symbol: '◩' },
  { color: '#c084fc', symbol: '⬡' },
  { color: '#fcd34d', symbol: '✦' },
  { color: '#93c5fd', symbol: '⊕' }
];

export const TOGGLE_SYMBOLS = [
  { id: 'circle', glyph: '●', labelKey: 'symbol.circle', color: '#38bdf8' },
  { id: 'triangle', glyph: '▲', labelKey: 'symbol.triangle', color: '#f59e0b' },
  { id: 'diamond', glyph: '◆', labelKey: 'symbol.diamond', color: '#34d399' },
  { id: 'square', glyph: '■', labelKey: 'symbol.square', color: '#f472b6' }
];

export const ROOMS = {
  intake: {
    id: 'intake',
    nameKey: 'room.intake.name',
    shortKey: 'room.intake.short',
    sealKey: 'room.intake.seal',
    accent: '#f59e0b',
    bounds: { minX: -8, maxX: 8, minZ: 0, maxZ: 12 },
    spawn: { x: 0, z: 9.6, yaw: 0 },
    obstacles: [
      { id: 'desk_center', minX: -1.6, maxX: 1.6, minZ: 5.4, maxZ: 6.6, height: 0.9 }
    ]
  },
  lab_a: {
    id: 'lab_a',
    nameKey: 'room.lab_a.name',
    shortKey: 'room.lab_a.short',
    sealKey: 'room.lab_a.seal',
    accent: '#22d3ee',
    bounds: { minX: -10, maxX: 0, minZ: -14, maxZ: 0 },
    spawn: { x: -5.0, z: -2.4, yaw: -0.65 },
    obstacles: [
      { id: 'lab_a_bench', minX: -7.8, maxX: -6.8, minZ: -9.0, maxZ: -5.0, height: 0.9 }
    ]
  },
  lab_b: {
    id: 'lab_b',
    nameKey: 'room.lab_b.name',
    shortKey: 'room.lab_b.short',
    sealKey: 'room.lab_b.seal',
    accent: '#f472b6',
    bounds: { minX: 0, maxX: 10, minZ: -14, maxZ: 0 },
    spawn: { x: 5.0, z: -2.4, yaw: 0.65 },
    obstacles: [
      { id: 'lab_b_bench', minX: 6.8, maxX: 7.8, minZ: -9.0, maxZ: -5.0, height: 0.9 }
    ]
  },
  core: {
    id: 'core',
    nameKey: 'room.core.name',
    shortKey: 'room.core.short',
    sealKey: 'room.core.seal',
    accent: '#10b981',
    bounds: { minX: -12, maxX: 12, minZ: -30, maxZ: -14 },
    spawn: { x: 0, z: -16.2, yaw: 0 },
    obstacles: [
      { id: 'core_pillar', minX: -1.6, maxX: 1.6, minZ: -23.6, maxZ: -20.4, height: 4.0 }
    ]
  },
  airlock: {
    id: 'airlock',
    nameKey: 'room.airlock.name',
    shortKey: 'room.airlock.short',
    sealKey: 'room.airlock.seal',
    accent: '#a78bfa',
    bounds: { minX: -8, maxX: 8, minZ: -42, maxZ: -30 },
    spawn: { x: 0, z: -32.2, yaw: 0 },
    obstacles: []
  }
};

export const DOORS = {
  door_intake: { id: 'door_intake', nameKey: 'door.intake.name', position: { x: 0, y: 0, z: 0 }, width: 4.0, height: 3.1 },
  door_bulkhead: { id: 'door_bulkhead', nameKey: 'door.bulkhead.name', position: { x: 0, y: 0, z: -7.0 }, width: 3.6, height: 3.1 },
  door_core: { id: 'door_core', nameKey: 'door.core.name', position: { x: 0, y: 0, z: -14.0 }, width: 4.4, height: 3.1 },
  door_airlock: { id: 'door_airlock', nameKey: 'door.airlock.name', position: { x: 0, y: 0, z: -30.0 }, width: 4.0, height: 3.1 }
};

export function getScenario(difficulty = 'medium') {
  const diff = DIFFICULTIES[difficulty] || DIFFICULTIES.medium;
  const isEasy = diff.id === 'easy';
  const isHard = diff.id === 'hard';

  const clues = {
    clue_intake_board: {
      id: 'clue_intake_board',
      roomId: 'intake',
      initialVisibility: 'all',
      titleKey: 'clue.intake_board.title',
      shortKey: 'clue.intake_board.short',
      bodyKey: isHard ? 'clue.intake_board.body.hard' : 'clue.intake_board.body',
      position: { x: -7.65, y: 1.75, z: 6.0 },
      facing: 'east',
      accent: '#f59e0b',
      signLines: isHard
        ? ['VISITOR SIGN-IN', '■ Violet  06:50 [X]', '◆ Lime    07:30', '▲ Amber   08:15', '● Cyan    09:40']
        : ['VISITOR SIGN-IN', '▲ Amber   08:15', '● Cyan    09:40', '◆ Lime    07:30', 'Origin: Sector 8B']
    },
    clue_intake_badges: {
      id: 'clue_intake_badges',
      roomId: 'intake',
      initialVisibility: 'all',
      titleKey: 'clue.intake_badges.title',
      shortKey: 'clue.intake_badges.short',
      bodyKey: isHard ? 'clue.intake_badges.body.hard' : 'clue.intake_badges.body',
      position: { x: 0.0, y: 1.18, z: 6.0 },
      facing: 'up',
      accent: '#34d399',
      signLines: isHard
        ? ['BADGE TRAY', '■ Violet = 77 [REVOKED]', '◆ Lime   = 42', '▲ Amber  = 19', '● Cyan   = 85']
        : ['BADGE TRAY', '◆ Lime  = 42', '▲ Amber = 19', '● Cyan  = 85', 'Seal #1: ▲']
    },
    clue_intake_clock: {
      id: 'clue_intake_clock',
      roomId: 'intake',
      initialVisibility: 'all',
      titleKey: 'clue.intake_clock.title',
      shortKey: 'clue.intake_clock.short',
      bodyKey: isHard ? 'clue.intake_clock.body.hard' : 'clue.intake_clock.body',
      position: { x: 7.65, y: 1.75, z: 6.0 },
      facing: 'west',
      accent: '#38bdf8',
      signLines: isHard
        ? ['RED ALERT CLOCK', 'SKIP [REVOKED]', 'LATEST → EARLIEST', '09:00 → 08:00 → 07:00']
        : ['SHIFT CLOCK', '06:00 → 07:00 → 08:00', 'Earliest → Latest', '3 × 2-digit Badge ID']
    },
    clue_lab_a_for_b: {
      id: 'clue_lab_a_for_b',
      roomId: 'lab_a',
      initialVisibility: 'lab_a',
      titleKey: 'clue.lab_a_for_b.title',
      shortKey: 'clue.lab_a_for_b.short',
      bodyKey: isHard ? 'clue.lab_a_for_b.body.hard' : 'clue.lab_a_for_b.body',
      position: { x: -9.65, y: 1.75, z: -7.0 },
      facing: 'east',
      accent: '#f472b6',
      signLines: isHard
        ? ['FOR LAB B (RAW)', '● ON  ▲ OFF', '◆ ON  ■ ON', 'INVERT ▲ and ■!', 'Seal #2: ◆']
        : ['FOR LAB B PANEL', '● Circle    ON', '▲ Triangle  OFF', '◆ Diamond   ON', '■ Square    ON']
    },
    clue_lab_b_for_a: {
      id: 'clue_lab_b_for_a',
      roomId: 'lab_b',
      initialVisibility: 'lab_b',
      titleKey: 'clue.lab_b_for_a.title',
      shortKey: 'clue.lab_b_for_a.short',
      bodyKey: isHard ? 'clue.lab_b_for_a.body.hard' : 'clue.lab_b_for_a.body',
      position: { x: 9.65, y: 1.75, z: -7.0 },
      facing: 'west',
      accent: '#22d3ee',
      signLines: isHard
        ? ['FOR LAB A (RAW)', '● OFF  ▲ ON', '◆ ON   ■ OFF', 'INVERT ▲ and ■!', 'Seal #2: ◆']
        : ['FOR LAB A PANEL', '● Circle    OFF', '▲ Triangle  ON', '◆ Diamond   ON', '■ Square    OFF']
    }
  };

  const puzzles = {
    puzzle_intake_keypad: {
      id: 'puzzle_intake_keypad',
      roomId: 'intake',
      type: 'keypad',
      titleKey: 'puzzle.intake_keypad.title',
      shortKey: 'puzzle.intake_keypad.short',
      promptKey: isHard ? 'puzzle.intake_keypad.prompt.hard' : 'puzzle.intake_keypad.prompt',
      errorKey: 'puzzle.intake_keypad.error',
      solvedKey: 'puzzle.intake_keypad.solved',
      hintKeys: ['puzzle.intake_keypad.hint1', 'puzzle.intake_keypad.hint2', 'puzzle.intake_keypad.hint3'],
      length: 6,
      solution: isHard ? '851942' : '421985',
      position: { x: 2.8, y: 1.45, z: 0.45 },
      accent: '#f59e0b'
    },
    puzzle_lab_a_panel: {
      id: 'puzzle_lab_a_panel',
      roomId: 'lab_a',
      type: 'toggle_matrix',
      titleKey: 'puzzle.lab_a_panel.title',
      shortKey: 'puzzle.lab_a_panel.short',
      promptKey: isHard ? 'puzzle.lab_a_panel.prompt.hard' : 'puzzle.lab_a_panel.prompt',
      errorKey: 'puzzle.lab_a_panel.error',
      solvedKey: 'puzzle.lab_a_panel.solved',
      hintKeys: ['puzzle.lab_a_panel.hint1', 'puzzle.lab_a_panel.hint2', 'puzzle.lab_a_panel.hint3'],
      solution: isHard ? [false, false, true, true] : [false, true, true, false],
      unlocksLever: 'lever_lab_a',
      position: { x: -5.0, y: 1.45, z: -13.45 },
      accent: '#22d3ee'
    },
    puzzle_lab_b_panel: {
      id: 'puzzle_lab_b_panel',
      roomId: 'lab_b',
      type: 'toggle_matrix',
      titleKey: 'puzzle.lab_b_panel.title',
      shortKey: 'puzzle.lab_b_panel.short',
      promptKey: isHard ? 'puzzle.lab_b_panel.prompt.hard' : 'puzzle.lab_b_panel.prompt',
      errorKey: 'puzzle.lab_b_panel.error',
      solvedKey: 'puzzle.lab_b_panel.solved',
      hintKeys: ['puzzle.lab_b_panel.hint1', 'puzzle.lab_b_panel.hint2', 'puzzle.lab_b_panel.hint3'],
      solution: isHard ? [true, true, true, false] : [true, false, true, true],
      unlocksLever: 'lever_lab_b',
      position: { x: 5.0, y: 1.45, z: -13.45 },
      accent: '#f472b6'
    }
  };

  if (!isEasy) {
    // Intake Audit Quiz (Medium & Hard)
    puzzles.puzzle_intake_quiz = {
      id: 'puzzle_intake_quiz',
      roomId: 'intake',
      type: 'logic_quiz',
      titleKey: 'puzzle.intake_quiz.title',
      shortKey: 'puzzle.intake_quiz.short',
      promptKey: 'puzzle.intake_quiz.prompt',
      errorKey: 'puzzle.intake_quiz.error',
      solvedKey: 'puzzle.intake_quiz.solved',
      hintKeys: ['puzzle.intake_quiz.hint1', 'puzzle.intake_quiz.hint2', 'puzzle.intake_quiz.hint3'],
      position: { x: -3.2, y: 1.45, z: 0.45 },
      accent: '#38bdf8',
      questions: isHard
        ? [
            {
              prompt: 'Which badge was REVOKED and must be excluded?',
              options: ['◆ Lime (42)', '▲ Amber (19)', '● Cyan (85)', '■ Violet (77)'],
              answerIndex: 3
            },
            {
              prompt: 'Minutes between earliest & latest ACTIVE arrival (07:30 → 09:40)?',
              options: ['90 min', '110 min', '130 min', '150 min'],
              answerIndex: 2
            },
            {
              prompt: 'Sum of the 3 active 2-digit badge IDs (42 + 19 + 85)?',
              options: ['136', '146', '152', '164'],
              answerIndex: 1
            }
          ]
        : [
            {
              prompt: 'Which visitor arrived EARLIEST before lockdown?',
              options: ['▲ Amber (08:15)', '◆ Lime (07:30)', '● Cyan (09:40)'],
              answerIndex: 1
            },
            {
              prompt: 'Which sub-sector logged the lockdown origin?',
              options: ['Sector 8A', 'Sector 8B', 'Sector 8D'],
              answerIndex: 1
            }
          ]
    };

    // Room 3: Core clues
    clues.clue_core_telemetry = {
      id: 'clue_core_telemetry',
      roomId: 'core',
      initialVisibility: 'all',
      titleKey: 'clue.core_telemetry.title',
      shortKey: 'clue.core_telemetry.short',
      bodyKey: isHard ? 'clue.core_telemetry.body.hard' : 'clue.core_telemetry.body',
      position: { x: -11.65, y: 1.75, z: -22.0 },
      facing: 'east',
      accent: '#10b981',
      signLines: isHard
        ? ['TELEMETRY LOG', '03:08 Coolant Drift', '03:12 Power Spike', '03:14 Seal • 03:19 Core', '03:25 Beacon • Seal #3 ●']
        : ['TELEMETRY LOG', '03:12 Power Spike', '03:14 Bulkhead Seal', '03:19 Backup Core', '03:25 Beacon • Seal #3 ●']
    };
    clues.clue_core_oscilloscope = {
      id: 'clue_core_oscilloscope',
      roomId: 'core',
      initialVisibility: 'all',
      titleKey: 'clue.core_oscilloscope.title',
      shortKey: 'clue.core_oscilloscope.short',
      bodyKey: isHard ? 'clue.core_oscilloscope.body.hard' : 'clue.core_oscilloscope.body',
      position: { x: 11.65, y: 1.75, z: -22.0 },
      facing: 'west',
      accent: '#38bdf8',
      signLines: isHard
        ? ['SCOPE SPEC (HARD)', 'Freq: 4 Hz', 'Amp:  3 V', 'Phase: 270°']
        : ['SCOPE SPEC', 'Freq: 3 Hz', 'Amp:  2 V', 'Phase: 90°']
    };
    clues.clue_core_diagnostics = {
      id: 'clue_core_diagnostics',
      roomId: 'core',
      initialVisibility: 'all',
      titleKey: 'clue.core_diagnostics.title',
      shortKey: 'clue.core_diagnostics.short',
      bodyKey: isHard ? 'clue.core_diagnostics.body.hard' : 'clue.core_diagnostics.body',
      position: { x: 0, y: 1.9, z: -29.65 },
      facing: 'south',
      accent: '#facc15',
      signLines: isHard
        ? ['DIAGNOSTICS BOARD', 'Bus B: 41°C (+18/min)', 'Packet: EVEN & 1st>last', 'Pulse: 3,6,5,10,9,?']
        : ['DIAGNOSTICS BOARD', 'A:92°C  B:41°C  C:78°C', 'Packet: EVEN digit sum', 'Pulse: 2,4,8,16,?']
    };

    // Room 3: 4 independent parallel stations + Central Core Console
    puzzles.puzzle_core_power = {
      id: 'puzzle_core_power',
      roomId: 'core',
      type: 'path_grid',
      titleKey: 'puzzle.core_power.title',
      shortKey: 'puzzle.core_power.short',
      promptKey: isHard ? 'puzzle.core_power.prompt.hard' : 'puzzle.core_power.prompt',
      errorKey: 'puzzle.core_power.error',
      solvedKey: 'puzzle.core_power.solved',
      hintKeys: ['puzzle.core_power.hint1', 'puzzle.core_power.hint2', 'puzzle.core_power.hint3'],
      size: isHard ? 4 : 3,
      start: [0, 0],
      end: isHard ? [3, 3] : [2, 2],
      blocked: isHard ? [[0, 2], [1, 1], [2, 2], [3, 0]] : [[1, 1], [0, 2]],
      relay: isHard ? [2, 1] : null,
      position: { x: -7.5, y: 1.45, z: -18.0 },
      accent: '#f59e0b'
    };

    const timelineSolution = isHard
      ? ['ev_drift', 'ev_spike', 'ev_seal', 'ev_backup', 'ev_beacon']
      : ['ev_spike', 'ev_seal', 'ev_backup', 'ev_beacon'];
    const timelineInitial = isHard
      ? ['ev_backup', 'ev_drift', 'ev_beacon', 'ev_spike', 'ev_seal']
      : ['ev_backup', 'ev_spike', 'ev_beacon', 'ev_seal'];

    puzzles.puzzle_core_timeline = {
      id: 'puzzle_core_timeline',
      roomId: 'core',
      type: 'sequence_order',
      titleKey: 'puzzle.core_timeline.title',
      shortKey: 'puzzle.core_timeline.short',
      promptKey: 'puzzle.core_timeline.prompt',
      errorKey: 'puzzle.core_timeline.error',
      solvedKey: 'puzzle.core_timeline.solved',
      hintKeys: ['puzzle.core_timeline.hint1', 'puzzle.core_timeline.hint2', 'puzzle.core_timeline.hint3'],
      events: timelineSolution.map((id) => ({ id, labelKey: `ev.${id.slice(3)}` })),
      initialOrder: timelineInitial,
      solution: timelineSolution,
      position: { x: -7.5, y: 1.45, z: -26.5 },
      accent: '#10b981'
    };

    puzzles.puzzle_core_waveform = {
      id: 'puzzle_core_waveform',
      roomId: 'core',
      type: 'waveform_match',
      titleKey: 'puzzle.core_waveform.title',
      shortKey: 'puzzle.core_waveform.short',
      promptKey: 'puzzle.core_waveform.prompt',
      errorKey: 'puzzle.core_waveform.error',
      solvedKey: 'puzzle.core_waveform.solved',
      hintKeys: ['puzzle.core_waveform.hint1', 'puzzle.core_waveform.hint2', 'puzzle.core_waveform.hint3'],
      target: isHard ? { freq: 4, amp: 3, phase: 270 } : { freq: 3, amp: 2, phase: 90 },
      showTargetOverlay: !isHard,
      position: { x: 7.5, y: 1.45, z: -18.0 },
      accent: '#38bdf8'
    };

    puzzles.puzzle_core_quiz = {
      id: 'puzzle_core_quiz',
      roomId: 'core',
      type: 'logic_quiz',
      titleKey: 'puzzle.core_quiz.title',
      shortKey: 'puzzle.core_quiz.short',
      promptKey: 'puzzle.core_quiz.prompt',
      errorKey: 'puzzle.core_quiz.error',
      solvedKey: 'puzzle.core_quiz.solved',
      hintKeys: ['puzzle.core_quiz.hint1', 'puzzle.core_quiz.hint2', 'puzzle.core_quiz.hint3'],
      position: { x: 7.5, y: 1.45, z: -26.5 },
      accent: '#facc15',
      questions: isHard
        ? [
            {
              prompt: 'Bus B starts at 41°C and rises +18°C/min. Temp after 2 min?',
              options: ['59°C', '68°C', '77°C', '84°C'],
              answerIndex: 2
            },
            {
              prompt: 'Valid packet has EVEN sum AND first digit > last digit:',
              options: ['2-5-1 (sum 8)', '4-2-4 (sum 10)', '1-4-2 (sum 7)'],
              answerIndex: 0
            },
            {
              prompt: 'Next pulse value in 3 → 6 → 5 → 10 → 9 → ?',
              options: ['12', '18', '15', '17'],
              answerIndex: 1
            }
          ]
        : [
            {
              prompt: 'Which thermal bus is safest (coolest) to route power?',
              options: ['Bus A (92°C)', 'Bus B (41°C)', 'Bus C (78°C)'],
              answerIndex: 1
            },
            {
              prompt: 'Valid packets must have an EVEN digit sum. Pick the valid packet:',
              options: ['3-4-2 (9)', '2-5-1 (8)', '1-4-2 (7)'],
              answerIndex: 1
            },
            {
              prompt: 'Next pulse value in 2 → 4 → 8 → 16 → ?',
              options: ['24', '28', '32', '64'],
              answerIndex: 2
            }
          ]
    };

    puzzles.puzzle_core_console = {
      id: 'puzzle_core_console',
      roomId: 'core',
      type: 'core_console',
      titleKey: 'puzzle.core_console.title',
      shortKey: 'puzzle.core_console.short',
      promptKey: 'puzzle.core_console.prompt',
      errorKey: 'puzzle.core_console.error',
      solvedKey: 'puzzle.core_console.solved',
      hintKeys: ['puzzle.core_console.hint1', 'puzzle.core_console.hint2', 'puzzle.core_console.hint3'],
      requires: ['puzzle_core_power', 'puzzle_core_timeline', 'puzzle_core_waveform', 'puzzle_core_quiz'],
      position: { x: 0, y: 1.45, z: -20.15 },
      accent: '#10b981'
    };

    // Room 4: Escape Airlock
    clues.clue_airlock_manifest = {
      id: 'clue_airlock_manifest',
      roomId: 'airlock',
      initialVisibility: 'all',
      titleKey: 'clue.airlock_manifest.title',
      shortKey: 'clue.airlock_manifest.short',
      bodyKey: isHard ? 'clue.airlock_manifest.body.hard' : 'clue.airlock_manifest.body',
      position: { x: -7.65, y: 1.75, z: -36.0 },
      facing: 'east',
      accent: '#a78bfa',
      signLines: isHard
        ? ['SEAL REGISTRY (REV!)', '4. Airlock ■', '3. Core    ●', '2. Labs    ◆', '1. Intake  ▲']
        : ['SEAL REGISTRY', '1. Intake  ▲', '2. Labs    ◆', '3. Core    ●', '4. Airlock ■']
    };

    puzzles.puzzle_airlock_recall = {
      id: 'puzzle_airlock_recall',
      roomId: 'airlock',
      type: 'symbol_recall',
      titleKey: 'puzzle.airlock_recall.title',
      shortKey: 'puzzle.airlock_recall.short',
      promptKey: isHard ? 'puzzle.airlock_recall.prompt.hard' : 'puzzle.airlock_recall.prompt',
      errorKey: 'puzzle.airlock_recall.error',
      solvedKey: 'puzzle.airlock_recall.solved',
      hintKeys: ['puzzle.airlock_recall.hint1', 'puzzle.airlock_recall.hint2', 'puzzle.airlock_recall.hint3'],
      slotLabels: isHard ? ['Airlock', 'Core', 'Labs', 'Intake'] : ['Intake', 'Labs', 'Core', 'Airlock'],
      solution: isHard
        ? ['square', 'circle', 'diamond', 'triangle']
        : ['triangle', 'diamond', 'circle', 'square'],
      position: { x: 0, y: 1.45, z: -40.7 },
      accent: '#a78bfa'
    };
  }

  const levers = {
    lever_lab_a: {
      id: 'lever_lab_a',
      roomId: 'lab_a',
      requiresPuzzle: 'puzzle_lab_a_panel',
      titleKey: 'lever.lab_a.title',
      shortKey: 'lever.lab_a.short',
      lockedKey: 'lever.lab_a.locked',
      armWindowMs: diff.leverWindowMs,
      position: { x: -1.15, y: 1.25, z: -7.0 },
      accent: '#22d3ee'
    },
    lever_lab_b: {
      id: 'lever_lab_b',
      roomId: 'lab_b',
      requiresPuzzle: 'puzzle_lab_b_panel',
      titleKey: 'lever.lab_b.title',
      shortKey: 'lever.lab_b.short',
      lockedKey: 'lever.lab_b.locked',
      armWindowMs: diff.leverWindowMs,
      position: { x: 1.15, y: 1.25, z: -7.0 },
      accent: '#f472b6'
    }
  };

  return {
    id: SCENARIO_ID,
    difficulty: diff.id,
    roomsOrder: [...diff.roomsOrder],
    leverWindowMs: diff.leverWindowMs,
    clues,
    puzzles,
    levers
  };
}

export function getRoomObjectiveKey(roomId, difficulty = 'medium') {
  if (roomId === 'intake') return `room.intake.objective.${difficulty}`;
  if ((roomId === 'lab_a' || roomId === 'lab_b') && difficulty === 'hard') return `room.${roomId}.objective.hard`;
  if (roomId === 'airlock') return difficulty === 'hard' ? 'room.airlock.objective.hard' : 'room.airlock.objective.medium';
  return `room.${roomId}.objective`;
}

export function createInitialPuzzleDraft(puzzle) {
  switch (puzzle.type) {
    case 'keypad':
      return '';
    case 'toggle_matrix':
      return [false, false, false, false];
    case 'path_grid': {
      const arr = Array(puzzle.size * puzzle.size).fill(false);
      arr[puzzle.start[0] * puzzle.size + puzzle.start[1]] = true;
      arr[puzzle.end[0] * puzzle.size + puzzle.end[1]] = true;
      return arr;
    }
    case 'sequence_order':
      return [...puzzle.initialOrder];
    case 'waveform_match':
      return { freq: 1, amp: 1, phase: 0 };
    case 'logic_quiz':
      return Array(puzzle.questions.length).fill(-1);
    case 'symbol_recall':
      return [null, null, null, null];
    case 'core_console':
      return { confirm: true };
    default:
      return null;
  }
}

export function validatePathGrid(puzzle, grid) {
  const { size, start, end, blocked = [], relay = null } = puzzle;
  if (!Array.isArray(grid) || grid.length !== size * size) return false;
  const blockedSet = new Set(blocked.map(([r, c]) => r * size + c));
  const startIdx = start[0] * size + start[1];
  const endIdx = end[0] * size + end[1];
  const relayIdx = relay ? relay[0] * size + relay[1] : -1;

  if (!grid[startIdx] || !grid[endIdx]) return false;
  if (blockedSet.has(startIdx) || blockedSet.has(endIdx)) return false;
  for (const idx of blockedSet) {
    if (grid[idx]) return false;
  }
  if (relayIdx >= 0 && !grid[relayIdx]) return false;

  // BFS from start through active non-blocked cells
  const visited = new Set([startIdx]);
  const queue = [startIdx];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (queue.length > 0) {
    const cur = queue.shift();
    const r = Math.floor(cur / size);
    const c = cur % size;
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
      const next = nr * size + nc;
      if (visited.has(next) || blockedSet.has(next) || !grid[next]) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  if (!visited.has(endIdx)) return false;
  if (relayIdx >= 0 && !visited.has(relayIdx)) return false;
  return true;
}

export function clampToRoom(roomId, x, z, radius = PLAYER_RADIUS) {
  const room = ROOMS[roomId];
  if (!room) return { x: 0, z: 9.6 };
  const b = room.bounds;
  let cx = Math.max(b.minX + radius, Math.min(b.maxX - radius, Number.isFinite(x) ? x : room.spawn.x));
  let cz = Math.max(b.minZ + radius, Math.min(b.maxZ - radius, Number.isFinite(z) ? z : room.spawn.z));

  for (const ob of room.obstacles) {
    const minX = ob.minX - radius;
    const maxX = ob.maxX + radius;
    const minZ = ob.minZ - radius;
    const maxZ = ob.maxZ + radius;
    if (cx > minX && cx < maxX && cz > minZ && cz < maxZ) {
      const dLeft = Math.abs(cx - minX);
      const dRight = Math.abs(maxX - cx);
      const dTop = Math.abs(cz - minZ);
      const dBottom = Math.abs(maxZ - cz);
      const m = Math.min(dLeft, dRight, dTop, dBottom);
      if (m === dLeft) cx = minX;
      else if (m === dRight) cx = maxX;
      else if (m === dTop) cz = minZ;
      else cz = maxZ;
    }
  }
  return { x: Number(cx.toFixed(3)), z: Number(cz.toFixed(3)) };
}

export function getRoomInteractables(roomId, difficulty = 'medium') {
  const sc = getScenario(difficulty);
  const items = [];
  for (const c of Object.values(sc.clues)) {
    if (c.roomId === roomId) items.push({ kind: 'clue', id: c.id, shortKey: c.shortKey, titleKey: c.titleKey, position: c.position, accent: c.accent });
  }
  for (const p of Object.values(sc.puzzles)) {
    if (p.roomId === roomId) items.push({ kind: 'puzzle', id: p.id, shortKey: p.shortKey, titleKey: p.titleKey, position: p.position, accent: p.accent });
  }
  for (const l of Object.values(sc.levers)) {
    if (l.roomId === roomId) items.push({ kind: 'lever', id: l.id, shortKey: l.shortKey, titleKey: l.titleKey, position: l.position, accent: l.accent });
  }
  return items;
}
