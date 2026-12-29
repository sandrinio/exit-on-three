import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createServer } from '../server.js';
import { getScenario } from '../scenarios/sector8.js';

function openClient(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const queue = [];
    const waiters = [];

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (waiters.length > 0) {
        const idx = waiters.findIndex((w) => w.pred(msg));
        if (idx !== -1) {
          const [w] = waiters.splice(idx, 1);
          clearTimeout(w.timer);
          w.resolve(msg);
          return;
        }
      }
      queue.push(msg);
    });

    ws.on('open', () => {
      resolve({
        ws,
        send(obj) {
          ws.send(JSON.stringify(obj));
        },
        waitFor(pred, timeoutMs = 3000) {
          const idx = queue.findIndex(pred);
          if (idx !== -1) return Promise.resolve(queue.splice(idx, 1)[0]);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              const wi = waiters.findIndex((w) => w.timer === timer);
              if (wi !== -1) waiters.splice(wi, 1);
              rej(new Error('Timed out waiting for WS message'));
            }, timeoutMs);
            waiters.push({ pred, resolve: res, reject: rej, timer });
          });
        },
        close() {
          return new Promise((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res();
            ws.once('close', () => res());
            ws.close();
          });
        }
      });
    });

    ws.on('error', reject);
  });
}

async function startTestServer(opts = {}) {
  const srv = createServer({ disconnectGraceMs: 120, heartbeatMs: 60000, airlockHoldMs: 150, ...opts });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  return { srv, port: srv.server.address().port };
}

function quizAnswers(puzzle) {
  return puzzle.questions.map((q) => q.answerIndex);
}

test('Easy difficulty + Lobby set_seed sync + Play Again rotates seed and invalidates old PIN', async () => {
  const { srv, port } = await startTestServer();
  const alice = await openClient(port);
  const bob = await openClient(port);
  try {
    alice.send({ type: 'create_room', nickname: 'Alice', difficulty: 'easy' });
    const wa = await alice.waitFor((m) => m.type === 'welcome');
    assert.equal(wa.state.difficulty, 'easy');
    assert.ok(wa.state.seed);

    bob.send({ type: 'join_room', roomCode: wa.roomCode, nickname: 'Bob' });
    await bob.waitFor((m) => m.type === 'welcome');

    alice.send({ type: 'set_seed', seed: 'RACE99' });
    const seeded = await bob.waitFor((m) => m.type === 'state' && m.state.seed === 'RACE99');
    assert.equal(seeded.state.seed, 'RACE99');

    const sc1 = getScenario('easy', 'RACE99');
    const pin1 = sc1.puzzles.puzzle_intake_keypad.solution;

    alice.send({ type: 'set_ready', ready: true });
    bob.send({ type: 'set_ready', ready: true });
    await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'playing');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: pin1 });
    await alice.waitFor((m) => m.type === 'puzzle_result' && m.puzzleId === 'puzzle_intake_keypad' && m.ok === true);
    const splitEv = await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'split_labs');
    assert.equal(splitEv.event.solvedCount, 1);
    assert.equal(splitEv.event.totalCount, 1);
    assert.equal(splitEv.event.by, 'Alice');
    assert.equal(splitEv.event.puzzleShortKey, 'puzzle.intake_keypad.short');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_a_panel', answer: sc1.puzzles.puzzle_lab_a_panel.solution });
    const labSolved = await bob.waitFor((m) => m.type === 'state' && m.event?.kind === 'puzzle_solved' && m.event?.puzzleId === 'puzzle_lab_a_panel');
    assert.equal(labSolved.event.solvedCount, 1);
    assert.equal(labSolved.event.totalCount, 2);
    assert.equal(labSolved.event.by, 'Alice');
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_b_panel', answer: sc1.puzzles.puzzle_lab_b_panel.solution });
    await alice.waitFor((m) => m.type === 'state' && m.state.levers.lever_lab_a.unlocked && m.state.levers.lever_lab_b.unlocked);

    alice.send({ type: 'lever_arm', leverId: 'lever_lab_a' });
    bob.send({ type: 'lever_arm', leverId: 'lever_lab_b' });
    const escaped = await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'escaped');
    assert.equal(escaped.state.seed, 'RACE99');
    assert.equal(escaped.event.difficulty, 'easy');

    // UX-07: Single player voting play_again does NOT yank teammates out of Debrief
    alice.send({ type: 'play_again' });
    const voted = await bob.waitFor((m) => m.type === 'state' && m.event?.kind === 'replay_vote');
    assert.equal(voted.state.phase, 'escaped');
    assert.equal(voted.state.players.find((p) => p.nickname === 'Alice')?.replayVote, 'play_again');

    // Second player votes play_again -> rotates to a brand-new seed together
    bob.send({ type: 'play_again' });
    const round2 = await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'playing' && m.state.seed !== 'RACE99');
    const sc2 = getScenario('easy', round2.state.seed);
    const pin2 = sc2.puzzles.puzzle_intake_keypad.solution;
    if (pin2 !== pin1) {
      alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: pin1 });
      const oldRejected = await alice.waitFor((m) => m.type === 'puzzle_result' && m.puzzleId === 'puzzle_intake_keypad');
      assert.equal(oldRejected.ok, false);
    }
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: pin2 });
    const newAccepted = await alice.waitFor((m) => m.type === 'puzzle_result' && m.puzzleId === 'puzzle_intake_keypad');
    assert.equal(newAccepted.ok, true);
  } finally {
    await alice.close();
    await bob.close();
    await srv.close();
  }
});

