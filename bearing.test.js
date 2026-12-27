'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

if (!fs.existsSync(path.join(__dirname, 'ordnance.js'))) {
  console.log('ORDNANCE_MISSING');
  process.exit(1);
}
const O = require('./ordnance');

/* 0. Baseline API shape: aim must live on the existing export api. A missing
      or misnamed export fails here before any behavior is checked. */
assert.equal(typeof O.aim, 'function', 'AIM_API');

const TOL = 1e-8;
const TWO_PI = Math.PI * 2;

/* Modular angle difference in (-pi, pi]; bearings and launch angles are
      compared modulo a full turn so wrapped bearings roundtrip correctly. */
function angDiff(x, y) {
  let d = (x - y) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  if (d <= -Math.PI) d += TWO_PI;
  return d;
}

/* Roundtrip: the heading aim returns, fed back through launch at the same
      peak and gun=false, must travel along the requested bearing. */
function roundtrip(p, peak, bearing) {
  const h = O.aim(p, peak, bearing);
  assert.equal(typeof h, 'number', 'aim returns a number');
  assert.ok(Number.isFinite(h), 'aim returns a finite heading');
  const r = O.launch({ ...p, a: h }, peak, false);
  assert.ok(Math.abs(angDiff(r.a, bearing)) < TOL,
    'launch with the aim heading travels at the requested bearing');
  return h;
}

/* 1. Forward: no inherited velocity, so there is nothing to cancel and the
      nose heading is the bearing itself. */
{
  const p = { vx: 0, vy: 0 };
  const h = O.aim(p, 1000, 0);
  assert.ok(Math.abs(h) < TOL, 'forward aim with zero inherited velocity is the bearing');
  roundtrip(p, 1000, 0);
}

/* 2. Reverse: bearing along -x with no inherited velocity. */
{
  const p = { vx: 0, vy: 0 };
  const h = O.aim(p, 1000, Math.PI);
  assert.ok(Math.abs(angDiff(h, Math.PI)) < TOL, 'reverse aim equals the bearing');
  roundtrip(p, 1000, Math.PI);
}

/* 3. Lateral: inherited +y drift pushes the course sideways; aim must tilt the
      nose the other way so the resultant still travels along the bearing. */
{
  const p = { vx: 0, vy: 400 }; // .25*400 = 100, under the peak*.30 cap
  const h = roundtrip(p, 1000, 0);
  assert.ok(h < 0, 'inherited +y requires a negative nose correction at bearing 0');
}

/* 4. Cap: inherited velocity far above peak*.30 is scaled as a vector; aim
      must still cancel the capped transverse component. */
{
  const p = { vx: 0, vy: 100000 }; // .25*100000 = 25000 >> cap 300
  roundtrip(p, 1000, 0);
}

/* 5. Diagonal: diagonal inherited velocity against a diagonal bearing. */
{
  const p = { vx: 800, vy: 600 };
  roundtrip(p, 1000, Math.PI / 3);
}

/* 6. Wrap: bearings outside [0, 2pi) still roundtrip; angles are modular. */
{
  const p = { vx: 300, vy: -200 };
  for (const bearing of [-Math.PI / 4, 7.0, Math.PI * 4 - 0.3]) {
    roundtrip(p, 1000, bearing);
  }
}

/* 7. Missing inherited velocity reads as zero: a bare object must not NaN. */
{
  const p = {};
  const h = O.aim(p, 1000, 0.7);
  assert.ok(Number.isFinite(h), 'bare p yields a finite heading');
  assert.ok(Math.abs(angDiff(h, 0.7)) < TOL, 'no inherited velocity -> heading is the bearing');
  roundtrip(p, 1000, 0.7);
}

/* 8. No mutation: aim must leave the inherited-velocity object untouched. */
{
  const p = { vx: 500, vy: -300 };
  const snap = { vx: p.vx, vy: p.vy };
  O.aim(p, 1000, 0.5);
  assert.equal(p.vx, snap.vx, 'aim does not mutate p.vx');
  assert.equal(p.vy, snap.vy, 'aim does not mutate p.vy');
}

/* 9. Roundtrip sweep: a spread of bearings and inherited velocities all land
      on the requested bearing within 1e-8. */
{
  const peak = 1000;
  const cases = [
    [{ vx: 0, vy: 0 }, 0],
    [{ vx: 0, vy: 0 }, Math.PI],
    [{ vx: 0, vy: 400 }, 0],
    [{ vx: 0, vy: 1600 }, Math.PI / 2],
    [{ vx: 1200, vy: 0 }, 0],
    [{ vx: 10000, vy: 10000 }, Math.PI / 4],
    [{ vx: -800, vy: 600 }, -Math.PI / 3],
    [{ vx: 300, vy: -200 }, 2.5],
    [{ vx: 0, vy: 0 }, 5.9],
  ];
  for (const [p, bearing] of cases) {
    roundtrip(p, peak, bearing);
  }
}

console.log('aim lateral compensation OK');
