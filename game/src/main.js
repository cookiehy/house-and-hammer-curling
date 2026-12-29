// House & Hammer — a complete curling match on one sheet of ice.
// You (red) play four ends against the house skip (yellow), six stones each
// per end. Aim with the mouse, hold to charge, release to throw, choose the
// curl with Q/E, and sweep with Space (or hold the mouse) while your stone
// slides: sweeping makes it run farther and straighter. Stones that stop
// short of the far hog line are burned; stones past the back line are out.
// Closest stone to the button scores one for every stone nearer than the
// other team's best. The team scored against takes the hammer next end.
//
// Everything is drawn from code on one canvas; sound is synthesised with
// WebAudio. No assets, no network. ?shot=start|play|end stages a still
// scene for screenshots.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = 1280, H = 720;
canvas.width = W; canvas.height = H;

const SHEET = { x: 70, y: 96, w: 1140, h: 528 };
const HOUSE = { x: 1032, y: 360 };
const RINGS = [148, 98, 52, 17];
const HACK = { x: 178, y: 360 };
const HOG_FAR = 806;          // a stone must cross this line to stay in play
const BACK_LINE = 1196;       // past this, a stone is out
const STONE_R = 16;
const STONES_PER_END = 6;
const ENDS = 4;
const FRICTION = 68;          // px/s^2 of ice drag
const TEAMS = [
  { name: 'You', short: 'RED', main: '#d7263d', dark: '#8f1626', light: '#ff8fa0' },
  { name: 'House skip', short: 'YEL', main: '#f4b41a', dark: '#a97a08', light: '#ffe29a' },
];

let mode = 'title';           // title | aim | charge | slide | aiWait | endScore | over | paused
let stones = [];              // {x,y,vx,vy,team,spin,angle,dead,moving}
let trail = [];               // brush marks {x,y,life,side}
let sparks = [];              // ice spray particles
let end = 1, hammer = 1;      // the house skip starts with last stone
let thrown = [0, 0];
let score = [0, 0];
let endScores = [];
let turn = 0;                 // team to throw next
let active = null;            // stone currently sliding
let aimAngle = 0, spin = 1;   // spin: +1 curls down-sheet right, -1 left
let power = 0, powerDir = 1;
let mouse = { x: HOUSE.x, y: HOUSE.y, down: false };
let sweepHeld = false;
let message = '', messageUntil = 0;
let aiTimer = 0, settleTimer = 0;
let muted = false, help = false;
let lastTime = performance.now();
let shotMode = new URLSearchParams(location.search).get('shot');

function say(text, seconds = 2.6) {
  message = text;
  messageUntil = performance.now() + seconds * 1000;
  statusEl.textContent = text;
}

