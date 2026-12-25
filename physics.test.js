'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Guard first: the module under test may not exist yet. Report and stop before
// any require() can throw MODULE_NOT_FOUND. Path is resolved from this file.
if (!fs.existsSync(path.join(__dirname, 'physics.js'))) {
  console.log('PHYSICS_MISSING');
  process.exit(1);
}

const assert = require('node:assert/strict');
const arena = require('./arena');
const physics = require('./physics');

const near = (got, want, eps, msg) =>
  assert.ok(Math.abs(got - want) <= eps, `${msg}: got ${got}, want ${want}`);

/* ---- dual export / environment safety -------------------------------- */
// Requiring under Node must not touch `window`; the module object must carry
// the whole public surface.
for (const name of ['gravity', 'relative', 'ram', 'contact']) {
  assert.equal(typeof physics[name], 'function', `physics.${name} must be a function`);
}

/* ---- relative(p, pl, cb) --------------------------------------------- */
{
  const p = { x: 0, y: 0 };
  const pl = { x: 100, y: 0 };
  const r = physics.relative(p, pl, arena.relative);
  near(r.d, 100, 1e-9, 'relative distance');
  near(r.a, 0, 1e-9, 'relative bearing east');

  // Plain callback: invoked as cb(self, other), result passed straight through.
  let seen = null;
  const out = { d: 7, a: 1.5 };
  const res = physics.relative(p, pl, (a, b) => { seen = [a, b]; return out; });
  assert.equal(seen[0], p, 'callback first argument is self');
  assert.equal(seen[1], pl, 'callback second argument is other');
  near(res.d, 7, 0, 'relative passes d through');
  near(res.a, 1.5, 0, 'relative passes a through');
}

/* ---- gravity(p, planets, relative) ----------------------------------- */
{
  // One live planet 200 arc units away, r = 100.
  // 620 * (100/200)^2 * (1 - (200/500)^2) = 130.2, bearing pi (toward planet).
  const g = physics.gravity({ x: 200, y: 0 }, [{ x: 0, y: 0, r: 100 }], arena.relative);
  near(g.x, -130.2, 1e-6, 'gravity single x');
  near(g.y, 0, 1e-9, 'gravity single y');

  // Two planets on opposite sides: 130.2 west + 595.2 east = 465 east.
  const p = { x: 200, y: 0 };
  const sum = physics.gravity(p, [
    { x: 0, y: 0, r: 100 },    // d = 200, bearing pi
    { x: 400, y: 0, r: 200 }   // d = 200, bearing 0
  ], arena.relative);
  near(sum.x, 465, 1e-6, 'gravity sum x');
  near(sum.y, 0, 1e-9, 'gravity sum y');

  // Dead planets contribute nothing.
  const dead = physics.gravity(p, [
    { x: 0, y: 0, r: 100, dead: true },
    { x: 400, y: 0, r: 200 }
  ], arena.relative);
  near(dead.x, 595.2, 1e-6, 'gravity skips dead x');
  near(dead.y, 0, 1e-9, 'gravity skips dead y');

  // d = 0 and d >= 5r are ignored; empty list is zero.
  const pl = { x: 0, y: 0, r: 100 };
  const far = physics.gravity({ x: 600, y: 0 }, [pl], arena.relative);
  near(far.x, 0, 1e-12, 'gravity beyond 5r x');
  near(far.y, 0, 1e-12, 'gravity beyond 5r y');

  const edge = physics.gravity({ x: 500, y: 0 }, [pl], arena.relative); // d === 5r
  near(edge.x, 0, 1e-12, 'gravity at 5r x');

  const zero = physics.gravity({ x: 0, y: 0 }, [pl], arena.relative); // d === 0
  near(zero.x, 0, 1e-12, 'gravity d=0 x');
  near(zero.y, 0, 1e-12, 'gravity d=0 y');

  const empty = physics.gravity({ x: 0, y: 0 }, [], arena.relative);
  near(empty.x, 0, 1e-12, 'gravity no planets x');
  near(empty.y, 0, 1e-12, 'gravity no planets y');
}

