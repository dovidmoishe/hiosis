'use strict';
// Built from apps/web/public/riftfall/{engine,render}.js plus the film driver. Rebuild, do not edit.
(function () {
if (window.RiftfallFilm) return;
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
'use strict';
// Riftfall's picture. Every frame is a function of the bout, the recent effects, the camera
// and an ambient clock, so the arena page and a seeked film draw the same thing.
(function (root) {
  const W = 960,
    H = 460,
    PAD = 240; // world margin painted around the stage for camera moves
  const palettes = [
    ['#ffbf76', '#eb724c', '#8f3c51', '#f7d9ad'],
    ['#aef6dd', '#50bfc0', '#326489', '#e3f5de'],
  ];
  const blade = ['#ffe2bc', '#d5fff4'];

  function poly(ctx, color, points) {
    ctx.fillStyle = color;
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fill();
  }
  function rect(ctx, x, y, w, h, col) {
    ctx.fillStyle = col;
    ctx.fillRect(x, y, w, h);
  }
  // A seeded value in [0, 1) for particle i, so nothing depends on Math.random.
  const hash = (i, k = 0) => {
    const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  // Each layer is painted once at half resolution over the stage plus its margin.
  function layer(paint) {
    const c = document.createElement('canvas');
    c.width = (W + PAD * 2) / 2;
    c.height = H / 2;
    const g = c.getContext('2d');
    g.translate(PAD / 2, 0);
    paint(g);
    return c;
  }
  function mountain(g, color, base, amp, step, seed) {
    const a = [[-PAD / 2, 230]];
    for (let x = -PAD / 2 - step; x <= W / 2 + PAD / 2 + step; x += step)
      a.push([x, Math.round(base + amp * (0.65 * Math.sin(x * 0.032 + seed) + 0.35 * Math.cos(x * 0.094 + seed)))]);
    poly(g, color, [...a, [W / 2 + PAD / 2, 230]]);
  }
  function shrine(g, x, y, k, lit) {
    const r = (dx, dy, w, h, col) => rect(g, x + dx * k, y + dy * k, w * k, h * k, col);
    const shape = (col, a) => poly(g, col, a.map(([dx, dy]) => [x + dx * k, y + dy * k]));
    r(-11, 0, 22, 22, '#55455f');
    r(-6, 5, 4, 7, lit);
    r(2, 5, 4, 7, lit);
    shape('#473c56', [[-26, 0], [-15, -2], [-4, -9], [0, -15], [5, -9], [17, -2], [25, -3], [21, 2], [-22, 2]]);
    r(-8, -14, 16, 8, '#69536a');
    shape('#53445b', [[-17, -13], [-6, -18], [0, -25], [7, -18], [18, -13], [13, -11], [-14, -11]]);
  }
  function pine(g, x, y, s, col) {
    for (let i = 0; i < 4; i++)
      poly(g, col, [[x, y - s * (5 - i)], [x - s * (i + 1) * 0.5, y - s * (3 - i)], [x + s * (i + 1) * 0.5, y - s * (3 - i)]]);
    rect(g, x - 1, y, 2, 8, '#2b2537');
  }

  function create({ platforms }) {
    const far = layer((g) => {
      mountain(g, '#b07d96', 111, 27, 9, 0);
      mountain(g, '#896f90', 130, 25, 6, 4);
    });
    const mid = layer((g) => {
      mountain(g, '#695b80', 151, 28, 5, 1);
      shrine(g, 96, 129, 1, '#ffb98a');
      shrine(g, 117, 133, 0.6, '#df9b84');
      shrine(g, 364, 134, 0.8, '#ffb98a');
      shrine(g, -60, 140, 0.7, '#df9b84');
      shrine(g, 560, 138, 0.9, '#ffb98a');
    });
    const near = layer((g) => {
      mountain(g, '#554960', 171, 17, 7, 2);
      mountain(g, '#40364f', 195, 23, 5, 9);
      for (let i = 0; i < 60; i++) {
        const x = -PAD / 2 + ((i * 37) % (W / 2 + PAD));
        if (x < 90 || x > 389) pine(g, x, 185 + 8 * Math.sin(i), 5 + (i % 5), i % 3 ? '#312c43' : '#2a2640');
      }
    });
    const gate = layer((g) => {
      const x = 240, y = 152, k = 1.15;
      for (const dx of [-21, 21]) {
        rect(g, x + dx * k, y, 4 * k, 33 * k, '#503744');
        rect(g, x + (dx + 1) * k, y, k, 30 * k, '#b25d50');
      }
      poly(g, '#452f42', [[x - 32 * k, y - 7 * k], [x - 15 * k, y - 4 * k], [x + 16 * k, y - 4 * k], [x + 33 * k, y - 7 * k], [x + 29 * k, y], [x - 29 * k, y]]);
      rect(g, x - 26 * k, y + 4 * k, 55 * k, 3 * k, '#85454a');
    });
    const ground = layer((g) => {
      for (const [left, right, top] of platforms) {
        const l = left / 2, r = right / 2, y = top / 2, w = r - l, h = w > 200 ? 35 : 11;
        poly(g, '#302b42', [[l, y], [r, y], [r - 5, y + 5], [r - 8, y + h * 0.45], [r - w * 0.17, y + h * 0.6], [r - w * 0.25, y + h], [l + w * 0.55, y + h * 0.64], [l + w * 0.38, y + h * 1.16], [l + w * 0.24, y + h * 0.75], [l + 6, y + h * 0.5]]);
        for (let x = l + 7, i = 0; x < r - 7; x += 10, i++) {
          const depth = h * (0.22 + 0.3 * (0.5 + 0.5 * Math.sin(i * 7)));
          poly(g, i % 2 ? '#554153' : '#44364c', [[x, y + 3], [x + 9, y + 3], [x + 6, y + depth], [x + 2, y + depth + 2]]);
        }
        rect(g, l, y, w, 2, '#ffcd95');
        rect(g, l + 2, y + 2, w - 4, 2, '#b57867');
      }
    });

    // Parallax: a layer at depth p moves p as far as the camera and zooms p as much.
    function withDepth(ctx, cam, p, fn) {
      const z = 1 + (cam.zoom - 1) * p;
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.scale(z, z);
      ctx.translate(-(W / 2 + (cam.x - W / 2) * p), -(H / 2 + (cam.y - H / 2) * p));
      fn();
      ctx.restore();
    }
    const blit = (ctx, img) => ctx.drawImage(img, -PAD, 0, W + PAD * 2, H);

    function sky(ctx, time) {
      const s = ctx.createLinearGradient(0, 0, 0, H);
      s.addColorStop(0, '#2e2748');
      s.addColorStop(0.36, '#c9707a');
      s.addColorStop(0.62, '#ffb582');
      s.addColorStop(1, '#8d5e78');
      ctx.fillStyle = s;
      ctx.fillRect(-W, -H, W * 3, H * 3);
      for (let i = 0; i < 46; i++)
        rect(ctx, hash(i, 1) * W, hash(i, 2) * 120, 1.5, 1.5, `rgba(255,236,214,${0.25 + 0.5 * Math.abs(Math.sin(time * 0.0012 + i))})`);
      const sx = 548, sy = 152;
      const glow = ctx.createRadialGradient(sx, sy, 20, sx, sy, 340);
      glow.addColorStop(0, 'rgba(255,214,150,0.55)');
      glow.addColorStop(0.35, 'rgba(255,170,120,0.18)');
      glow.addColorStop(1, 'rgba(255,170,120,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(-W, -H, W * 3, H * 3);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 7; i++) {
        const a = -Math.PI / 2 + (i - 3) * 0.32 + Math.sin(time * 0.00021 + i) * 0.05;
        const ray = ctx.createLinearGradient(sx, sy, sx + Math.cos(a) * 520, sy + Math.sin(a) * 520);
        ray.addColorStop(0, 'rgba(255,220,170,0.10)');
        ray.addColorStop(1, 'rgba(255,220,170,0)');
        poly(ctx, ray, [[sx, sy], [sx + Math.cos(a - 0.06) * 620, sy + Math.sin(a - 0.06) * 620], [sx + Math.cos(a + 0.06) * 620, sy + Math.sin(a + 0.06) * 620]]);
      }
      ctx.restore();
      ctx.imageSmoothingEnabled = false;
      for (let y = -72; y <= 72; y += 2) {
        const w = Math.round(Math.sqrt(72 * 72 - y * y));
        if (y < 20 || y % 12 > 3) rect(ctx, sx - w, sy + y, w * 2, 2, y < 0 ? '#ffe3ad' : '#ffd29a');
      }
      for (let i = 0; i < 9; i++) {
        const x = ((hash(i, 3) * (W + 400) + time * 0.006 * (1 + hash(i, 4))) % (W + 400)) - 200;
        const y = 40 + hash(i, 5) * 110, w = 60 + hash(i, 6) * 110;
        rect(ctx, x, y, w, 4, 'rgba(255,214,176,0.32)');
        rect(ctx, x + w * 0.2, y - 4, w * 0.5, 4, 'rgba(255,214,176,0.22)');
      }
    }
    function fog(ctx, y0, alpha) {
      const f = ctx.createLinearGradient(0, y0, 0, H);
      f.addColorStop(0, 'rgba(255,170,140,0)');
      f.addColorStop(1, `rgba(255,170,140,${alpha})`);
      ctx.fillStyle = f;
      ctx.fillRect(-PAD, y0, W + PAD * 2, H - y0 + 60);
    }
    function lanterns(ctx, time) {
      for (const [x, y] of [[452, 334], [508, 334]]) {
        const flick = 0.85 + 0.15 * Math.sin(time * 0.013 + x);
        const g = ctx.createRadialGradient(x, y, 2, x, y, 46);
        g.addColorStop(0, `rgba(255,190,120,${0.75 * flick})`);
        g.addColorStop(1, 'rgba(255,150,100,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - 50, y - 50, 100, 100);
        rect(ctx, x - 5, y - 8, 10, 14, '#ffcf8f');
        rect(ctx, x - 5, y - 10, 10, 2, '#5a3340');
      }
    }

    function platformBelow(p) {
      let best = null;
      for (const [l, r, y] of platforms)
        if (p.x > l - 5 && p.x < r + 5 && y >= p.y - 1 && (!best || y < best)) best = y;
      return best;
    }
    function shadow(ctx, p) {
      const y = platformBelow(p);
      if (y == null) return;
      const h = Math.min(1, (y - p.y) / 160), w = 26 * (1 - h * 0.6);
      ctx.fillStyle = `rgba(28,20,40,${0.42 * (1 - h)})`;
      ctx.beginPath();
      ctx.ellipse(p.x, y + 2, w, 5 * (1 - h * 0.5), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // The fighter in its own colours, or as a single-colour silhouette (rim, flash, afterimage).
    function fighter(ctx, p, i, t, tint) {
      const [light, mid, dark, face] = palettes[i], ink = '#251e35';
      const C = (c) => tint || c;
      ctx.save();
      ctx.translate(Math.round(p.x), Math.round(p.y));
      ctx.scale(p.face, 1);
      const air = p.vy !== 0;
      if (air) {
        const k = Math.min(0.1, Math.abs(p.vy) * 0.008);
        ctx.scale(1 - k, 1 + k);
      }
      const stride = !air ? Math.sin(t * 0.22) * Math.min(Math.abs(p.vx), 5) : 3;
      const shape = (color, a) => poly(ctx, C(color), a), box = (x, y, w, h, col) => rect(ctx, x, y, w, h, C(col));
      ctx.translate(0, p.stun ? 1 : Math.sin(t * 0.09) * 1.4);
      if (p.stun) ctx.rotate(-0.19);
      else if (p.dash) {
        ctx.translate(0, 4);
        ctx.rotate(0.28);
      } else if (p.swing) ctx.rotate(0.12 * Math.sin(((15 - p.swing) / 15) * Math.PI));
      shape(dark, [[-8, -37], [-20, -29], [-25 - stride, -9], [-15, -14], [-13, -8], [-7, -18]]);
      box(-10 - stride, -15, 9, 13, ink);
      box(-13 - stride, -5, 12, 5, dark);
      box(2 + stride, -15, 9, 13, ink);
      box(2 + stride, -5, 14, 5, mid);
      shape(ink, [[-11, -39], [9, -41], [15, -31], [9, -15], [-9, -15], [-15, -28]]);
      shape(mid, [[-9, -37], [6, -38], [11, -32], [5, -23], [-7, -21], [-11, -29]]);
      box(-8, -21, 18, 4, light);
      box(-11, -50, 23, 14, ink);
      box(-9, -49, 19, 10, mid);
      box(2, -45, 11, 5, face);
      box(7, -45, 5, 2, ink);
      shape(light, i ? [[-10, -46], [-16, -67], [-4, -56], [0, -61], [5, -49]] : [[-11, -47], [-19, -56], [-7, -54], [-11, -61], [4, -55], [10, -48]]);
      shape(dark, [[-11, -38], [-29, -35 - stride], [-35, -39 - stride], [-27, -31], [-9, -33]]);
      ctx.save();
      ctx.translate(9, -30);
      ctx.rotate(p.swing ? -0.95 + (15 - p.swing) * 0.16 : -0.74);
      box(0, 0, 13, 7, dark);
      box(10, 0, 7, 6, face);
      shape(blade[i], [[15, 1], [19, -4], [i ? 48 : 63, -5], [i ? 55 : 67, -10], [i ? 51 : 59, -1], [20, 3]]);
      box(17, -7, 3, 13, mid);
      ctx.restore();
      ctx.restore();
    }
    // A filled crescent that follows the blade through the swing.
    function slash(ctx, p, i) {
      if (p.swing < 4 || p.swing > 14) return;
      const k = (15 - p.swing) / 11;
      ctx.save();
      ctx.translate(p.x, p.y - 30);
      ctx.scale(p.face, 1);
      ctx.globalCompositeOperation = 'lighter';
      const end = -1.25 + k * 2.1, start = end - 1.35;
      const g = ctx.createRadialGradient(9, 0, 30, 9, 0, 78);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.7, i ? 'rgba(174,246,221,0.55)' : 'rgba(255,191,118,0.6)');
      g.addColorStop(1, 'rgba(255,255,255,0.9)');
      ctx.fillStyle = g;
      ctx.globalAlpha = Math.sin(k * Math.PI) * 0.95;
      ctx.beginPath();
      ctx.ellipse(9, 0, 74, 40, 0, start, end);
      ctx.ellipse(9, 0, 50, 22, 0, end, start, true);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    function drawFighters(ctx, b, t) {
      b.fighters.forEach((p, i) => p.stocks && shadow(ctx, p));
      b.fighters.forEach((p, i) => {
        if (!p.stocks) return;
        if (p.guard > 6 && p.guard % 8 < 2) return;
        if (p.dash || p.stun > 5) {
          const d = Math.sign(p.vx) || p.face;
          for (let n = 3; n >= 1; n--) {
            ctx.globalAlpha = 0.16 * (4 - n);
            fighter(ctx, { ...p, x: p.x - d * n * 13, swing: 0 }, i, t, palettes[i][1]);
          }
          ctx.globalAlpha = 1;
        }
        // Warm rim from the sun, then the fighter, then a white flash on the first frames of a hit.
        fighter(ctx, { ...p, x: p.x - 2, y: p.y - 1 }, i, t, 'rgba(255,214,160,0.9)');
        fighter(ctx, p, i, t);
        if (p.stun > 12 && b.ticks % 4 < 2) {
          ctx.globalAlpha = 0.85;
          fighter(ctx, p, i, t, '#fff6e6');
          ctx.globalAlpha = 1;
        }
        slash(ctx, p, i);
        if (p.damage >= 72)
          for (let n = 0; n < 4; n++) {
            const a = (t * 0.6 + n * 17) % 40;
            ctx.fillStyle = `rgba(60,48,70,${0.4 * (1 - a / 40)})`;
            ctx.beginPath();
            ctx.arc(p.x - 6 + n * 4 + Math.sin(a * 0.2 + n) * 4, p.y - 52 - a * 1.1, 3 + a * 0.12, 0, Math.PI * 2);
            ctx.fill();
          }
      });
    }

    function effects(ctx, b, fx) {
      for (const e of fx) {
        const age = b.ticks - e.tick;
        if (age < 0 || age > 60) continue;
        const hit = e.type === 'hit';
        if (age < 18) {
          ctx.strokeStyle = `rgba(255,244,214,${1 - age / 18})`;
          ctx.lineWidth = hit ? 4 - age * 0.18 : 7 - age * 0.3;
          ctx.beginPath();
          ctx.arc(e.x, e.y, 8 + age * (hit ? 4 : 7), 0, Math.PI * 2);
          ctx.stroke();
        }
        if (age < 10)
          for (let n = 0; n < 10; n++) {
            const a = (n / 10) * Math.PI * 2 + e.tick, r0 = 10 + age * 6, r1 = r0 + (hit ? 26 : 40) * (1 - age / 10);
            ctx.strokeStyle = n % 2 ? '#fff0ad' : '#ffffff';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(e.x + Math.cos(a) * r0, e.y + Math.sin(a) * r0);
            ctx.lineTo(e.x + Math.cos(a) * r1, e.y + Math.sin(a) * r1);
            ctx.stroke();
          }
        if (age < 40)
          for (let n = 0; n < (hit ? 14 : 26); n++) {
            const vx = (hash(n, e.tick) - 0.5) * (hit ? 9 : 14), vy = -2 - hash(n, e.tick + 1) * (hit ? 6 : 9);
            const x = e.x + vx * age, y = e.y + vy * age + 0.22 * age * age;
            rect(ctx, x, y, 4, 3, n % 3 ? '#ffd27a' : '#fff6dc');
          }
        if (hit && e.damage && age < 42) {
          ctx.save();
          ctx.globalAlpha = Math.min(1, (42 - age) / 12);
          ctx.font = '900 italic 24px Geist, "Arial Black", sans-serif';
          ctx.textAlign = 'center';
          const y = e.y - 30 - age * 0.9;
          ctx.fillStyle = '#251d32';
          ctx.fillText(e.damage + '%', e.x + 2, y + 2);
          ctx.fillStyle = e.damage >= 90 ? '#ff6b57' : e.damage >= 54 ? '#ffb25e' : '#ffe9b0';
          ctx.fillText(e.damage + '%', e.x, y);
          ctx.restore();
        }
        if (!hit && age < 30) {
          const a = 1 - age / 30;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.translate(e.x, e.y);
          ctx.scale(1, 0.45);
          const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 260);
          glow.addColorStop(0, `rgba(255,236,190,${0.9 * a})`);
          glow.addColorStop(0.4, `rgba(255,150,110,${0.35 * a})`);
          glow.addColorStop(1, 'rgba(255,150,110,0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(0, 0, 260, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }
    function ringOut(ctx, b, fx) {
      const e = [...fx].reverse().find((f) => f.type === 'out');
      if (!e || b.phase !== 'fight') return;
      const age = b.ticks - e.tick;
      if (age < 0 || age > 52) return;
      const inK = Math.min(1, age / 6), outK = Math.min(1, (52 - age) / 8);
      ctx.save();
      ctx.globalAlpha = outK;
      ctx.translate(W / 2, 110);
      ctx.transform(1, 0, -0.18, 1, 0, 0);
      rect(ctx, -W * inK * 0.5, -26, W * inK, 52, 'rgba(37,29,50,0.82)');
      rect(ctx, -W * inK * 0.5, -26, W * inK, 4, '#ff7954');
      ctx.font = '900 italic 40px Geist, "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffe4ae';
      ctx.fillText('RING OUT', 0, 2);
      ctx.restore();
    }

    // The shake for this tick: hit-stop shudders, a ring-out kicks.
    function shake(b, fx) {
      let amp = b.freeze ? 3 + (b.freeze % 2) * 2 : 0;
      const e = fx[fx.length - 1];
      if (e && e.type === 'out') {
        const age = b.ticks - e.tick;
        if (age >= 0 && age < 14) amp = Math.max(amp, 9 * (1 - age / 14));
      }
      return amp ? [Math.sin(b.ticks * 2.7) * amp, Math.cos(b.ticks * 3.3) * amp * 0.6] : [0, 0];
    }

    function draw(ctx, b, fx, cam, time) {
      const t = b.phase === 'fight' || b.phase === 'finished' ? b.ticks : time * 0.035;
      const [sx, sy] = shake(b, fx);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.clip();
      ctx.translate(sx, sy);
      ctx.imageSmoothingEnabled = true;
      withDepth(ctx, cam, 0.06, () => sky(ctx, time));
      ctx.imageSmoothingEnabled = false;
      withDepth(ctx, cam, 0.25, () => blit(ctx, far));
      withDepth(ctx, cam, 0.42, () => {
        blit(ctx, mid);
        fog(ctx, 250, 0.32);
      });
      withDepth(ctx, cam, 0.65, () => {
        blit(ctx, near);
        fog(ctx, 330, 0.28);
      });
      withDepth(ctx, cam, 0.85, () => {
        blit(ctx, gate);
        lanterns(ctx, time);
      });
      withDepth(ctx, cam, 1, () => {
        blit(ctx, ground);
        drawFighters(ctx, b, t);
        effects(ctx, b, fx);
      });
      // Embers drift in front of everything.
      withDepth(ctx, cam, 1.15, () => {
        for (let i = 0; i < 34; i++) {
          const sp = 0.02 + hash(i, 7) * 0.03;
          const x = ((hash(i, 8) * (W + 300) + time * sp) % (W + 300)) - 150;
          const y = ((hash(i, 9) * (H + 100) - time * sp * 0.55) % (H + 100) + H + 100) % (H + 100) - 50;
          rect(ctx, x + Math.sin(time * 0.002 + i) * 8, y, i % 4 ? 3 : 4, 2, i % 3 ? 'rgba(255,190,130,0.75)' : 'rgba(255,236,200,0.9)');
        }
      });
      ctx.restore();
      if (b.freeze) rect(ctx, 0, 0, W, H, 'rgba(255,246,230,0.10)');
      ringOut(ctx, b, fx);
      const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, W * 0.62);
      v.addColorStop(0, 'rgba(20,12,28,0)');
      v.addColorStop(1, 'rgba(20,12,28,0.42)');
      ctx.fillStyle = v;
      ctx.fillRect(0, 0, W, H);
    }

    return { draw };
  }

  // The camera's target for a bout: between the fighters, closer when they are close,
  // with a short punch-in on each hit.
  function cameraTarget(b, fx) {
    const alive = b.fighters.filter((p) => p.stocks && p.x > -20 && p.x < W + 20);
    const xs = alive.length ? alive.map((p) => p.x) : [W / 2];
    const ys = alive.length ? alive.map((p) => p.y) : [H / 2];
    const mx = (Math.min(...xs) + Math.max(...xs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2;
    const spread = Math.max(Math.max(...xs) - Math.min(...xs), (Math.max(...ys) - Math.min(...ys)) * 1.8);
    let zoom = Math.max(1, Math.min(1.24, 1.34 - spread / 1100));
    const e = fx[fx.length - 1];
    if (e && b.phase === 'fight') {
      const age = b.ticks - e.tick;
      if (age >= 0 && age < 16) zoom += (e.type === 'hit' ? 0.05 : 0.08) * (1 - age / 16);
    }
    if (b.phase !== 'fight' && b.phase !== 'finished') zoom = 1;
    const half = W / (2 * zoom), halfH = H / (2 * zoom);
    return {
      x: Math.max(half - 60, Math.min(W - half + 60, mx)),
      y: Math.max(halfH - 20, Math.min(H - halfH + 10, my - 50)),
      zoom,
    };
  }
  // One smoothing step toward the target; callers keep the previous camera.
  function cameraStep(prev, b, fx) {
    const t = cameraTarget(b, fx);
    if (!prev) return t;
    const k = 0.09;
    return { x: prev.x + (t.x - prev.x) * k, y: prev.y + (t.y - prev.y) * k, zoom: prev.zoom + (t.zoom - prev.zoom) * 0.12 };
  }
  // Effects worth drawing: the bout keeps only its latest, so callers collect them as they arrive.
  function collect(fx, b) {
    const e = b.effect;
    if (e && !fx.some((f) => f.tick === e.tick && f.type === e.type)) {
      const target = e.type === 'hit' ? b.fighters.reduce((a, p) => (Math.abs(p.x - e.x) < Math.abs(a.x - e.x) ? p : a)) : null;
      fx.push({ ...e, damage: target ? target.damage : 0 });
    }
    while (fx.length && b.ticks - fx[0].tick > 60) fx.shift();
    if (fx.length && fx[fx.length - 1].tick > b.ticks) fx.length = 0;
    return fx;
  }

  root.RiftfallRender = { create, cameraStep, collect, W, H };
})(typeof window !== 'undefined' ? window : globalThis);
// Film driver: the scripted Ember Cup bout, precomputed tick by tick, drawn by the game's renderer.
const k = { reach: 30, ph: 5, per: 50, win: 10, dash: 1 };
function falcon(b) {
  const p = b.fighters[0], q = b.fighters[1];
  const off = p.x < 138 || p.x > 822, target = off ? 480 : q.x;
  const dx = target - p.x, dy = q.y - p.y;
  let mask = Math.abs(dx) > k.reach || Math.sign(dx) !== p.face ? (dx > 0 ? 2 : 1) : 0;
  if (((off && p.y > 355) || (dy < -48 && Math.abs(dx) < 205)) && p.vy >= 0 && (b.ticks + k.ph) % 12 === 0) mask |= 4;
  if (dy > 55 && p.y === 294 && !p.vy) mask |= 32;
  if (!off && Math.abs(dx) < 76 && Math.abs(dy) < 55 && (b.ticks + k.ph) % k.per < k.win) mask |= 8;
  if (k.dash && !off && Math.abs(dx) > 120 && Math.abs(dx) < 200 && (b.ticks + k.ph) % 90 === 0) mask |= 16;
  return mask;
}
const R = window.RiftfallRender;
const states = [], effects = [], cams = [];
(function simulate() {
  const b = createBout();
  b.phase = 'fight';
  const fx = [];
  let cam = null;
  for (let i = 0; i <= 60 * 20; i++) {
    if (i) {
      if (b.phase === 'fight') {
        input(b, 0, falcon(b));
        input(b, 1, cpu(b));
      }
      advance(b);
    }
    R.collect(fx, b);
    cam = R.cameraStep(cam, b, fx);
    states.push(JSON.stringify(b));
    effects.push(JSON.stringify(fx));
    cams.push(cam);
  }
})();
const endTick = states.findIndex((s) => JSON.parse(s).phase === 'finished');
let art = null;
function boutAt(sec) {
  const i = Math.max(0, Math.min(states.length - 1, Math.floor(sec * tickRate)));
  return JSON.parse(states[i]);
}
function draw(canvas, sec, opts = {}) {
  art = art || R.create({ platforms });
  const ctx = canvas.getContext('2d');
  const i = Math.max(0, Math.min(states.length - 1, Math.floor((opts.idle ? 0 : sec) * tickRate)));
  const b = JSON.parse(states[i]);
  let fx = JSON.parse(effects[i]), cam = cams[i];
  if (opts.idle) {
    b.phase = 'ready';
    b.ticks = Math.floor(sec * tickRate);
    fx = [];
    cam = { x: 480, y: 230, zoom: 1 };
  }
  if (opts.still) b.freeze = 0;
  ctx.setTransform(canvas.width / 960, 0, 0, canvas.height / 460, 0, 0);
  art.draw(ctx, b, fx, cam, sec * 1000);
  return b;
}
window.RiftfallFilm = { draw, boutAt, endSec: endTick / tickRate, tickRate };
})();
