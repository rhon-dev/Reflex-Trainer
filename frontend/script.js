const API = 'http://localhost:3000';

const CONFIG = {
  roundDuration:    30,
  targetMinLife:    800,
  targetMaxLife:    1500,
  spawnIntervalMin: 380,
  spawnIntervalMax: 700,
  targetSize:       70,
  headshotRadius:   18,
  moveSpeed:        18,
  comboPerHit:      0.12,
  comboDecay:       0.0008,
  comboTiers:       [0.34, 0.67],
  // Gridshot: 6 fixed positions as [xFrac, yFrac]
  gridPositions: [
    [0.20, 0.30], [0.50, 0.30], [0.80, 0.30],
    [0.20, 0.70], [0.50, 0.70], [0.80, 0.70],
  ],
  trackingSpeed:  30,
  trackingLife:   120000, // 2min — effectively infinite for a 30s round
  flickMinFrac:   0.45,   // fraction of arena diagonal
};

const $ = (id) => document.getElementById(id);

const arena          = $('arena');
const overlay        = $('overlay');
const overlayMenu    = $('overlay-menu');
const btnStart       = $('btn-start');
const hudTime        = $('hud-time');
const hudScore       = $('hud-score');
const hudAcc         = $('hud-acc');
const hudCombo       = $('hud-combo');
const hudMode        = $('hud-mode');
const comboFill      = $('combo-fill');
const comboLabel     = $('combo-label');

const modal          = $('modal');
const rScore         = $('r-score');
const rAcc           = $('r-acc');
const rHps           = $('r-hps');
const rReact         = $('r-react');
const rHs            = $('r-hs');
const rCombo         = $('r-combo');
const submitForm     = $('submit-form');
const playerName     = $('player-name');
const btnReplay      = $('btn-replay');
const btnClose       = $('btn-close');

const leaderboardEl    = $('leaderboard');
const leaderboardEmpty = $('leaderboard-empty');

const particles    = $('particles');
const xhairCanvas  = $('xhair-canvas');
const xhairCtx     = xhairCanvas.getContext('2d');

// ========================
// Settings (localStorage)
// ========================
const settings = {
  sensitivity:    parseFloat(localStorage.getItem('aimlab-sens')    || '1.0'),
  crosshairColor: localStorage.getItem('aimlab-xhairColor')          || '#6ee7ff',
  crosshairStyle: localStorage.getItem('aimlab-xhairStyle')          || 'cross',
  crosshairSize:  parseInt(localStorage.getItem('aimlab-xhairSize') || '14'),
};

function saveSettings() {
  localStorage.setItem('aimlab-sens',       settings.sensitivity);
  localStorage.setItem('aimlab-xhairColor', settings.crosshairColor);
  localStorage.setItem('aimlab-xhairStyle', settings.crosshairStyle);
  localStorage.setItem('aimlab-xhairSize',  settings.crosshairSize);
}

// ========================
// State
// ========================
const state = {
  running:       false,
  mode:          'scatter',
  startTime:     0,
  endsAt:        0,
  score:         0,
  hits:          0,
  spawned:       0,
  headshotCount: 0,
  bestCombo:     1,
  comboValue:    0,
  comboMult:     1,
  targets:       new Map(),
  spawnTimer:    null,
  lastFrame:     0,
  rafId:         null,
  reactionTimes: [],
  lastSpawnPos:  null,
  gridIndex:     0,
  // Virtual cursor (pointer lock)
  virtualX:      0,
  virtualY:      0,
  pointerLocked: false,
  mouseX:        0,
  mouseY:        0,
  mouseInArena:  false,
};

let nextId = 1;

// ========================
// Audio (Web Audio API)
// ========================
let audioCtx = null;

