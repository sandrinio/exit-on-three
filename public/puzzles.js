import { TOGGLE_SYMBOLS, getScenario } from '/scenarios/sector8.js?v=ux15';

export function installDialogFallbacks() {
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
    });
  }
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
      dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dialog)) dialog.close(); });
    }
  }
}

function buildWavePath(freq, amp, phaseDeg, width = 480, height = 130) {
  const cy = height / 2;
  const maxAmp = (height / 2) - 14;
  const ampPx = (amp / 3) * maxAmp;
  const phaseRad = (phaseDeg * Math.PI) / 180;
  let d = '';
  for (let x = 0; x <= width; x += 4) {
    const t = (x / width) * Math.PI * 2;
    const y = cy - Math.sin(t * freq + phaseRad) * ampPx;
    d += `${x === 0 ? 'M' : 'L'}${x},${y.toFixed(1)} `;
  }
  return d.trim();
}

export function createPuzzleUI({ t, send, onFeedback, onDrawerOpen }) {
  const clueDialog = document.getElementById('clue-dialog');
  const clueTitle = document.getElementById('clue-title');
  const clueBody = document.getElementById('clue-body');
  const clueMeta = document.getElementById('clue-meta');
  const clueShareBtn = document.getElementById('clue-share-btn');
  const cluePingBtn = document.getElementById('clue-ping-btn');

  const puzzleDialog = document.getElementById('puzzle-dialog');
  const puzzleTitle = document.getElementById('puzzle-title');
  const puzzlePrompt = document.getElementById('puzzle-prompt');
  const puzzleCollab = document.getElementById('puzzle-collab');
  const puzzleContent = document.getElementById('puzzle-content');
  const puzzleFeedback = document.getElementById('puzzle-feedback');
  const puzzleSubmitBtn = document.getElementById('puzzle-submit-btn');
  const puzzleHintsBox = document.getElementById('puzzle-hints');
  const hintBtn = document.getElementById('hint-btn');
  const hintList = document.getElementById('hint-list');

  const drawerDialog = document.getElementById('drawer-dialog');
  const drawerClues = document.getElementById('drawer-clues');
  const drawerNotes = document.getElementById('drawer-notes');
  const noteForm = document.getElementById('note-form');
  const noteInput = document.getElementById('note-input');

  let currentClueId = null;
  let currentPuzzleId = null;
  let latestState = null;

  function activeScenario() {
    return getScenario(latestState?.difficulty || 'medium', latestState?.seed);
  }

  clueShareBtn.addEventListener('click', () => {
    if (!currentClueId) return;
    send({ type: 'share_clue', clueId: currentClueId });
  });

  cluePingBtn.addEventListener('click', () => {
    const clue = activeScenario().clues[currentClueId];
    if (!clue) return;
    send({ type: 'ping_3d', targetId: clue.id, x: clue.position.x, y: clue.position.y, z: clue.position.z });
  });

  hintBtn.addEventListener('click', () => {
    if (!currentPuzzleId) return;
    send({ type: 'request_hint', puzzleId: currentPuzzleId });
  });

  puzzleSubmitBtn.addEventListener('click', () => {
    if (!currentPuzzleId || !latestState) return;
    const def = activeScenario().puzzles[currentPuzzleId];
    const st = latestState.puzzles[currentPuzzleId];
    if (!def || !st || st.solved) return;
    send({ type: 'puzzle_submit', puzzleId: currentPuzzleId, answer: st.draft });
  });

  noteForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = noteInput.value.trim();
    if (!text) return;
    send({ type: 'post_note', text });
    noteInput.value = '';
  });

  puzzleDialog.addEventListener('keydown', (e) => {
    if (!currentPuzzleId || !latestState) return;
    const def = activeScenario().puzzles[currentPuzzleId];
    if (!def || def.type !== 'keypad') return;
    const st = latestState.puzzles[currentPuzzleId];
    if (!st || st.solved) return;
    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      send({ type: 'puzzle_update', puzzleId: currentPuzzleId, draft: (String(st.draft || '') + e.key).slice(0, def.length) });
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      send({ type: 'puzzle_update', puzzleId: currentPuzzleId, draft: String(st.draft || '').slice(0, -1) });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      send({ type: 'puzzle_submit', puzzleId: currentPuzzleId, answer: st.draft });
    }
  });

  function renderClue() {
    if (!currentClueId || !latestState) return;
    const def = activeScenario().clues[currentClueId];
    const st = latestState.clues[currentClueId];
    if (!def || !st) return;
    clueTitle.textContent = t(def.titleKey, def.vars);
    clueBody.textContent = t(def.bodyKey, def.vars);
    const meta = [];
    if (st.discoveredBy) meta.push(`Found by ${st.discoveredBy}`);
    if (st.shared) meta.push('Visible to all rooms');
    else meta.push(`Only visible in ${def.roomId === 'lab_a' ? 'Lab A' : 'Lab B'}`);
    clueMeta.textContent = meta.join(' • ');
    const showShare = def.initialVisibility !== 'all' && !st.shared;
    clueShareBtn.classList.toggle('hidden', !showShare);
  }

  function renderHints(def) {
    if (!def.hintKeys || def.hintKeys.length === 0) {
      puzzleHintsBox.classList.add('hidden');
      return;
    }
    puzzleHintsBox.classList.remove('hidden');
    const maxTier = latestState.myHints?.[def.id] || 0;
    const total = def.hintKeys.length;
    hintBtn.textContent = maxTier >= total ? `All Hints Shown (${total}/${total})` : `Show Hint (${maxTier}/${total})`;
    hintBtn.disabled = maxTier >= total;
    hintList.innerHTML = '';
    for (let i = 0; i < maxTier; i++) {
      const div = document.createElement('div');
      div.className = 'hint-item';
      div.textContent = `Hint ${i + 1}: ${t(def.hintKeys[i], def.vars)}`;
      hintList.appendChild(div);
    }
  }

  function renderPuzzle() {
    if (!currentPuzzleId || !latestState) return;
    const sc = activeScenario();
    const def = sc.puzzles[currentPuzzleId];
    const st = latestState.puzzles[currentPuzzleId];
    if (!def || !st) return;

    puzzleTitle.textContent = t(def.titleKey, def.vars);
    puzzlePrompt.textContent = t(def.promptKey, def.vars);

    if (st.lastEditedBy) {
      puzzleCollab.classList.remove('hidden');
      puzzleCollab.textContent = `${st.lastEditedBy.symbol} Last edited by ${st.lastEditedBy.nickname}`;
      puzzleCollab.style.borderColor = st.lastEditedBy.color;
    } else {
      puzzleCollab.classList.add('hidden');
    }

    renderHints(def);
    puzzleSubmitBtn.disabled = st.solved;
    puzzleSubmitBtn.textContent = st.solved
      ? 'Solved'
      : def.type === 'core_console'
        ? 'Open Airlock Door'
        : 'Submit';

    puzzleContent.innerHTML = '';

    if (def.type === 'keypad') {
      const value = String(st.draft || '');
      const display = document.createElement('div');
      display.className = 'keypad-display';
      display.textContent = value.padEnd(def.length, '•');
      puzzleContent.appendChild(display);

      const grid = document.createElement('div');
      grid.className = 'keypad-grid';
      for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', '⌫']) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'keypad-key';
        btn.textContent = k;
        btn.disabled = st.solved;
        btn.addEventListener('click', () => {
          let next = value;
          if (k === 'Clear') next = '';
          else if (k === '⌫') next = value.slice(0, -1);
          else if (value.length < def.length) next = value + k;
          send({ type: 'puzzle_update', puzzleId: def.id, draft: next });
        });
        grid.appendChild(btn);
      }
      puzzleContent.appendChild(grid);
    } else if (def.type === 'toggle_matrix') {
      const draft = Array.isArray(st.draft) ? [...st.draft] : [false, false, false, false];
      const grid = document.createElement('div');
      grid.className = 'toggle-grid';
      TOGGLE_SYMBOLS.forEach((sym, idx) => {
        const isOn = Boolean(draft[idx]);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `toggle-switch${isOn ? ' on' : ''}`;
        btn.disabled = st.solved;
        btn.setAttribute('aria-pressed', String(isOn));
        btn.innerHTML = `<span class="toggle-glyph" style="color:${sym.color}">${sym.glyph}</span><span>${t(sym.labelKey)}</span><span class="toggle-state">${isOn ? t('state.on') : t('state.off')}</span>`;
        btn.addEventListener('click', () => {
          const next = [...draft];
          next[idx] = !next[idx];
          send({ type: 'puzzle_update', puzzleId: def.id, draft: next });
        });
        grid.appendChild(btn);
      });
      puzzleContent.appendChild(grid);
    } else if (def.type === 'path_grid') {
      const { size, start, end, blocked = [], relay = null } = def;
      const blockedSet = new Set(blocked.map(([r, c]) => r * size + c));
      const startIdx = start[0] * size + start[1];
      const endIdx = end[0] * size + end[1];
      const relayIdx = relay ? relay[0] * size + relay[1] : -1;
      const draft = Array.isArray(st.draft) ? [...st.draft] : Array(size * size).fill(false);

      const grid = document.createElement('div');
      grid.className = 'path-grid';
      grid.style.gridTemplateColumns = `repeat(${size}, 1fr)`;

      for (let idx = 0; idx < size * size; idx++) {
        const isStart = idx === startIdx;
        const isEnd = idx === endIdx;
        const isBlocked = blockedSet.has(idx);
        const isRelay = idx === relayIdx;
        const isActive = Boolean(draft[idx]);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'path-cell';
        if (isBlocked) {
          btn.classList.add('blocked');
          btn.textContent = '✕';
          btn.disabled = true;
        } else {
          if (isStart) { btn.classList.add('start', 'active'); btn.textContent = 'IN'; btn.disabled = true; }
          else if (isEnd) { btn.classList.add('end', 'active'); btn.textContent = 'OUT'; btn.disabled = true; }
          else {
            if (isRelay) btn.classList.add('relay');
            if (isActive) btn.classList.add('active');
            btn.textContent = isRelay ? 'RELAY' : isActive ? '━' : '·';
            btn.disabled = st.solved;
            btn.addEventListener('click', () => {
              const next = [...draft];
              next[idx] = !next[idx];
              send({ type: 'puzzle_update', puzzleId: def.id, draft: next });
            });
          }
        }
        grid.appendChild(btn);
      }
      puzzleContent.appendChild(grid);
    } else if (def.type === 'sequence_order') {
      const order = Array.isArray(st.draft) ? [...st.draft] : [...def.initialOrder];
      const eventMap = new Map(def.events.map((ev) => [ev.id, t(ev.shortKey)]));
      const list = document.createElement('div');
      list.className = 'seq-list';

      order.forEach((evId, idx) => {
        const row = document.createElement('div');
        row.className = 'seq-row';
        const num = document.createElement('span');
        num.className = 'seq-index';
        num.textContent = `${idx + 1}.`;
        const lbl = document.createElement('span');
        lbl.className = 'seq-label';
        lbl.textContent = eventMap.get(evId) || evId;

        const arrows = document.createElement('div');
        arrows.className = 'seq-arrows';
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'seq-btn';
        up.textContent = '↑';
        up.disabled = st.solved || idx === 0;
        up.addEventListener('click', () => {
          const next = [...order];
          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
          send({ type: 'puzzle_update', puzzleId: def.id, draft: next });
        });

        const down = document.createElement('button');
        down.type = 'button';
        down.className = 'seq-btn';
        down.textContent = '↓';
        down.disabled = st.solved || idx === order.length - 1;
        down.addEventListener('click', () => {
          const next = [...order];
          [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
          send({ type: 'puzzle_update', puzzleId: def.id, draft: next });
        });
        arrows.append(up, down);
        row.append(num, lbl, arrows);
        list.appendChild(row);
      });
      puzzleContent.appendChild(list);
    } else if (def.type === 'waveform_match') {
      const draft = st.draft && typeof st.draft === 'object' ? { ...st.draft } : { freq: 1, amp: 1, phase: 0 };
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 480 130');
      svg.setAttribute('class', 'wave-svg');

      const midLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      midLine.setAttribute('x1', '0'); midLine.setAttribute('x2', '480');
      midLine.setAttribute('y1', '65'); midLine.setAttribute('y2', '65');
      midLine.setAttribute('stroke', 'rgba(148,163,184,0.25)');
      svg.appendChild(midLine);

      const playerHints = latestState.myHints?.[def.id] || 0;
      if (def.showTargetOverlay || playerHints >= 2) {
        const tgtPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        tgtPath.setAttribute('d', buildWavePath(def.target.freq, def.target.amp, def.target.phase));
        tgtPath.setAttribute('fill', 'none');
        tgtPath.setAttribute('stroke', '#34d399');
        tgtPath.setAttribute('stroke-width', '2.5');
        tgtPath.setAttribute('stroke-dasharray', '6 5');
        svg.appendChild(tgtPath);
      }

      const curPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      curPath.setAttribute('d', buildWavePath(draft.freq, draft.amp, draft.phase));
      curPath.setAttribute('fill', 'none');
      curPath.setAttribute('stroke', '#38bdf8');
      curPath.setAttribute('stroke-width', '3');
      svg.appendChild(curPath);
      puzzleContent.appendChild(svg);

      const controls = document.createElement('div');
      controls.className = 'wave-controls';
      const specs = [
        { key: 'freq', label: 'Frequency', display: `${draft.freq} Hz`, values: [1, 2, 3, 4] },
        { key: 'amp', label: 'Amplitude', display: `${draft.amp} V`, values: [1, 2, 3] },
        { key: 'phase', label: 'Phase', display: `${draft.phase}°`, values: [0, 90, 180, 270] }
      ];
      for (const spec of specs) {
        const box = document.createElement('div');
        box.className = 'wave-ctrl';
        const lbl = document.createElement('div');
        lbl.className = 'label-sm';
        lbl.textContent = spec.label;
        const val = document.createElement('div');
        val.className = 'wave-ctrl-val';
        val.textContent = spec.display;
        const btns = document.createElement('div');
        btns.className = 'wave-ctrl-btns';

        const curIdx = Math.max(0, spec.values.indexOf(draft[spec.key]));
        const minus = document.createElement('button');
        minus.type = 'button'; minus.className = 'seq-btn'; minus.textContent = '−';
        minus.disabled = st.solved || curIdx <= 0;
        minus.addEventListener('click', () => {
          send({ type: 'puzzle_update', puzzleId: def.id, draft: { ...draft, [spec.key]: spec.values[curIdx - 1] } });
        });
        const plus = document.createElement('button');
        plus.type = 'button'; plus.className = 'seq-btn'; plus.textContent = '+';
        plus.disabled = st.solved || curIdx >= spec.values.length - 1;
        plus.addEventListener('click', () => {
          send({ type: 'puzzle_update', puzzleId: def.id, draft: { ...draft, [spec.key]: spec.values[curIdx + 1] } });
        });
        btns.append(minus, plus);
        box.append(lbl, val, btns);
        controls.appendChild(box);
      }
      puzzleContent.appendChild(controls);
    } else if (def.type === 'logic_quiz') {
      const draft = Array.isArray(st.draft) ? [...st.draft] : Array(def.questions.length).fill(-1);
      const wrap = document.createElement('div');
      wrap.className = 'quiz-list';

      def.questions.forEach((q, qi) => {
        const card = document.createElement('div');
        card.className = 'quiz-q';
        const pr = document.createElement('div');
        pr.className = 'quiz-prompt';
        pr.textContent = `${qi + 1}. ${q.prompt}`;
        const opts = document.createElement('div');
        opts.className = 'quiz-options';

        q.options.forEach((optText, oi) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `quiz-opt${draft[qi] === oi ? ' selected' : ''}`;
          btn.disabled = st.solved;
          btn.textContent = optText;
          btn.addEventListener('click', () => {
            const next = [...draft];
            next[qi] = oi;
            send({ type: 'puzzle_update', puzzleId: def.id, draft: next });
          });
          opts.appendChild(btn);
        });
        card.append(pr, opts);
        wrap.appendChild(card);
      });
      puzzleContent.appendChild(wrap);
    } else if (def.type === 'symbol_recall') {
      const draft = Array.isArray(st.draft) ? [...st.draft] : [null, null, null, null];
      const grid = document.createElement('div');
      grid.className = 'recall-grid';
      def.slotLabels.forEach((label, si) => {
        const slot = document.createElement('div');
        slot.className = 'recall-slot';
        const head = document.createElement('div');
        head.className = 'label-sm';
        head.textContent = `${si + 1}. ${label}`;
        const choices = document.createElement('div');
        choices.className = 'recall-choices';
        for (const sym of TOGGLE_SYMBOLS) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `recall-btn${draft[si] === sym.id ? ' selected' : ''}`;
          btn.disabled = st.solved;
          btn.style.color = sym.color;
          btn.title = t(sym.labelKey);
          btn.textContent = sym.glyph;
          btn.addEventListener('click', () => {
            const next = [...draft];
            next[si] = sym.id;
            send({ type: 'puzzle_update', puzzleId: def.id, draft: next });
          });
          choices.appendChild(btn);
        }
        slot.append(head, choices);
        grid.appendChild(slot);
      });
      puzzleContent.appendChild(grid);
    } else if (def.type === 'core_console') {
      const grid = document.createElement('div');
      grid.className = 'console-status-grid';
      let allReady = true;
      for (const reqId of def.requires) {
        const reqDef = sc.puzzles[reqId];
        const ok = Boolean(latestState.puzzles[reqId]?.solved);
        if (!ok) allReady = false;
        const badge = document.createElement('div');
        badge.className = `console-badge${ok ? ' ok' : ''}`;
        badge.innerHTML = `<span>${t(reqDef.shortKey)}</span><span>${ok ? '✓' : '…'}</span>`;
        grid.appendChild(badge);
      }
      puzzleSubmitBtn.disabled = st.solved || !allReady;
      puzzleContent.appendChild(grid);
    }
  }

  function renderDrawer() {
    if (!latestState) return;
    const sc = activeScenario();
    drawerClues.innerHTML = '';
    const entries = Object.entries(latestState.clues || {});
    if (entries.length === 0) {
      drawerClues.innerHTML = '<p class="muted small">No clues visible yet.</p>';
    } else {
      for (const [id, st] of entries) {
        const def = sc.clues[id];
        if (!def) continue;
        const card = document.createElement('div');
        card.className = 'drawer-item';
        const head = document.createElement('div');
        head.className = 'drawer-item-head';
        const title = document.createElement('strong');
        title.textContent = t(def.titleKey);
        head.appendChild(title);

        if (def.initialVisibility !== 'all' && !st.shared) {
          const shareBtn = document.createElement('button');
          shareBtn.type = 'button';
          shareBtn.className = 'btn-accent';
          shareBtn.style.padding = '4px 8px';
          shareBtn.style.fontSize = '0.74rem';
          shareBtn.textContent = 'Share Across Glass';
          shareBtn.addEventListener('click', () => send({ type: 'share_clue', clueId: id }));
          head.appendChild(shareBtn);
        } else if (def.initialVisibility !== 'all' && st.shared) {
          const badge = document.createElement('span');
          badge.className = 'small muted';
          badge.textContent = 'Shared';
          head.appendChild(badge);
        }

        const body = document.createElement('div');
        body.className = 'drawer-item-body';
        body.textContent = st.discovered || st.shared ? t(def.bodyKey, def.vars) : 'Not inspected yet — explore your room to inspect.';
        card.append(head, body);
        drawerClues.appendChild(card);
      }
    }

    drawerNotes.innerHTML = '';
    const notes = latestState.notes || [];
    if (notes.length === 0) {
      drawerNotes.innerHTML = '<p class="muted small">No notes yet. Post observations for teammates.</p>';
    } else {
      for (const n of notes) {
        const item = document.createElement('div');
        item.className = 'note-item';
        const meta = document.createElement('div');
        meta.className = 'small';
        meta.style.color = n.color;
        meta.textContent = `${n.symbol} ${n.author}`;
        const txt = document.createElement('div');
        txt.textContent = n.text;
        item.append(meta, txt);
        drawerNotes.appendChild(item);
      }
      drawerNotes.scrollTop = drawerNotes.scrollHeight;
    }
  }

  return {
    openClue(clueId) {
      currentClueId = clueId;
      send({ type: 'inspect_clue', clueId });
      renderClue();
      if (!clueDialog.open) clueDialog.showModal();
    },
    openPuzzle(puzzleId) {
      currentPuzzleId = puzzleId;
      puzzleFeedback.textContent = '';
      puzzleFeedback.className = 'form-error';
      renderPuzzle();
      if (!puzzleDialog.open) puzzleDialog.showModal();
    },
    toggleDrawer() {
      if (drawerDialog.open) drawerDialog.close();
      else {
        onDrawerOpen?.();
        renderDrawer();
        drawerDialog.showModal();
      }
    },
    closeAll() {
      if (clueDialog.open) clueDialog.close();
      if (puzzleDialog.open) puzzleDialog.close();
      if (drawerDialog.open) drawerDialog.close();
    },
    handlePuzzleResult(msg) {
      if (msg.puzzleId !== currentPuzzleId) return;
      if (msg.ok) {
        puzzleFeedback.className = 'form-error form-ok';
        puzzleFeedback.textContent = msg.solvedKey ? t(msg.solvedKey) : 'Solved!';
        onFeedback?.('ok');
        setTimeout(() => {
          if (puzzleDialog.open && msg.puzzleId === currentPuzzleId) puzzleDialog.close();
        }, 550);
      } else {
        puzzleFeedback.className = 'form-error';
        puzzleFeedback.textContent = msg.errorKey ? t(msg.errorKey) : 'Incorrect.';
        onFeedback?.('error');
      }
    },
    updateState(state) {
      latestState = state;
      if (clueDialog.open) renderClue();
      if (puzzleDialog.open) renderPuzzle();
      if (drawerDialog.open) renderDrawer();
    }
  };
}
