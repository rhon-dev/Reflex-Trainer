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
};

const $ = (id) => document.getElementById(id);

const arena       = $('arena');
const overlay     = $('overlay');
const btnStart    = $('btn-start');
const hudTime     = $('hud-time');
const hudScore    = $('hud-score');
const hudAcc      = $('hud-acc');
const hudCombo    = $('hud-combo');
const comboFill   = $('combo-fill');
const comboLabel  = $('combo-label');

const modal       = $('modal');
const rScore      = $('r-score');
const rAcc        = $('r-acc');
const rHps        = $('r-hps');
const rCombo      = $('r-combo');
const submitForm  = $('submit-form');
const playerName  = $('player-name');
const btnReplay   = $('btn-replay');
const btnClose    = $('btn-close');

const leaderboardEl    = $('leaderboard');
const leaderboardEmpty = $('leaderboard-empty');

const crosshair   = $('crosshair');
const particles   = $('particles');

const state = {
  running:        false,
  startTime:      0,
  endsAt:         0,
  score:          0,
  hits:           0,
  spawned:        0,
  bestCombo:      1,
  comboValue:     0,    // 0..1 (drives bar fill)
  comboMult:      1,    // 1 / 2 / 3
  targets:        new Map(),  // id -> { el, x, y, vx, vy, expiresAt }
  spawnTimer:     null,
  lastFrame:      0,
  rafId:          null,
};

let nextId = 1;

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

  window.addEventListener('resize', resize);
  resize();
  loop();
})();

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

arena.addEventListener('mouseenter', () => {
  if (state.running) crosshair.classList.remove('hidden');
});
arena.addEventListener('mouseleave', () => crosshair.classList.add('hidden'));
window.addEventListener('mousemove', (e) => {
  crosshair.style.left = e.clientX + 'px';
  crosshair.style.top  = e.clientY + 'px';
});

btnStart.addEventListener('click', startCountdown);
btnReplay.addEventListener('click', () => { closeModal(); startCountdown(); });
btnClose.addEventListener('click', closeModal);

function startCountdown() {
  overlay.innerHTML = '';
  overlay.classList.remove('hidden');

  let n = 3;
  const tick = () => {
    overlay.innerHTML = '';
    if (n === 0) {
      overlay.classList.add('hidden');
      startGame();
      return;
    }
    const num = document.createElement('div');
    num.className = 'countdown-num';
    num.textContent = n === 0 ? 'GO' : n;
    overlay.appendChild(num);
    n--;
    setTimeout(tick, 800);
  };
  tick();
}

function startGame() {
  state.running    = true;
  state.startTime  = performance.now();
  state.endsAt     = state.startTime + CONFIG.roundDuration * 1000;
  state.score      = 0;
  state.hits       = 0;
  state.spawned    = 0;
  state.bestCombo  = 1;
  state.comboValue = 0;
  state.comboMult  = 1;
  state.targets.clear();
  arena.querySelectorAll('.target, .float-score, .shockwave').forEach((n) => n.remove());

  arena.classList.add('playing');
  crosshair.classList.remove('hidden');

  updateHUD();

  arena.addEventListener('mousedown', onArenaClick);

  scheduleNextSpawn();
  state.lastFrame = performance.now();
  state.rafId = requestAnimationFrame(loop);
}

function endGame() {
  state.running = false;
  cancelAnimationFrame(state.rafId);
  clearTimeout(state.spawnTimer);
  arena.removeEventListener('mousedown', onArenaClick);
  arena.classList.remove('playing');
  crosshair.classList.add('hidden');

  state.targets.forEach(({ el }) => {
    el.classList.add('expired');
    setTimeout(() => el.remove(), 250);
  });
  state.targets.clear();

  showResults();
}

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
      breakCombo();
      updateHUD();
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

  state.rafId = requestAnimationFrame(loop);
}

function scheduleNextSpawn() {
  if (!state.running) return;
  const delay = randBetween(CONFIG.spawnIntervalMin, CONFIG.spawnIntervalMax);
  state.spawnTimer = setTimeout(() => {
    spawnTarget();
    scheduleNextSpawn();
  }, delay);
}