test('Medium 4-room run + per-player hint isolation/deduplication + airlock cancel & launch', async () => {
  const { srv, port } = await startTestServer();
  const alice = await openClient(port);
  const bob = await openClient(port);
  try {
    alice.send({ type: 'create_room', nickname: 'Alice' });
    const wa = await alice.waitFor((m) => m.type === 'welcome');
    const sc = getScenario('medium', wa.state.seed);

    bob.send({ type: 'join_room', roomCode: wa.roomCode, nickname: 'Bob' });
    await bob.waitFor((m) => m.type === 'welcome');

    alice.send({ type: 'set_ready', ready: true });
    bob.send({ type: 'set_ready', ready: true });
    await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'playing');

    alice.send({ type: 'request_hint', puzzleId: 'puzzle_intake_keypad' });
    const ha = await alice.waitFor((m) => m.type === 'state' && m.state.myHints.puzzle_intake_keypad === 1);
    assert.equal(ha.state.stats.hintsUsed, 1);

    bob.send({ type: 'request_hint', puzzleId: 'puzzle_intake_keypad' });
    const hb = await bob.waitFor((m) => m.type === 'state' && m.state.myHints.puzzle_intake_keypad === 1);
    assert.equal(hb.state.stats.hintsUsed, 1);

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: sc.puzzles.puzzle_intake_keypad.solution });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_quiz', answer: quizAnswers(sc.puzzles.puzzle_intake_quiz) });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'split_labs');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_a_panel', answer: sc.puzzles.puzzle_lab_a_panel.solution });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_b_panel', answer: sc.puzzles.puzzle_lab_b_panel.solution });
    await alice.waitFor((m) => m.type === 'state' && m.state.levers.lever_lab_a.unlocked && m.state.levers.lever_lab_b.unlocked);

    alice.send({ type: 'lever_arm', leverId: 'lever_lab_a' });
    bob.send({ type: 'lever_arm', leverId: 'lever_lab_b' });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'enter_core');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_power', answer: sc.puzzles.puzzle_core_power.witnessPath });
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_timeline', answer: sc.puzzles.puzzle_core_timeline.solution });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_waveform', answer: sc.puzzles.puzzle_core_waveform.target });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_quiz', answer: quizAnswers(sc.puzzles.puzzle_core_quiz) });
    await alice.waitFor(
      (m) =>
        m.type === 'state' &&
        m.state.puzzles.puzzle_core_power.solved &&
        m.state.puzzles.puzzle_core_timeline.solved &&
        m.state.puzzles.puzzle_core_waveform.solved &&
        m.state.puzzles.puzzle_core_quiz.solved
    );

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_console', answer: {} });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'enter_airlock');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_airlock_recall', answer: sc.puzzles.puzzle_airlock_recall.solution });
    await alice.waitFor((m) => m.type === 'state' && m.state.airlock.unlocked);

    alice.send({ type: 'airlock_ready', ready: true });
    bob.send({ type: 'airlock_ready', ready: true });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'airlock_countdown');

    bob.send({ type: 'airlock_ready', ready: false });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'airlock_cancelled');

    bob.send({ type: 'airlock_ready', ready: true });
    const escaped = await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'escaped');
    assert.equal(escaped.state.doors.door_airlock, true);
    assert.equal(escaped.state.stats.hintsUsed, 1);
  } finally {
    await alice.close();
    await bob.close();
    await srv.close();
  }
});