// ---------- sound (synthesised, starts on first input) ----------
let audio = null;
function ensureAudio() {
  if (audio || muted) return;
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; }
}
function tone(freq, dur, type = 'sine', gain = 0.12, slideTo = null) {
  if (!audio || muted) return;
  const t = audio.currentTime;
  const osc = audio.createOscillator(), g = audio.createGain();
  osc.type = type; osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(audio.destination);
  osc.start(t); osc.stop(t + dur);
}
function noiseBurst(dur, gain = 0.1, freq = 900) {
  if (!audio || muted) return;
  const t = audio.currentTime;
  const len = Math.max(1, Math.floor(audio.sampleRate * dur));
  const buffer = audio.createBuffer(1, len, audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = audio.createBufferSource(); src.buffer = buffer;
  const filter = audio.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = freq;
  const g = audio.createGain(); g.gain.value = gain;
  src.connect(filter).connect(g).connect(audio.destination);
  src.start(t);
}
const sfx = {
  release() { noiseBurst(0.35, 0.05, 500); },
  clack(strength) { tone(180 + strength * 240, 0.09, 'triangle', 0.08 + strength * 0.12); noiseBurst(0.06, 0.08, 2400); },
  sweep() { noiseBurst(0.16, 0.035, 1600); },
  score() { tone(660, 0.18, 'sine', 0.12); setTimeout(() => tone(880, 0.24, 'sine', 0.12), 130); },
  burn() { tone(220, 0.3, 'sawtooth', 0.05, 140); },
};

// ---------- match flow ----------
function resetMatch() {
  end = 1; hammer = 1; score = [0, 0]; endScores = [];
  startEnd();
}
function startEnd() {
  stones = []; trail = []; sparks = [];
  thrown = [0, 0]; active = null;
  turn = 1 - hammer;                       // hammer team throws last
  mode = turn === 0 ? 'aim' : 'aiWait';
  aiTimer = 1.1;
  say(`End ${end} of ${ENDS} — ${TEAMS[hammer].name} ${hammer === 0 ? 'have' : 'has'} the hammer`, 3);
}
function stonesLeft(team) { return STONES_PER_END - thrown[team]; }
function endFinished() { return thrown[0] >= STONES_PER_END && thrown[1] >= STONES_PER_END; }

function throwStone(team, angle, speed, stoneSpin) {
  const stone = {
    x: HACK.x, y: HACK.y,
    vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
    team, spin: stoneSpin, angle: 0, dead: false, moving: true, swept: 0,
  };
  stones.push(stone);
  thrown[team]++;
  active = stone;
  mode = 'slide';
  settleTimer = 0;
  sfx.release();
}

function aiThrow() {
  // The skip reads the house: take out your counting stone, guard a lead,
  // or draw to the button. Aim error grows when the shot is ambitious.
  const live = stones.filter(s => !s.dead);
  const mine = live.filter(s => s.team === 1);
  const yours = live.filter(s => s.team === 0);
  const dist = s => Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y);
  const yourBest = yours.sort((a, b) => dist(a) - dist(b))[0];
  const myBest = mine.sort((a, b) => dist(a) - dist(b))[0];
  let tx = HOUSE.x, ty = HOUSE.y, speed;
  const lastStone = stonesLeft(1) === 1;
  if (yourBest && dist(yourBest) < RINGS[0] && (!myBest || dist(yourBest) < dist(myBest))) {
    tx = yourBest.x; ty = yourBest.y;                       // takeout weight
    speed = speedToReach(tx) * 1.22;
  } else if (myBest && dist(myBest) < 60 && !lastStone) {
    tx = HOUSE.x - 190; ty = HOUSE.y + (myBest.y > HOUSE.y ? -46 : 46);  // guard
    speed = speedToReach(tx) * 0.99;
  } else {
    tx = HOUSE.x + (Math.random() * 36 - 18);
    ty = HOUSE.y + (Math.random() * 44 - 22);
    speed = speedToReach(tx) * (0.985 + Math.random() * 0.03);
  }
  const stoneSpin = ty >= HOUSE.y ? -1 : 1;
  const angle = Math.atan2(ty - HACK.y, tx - HACK.x) + (Math.random() - 0.5) * 0.012;
  speed *= 1 + (Math.random() - 0.5) * 0.035;
  throwStone(1, angle, speed, stoneSpin);
  say('The house skip delivers…', 1.6);
}
function speedToReach(x) {
  // v^2 = 2 * friction * distance, with a little extra for the curl path.
  return Math.sqrt(2 * FRICTION * Math.max(60, x - HACK.x)) * 1.015;
}

function afterSlide() {
  // Burn stones that never crossed the far hog line or left the sheet.
  for (const s of stones) {
    if (s.dead) continue;
    if (s.x < HOG_FAR || s.x > BACK_LINE || s.y < SHEET.y + 6 || s.y > SHEET.y + SHEET.h - 6) {
      if (s === active && s.x < HOG_FAR) { say('Burned — short of the hog line', 2.2); sfx.burn(); }
      s.dead = true;
    }
  }
  active = null;
  if (endFinished()) { scoreEnd(); return; }
  turn = 1 - turn;
  if (stonesLeft(turn) === 0) turn = 1 - turn;
  if (turn === 0) { mode = 'aim'; power = 0; }
  else { mode = 'aiWait'; aiTimer = 1.0; }
}