function spawnTarget() {
  if (!state.running) return;
  const rect = arena.getBoundingClientRect();
  const r = CONFIG.targetSize / 2;
  const x = randBetween(r + 4, rect.width  - r - 4);
  const y = randBetween(r + 4, rect.height - r - 4);

  const angle = Math.random() * Math.PI * 2;
  const vx = Math.cos(angle) * CONFIG.moveSpeed;
  const vy = Math.sin(angle) * CONFIG.moveSpeed;

  const lifespan = randBetween(CONFIG.targetMinLife, CONFIG.targetMaxLife);
  const id = nextId++;

  const el = document.createElement('div');
  el.className = 'target';
  el.style.width  = CONFIG.targetSize + 'px';
  el.style.height = CONFIG.targetSize + 'px';
  el.style.left   = x + 'px';
  el.style.top    = y + 'px';
  el.dataset.id   = id;

  el.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    onTargetHit(id, e);
  });

  arena.appendChild(el);
  state.targets.set(id, {
    el, x, y, vx, vy,
    expiresAt: performance.now() + lifespan,
  });

  state.spawned++;
  updateHUD();
}

function onTargetHit(id, e) {
  const t = state.targets.get(id);
  if (!t) return;

  const rect = t.el.getBoundingClientRect();
  const cx = rect.left + rect.width  / 2;
  const cy = rect.top  + rect.height / 2;
  const dx = e.clientX - cx;
  const dy = e.clientY - cy;
  const dist = Math.hypot(dx, dy);
  const isHead = dist <= CONFIG.headshotRadius;

  state.comboValue = Math.min(1, state.comboValue + CONFIG.comboPerHit);
  refreshCombo();
  state.bestCombo = Math.max(state.bestCombo, state.comboMult);

  const base = isHead ? 2 : 1;
  const gained = base * state.comboMult;
  state.score += gained;
  state.hits  += 1;

  t.el.classList.add(isHead ? 'headshot-hit' : 'body-hit');
  setTimeout(() => t.el.remove(), 350);
  state.targets.delete(id);

  const arenaRect = arena.getBoundingClientRect();
  spawnFloatScore(e.clientX - arenaRect.left, e.clientY - arenaRect.top, gained, isHead);
  spawnShockwave (e.clientX - arenaRect.left, e.clientY - arenaRect.top, isHead);

  updateHUD(true);
}

function onArenaClick() {
  if (!state.running) return;
  arena.classList.remove('miss-flash');
  void arena.offsetWidth;
  arena.classList.add('miss-flash');
  breakCombo();
  updateHUD();
}

function refreshCombo() {
  comboFill.style.width = (state.comboValue * 100) + '%';
  let mult = 1;
  if (state.comboValue >= CONFIG.comboTiers[1]) mult = 3;
  else if (state.comboValue >= CONFIG.comboTiers[0]) mult = 2;
  state.comboMult = mult;
  hudCombo.textContent = 'x' + mult;
  hudCombo.classList.toggle('boost', mult > 1);
  comboLabel.textContent = mult === 1
    ? 'Build combo…'
    : `Combo Multiplier x${mult}`;
}

function breakCombo() {
  state.comboValue = 0;
  state.comboMult = 1;
  refreshCombo();
}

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

function updateHUD(tick = false) {
  hudScore.textContent = state.score;
  const acc = state.spawned === 0 ? 100 : (state.hits / state.spawned) * 100;
  hudAcc.textContent = acc.toFixed(0) + '%';
  if (tick) {
    hudScore.classList.remove('tick'); void hudScore.offsetWidth;
    hudScore.classList.add('tick');
  }
}

function showResults() {
  const elapsedSec = CONFIG.roundDuration;
  const acc = state.spawned === 0 ? 0 : (state.hits / state.spawned) * 100;
  const hps = state.hits / elapsedSec;

  rScore.textContent = state.score;
  rAcc.textContent   = acc.toFixed(1) + '%';
  rHps.textContent   = hps.toFixed(2);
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

submitForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = playerName.value.trim().slice(0, 16) || 'ANON';
  const acc  = state.spawned === 0 ? 0 : (state.hits / state.spawned) * 100;
  const hps  = state.hits / CONFIG.roundDuration;

  const payload = {
    name,
    score: state.score,
    accuracy: +acc.toFixed(1),
    hps: +hps.toFixed(2),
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

function randBetween(a, b) { return a + Math.random() * (b - a); }

function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

loadLeaderboard();
