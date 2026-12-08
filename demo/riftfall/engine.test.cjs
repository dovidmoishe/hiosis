const test = require('node:test'),
  assert = require('node:assert/strict');
const {
  createBout,
  advance,
  input,
  finishEvent,
  cpu,
} = require('../../apps/web/public/riftfall/engine.js');
function fight() {
  const b = createBout();
  b.phase = 'countdown';
  for (let i = 0; i < 120; i++) advance(b);
  assert.equal(b.phase, 'fight');
  return b;
}
test('outcome for both slots, including the first respawn', () => {
  for (const i of [0, 1]) {
    const b = fight();
    for (let n = 0; n < 2; n++) {
      b.fighters[i].y = 540;
      advance(b);
    }
    assert.equal(b.phase, 'finished');
    assert.equal(finishEvent(b).outcome, i ? 'first' : 'second');
  }
});
test('simultaneous final ring-outs are a draw', () => {
  const b = fight();
  for (const p of b.fighters) {
    p.stocks = 1;
    p.y = 540;
  }
  advance(b);
  assert.deepEqual(finishEvent(b), { stocks: [0, 0], outcome: 'draw' });
});
test('CPU can win a full bout through actual attacks', () => {
  const b = fight();
  for (let i = 0; i < 7200 && b.phase === 'fight'; i++) {
    input(b, 1, cpu(b));
    advance(b);
  }
  assert.equal(b.phase, 'finished');
  assert.equal(finishEvent(b).outcome, 'second');
});
test('double jump consumes both airborne jumps', () => {
  const b = fight();
  for (let i = 0; i < 3; i++) {
    input(b, 0, 4);
    advance(b);
    input(b, 0, 0);
    advance(b);
  }
  assert.equal(b.fighters[0].jumps, 0);
  assert.ok(b.fighters[0].y < 385);
});

test('dash evades briefly and cannot immediately repeat', () => {
  const b = fight(),
    p = b.fighters[0],
    x = p.x;
  input(b, 0, 16);
  advance(b);
  assert.ok(p.guard > 0);
  assert.equal(p.x - x, 11);
  for (let i = 0; i < 8; i++) advance(b);
  input(b, 0, 0);
  advance(b);
  input(b, 0, 16);
  advance(b);
  assert.equal(p.dash, 0);
  assert.equal(p.guard, 0);
});
test('a fighter can drop through a raised platform onto the main stage', () => {
  const b = fight(),
    p = b.fighters[0];
  p.y = 294;
  input(b, 0, 32);
  for (let i = 0; i < 60; i++) advance(b);
  assert.equal(p.y, 385);
});