function scoreEnd() {
  const live = stones.filter(s => !s.dead)
    .map(s => ({ s, d: Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) }))
    .filter(o => o.d < RINGS[0] + STONE_R)
    .sort((a, b) => a.d - b.d);
  let points = 0, winner = -1;
  if (live.length) {
    winner = live[0].s.team;
    for (const o of live) {
      if (o.s.team !== winner) break;
      points++;
    }
  }
  if (winner >= 0) {
    score[winner] += points;
    hammer = 1 - winner;                  // scored against takes the hammer
    say(`End ${end}: ${TEAMS[winner].name} score${winner === 0 ? '' : 's'} ${points}`, 4);
    sfx.score();
  } else {
    say(`End ${end}: blank end — hammer stays with ${TEAMS[hammer].name}`, 4);
  }
  endScores.push(winner >= 0 ? [winner, points] : [-1, 0]);
  mode = end >= ENDS ? 'over' : 'endScore';
  aiTimer = 3.4;
}

// ---------- physics ----------
function stepPhysics(dt) {
  let anyMoving = false;
  for (const s of stones) {
    if (s.dead) continue;
    const speed = Math.hypot(s.vx, s.vy);
    if (speed <= 0) { s.moving = false; continue; }
    anyMoving = true;
    const sweeping = s === active && (
      (s.team === 0 && (sweepHeld || mouse.down)) ||
      (s.team === 1 && s.swept > 0));
    if (s.team === 1 && s === active && Math.random() < dt * 0.7) s.swept = 0.8;
    if (s.swept > 0) s.swept -= dt;
    const drag = FRICTION * (sweeping ? 0.52 : 1);
    // Curl: lateral acceleration grows as the stone slows, like real ice.
    const curl = s.spin * 26 * Math.min(1, 130 / Math.max(speed, 40)) * (sweeping ? 0.35 : 1);
    const px = -s.vy / speed, py = s.vx / speed;   // perpendicular to travel
    s.vx += px * curl * dt;
    s.vy += py * curl * dt;
    const newSpeed = Math.max(0, speed - drag * dt);
    if (newSpeed === 0) { s.vx = 0; s.vy = 0; s.moving = false; }
    else { s.vx *= newSpeed / speed; s.vy *= newSpeed / speed; }
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.angle += s.spin * dt * (0.6 + speed / 260);
    if (sweeping && speed > 30) {
      const ahead = 30;
      trail.push({
        x: s.x + (s.vx / speed) * ahead + (Math.random() * 16 - 8),
        y: s.y + (s.vy / speed) * ahead + (Math.random() * 16 - 8),
        life: 1, side: Math.random() < 0.5 ? -1 : 1,
      });
      if (Math.random() < dt * 14) sfx.sweep();
      for (let i = 0; i < 2; i++) {
        sparks.push({ x: s.x, y: s.y, vx: -s.vx * 0.15 + Math.random() * 40 - 20,
          vy: -s.vy * 0.15 + Math.random() * 40 - 20, life: 0.5 });
      }
    }
    // Side boards: a soft kiss, then the stone is out if it leaves the sheet.
    if (s.y < SHEET.y + STONE_R) { s.y = SHEET.y + STONE_R; s.vy = Math.abs(s.vy) * 0.35; }
    if (s.y > SHEET.y + SHEET.h - STONE_R) { s.y = SHEET.y + SHEET.h - STONE_R; s.vy = -Math.abs(s.vy) * 0.35; }
  }
  // Stone-on-stone: equal masses, elastic, a little energy lost to the clack.
  for (let i = 0; i < stones.length; i++) {
    for (let j = i + 1; j < stones.length; j++) {
      const a = stones[i], b = stones[j];
      if (a.dead || b.dead) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy), min = STONE_R * 2;
      if (d === 0 || d >= min) continue;
      const nx = dx / d, ny = dy / d, overlap = (min - d) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
      const along = rvx * nx + rvy * ny;
      if (along < 0) {
        const impulse = -along * 0.92;
        a.vx -= impulse * nx; a.vy -= impulse * ny;
        b.vx += impulse * nx; b.vy += impulse * ny;
        a.moving = b.moving = true;
        sfx.clack(Math.min(1, Math.abs(along) / 320));
        for (let k = 0; k < 6; k++) {
          sparks.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
            vx: Math.random() * 90 - 45, vy: Math.random() * 90 - 45, life: 0.4 });
        }
      }
    }
  }
  trail = trail.filter(t => (t.life -= dt * 0.25) > 0);
  sparks = sparks.filter(p => {
    p.x += p.vx * dt; p.y += p.vy * dt; return (p.life -= dt) > 0;
  });
  return anyMoving;
}

