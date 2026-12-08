'use strict';
const $ = (s) => document.querySelector(s),
  canvas = $('canvas'),
  c = canvas.getContext('2d');
const art = RiftfallRender.create({ platforms });
const fx = [];
let cam = null;
const connected = document.documentElement.dataset.connected === 'true';
const mode = $('select'),
  start = $('#start'),
  statusLine = $('#status'),
  overlay = $('.overlay');
const cards = [...document.querySelectorAll('.card')];
let b = createBout(),
  delivery = '',
  error = '',
  launching = false,
  sound,
  muted = true,
  lastCue = -1;
const masks = [0, 0],
  sent = [0, 0],
  inFlight = [0, 0],
  queues = [Promise.resolve(), Promise.resolve()];
if (connected) {
  mode.value = 'local';
  mode.disabled = true;
}
function modeLabels() {
  $('#p2').textContent = mode.value === 'cpu' ? 'CPU' : 'P2';
  $('#keys2').hidden = mode.value === 'cpu';
}
mode.onchange = modeLabels;
modeLabels();
async function post(path) {
  const r = await fetch('/control/' + path, {
    method: 'POST',
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw Error(await r.text());
}
function setMask(i, mask, renew = false) {
  masks[i] = mask;
  if (!connected) {
    input(b, i, mask);
    return;
  }
  if (b.phase !== 'fight' || (sent[i] === mask && !renew)) return;
  sent[i] = mask;
  inFlight[i]++;
  queues[i] = queues[i]
    .then(async () => {
      await post(i + '/' + mask);
      error = '';
    })
    .catch((e) => {
      sent[i] = -1;
      error = e.message;
    })
    .finally(() => {
      inFlight[i]--;
    });
}
if (connected)
  setInterval(() => {
    masks.forEach((mask, i) => {
      if (!inFlight[i] && (mask || sent[i] !== mask)) setMask(i, mask, true);
    });
  }, 300);
const keys = [
  'KeyA',
  'KeyD',
  'KeyW',
  'KeyF',
  'ShiftLeft',
  'KeyS',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'Slash',
  'ShiftRight',
  'ArrowDown',
];
function press(k, on) {
  const i = Math.floor(k / 6),
    bit = 1 << (k % 6);
  if (i === 1 && mode.value === 'cpu') return;
  setMask(i, on ? masks[i] | bit : masks[i] & ~bit);
}
for (const type of ['keydown', 'keyup'])
  window.addEventListener(type, (e) => {
    const k = keys.indexOf(e.code);
    if (k < 0 || e.target === mode || ['ready', 'finished'].includes(b.phase))
      return;
    e.preventDefault();
    if (!e.repeat) press(k, type === 'keydown');
  });
window.addEventListener('blur', () => {
  setMask(0, 0);
  setMask(1, 0);
});
document.querySelectorAll('[data-key]').forEach((el) => {
  el.onpointerdown = (e) => {
    el.setPointerCapture(e.pointerId);
    press(+el.dataset.key, true);
  };
  el.onlostpointercapture = () => press(+el.dataset.key, false);
});
$('#sound').onclick = () => {
  sound ??= new AudioContext();
  sound.resume();
  muted = !muted;
  $('#sound').textContent = muted ? 'Sound off' : 'Sound on';
  $('#sound').setAttribute('aria-pressed', String(!muted));
};
function cue(out) {
  if (muted || !sound) return;
  const o = sound.createOscillator(),
    gain = sound.createGain(),
    now = sound.currentTime;
  o.type = out ? 'triangle' : 'sawtooth';
  o.frequency.setValueAtTime(out ? 420 : 150, now);
  o.frequency.exponentialRampToValueAtTime(40, now + 0.18);
  gain.gain.setValueAtTime(0.09, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
  o.connect(gain).connect(sound.destination);
  o.start();
  o.stop(now + 0.24);
}
start.onclick = async () => {
  error = '';
  lastCue = -1;
  masks.fill(0);
  sent.fill(0);
  if (connected) {
    launching = true;
    try {
      await post('start');
    } catch (e) {
      error = e.message;
    } finally {
      launching = false;
    }
  } else {
    b = createBout();
    b.phase = 'countdown';
  }
  start.blur();
};
async function poll() {
  try {
    const r = await fetch('/state', {
      cache: 'no-store',
      signal: AbortSignal.timeout(2000),
    });
    if (!r.ok) throw Error();
    const s = await r.json();
    const wasFighting = b.phase === 'fight';
    b = s.bout;
    if (!wasFighting && b.phase === 'fight')
      masks.forEach((mask, i) => setMask(i, mask));
    delivery = s.delivery;
    if (error === 'Game host unavailable') error = '';
  } catch {
    error = 'Game host unavailable';
  }
  setTimeout(poll, 25);
}
if (connected) poll();
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let last = performance.now(),
  carry = 0;
function paint(now) {
  if (!connected) {
    carry += Math.min(0.1, (now - last) / 1000) * tickRate;
    while (carry >= 1) {
      if (b.phase === 'fight' && mode.value === 'cpu') input(b, 1, cpu(b));
      advance(b);
      carry--;
    }
  }
  last = now;
  RiftfallRender.collect(fx, b);
  if (b.effect && lastCue !== b.effect.tick) {
    cue(b.effect.type === 'out');
    lastCue = b.effect.tick;
  }
  cam = RiftfallRender.cameraStep(reduceMotion.matches ? null : cam, b, fx);
  if (reduceMotion.matches) cam = { x: 480, y: 230, zoom: 1 };
  c.setTransform(canvas.width / 960, 0, 0, canvas.height / 460, 0, 0);
  art.draw(c, reduceMotion.matches ? { ...b, freeze: 0 } : b, fx, cam, now);
  cards.forEach((el, i) => {
    const p = b.fighters[i];
    el.querySelector('strong').textContent = p.damage + '%';
    el.querySelector('i').textContent =
      '◆'.repeat(p.stocks) + '◇'.repeat(2 - p.stocks);
    el.querySelector('i').setAttribute('aria-label', p.stocks + ' lives');
  });
  const finished = b.phase === 'finished',
    outcome = finished ? finishEvent(b).outcome : null;
  const headline =
    b.phase === 'countdown'
      ? String(Math.ceil((120 - b.ticks) / 60))
      : finished
        ? outcome === 'draw'
          ? 'DRAW'
          : (outcome === 'first' ? 'FALCON' : 'ZANTA') + ' WINS'
        : '';
  if (overlay.dataset.label !== headline) {
    overlay.dataset.label = headline;
    overlay.replaceChildren();
    if (headline) {
      const h = document.createElement('strong');
      h.textContent = headline;
      overlay.append(h);
    }
  }
  start.disabled =
    launching ||
    !(
      b.phase === 'ready' ||
      (finished && (!connected || delivery === 'Replay ready'))
    );
  start.textContent = finished
    ? outcome === 'draw'
      ? 'Replay fight'
      : 'Rematch'
    : b.phase === 'fight'
      ? 'Fight live'
      : 'Start fight';
  mode.disabled = connected || !(b.phase === 'ready' || finished);
  const msg =
    error ||
    (finished
      ? (outcome === 'draw'
          ? 'Double knockout · replay required'
          : 'Final ring-out') + (delivery ? ' · ' + delivery : '')
      : b.phase === 'fight'
        ? 'Higher damage sends fighters farther.'
        : b.phase === 'countdown'
          ? 'Get ready'
          : 'Knock your rival off the stage twice to win.');
  if (statusLine.textContent !== msg) statusLine.textContent = msg;
  requestAnimationFrame(paint);
}
requestAnimationFrame(paint);