function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function playHit() {
  const ctx = getAudioCtx();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.type = 'sine';
  osc.frequency.setValueAtTime(660, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.08);
  gain.gain.setValueAtTime(0.25, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
  osc.start(ctx.currentTime);
  osc.stop(ctx.currentTime + 0.12);
}

function playHeadshot() {
  const ctx = getAudioCtx();
  [880, 1100, 1320].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.value = freq;
    const t = ctx.currentTime + i * 0.045;
    gain.gain.setValueAtTime(0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    osc.start(t);
    osc.stop(t + 0.13);
  });
}

function playMiss() {
  const ctx = getAudioCtx();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(120, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(60, ctx.currentTime + 0.12);
  gain.gain.setValueAtTime(0.15, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
  osc.start(ctx.currentTime);
  osc.stop(ctx.currentTime + 0.15);
}

function playComboMilestone(mult) {
  const ctx = getAudioCtx();
  const freqs = mult === 2 ? [523, 659, 784] : [784, 988, 1175, 1319];
  freqs.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.value = freq;
    const t = ctx.currentTime + i * 0.07;
    gain.gain.setValueAtTime(0.18, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    osc.start(t);
    osc.stop(t + 0.15);
  });
}

// ========================
// Crosshair Canvas
// ========================
function resizeXhairCanvas() {
  const rect = arena.getBoundingClientRect();
  xhairCanvas.width  = rect.width;
  xhairCanvas.height = rect.height;
}

function drawCrosshair(x, y) {
  xhairCtx.clearRect(0, 0, xhairCanvas.width, xhairCanvas.height);
  if (x === undefined || y === undefined) return;

  const color = settings.crosshairColor;
  const size  = settings.crosshairSize;
  const style = settings.crosshairStyle;

  xhairCtx.strokeStyle = color;
  xhairCtx.fillStyle   = color;
  xhairCtx.shadowColor = color;
  xhairCtx.shadowBlur  = 6;
  xhairCtx.lineWidth   = 2;

  if (style === 'dot') {
    xhairCtx.beginPath();
    xhairCtx.arc(x, y, Math.max(2, size / 4), 0, Math.PI * 2);
    xhairCtx.fill();
  } else if (style === 'cross') {
    const gap = 4;
    const arm = size;
    xhairCtx.beginPath(); xhairCtx.moveTo(x, y - gap); xhairCtx.lineTo(x, y - gap - arm); xhairCtx.stroke();
    xhairCtx.beginPath(); xhairCtx.moveTo(x, y + gap); xhairCtx.lineTo(x, y + gap + arm); xhairCtx.stroke();
    xhairCtx.beginPath(); xhairCtx.moveTo(x - gap, y); xhairCtx.lineTo(x - gap - arm, y); xhairCtx.stroke();
    xhairCtx.beginPath(); xhairCtx.moveTo(x + gap, y); xhairCtx.lineTo(x + gap + arm, y); xhairCtx.stroke();
  } else if (style === 'circle') {
    xhairCtx.beginPath();
    xhairCtx.arc(x, y, size, 0, Math.PI * 2);
    xhairCtx.stroke();
    xhairCtx.beginPath();
    xhairCtx.arc(x, y, 2, 0, Math.PI * 2);
    xhairCtx.fill();
  }
}

// ========================
// Particles
// ========================
(function initParticles() {
  const ctx = particles.getContext('2d');
  let w, h, parts;

  function resize() {
    w = particles.width  = window.innerWidth;
    h = particles.height = window.innerHeight;
    const count = Math.min(80, Math.floor((w * h) / 22000));
    parts = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: Math.random() * 1.6 + 0.4,
      vx: (Math.random() - 0.5) * 0.25,
      vy: (Math.random() - 0.5) * 0.25,
      hue: Math.random() < 0.5 ? '110, 231, 255' : '167, 139, 250',
      a: Math.random() * 0.5 + 0.2,
    }));
  }

  function loop() {
    ctx.clearRect(0, 0, w, h);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy;
      if (p.x < 0) p.x = w; else if (p.x > w) p.x = 0;
      if (p.y < 0) p.y = h; else if (p.y > h) p.y = 0;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${p.hue}, ${p.a})`;
      ctx.shadowColor = `rgba(${p.hue}, 0.8)`;
      ctx.shadowBlur = 8;
      ctx.fill();
    }
    requestAnimationFrame(loop);
  }

  window.addEventListener('resize', () => { resize(); resizeXhairCanvas(); });
  resize();
  loop();
})();

// ========================
// Nav
// ========================
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const view = btn.dataset.view;
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    $('view-' + view).classList.add('active');
    btn.classList.add('active');
    if (view === 'leaderboard') loadLeaderboard();
  });
});
document.querySelector('.nav-btn[data-view="game"]').classList.add('active');

document.querySelectorAll('.btn-primary').forEach((b) => {
  b.addEventListener('mousemove', (e) => {
    const r = b.getBoundingClientRect();
    b.style.setProperty('--mx', `${e.clientX - r.left}px`);
    b.style.setProperty('--my', `${e.clientY - r.top}px`);
  });
});

// ========================
// Mode selector
// ========================
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.mode = btn.dataset.mode;
  });
});

// ========================
// Settings UI
// ========================
function initSettingsUI() {
  const sensSlider   = $('sens-slider');
  const sensVal      = $('sens-val');
  const xhairColor   = $('xhair-color');
  const xhairSize    = $('xhair-size');
  const xhairSizeVal = $('xhair-size-val');

  sensSlider.value        = settings.sensitivity;
  sensVal.textContent     = settings.sensitivity.toFixed(1);
  xhairColor.value        = settings.crosshairColor;
  xhairSize.value         = settings.crosshairSize;
  xhairSizeVal.textContent = settings.crosshairSize;

  document.querySelectorAll('.xhair-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.style === settings.crosshairStyle);
  });

  sensSlider.addEventListener('input', () => {
    settings.sensitivity = parseFloat(sensSlider.value);
    sensVal.textContent  = settings.sensitivity.toFixed(1);
    saveSettings();
  });

  xhairColor.addEventListener('input', () => {
    settings.crosshairColor = xhairColor.value;
    saveSettings();
  });

  xhairSize.addEventListener('input', () => {
    settings.crosshairSize    = parseInt(xhairSize.value);
    xhairSizeVal.textContent  = settings.crosshairSize;
    saveSettings();
  });

  document.querySelectorAll('.xhair-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.xhair-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      settings.crosshairStyle = btn.dataset.style;
      saveSettings();
    });
  });
}

// ========================
// Pointer lock
// ========================
function initPointerLock() {
  document.addEventListener('pointerlockchange', () => {
    state.pointerLocked = document.pointerLockElement === arena;
  });

  document.addEventListener('mousemove', (e) => {
    if (state.pointerLocked && state.running) {
      const rect = arena.getBoundingClientRect();
      state.virtualX = Math.max(0, Math.min(rect.width,  state.virtualX + e.movementX * settings.sensitivity));
      state.virtualY = Math.max(0, Math.min(rect.height, state.virtualY + e.movementY * settings.sensitivity));
    }
  });
}

// Track mouse position relative to arena (non-locked)
arena.addEventListener('mousemove', (e) => {
  const rect = arena.getBoundingClientRect();
  state.mouseX = e.clientX - rect.left;
  state.mouseY = e.clientY - rect.top;
  // Preview crosshair before game starts
  if (!state.running && !state.pointerLocked) {
    drawCrosshair(state.mouseX, state.mouseY);
  }
});

arena.addEventListener('mouseenter', () => { state.mouseInArena = true; });
arena.addEventListener('mouseleave', () => {
  state.mouseInArena = false;
  if (!state.running) xhairCtx.clearRect(0, 0, xhairCanvas.width, xhairCanvas.height);
});

// ========================
// Game flow
// ========================
btnStart.addEventListener('click', startCountdown);
btnReplay.addEventListener('click', () => { closeModal(); startCountdown(); });
btnClose.addEventListener('click', closeModal);

function startCountdown() {
  // Request pointer lock immediately (must be close to user gesture)
  if (arena.requestPointerLock) {
    Promise.resolve(arena.requestPointerLock()).catch(() => {});
  }

  overlayMenu.classList.add('hidden');
  overlay.classList.remove('hidden');

  let n = 3;
  let countdownEl = null;

  const tick = () => {
    if (countdownEl) countdownEl.remove();
    if (n === 0) {
      overlayMenu.classList.remove('hidden');
      overlay.classList.add('hidden');
      startGame();
      return;
    }
    countdownEl = document.createElement('div');
    countdownEl.className = 'countdown-num';
    countdownEl.textContent = n;
    overlay.appendChild(countdownEl);
    n--;
    setTimeout(tick, 800);
  };
  tick();
}

function startGame() {
  const rect = arena.getBoundingClientRect();
  state.virtualX = rect.width  / 2;
  state.virtualY = rect.height / 2;

  state.running        = true;
  state.startTime      = performance.now();
  state.endsAt         = state.startTime + CONFIG.roundDuration * 1000;
  state.score          = 0;
  state.hits           = 0;
  state.spawned        = 0;
  state.headshotCount  = 0;
  state.bestCombo      = 1;
  state.comboValue     = 0;
  state.comboMult      = 1;
  state.reactionTimes  = [];
  state.lastSpawnPos   = null;
  state.gridIndex      = 0;
  state.targets.clear();

  arena.querySelectorAll('.target, .float-score, .shockwave').forEach((n) => n.remove());
  arena.classList.add('playing');

  resizeXhairCanvas();
  hudMode.textContent = state.mode.charAt(0).toUpperCase() + state.mode.slice(1);
  updateHUD();

  arena.addEventListener('mousedown', onArenaMouseDown);

  scheduleNextSpawn();
  state.lastFrame = performance.now();
  state.rafId = requestAnimationFrame(loop);
}

function endGame() {
  state.running = false;
  cancelAnimationFrame(state.rafId);
  clearTimeout(state.spawnTimer);
  arena.removeEventListener('mousedown', onArenaMouseDown);
  arena.classList.remove('playing');

  if (document.pointerLockElement === arena) document.exitPointerLock();

  state.targets.forEach(({ el }) => {
    el.classList.add('expired');
    setTimeout(() => el.remove(), 250);
  });
  state.targets.clear();
  xhairCtx.clearRect(0, 0, xhairCanvas.width, xhairCanvas.height);

  // Show overlay menu again before the results modal
  overlay.classList.remove('hidden');
  overlayMenu.classList.remove('hidden');

  showResults();
}

// ========================
// Game loop
// ========================
function loop(now) {
  if (!state.running) return;
  const dt = now - state.lastFrame;
  state.lastFrame = now;

  const remaining = Math.max(0, (state.endsAt - now) / 1000);
  hudTime.textContent = remaining.toFixed(1);
  if (remaining <= 0) { endGame(); return; }

  if (state.comboValue > 0) {
    state.comboValue = Math.max(0, state.comboValue - CONFIG.comboDecay * dt);
    refreshCombo();
  }

  const arenaRect = arena.getBoundingClientRect();
  state.targets.forEach((t, id) => {
    if (now >= t.expiresAt) {
      t.el.classList.add('expired');
      setTimeout(() => t.el.remove(), 250);
      state.targets.delete(id);
      // Tracking target expired — respawn immediately
      if (state.mode === 'tracking') {
        spawnTarget();
      } else {
        breakCombo();
        updateHUD();
      }
      return;
    }
    t.x += t.vx * (dt / 1000);
    t.y += t.vy * (dt / 1000);
    const r = CONFIG.targetSize / 2;
    if (t.x < r)                    { t.x = r;                    t.vx *= -1; }
    if (t.x > arenaRect.width - r)  { t.x = arenaRect.width - r;  t.vx *= -1; }
    if (t.y < r)                    { t.y = r;                    t.vy *= -1; }
    if (t.y > arenaRect.height - r) { t.y = arenaRect.height - r; t.vy *= -1; }
    t.el.style.left = t.x + 'px';
    t.el.style.top  = t.y + 'px';
  });

  // Draw crosshair
  const cx = state.pointerLocked ? state.virtualX : state.mouseX;
  const cy = state.pointerLocked ? state.virtualY : state.mouseY;
  drawCrosshair(cx, cy);

  state.rafId = requestAnimationFrame(loop);
}

// ========================
// Spawn logic
// ========================
function scheduleNextSpawn() {
  if (!state.running) return;
  // Tracking: only ever one target — handled by hit/expire logic
  if (state.mode === 'tracking' && state.targets.size >= 1) return;

  const delay = randBetween(CONFIG.spawnIntervalMin, CONFIG.spawnIntervalMax);
  state.spawnTimer = setTimeout(() => {
    spawnTarget();
    if (state.mode !== 'tracking') scheduleNextSpawn();
  }, delay);
}

function spawnTarget() {
  if (!state.running) return;
  if (state.mode === 'tracking' && state.targets.size >= 1) return;

  const rect = arena.getBoundingClientRect();
  const r = CONFIG.targetSize / 2;
  let x, y, vx, vy, lifespan;

  switch (state.mode) {
    case 'gridshot': {
      const pos = CONFIG.gridPositions[state.gridIndex % CONFIG.gridPositions.length];
      state.gridIndex++;
      x = pos[0] * rect.width;
      y = pos[1] * rect.height;
      vx = 0; vy = 0;
      lifespan = randBetween(CONFIG.targetMinLife, CONFIG.targetMaxLife);
      break;
    }
    case 'tracking': {
      x = randBetween(r + 4, rect.width  - r - 4);
      y = randBetween(r + 4, rect.height - r - 4);
      const angle = Math.random() * Math.PI * 2;
      vx = Math.cos(angle) * CONFIG.trackingSpeed;
      vy = Math.sin(angle) * CONFIG.trackingSpeed;
      lifespan = CONFIG.trackingLife;
      break;
    }
    case 'flicking': {
      const diag = Math.hypot(rect.width, rect.height);
      const minDist = diag * CONFIG.flickMinFrac;
      let attempts = 0;
      do {
        x = randBetween(r + 4, rect.width  - r - 4);
        y = randBetween(r + 4, rect.height - r - 4);
        attempts++;
      } while (
        state.lastSpawnPos &&
        Math.hypot(x - state.lastSpawnPos[0], y - state.lastSpawnPos[1]) < minDist &&
        attempts < 30
      );
      const angle = Math.random() * Math.PI * 2;
      vx = Math.cos(angle) * CONFIG.moveSpeed;
      vy = Math.sin(angle) * CONFIG.moveSpeed;
      lifespan = randBetween(CONFIG.targetMinLife, CONFIG.targetMaxLife);
      break;
    }
    default: { // scatter
      x = randBetween(r + 4, rect.width  - r - 4);
      y = randBetween(r + 4, rect.height - r - 4);
      const angle = Math.random() * Math.PI * 2;
      vx = Math.cos(angle) * CONFIG.moveSpeed;
      vy = Math.sin(angle) * CONFIG.moveSpeed;
      lifespan = randBetween(CONFIG.targetMinLife, CONFIG.targetMaxLife);
    }
  }

  state.lastSpawnPos = [x, y];

  const id = nextId++;
  const el = document.createElement('div');
  el.className = 'target';
  el.style.width  = CONFIG.targetSize + 'px';
  el.style.height = CONFIG.targetSize + 'px';
  el.style.left   = x + 'px';
  el.style.top    = y + 'px';
  el.dataset.id   = id;
  arena.appendChild(el);

  state.targets.set(id, {
    el, x, y, vx, vy,
    expiresAt: performance.now() + lifespan,
    spawnTime: performance.now(),
  });

  state.spawned++;
  updateHUD();
}

// ========================
// Click handling
// ========================
function onArenaMouseDown(e) {
  if (!state.running) return;

  let clickX, clickY;
  if (state.pointerLocked) {
    clickX = state.virtualX;
    clickY = state.virtualY;
  } else {
    const rect = arena.getBoundingClientRect();
    clickX = e.clientX - rect.left;
    clickY = e.clientY - rect.top;
  }

  // Find closest target within hit radius
  let hitId = null;
  let hitDist = Infinity;

  state.targets.forEach((t, id) => {
    const dx = clickX - t.x;
    const dy = clickY - t.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= CONFIG.targetSize / 2 && dist < hitDist) {
      hitDist = dist;
      hitId = id;
    }
  });

  if (hitId !== null) {
    registerHit(hitId, clickX, clickY, hitDist <= CONFIG.headshotRadius);
  } else {
    registerMiss();
  }
}

function registerHit(id, clickX, clickY, isHead) {
  const t = state.targets.get(id);
  if (!t) return;

  state.reactionTimes.push(performance.now() - t.spawnTime);

  const prevMult = state.comboMult;
  state.comboValue = Math.min(1, state.comboValue + CONFIG.comboPerHit);
  refreshCombo();
  state.bestCombo = Math.max(state.bestCombo, state.comboMult);

  if (state.comboMult > prevMult) playComboMilestone(state.comboMult);

  const base   = isHead ? 2 : 1;
  const gained = base * state.comboMult;
  state.score  += gained;
  state.hits   += 1;
  if (isHead) state.headshotCount++;

  isHead ? playHeadshot() : playHit();

  t.el.classList.add(isHead ? 'headshot-hit' : 'body-hit');
  setTimeout(() => t.el.remove(), 350);
  state.targets.delete(id);

  spawnFloatScore(clickX, clickY, gained, isHead);
  spawnShockwave(clickX, clickY, isHead);
  updateHUD(true);

  // Tracking: respawn immediately after hit
  if (state.mode === 'tracking') {
    setTimeout(spawnTarget, 120);
  }
}

function registerMiss() {
  playMiss();
  arena.classList.remove('miss-flash');
  void arena.offsetWidth;
  arena.classList.add('miss-flash');
  breakCombo();
  updateHUD();
}

// ========================
// Combo
// ========================
function refreshCombo() {
  comboFill.style.width = (state.comboValue * 100) + '%';
  let mult = 1;
  if (state.comboValue >= CONFIG.comboTiers[1]) mult = 3;
  else if (state.comboValue >= CONFIG.comboTiers[0]) mult = 2;
  state.comboMult = mult;
  hudCombo.textContent = 'x' + mult;
  hudCombo.classList.toggle('boost', mult > 1);
  comboLabel.textContent = mult === 1 ? 'Build combo…' : `Combo Multiplier x${mult}`;
}

function breakCombo() {
  state.comboValue = 0;
  state.comboMult = 1;
  refreshCombo();
}

// ========================
// Float effects
// ========================
function spawnFloatScore(x, y, value, isHead) {
  const el = document.createElement('div');
  el.className = 'float-score' + (isHead ? ' head' : '');
  el.textContent = `+${value}${isHead ? ' HS!' : ''}`;
  el.style.left = x + 'px';
  el.style.top  = y + 'px';
  arena.appendChild(el);
  setTimeout(() => el.remove(), 850);
}

function spawnShockwave(x, y, isHead) {
  const el = document.createElement('div');
  el.className = 'shockwave' + (isHead ? ' head' : '');
  el.style.left = x + 'px';
  el.style.top  = y + 'px';
  arena.appendChild(el);
  setTimeout(() => el.remove(), 600);
}

// ========================
// HUD
// ========================
function updateHUD(tick = false) {
  hudScore.textContent = state.score;
  const acc = state.spawned === 0 ? 100 : (state.hits / state.spawned) * 100;
  hudAcc.textContent = acc.toFixed(0) + '%';
  if (tick) {
    hudScore.classList.remove('tick'); void hudScore.offsetWidth;
    hudScore.classList.add('tick');
  }
}

// ========================
// Results modal
// ========================
function showResults() {
  const elapsedSec = CONFIG.roundDuration;
  const acc = state.spawned === 0 ? 0 : (state.hits / state.spawned) * 100;
  const hps = state.hits / elapsedSec;
  const avgReact = state.reactionTimes.length
    ? Math.round(state.reactionTimes.reduce((a, b) => a + b, 0) / state.reactionTimes.length)
    : null;
  const hsPct = state.hits === 0 ? 0 : (state.headshotCount / state.hits) * 100;

  rScore.textContent = state.score;
  rAcc.textContent   = acc.toFixed(1) + '%';
  rHps.textContent   = hps.toFixed(2);
  rReact.textContent = avgReact !== null ? `${avgReact}ms` : '—';
  rHs.textContent    = hsPct.toFixed(1) + '%';
  rCombo.textContent = 'x' + state.bestCombo;

  submitForm.classList.remove('hidden');
  const submitted = document.querySelector('.submitted');
  if (submitted) submitted.remove();
  playerName.value = playerName.value || '';

  modal.classList.remove('hidden');
  setTimeout(() => playerName.focus(), 100);
}

function closeModal() {
  modal.classList.add('hidden');
}

// ========================
// Score submission
// ========================
submitForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = playerName.value.trim().slice(0, 16) || 'ANON';
  const acc  = state.spawned === 0 ? 0 : (state.hits / state.spawned) * 100;
  const hps  = state.hits / CONFIG.roundDuration;

  const payload = {
    name,
    score:    state.score,
    accuracy: +acc.toFixed(1),
    hps:      +hps.toFixed(2),
  };

  try {
    const res = await fetch(`${API}/score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Bad response');
    submitForm.classList.add('hidden');
    const ok = document.createElement('div');
    ok.className = 'submitted';
    ok.textContent = '✓ Score submitted';
    submitForm.parentNode.insertBefore(ok, submitForm.nextSibling);
    loadLeaderboard();
  } catch (err) {
    alert('Could not submit score. Is the backend running?');
    console.error(err);
  }
});

// ========================
// Leaderboard
// ========================
async function loadLeaderboard() {
  try {
    const res = await fetch(`${API}/leaderboard`);
    if (!res.ok) throw new Error('Bad response');
    const data = await res.json();
    renderLeaderboard(data);
  } catch (err) {
    console.warn('Leaderboard fetch failed:', err);
    renderLeaderboard([]);
  }
}

function renderLeaderboard(rows) {
  leaderboardEl.innerHTML = '';
  if (!rows.length) {
    leaderboardEmpty.classList.remove('hidden');
    return;
  }
  leaderboardEmpty.classList.add('hidden');
  rows.forEach((row, i) => {
    const li = document.createElement('li');
    li.innerHTML = `
      <span class="rank">#${i + 1}</span>
      <span class="name">${escapeHTML(row.name)}</span>
      <span class="score">${row.score}</span>
      <span>${row.accuracy}%</span>
      <span>${row.hps}</span>
    `;
    leaderboardEl.appendChild(li);
  });
}

// ========================
// Utilities
// ========================
function randBetween(a, b) { return a + Math.random() * (b - a); }

function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// ========================
// Init
// ========================
initPointerLock();
initSettingsUI();
resizeXhairCanvas();
loadLeaderboard();