test('Hard difficulty 4-room run passes with arbitrary random seed', async () => {
  const { srv, port } = await startTestServer();
  const alice = await openClient(port);
  const bob = await openClient(port);
  try {
    alice.send({ type: 'create_room', nickname: 'Alice', difficulty: 'hard' });
    const wa = await alice.waitFor((m) => m.type === 'welcome');
    const sc = getScenario('hard', wa.state.seed);
    bob.send({ type: 'join_room', roomCode: wa.roomCode, nickname: 'Bob' });
    await bob.waitFor((m) => m.type === 'welcome');

    alice.send({ type: 'set_ready', ready: true });
    bob.send({ type: 'set_ready', ready: true });
    await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'playing');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: sc.puzzles.puzzle_intake_keypad.solution });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_quiz', answer: quizAnswers(sc.puzzles.puzzle_intake_quiz) });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'split_labs');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_a_panel', answer: sc.puzzles.puzzle_lab_a_panel.solution });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_b_panel', answer: sc.puzzles.puzzle_lab_b_panel.solution });
    await alice.waitFor((m) => m.type === 'state' && m.state.levers.lever_lab_a.unlocked && m.state.levers.lever_lab_b.unlocked);

    alice.send({ type: 'lever_arm', leverId: 'lever_lab_a' });
    bob.send({ type: 'lever_arm', leverId: 'lever_lab_b' });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'enter_core');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_power', answer: sc.puzzles.puzzle_core_power.witnessPath });
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_timeline', answer: sc.puzzles.puzzle_core_timeline.solution });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_waveform', answer: sc.puzzles.puzzle_core_waveform.target });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_quiz', answer: quizAnswers(sc.puzzles.puzzle_core_quiz) });
    await alice.waitFor(
      (m) =>
        m.type === 'state' &&
        m.state.puzzles.puzzle_core_power.solved &&
        m.state.puzzles.puzzle_core_timeline.solved &&
        m.state.puzzles.puzzle_core_waveform.solved &&
        m.state.puzzles.puzzle_core_quiz.solved
    );

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_core_console', answer: {} });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'enter_airlock');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_airlock_recall', answer: sc.puzzles.puzzle_airlock_recall.solution });
    await alice.waitFor((m) => m.type === 'state' && m.state.airlock.unlocked);

    alice.send({ type: 'airlock_ready', ready: true });
    bob.send({ type: 'airlock_ready', ready: true });
    const escaped = await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'escaped');
    assert.equal(escaped.state.difficulty, 'hard');
  } finally {
    await alice.close();
    await bob.close();
    await srv.close();
  }
});

test('split scaling N = 18, 19th rejection, reconnect, and Solo Practice guards', async () => {
  const { srv, port } = await startTestServer();
  const clients = [];
  let recon = null;
  let solo = null;
  try {
    for (let i = 0; i < 18; i++) clients.push(await openClient(port));
    clients[0].send({ type: 'create_room', nickname: 'P1', difficulty: 'easy' });
    const w0 = await clients[0].waitFor((m) => m.type === 'welcome');
    const sc = getScenario('easy', w0.state.seed);
    for (let i = 1; i < 18; i++) {
      clients[i].send({ type: 'join_room', roomCode: w0.roomCode, nickname: `P${i + 1}` });
      await clients[i].waitFor((m) => m.type === 'welcome');
    }

    const extra = await openClient(port);
    extra.send({ type: 'join_room', roomCode: w0.roomCode, nickname: 'P19' });
    assert.ok(await extra.waitFor((m) => m.type === 'error' && m.key === 'error.room_full'));
    await extra.close();

    for (const c of clients) c.send({ type: 'set_ready', ready: true });
    await clients[0].waitFor((m) => m.type === 'state' && m.state.phase === 'playing');

    clients[0].send({ type: 'solo_switch_lab' });
    assert.ok(await clients[0].waitFor((m) => m.type === 'error' && m.key === 'error.solo_only'));

    clients[0].send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: sc.puzzles.puzzle_intake_keypad.solution });
    const split = await clients[0].waitFor((m) => m.type === 'state' && m.event?.kind === 'split_labs');
    assert.equal(split.state.players.filter((p) => p.wing === 'lab_a').length, 9);
    assert.equal(split.state.players.filter((p) => p.wing === 'lab_b').length, 9);

    await clients[0].close();
    await new Promise((r) => setTimeout(r, 180));
    recon = await openClient(port);
    recon.send({ type: 'join_room', roomCode: w0.roomCode, nickname: 'P1', token: w0.token });
    const wr = await recon.waitFor((m) => m.type === 'welcome');
    assert.equal(wr.reconnected, true);
    assert.equal(wr.state.players.length, 18);

    // Solo check
    solo = await openClient(port);
    solo.send({ type: 'create_room', nickname: 'Host', soloMode: true });
    await solo.waitFor((m) => m.type === 'welcome');
    solo.send({ type: 'set_ready', ready: true });
    await solo.waitFor((m) => m.type === 'state' && m.state.phase === 'playing');
    solo.send({ type: 'solo_jump_room', roomId: 'airlock' });
    const air = await solo.waitFor((m) => m.type === 'state' && m.event?.kind === 'solo_jump');
    assert.equal(air.state.players[0].wing, 'airlock');
  } finally {
    await Promise.all(clients.map((c) => c.close()));
    if (recon) await recon.close();
    if (solo) await solo.close();
    await srv.close();
  }
});