{
  // arena.relative writes module scratch; physics must consume {d,a} per call
  // and never retain the object. A callback that reuses one object must still
  // produce the correct per-planet sum.
  const box = { d: 0, a: 0 };
  const cb = (p, pl) => { box.d = pl.__d; box.a = pl.__a; return box; };
  const planets = [
    { r: 100, __d: 200, __a: Math.PI },  // 130.2 toward -x
    { r: 200, __d: 200, __a: 0 }         // 595.2 toward +x
  ];
  const g = physics.gravity({ x: 200, y: 0 }, planets, cb);
  near(g.x, 465, 1e-6, 'gravity consumes scratch immediately x');
  near(g.y, 0, 1e-9, 'gravity consumes scratch immediately y');
}

/* ---- ram(a, b, relative) --------------------------------------------- */
{
  // Head on, comparable closing speeds: both credited, input order.
  const head = { id: 1, x: 0, y: 0, vx: 100, vy: 0 };
  const oncoming = { id: 2, x: 100, y: 0, vx: -100, vy: 0 };
  assert.deepEqual(physics.ram(head, oncoming, arena.relative), [1, 2]);
  assert.deepEqual(physics.ram(oncoming, head, arena.relative), [2, 1]);

  // Same direction: only the rear ship has a positive projection.
  const rear = { id: 1, x: 0, y: 0, vx: 100, vy: 0 };
  const front = { id: 2, x: 100, y: 0, vx: 100, vy: 0 };
  assert.deepEqual(physics.ram(rear, front, arena.relative), [1]);

  // Unequal but both at or above half of max: both credited (inclusive half).
  const fast = { id: 1, x: 0, y: 0, vx: 100, vy: 0 };
  const slower = { id: 2, x: 100, y: 0, vx: -60, vy: 0 }; // projection 60 >= 50
  assert.deepEqual(physics.ram(fast, slower, arena.relative), [1, 2]);

  // One above half, one below: faster closing ship only.
  const weak = { id: 2, x: 100, y: 0, vx: -10, vy: 0 }; // projection 10 < 50
  assert.deepEqual(physics.ram(fast, weak, arena.relative), [1]);

  // Equal projections are both at least half of max, so both are credited.
  const tieA = { id: 3, x: 0, y: 0, vx: 40, vy: 0 };
  const tieB = { id: 4, x: 100, y: 0, vx: -40, vy: 0 };
  assert.deepEqual(physics.ram(tieA, tieB, arena.relative), [3, 4]);

  // Below the max < 5 floor nothing is credited, even for a head on pair.
  const slowA = { id: 5, x: 0, y: 0, vx: 2, vy: 0 };
  const slowB = { id: 6, x: 100, y: 0, vx: -2, vy: 0 };
  assert.deepEqual(physics.ram(slowA, slowB, arena.relative), []);

  // No closing velocity at all.
  const still = { id: 7, x: 0, y: 0, vx: 0, vy: 0 };
  assert.deepEqual(physics.ram(still, slowA, arena.relative), []);

  // Ids are numeric.
  for (const id of physics.ram(head, oncoming, arena.relative)) {
    assert.equal(typeof id, 'number');
  }
}

/* ---- contact(x, y, dx, dy, r) ---------------------------------------- */
{
  // Already overlapping.
  assert.equal(physics.contact(0, 0, 10, 0, 5), 0);
  assert.equal(physics.contact(3, 0, 0, 0, 5), 0);

  // Head on crossing: earliest root of |-10 + 20t| = 1 is 0.45.
  near(physics.contact(-10, 0, 20, 0, 1), 0.45, 1e-9, 'contact head on');

  // Tangency counts: closest approach is exactly r at t = 0.5.
  near(physics.contact(-5, 5, 10, 0, 5), 0.5, 1e-9, 'contact tangency');

  // Touch exactly at the end of the tick.
  near(physics.contact(-10, 0, 9, 0, 1), 1, 1e-9, 'contact at t=1');

  // Misses entirely.
  assert.equal(physics.contact(0, 10, 10, 0, 5), null);
  // Crossing happens beyond the tick.
  assert.equal(physics.contact(-100, 0, 10, 0, 1), null);
  // No motion and already outside.
  assert.equal(physics.contact(10, 0, 0, 0, 5), null);

  // Result shape: a fraction in [0,1] or null.
  const t = physics.contact(-10, 0, 20, 0, 1);
  assert.equal(typeof t, 'number');
  assert.ok(t >= 0 && t <= 1);
}

console.log('physics gravity, swept contact and ram credit OK');