// ---------- input ----------
function canvasPos(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * W,
    y: (event.clientY - rect.top) / rect.height * H,
  };
}
canvas.addEventListener('pointermove', e => {
  const p = canvasPos(e); mouse.x = p.x; mouse.y = p.y;
});
canvas.addEventListener('pointerdown', e => {
  ensureAudio();
  const p = canvasPos(e); mouse.x = p.x; mouse.y = p.y; mouse.down = true;
  if (mode === 'title') { resetMatch(); return; }
  if (mode === 'over') { mode = 'title'; return; }
  if (mode === 'aim') { mode = 'charge'; power = 0; powerDir = 1; }
});
window.addEventListener('pointerup', () => {
  if (mode === 'charge') {
    const speed = 190 + power * 430;
    throwStone(0, aimAngle, speed, spin);
    say(power > 0.82 ? 'Takeout weight!' : power < 0.42 ? 'A soft draw…' : 'Delivered — sweep with Space!', 1.8);
  }
  mouse.down = false;
});
window.addEventListener('keydown', e => {
  ensureAudio();
  const key = e.key.toLowerCase();
  if (key === ' ') { sweepHeld = true; e.preventDefault(); }
  if (key === 'q' || key === 'a') spin = -1;
  if (key === 'e' || key === 'd') spin = 1;
  if (key === 'm') { muted = !muted; say(muted ? 'Sound off' : 'Sound on', 1.2); }
  if (key === 'h') help = !help;
  if (key === 'r' && mode !== 'title') { resetMatch(); say('New match — good curling!', 2); }
  if (key === 'p') {
    if (mode === 'paused') mode = pausedFrom;
    else if (mode !== 'title' && mode !== 'over') { pausedFrom = mode; mode = 'paused'; }
  }
  if (key === 'enter' && mode === 'title') resetMatch();
  if (key === 'arrowup') aimNudge -= 0.004;
  if (key === 'arrowdown') aimNudge += 0.004;
});
window.addEventListener('keyup', e => {
  if (e.key === ' ') sweepHeld = false;
});
let aimNudge = 0, pausedFrom = 'aim';

// ---------- drawing ----------
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function panel(x, y, w, h, fill = 'rgba(10,26,42,0.82)') {
  roundRect(x, y, w, h, 12);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = 'rgba(160,210,240,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
}
function text(str, x, y, size, color = '#eaf6ff', align = 'left', weight = '600') {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function drawSheet() {
  // Arena boards and crowd darkness around the ice.
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#12283f'); bg.addColorStop(1, '#0a1826');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 90; i++) {           // distant crowd specks
    const x = (i * 173) % W, y = i % 2 ? 18 + (i * 29) % 52 : H - 62 + (i * 31) % 44;
    ctx.fillStyle = `hsla(${(i * 47) % 360}, 45%, ${38 + (i % 5) * 7}%, 0.5)`;
    ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fill();
  }
  // Ice with a soft sheen and pebbled texture.
  const ice = ctx.createLinearGradient(SHEET.x, 0, SHEET.x + SHEET.w, 0);
  ice.addColorStop(0, '#dceef7'); ice.addColorStop(0.5, '#eef7fc'); ice.addColorStop(1, '#d4e9f4');
  roundRect(SHEET.x, SHEET.y, SHEET.w, SHEET.h, 18);
  ctx.fillStyle = ice; ctx.fill();
  ctx.save();
  roundRect(SHEET.x, SHEET.y, SHEET.w, SHEET.h, 18); ctx.clip();
  for (let i = 0; i < 420; i++) {
    const x = SHEET.x + ((i * 389) % SHEET.w), y = SHEET.y + ((i * 271) % SHEET.h);
    ctx.fillStyle = i % 3 ? 'rgba(255,255,255,0.5)' : 'rgba(150,190,215,0.35)';
    ctx.beginPath(); ctx.arc(x, y, 1.6, 0, Math.PI * 2); ctx.fill();
  }
  // Centre line and hog lines.
  ctx.strokeStyle = 'rgba(90,140,180,0.45)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(SHEET.x, HOUSE.y); ctx.lineTo(SHEET.x + SHEET.w, HOUSE.y); ctx.stroke();
  ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 7;
  for (const x of [330, HOG_FAR]) {
    ctx.beginPath(); ctx.moveTo(x, SHEET.y); ctx.lineTo(x, SHEET.y + SHEET.h); ctx.stroke();
  }
  ctx.fillStyle = 'rgba(192,57,43,0.75)';
  text('HOG LINE', HOG_FAR, SHEET.y + 20, 13, 'rgba(192,57,43,0.8)', 'center', '700');
  // Tee line and back line through the house.
  ctx.strokeStyle = 'rgba(90,140,180,0.6)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(HOUSE.x, SHEET.y); ctx.lineTo(HOUSE.x, SHEET.y + SHEET.h); ctx.stroke();
  ctx.strokeStyle = 'rgba(40,90,140,0.8)'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(BACK_LINE, SHEET.y); ctx.lineTo(BACK_LINE, SHEET.y + SHEET.h); ctx.stroke();
  // The house: blue, white, red rings and the button.
  const ringColors = ['#2e6fb7', '#f4f9fc', '#d7263d', '#f4f9fc'];
  RINGS.forEach((r, i) => {
    ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, r, 0, Math.PI * 2);
    ctx.fillStyle = ringColors[i]; ctx.fill();
    ctx.strokeStyle = 'rgba(30,70,110,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
  });
  ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#123a5c'; ctx.fill();
  // The hack.
  ctx.fillStyle = '#274b63';
  roundRect(HACK.x - 26, HACK.y - 30, 12, 60, 5); ctx.fill();
  ctx.fillStyle = '#3d6a8a';
  roundRect(HACK.x - 26, HACK.y - 30, 12, 12, 5); ctx.fill();
  roundRect(HACK.x - 26, HACK.y + 18, 12, 12, 5); ctx.fill();
  ctx.restore();
  roundRect(SHEET.x, SHEET.y, SHEET.w, SHEET.h, 18);
  ctx.strokeStyle = '#7fb2d4'; ctx.lineWidth = 3; ctx.stroke();
}

