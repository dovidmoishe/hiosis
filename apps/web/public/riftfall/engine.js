// Feet are the origin of each fighter. Platforms catch only descending fighters.
const tickRate = 60;
const platforms = [
  [130, 830, 385],
  [252, 415, 294],
  [545, 708, 294],
];
const maxStocks = 2;
function fighter(i, stocks = maxStocks) {
  return {
    x: i ? 595 : 365,
    y: 385,
    vx: 0,
    vy: 0,
    face: i ? -1 : 1,
    stocks,
    damage: 0,
    jumps: 2,
    cooldown: 0,
    dash: 0,
    dashCooldown: 0,
    swing: 0,
    stun: 0,
    guard: 0,
    mask: 0,
    pressed: 0,
  };
}
function createBout() {
  return {
    phase: 'ready',
    ticks: 0,
    fighters: [fighter(0), fighter(1)],
    freeze: 0,
    effect: null,
  };
}
function input(bout, i, mask) {
  const p = bout.fighters[i];
  p.pressed |= mask & ~p.mask;
  p.mask = mask;
}
function advance(b) {
  if (b.phase === 'countdown') {
    if (++b.ticks >= 120) {
      b.phase = 'fight';
      b.ticks = 0;
    }
    return;
  }
  if (b.phase !== 'fight') return;
  b.ticks++;
  if (b.freeze > 0) {
    b.freeze--;
    return;
  }
  for (const p of b.fighters) {
    const dir = Number(!!(p.mask & 2)) - Number(!!(p.mask & 1));
    if (!p.stun) {
      p.vx += (dir * 5.4 - p.vx) * 0.26;
      if (dir) p.face = dir;
      if (p.pressed & 16 && !p.dashCooldown && !p.swing) {
        p.dash = 7;
        p.dashCooldown = 42;
        p.guard = Math.max(6, p.guard);
      }
      if (p.dash) {
        p.vx = 11 * p.face;
        p.dash--;
      }
      if (p.pressed & 32 && p.y === 294 && !p.vy) {
        p.y += 2;
        p.vy = 2;
      }
      if (p.pressed & 4 && p.jumps) {
        p.vy = -11.9;
        p.jumps--;
      }
      if ((p.mask & 8 || p.pressed & 8) && !p.cooldown && !p.dash) {
        p.swing = 15;
        p.cooldown = 28;
      }
    } else {
      p.stun--;
      p.vx *= 0.982;
    }
    p.pressed = 0;
    const lastY = p.y;
    p.x += p.vx;
    p.vy = Math.min(16, p.vy + 0.52);
    p.y += p.vy;
    for (const [l, r, y] of platforms)
      if (p.x > l - 5 && p.x < r + 5 && lastY <= y && p.y >= y && p.vy >= 0) {
        p.y = y;
        p.vy = 0;
        p.jumps = 2;
        break;
      }
    p.swing = Math.max(0, p.swing - 1);
    p.dashCooldown = Math.max(0, p.dashCooldown - 1);
    p.cooldown = Math.max(0, p.cooldown - 1);
    p.guard = Math.max(0, p.guard - 1);
  }
  const hits = b.fighters.map((p, i) => {
    const q = b.fighters[1 - i],
      dx = (q.x - p.x) * p.face;
    return (
      p.swing === 10 &&
      !q.guard &&
      dx >= -12 &&
      dx < 89 &&
      Math.abs(p.y - q.y) < 54
    );
  });
  hits.forEach((hit, i) => {
    if (!hit) return;
    const p = b.fighters[i],
      q = b.fighters[1 - i];
    q.damage += 18;
    q.vx = p.face * (8 + q.damage * 0.122);
    q.vy = -5 - q.damage * 0.042;
    q.stun = 18 + Math.min(22, (q.damage / 7) | 0);
    b.freeze = 4;
    b.effect = { type: 'hit', x: q.x, y: q.y - 29, tick: b.ticks };
  });
  b.fighters.forEach((p, i) => {
    if (p.x < -35 || p.x > 995 || p.y > 535) {
      b.effect = {
        type: 'out',
        x: Math.max(20, Math.min(940, p.x)),
        y: Math.min(445, p.y),
        tick: b.ticks,
      };
      const fresh = fighter(i, p.stocks - 1);
      fresh.guard = 75;
      fresh.y = 215;
      fresh.mask = p.mask;
      b.fighters[i] = fresh;
    }
  });
  if (b.fighters.some((p) => !p.stocks)) b.phase = 'finished';
}
function finishEvent(b) {
  const stocks = b.fighters.map((p) => p.stocks);
  return {
    stocks,
    outcome:
      stocks[0] === stocks[1]
        ? 'draw'
        : stocks[0] > stocks[1]
          ? 'first'
          : 'second',
  };
}
function cpu(b) {
  const [q, p] = b.fighters;
  const off = p.x < 138 || p.x > 822,
    target = off ? 480 : q.x;
  const dx = target - p.x,
    dy = q.y - p.y;
  let mask =
    Math.abs(dx) > 35 || Math.sign(dx) !== p.face ? (dx > 0 ? 2 : 1) : 0;
  if (
    ((off && p.y > 355) || (dy < -48 && Math.abs(dx) < 205)) &&
    p.vy >= 0 &&
    b.ticks % 12 === 0
  )
    mask |= 4;
  if (dy > 55 && p.y === 294 && !p.vy) mask |= 32;
  if (!off && Math.abs(dx) < 76 && Math.abs(dy) < 55 && b.ticks % 50 < 16)
    mask |= 8;
  return mask;
}
if (typeof module !== 'undefined')
  module.exports = {
    createBout,
    input,
    advance,
    finishEvent,
    tickRate,
    platforms,
    cpu,
  };