test('UX-08 leave_room destroys empty lobby', async () => {
  const { srv, port } = await startTestServer();
  const alice = await openClient(port);
  const charlie = await openClient(port);
  try {
    alice.send({ type: 'create_room', nickname: 'Alice', difficulty: 'easy' });
    const wa = await alice.waitFor((m) => m.type === 'welcome');
    alice.send({ type: 'leave_room' });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(srv.rooms.has(wa.roomCode), false);

    charlie.send({ type: 'join_room', roomCode: wa.roomCode, nickname: 'Charlie' });
    const err = await charlie.waitFor((m) => m.type === 'error');
    assert.equal(err.key, 'error.room_not_found');
  } finally {
    await alice.close();
    await charlie.close();
    await srv.close();
  }
});

test('UX-07 back_to_lobby vote wins over play_again & disconnect resolves remaining vote', async () => {
  const { srv, port } = await startTestServer();
  const alice = await openClient(port);
  const bob = await openClient(port);
  try {
    alice.send({ type: 'create_room', nickname: 'Alice', difficulty: 'easy' });
    const w2 = await alice.waitFor((m) => m.type === 'welcome');
    const sc = getScenario('easy', w2.state.seed);
    bob.send({ type: 'join_room', roomCode: w2.roomCode, nickname: 'Bob' });
    await bob.waitFor((m) => m.type === 'welcome');

    alice.send({ type: 'set_ready', ready: true });
    bob.send({ type: 'set_ready', ready: true });
    await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'playing');

    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: sc.puzzles.puzzle_intake_keypad.solution });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'split_labs');
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_a_panel', answer: sc.puzzles.puzzle_lab_a_panel.solution });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_b_panel', answer: sc.puzzles.puzzle_lab_b_panel.solution });
    await alice.waitFor((m) => m.type === 'state' && m.state.levers.lever_lab_a.unlocked && m.state.levers.lever_lab_b.unlocked);
    alice.send({ type: 'lever_arm', leverId: 'lever_lab_a' });
    bob.send({ type: 'lever_arm', leverId: 'lever_lab_b' });
    await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'escaped');

    alice.send({ type: 'play_again' });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'replay_vote' && m.state.seed === w2.state.seed);
    await bob.waitFor((m) => m.type === 'state' && m.event?.kind === 'replay_vote' && m.state.seed === w2.state.seed);
    bob.send({ type: 'back_to_lobby' });
    const backLobby = await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'lobby' && m.state.seed !== w2.state.seed);
    assert.notEqual(backLobby.state.seed, w2.state.seed);

    // Disconnect resolves remaining replay vote automatically
    alice.send({ type: 'set_ready', ready: true });
    bob.send({ type: 'set_ready', ready: true });
    const p2 = await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'playing' && m.state.seed === backLobby.state.seed);
    const sc2 = getScenario('easy', p2.state.seed);
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_intake_keypad', answer: sc2.puzzles.puzzle_intake_keypad.solution });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'split_labs' && m.state.seed === p2.state.seed);
    alice.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_a_panel', answer: sc2.puzzles.puzzle_lab_a_panel.solution });
    bob.send({ type: 'puzzle_submit', puzzleId: 'puzzle_lab_b_panel', answer: sc2.puzzles.puzzle_lab_b_panel.solution });
    await alice.waitFor((m) => m.type === 'state' && m.state.seed === p2.state.seed && m.state.levers.lever_lab_a.unlocked && m.state.levers.lever_lab_b.unlocked);
    alice.send({ type: 'lever_arm', leverId: 'lever_lab_a' });
    bob.send({ type: 'lever_arm', leverId: 'lever_lab_b' });
    await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'escaped' && m.state.seed === p2.state.seed);

    alice.send({ type: 'play_again' });
    await alice.waitFor((m) => m.type === 'state' && m.event?.kind === 'replay_vote' && m.state.seed === p2.state.seed);
    await bob.close();
    const autoRound = await alice.waitFor((m) => m.type === 'state' && m.state.phase === 'playing' && m.state.seed !== p2.state.seed);
    assert.notEqual(autoRound.state.seed, p2.state.seed);
  } finally {
    await alice.close();
    await bob.close();
    await srv.close();
  }
});