function drawTrailAndSparks() {
  for (const t of trail) {
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.rotate(t.side * 0.7);
    ctx.globalAlpha = Math.max(0, t.life) * 0.55;
    ctx.fillStyle = '#8fc3e2';
    roundRect(-15, -4, 30, 8, 4); ctx.fill();
    ctx.globalAlpha = Math.max(0, t.life) * 0.8;
    ctx.fillStyle = '#ffffff';
    roundRect(-13, -2, 26, 4, 2); ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  for (const p of sparks) {
    ctx.globalAlpha = Math.max(0, p.life * 1.6);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(p.x, p.y, 2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawStone(s) {
  if (s.dead) return;
  const team = TEAMS[s.team];
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.beginPath(); ctx.ellipse(3, 5, STONE_R, STONE_R * 0.82, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(30,60,90,0.28)'; ctx.fill();
  const body = ctx.createRadialGradient(-5, -6, 3, 0, 0, STONE_R + 2);
  body.addColorStop(0, '#9fb4c0'); body.addColorStop(0.55, '#5d7482'); body.addColorStop(1, '#33454f');
  ctx.beginPath(); ctx.arc(0, 0, STONE_R, 0, Math.PI * 2);
  ctx.fillStyle = body; ctx.fill();
  ctx.strokeStyle = 'rgba(20,40,55,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, STONE_R * 0.78, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 2; ctx.stroke();
  // Coloured top and handle, turning with the stone's rotation.
  ctx.rotate(s.angle);
  ctx.beginPath(); ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
  ctx.fillStyle = team.main; ctx.fill();
  ctx.strokeStyle = team.dark; ctx.lineWidth = 1.5; ctx.stroke();
  roundRect(-9, -3.4, 18, 6.8, 3.4);
  ctx.fillStyle = team.light; ctx.fill();
  ctx.strokeStyle = team.dark; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, Math.PI * 2);
  ctx.fillStyle = team.dark; ctx.fill();
  ctx.restore();
  if (s === active && s.moving) {
    ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R + 6, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2;
    ctx.setLineDash([5, 5]); ctx.stroke(); ctx.setLineDash([]);
  }
}

function drawBroom(x, y, angle) {
  ctx.save();
  ctx.translate(x, y); ctx.rotate(angle);
  ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-44, -34); ctx.stroke();
  ctx.fillStyle = '#e8c766';
  roundRect(-16, -6, 32, 12, 4); ctx.fill();
  ctx.strokeStyle = '#b8933a'; ctx.lineWidth = 1.5; ctx.stroke();
  for (let i = -12; i <= 12; i += 6) {
    ctx.beginPath(); ctx.moveTo(i, 6); ctx.lineTo(i, 12); ctx.stroke();
  }
  ctx.restore();
}

function drawAim() {
  if (mode !== 'aim' && mode !== 'charge') return;
  // Predicted path with the chosen curl, fading as friction wins.
  let x = HACK.x, y = HACK.y;
  const speed = mode === 'charge' ? 190 + power * 430 : 340;
  let vx = Math.cos(aimAngle) * speed, vy = Math.sin(aimAngle) * speed;
  const dt = 1 / 30;
  ctx.fillStyle = 'rgba(18,58,92,0.75)';
  for (let i = 0; i < 150; i++) {
    const sp = Math.hypot(vx, vy);
    if (sp < 26) break;
    const curl = spin * 26 * Math.min(1, 130 / Math.max(sp, 40));
    vx += (-vy / sp) * curl * dt;
    vy += (vx / sp) * curl * dt;
    const ns = Math.max(0, sp - FRICTION * dt);
    vx *= ns / sp; vy *= ns / sp;
    x += vx * dt; y += vy * dt;
    if (i % 3 === 0) {
      ctx.globalAlpha = Math.max(0.12, 0.85 - i / 190);
      ctx.beginPath(); ctx.arc(x, y, 3.4, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.beginPath(); ctx.arc(x, y, STONE_R, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(215,38,61,0.85)'; ctx.lineWidth = 2.5;
  ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]);
  // Stone waiting in the hack.
  drawStone({ x: HACK.x, y: HACK.y, team: 0, angle: spin * 0.5, dead: false, moving: false });
  text(spin > 0 ? 'curl ↷ (Q/E)' : 'curl ↶ (Q/E)', HACK.x, HACK.y + 52, 15, '#123a5c', 'center', '700');
  if (mode === 'charge') {
    panel(HACK.x - 90, HACK.y + 76, 180, 30);
    const grad = ctx.createLinearGradient(HACK.x - 82, 0, HACK.x + 82, 0);
    grad.addColorStop(0, '#57c785'); grad.addColorStop(0.62, '#f4b41a'); grad.addColorStop(1, '#d7263d');
    roundRect(HACK.x - 82, HACK.y + 83, 164 * power, 16, 8);
    ctx.fillStyle = grad; ctx.fill();
    text('POWER', HACK.x, HACK.y + 66, 12, '#bfe0f2', 'center', '700');
  }
}

function drawHUD() {
  panel(24, 18, 430, 62);
  text(`END ${Math.min(end, ENDS)} / ${ENDS}`, 44, 38, 17, '#8fd0f2', 'left', '800');
  text(`HAMMER: ${TEAMS[hammer].name.toUpperCase()} 🔨`, 44, 62, 15, '#ffe29a', 'left', '700');
  // Scoreboard with per-end results.
  panel(826, 18, 430, 62);
  TEAMS.forEach((team, i) => {
    const y = 36 + i * 26;
    ctx.beginPath(); ctx.arc(852, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = team.main; ctx.fill();
    text(team.name, 870, y, 16, '#eaf6ff', 'left', '700');
    for (let e = 0; e < ENDS; e++) {
      const r = endScores[e];
      const label = r ? (r[0] === i ? String(r[1]) : '0') : '·';
      text(label, 1006 + e * 34, y, 16, r && r[0] === i ? '#ffe29a' : '#9fc4da', 'center', '700');
    }
    text(String(score[i]), 1218, y, 24, '#ffffff', 'center', '800');
  });
  text('TOTAL', 1218, 22, 10, '#8fd0f2', 'center', '700');
  // Stones remaining, as little handles along the bottom.
  panel(24, H - 66, 430, 48);
  TEAMS.forEach((team, i) => {
    const y = H - 52 + i * 24;
    text(team.short, 42, y, 13, '#bfe0f2', 'left', '800');
    for (let k = 0; k < STONES_PER_END; k++) {
      const used = k < thrown[i];
      ctx.beginPath(); ctx.arc(104 + k * 30, y, 10, 0, Math.PI * 2);
      ctx.fillStyle = used ? 'rgba(120,150,170,0.35)' : team.main; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.2; ctx.stroke();
    }
    if (hammer === i) text('🔨', 104 + STONES_PER_END * 30 + 12, y, 16, '#ffe29a', 'left');
  });
  const hint = mode === 'aim' ? 'Mouse aims · hold mouse to charge · Q/E curl'
    : mode === 'charge' ? 'Release to throw!'
    : mode === 'slide' && active && active.team === 0 ? 'Hold SPACE to sweep — farther and straighter!'
    : mode === 'slide' ? 'Watch it curl…'
    : 'H help · P pause · R new match · M mute';
  panel(826, H - 66, 430, 48);
  text(hint, 1041, H - 42, 15, '#d9eefb', 'center', '600');
  if (message && performance.now() < messageUntil) {
    panel(W / 2 - 178, 18, 356, 44, 'rgba(13,42,66,0.88)');
    text(message, W / 2, 40, 16, '#ffffff', 'center', '700');
  }
}

function drawTitle() {
  ctx.fillStyle = 'rgba(7,22,38,0.62)';
  ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 360, 128, 720, 430, 'rgba(10,30,50,0.94)');
  text('HOUSE & HAMMER', W / 2, 196, 58, '#ffffff', 'center', '900');
  text('a curling match in four ends', W / 2, 242, 21, '#8fd0f2', 'center', '600');
  const lines = [
    'You are red. The house skip is yellow and starts with the hammer.',
    'Aim with the mouse, hold to charge the throw, release to deliver.',
    'Q / E chooses the curl. Hold SPACE while your stone slides to sweep:',
    'sweeping makes it run farther and straighter.',
    'Closest stone to the button scores — one for each stone that beats',
    'the other team’s best. Short of the hog line is burned.',
  ];
  lines.forEach((line, i) => text(line, W / 2, 292 + i * 30, 18, '#d9eefb', 'center', '500'));
  const pulse = 0.75 + Math.sin(performance.now() / 320) * 0.25;
  ctx.globalAlpha = pulse;
  text('Click or press Enter to play', W / 2, 512, 24, '#ffe29a', 'center', '800');
  ctx.globalAlpha = 1;
}

function drawOver() {
  ctx.fillStyle = 'rgba(7,22,38,0.6)';
  ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 320, 190, 640, 320, 'rgba(10,30,50,0.95)');
  const won = score[0] > score[1], tied = score[0] === score[1];
  text(tied ? 'A PEEL-OUT DRAW' : won ? 'YOU TAKE THE HOUSE! 🏆' : 'THE SKIP KEEPS THE HOUSE',
    W / 2, 268, 36, '#ffffff', 'center', '900');
  text(`Final score  ${score[0]} — ${score[1]}`, W / 2, 330, 30, '#ffe29a', 'center', '800');
  text(won ? 'Last stone, best stone. Good curling!' : tied ? 'Honours even on the sheet.' : 'The hammer told in the end.',
    W / 2, 378, 19, '#d9eefb', 'center', '500');
  text('Click for the title screen · R for a rematch', W / 2, 446, 18, '#8fd0f2', 'center', '700');
}

function drawHelp() {
  panel(W / 2 - 330, 150, 660, 400, 'rgba(10,30,50,0.96)');
  text('HOW TO CURL', W / 2, 196, 30, '#ffffff', 'center', '900');
  const lines = [
    'Mouse — aim.  Hold mouse — charge power.  Release — throw.',
    'Q / E or A / D — choose which way the stone curls.',
    'SPACE (held) — sweep your sliding stone: farther, straighter.',
    'Arrow keys — nudge the aim.  P — pause.  R — new match.  M — mute.',
    '',
    'Six stones each per end, four ends. The hammer team throws last.',
    'Only stones in the house can score; the closest team counts every',
    'stone nearer the button than the other team’s best.',
    'A stone stopping short of the far hog line is burned and removed.',
    'Takeouts and guards are legal — knock theirs out, hide yours.',
  ];
  lines.forEach((line, i) => text(line, W / 2, 242 + i * 30, 17, '#d9eefb', 'center', '500'));
  text('Press H to close', W / 2, 522, 16, '#8fd0f2', 'center', '700');
}

// ---------- staged scenes for screenshots ----------
function stageShot(kind) {
  end = kind === 'end' ? 3 : 2;
  hammer = 0;
  score = kind === 'end' ? [4, 3] : [2, 2];
  endScores = [[0, 2], [1, 2]];
  if (kind === 'end') endScores.push([0, 2]);
  thrown = [4, 4];
  const put = (x, y, team, angle = 0.6) =>
    stones.push({ x, y, vx: 0, vy: 0, team, spin: 1, angle, dead: false, moving: false, swept: 0 });
  stones = [];
  put(HOUSE.x - 24, HOUSE.y - 30, 0, 0.4);
  put(HOUSE.x + 46, HOUSE.y + 38, 1, 1.2);
  put(HOUSE.x - 78, HOUSE.y + 54, 1, 2.1);
  put(HOUSE.x + 8, HOUSE.y + 92, 0, 2.8);
  put(HOUSE.x - 196, HOUSE.y - 12, 0, 1.7);       // guard
  put(HOUSE.x - 150, HOUSE.y + 96, 1, 0.2);
  if (kind === 'play') {
    const sliding = { x: 700, y: 318, vx: 210, vy: 26, team: 0, spin: 1,
      angle: 0.9, dead: false, moving: true, swept: 0 };
    stones.push(sliding);
    active = sliding;
    for (let i = 0; i < 46; i++) {
      trail.push({ x: 716 + i * 2.6, y: 300 + Math.sin(i / 5) * 17 + i * 0.55,
        life: 1 - i / 70, side: i % 2 ? 1 : -1 });
      trail.push({ x: 712 + i * 2.6, y: 342 + Math.cos(i / 5) * 15 + i * 0.55,
        life: 1 - i / 80, side: i % 2 ? -1 : 1 });
    }
    mode = 'slide';
    say('Sweep! Sweep! — hold SPACE', 60);
  } else if (kind === 'end') {
    thrown = [6, 6];
    mode = 'endScore';
    say('End 3: You score 2', 60);
  } else {
    mode = 'title';
    thrown = [0, 0];
  }
}

// ---------- main loop ----------
function frame(now) {
  const dt = Math.min(0.033, (now - lastTime) / 1000);
  lastTime = now;
  if (!shotMode && mode !== 'paused') {
    if (mode === 'aim' || mode === 'charge') {
      aimAngle = Math.atan2(mouse.y - HACK.y, Math.max(60, mouse.x - HACK.x)) + aimNudge;
      aimAngle = Math.max(-0.34, Math.min(0.34, aimAngle));
    }
    if (mode === 'charge') {
      power += powerDir * dt * 0.85;
      if (power >= 1) { power = 1; powerDir = -1; }
      if (power <= 0) { power = 0; powerDir = 1; }
    }
    if (mode === 'aiWait') {
      aiTimer -= dt;
      if (aiTimer <= 0) aiThrow();
    }
    if (mode === 'slide') {
      const moving = stepPhysics(dt);
      if (!moving) {
        settleTimer += dt;
        if (settleTimer > 0.55) afterSlide();
      } else settleTimer = 0;
    } else {
      trail = trail.filter(t => (t.life -= dt * 0.25) > 0);
    }
    if (mode === 'endScore') {
      aiTimer -= dt;
      if (aiTimer <= 0) { end++; startEnd(); }
    }
  }
  drawSheet();
  drawTrailAndSparks();
  for (const s of stones) drawStone(s);
  if (mode === 'slide' && active && active.moving && active.team === 0 && (sweepHeld || mouse.down || shotMode === 'play')) {
    const sp = Math.hypot(active.vx, active.vy) || 1;
    drawBroom(active.x + active.vx / sp * 42, active.y + active.vy / sp * 42,
      Math.atan2(active.vy, active.vx) + Math.sin(now / 60) * 0.35);
  }
  drawAim();
  drawHUD();
  if (mode === 'title') drawTitle();
  if (mode === 'over') drawOver();
  if (mode === 'paused') {
    ctx.fillStyle = 'rgba(7,22,38,0.55)'; ctx.fillRect(0, 0, W, H);
    text('PAUSED — press P to resume', W / 2, H / 2, 34, '#ffffff', 'center', '900');
  }
  if (help) drawHelp();
  requestAnimationFrame(frame);
}

if (shotMode) stageShot(shotMode);
requestAnimationFrame(frame);
