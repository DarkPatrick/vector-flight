'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

if (!fs.existsSync(path.join(__dirname, 'ordnance.js'))) {
  console.log('ORDNANCE_MISSING');
  process.exit(1);
}
const O = require('./ordnance');

/* 0. Baseline API shape: launch and distance must live on the existing
      export api. A new export shape or wrong name fails here first. */
assert.equal(typeof O.launch, 'function', 'LAUNCH_API');
assert.equal(typeof O.distance, 'function', 'LAUNCH_API');

const EPS = 1e-9;

/* 1. Forward: aim along +x, no inherited velocity -> pure aim vector. */
{
  const r = O.launch({ a: 0, vx: 0, vy: 0 }, 1000);
  assert.ok(Math.abs(r.speed - 530) < 1e-9, 'forward speed = peak*.53');
  assert.ok(Math.abs(r.a) < EPS, 'forward angle 0');
}
/* Reverse: aim along -x -> same speed, angle pi (sign of pi irrelevant). */
{
  const r = O.launch({ a: Math.PI, vx: 0, vy: 0 }, 1000);
  assert.ok(Math.abs(r.speed - 530) < 1e-9, 'reverse speed = peak*.53');
  assert.ok(Math.abs(Math.abs(r.a) - Math.PI) < 1e-9, 'reverse angle pi');
}
/* Diagonal aim: components follow cos/sin of p.a. */
{
  const a = Math.PI / 3;
  const r = O.launch({ a: a, vx: 0, vy: 0 }, 1000);
  assert.ok(Math.abs(r.speed - 530) < 1e-9, 'diagonal speed');
  assert.ok(Math.abs(r.a - a) < EPS, 'diagonal angle preserved');
}

/* 2. Missing vx/vy default to zero: bare {a} must not produce NaN. */
{
  const r = O.launch({ a: 0.5 }, 1000);
  assert.ok(Number.isFinite(r.speed), 'speed finite with missing vx/vy');
  assert.ok(Number.isFinite(r.a), 'angle finite with missing vx/vy');
  assert.ok(Math.abs(r.speed - 530) < 1e-9, 'missing vx/vy contribute nothing');
  assert.ok(Math.abs(r.a - 0.5) < EPS, 'angle is the pure aim angle');
}

/* 3. Inherited velocity below the cap adds as .25*(vx,vy). */
{
  // inherited (0, 400) -> .25*(0,1600) = (0,400); cap = 1000*.30 = 300 -> capped
  const r = O.launch({ a: 0, vx: 0, vy: 1600 }, 1000);
  assert.ok(Math.abs(r.speed - Math.hypot(530, 300)) < 1e-9, 'lateral inherited capped at peak*.30');
  assert.ok(Math.abs(r.a - Math.atan2(300, 530)) < EPS, 'lateral angle');
}
{
  // inherited .25*(800,0) = (200,0) under the cap -> straight boost
  const r = O.launch({ a: 0, vx: 800, vy: 0 }, 1000);
  assert.ok(Math.abs(r.speed - 730) < 1e-9, 'sub-cap inherited adds linearly');
  assert.ok(Math.abs(r.a) < EPS, 'sub-cap axial inherited keeps angle');
}

/* 4. Lateral cap: the cap limits the inherited VECTOR LENGTH, never its
      components. A diagonal inherited velocity must be scaled as a whole. */
{
  // vx = vy = 10000: component-wise cap would allow up to 300*sqrt(2) length.
  const r = O.launch({ a: 0, vx: 10000, vy: 10000 }, 1000);
  const cap = 300;
  const ux = Math.SQRT1_2, uy = Math.SQRT1_2; // normalized diagonal
  const ix = cap * ux, iy = cap * uy;
  assert.ok(Math.abs(r.speed - Math.hypot(530 + ix, iy)) < 1e-9,
    'diagonal inherited capped by vector length, not per component');
  assert.ok(Math.abs(r.a - Math.atan2(iy, 530 + ix)) < EPS, 'diagonal inherited angle');
}
{
  // inherited length exactly at the cap passes through unchanged
  const r = O.launch({ a: 0, vx: 1200, vy: 0 }, 1000); // .25*1200 = 300 = cap
  assert.ok(Math.abs(r.speed - 830) < 1e-9, 'inherited at cap length passes');
}

/* 5. Gun mode: magnitude 1400 and inherited cap 1400*.30 = 420. */
{
  const r = O.launch({ a: 0, vx: 0, vy: 0 }, 1000, true);
  assert.ok(Math.abs(r.speed - 1400) < 1e-9, 'gun magnitude 1400 regardless of peak');
  assert.ok(Math.abs(r.a) < EPS, 'gun angle');
}
{
  // inherited .25*(0,2000) = (0,500) -> capped at 420 (gun cap), not 300
  const r = O.launch({ a: 0, vx: 0, vy: 2000 }, 1000, true);
  assert.ok(Math.abs(r.speed - Math.hypot(1400, 420)) < 1e-9,
    'gun inherited cap is 1400*.30 = 420');
  assert.ok(Math.abs(r.a - Math.atan2(420, 1400)) < EPS, 'gun inherited angle');
}
{
  // inherited just under the gun cap: 1600 -> .25*1600 = 400 < 420
  const r = O.launch({ a: 0, vx: 1600, vy: 0 }, 1000, true);
  assert.ok(Math.abs(r.speed - 1800) < 1e-9, 'gun sub-cap inherited adds linearly');
}

/* 6. distance: linear ramp initial -> peak over .8 s, then cruise at peak.
      t <= .8: initial*t + (peak-initial)*t^2/1.6
      t >  .8: .4*(initial+peak) + peak*(t-.8) */
{
  const initial = 100, peak = 300;
  assert.ok(Math.abs(O.distance(initial, peak, 0)) < EPS, 'distance 0 at t=0');
  // t = .4: 40 + 200*.16/1.6 = 60
  assert.ok(Math.abs(O.distance(initial, peak, 0.4) - 60) < 1e-9, 'distance at t=.4');
  // t = .8: .4*(100+300) = 160 (ramp end, no double count)
  assert.ok(Math.abs(O.distance(initial, peak, 0.8) - 160) < 1e-9, 'distance at t=.8');
  // t = 2: 160 + 300*1.2 = 520
  assert.ok(Math.abs(O.distance(initial, peak, 2) - 520) < 1e-9, 'distance at t=2');
  // t = 1: 160 + 300*.2 = 220
  assert.ok(Math.abs(O.distance(initial, peak, 1) - 220) < 1e-9, 'distance at t=1');
}
{
  // continuity across the phase boundary from both sides
  const d08 = O.distance(50, 200, 0.8);
  const dBefore = 50 * 0.7999999 + (200 - 50) * (0.7999999 * 0.7999999) / 1.6;
  const dAfter = d08 + 200 * 0.0000001;
  assert.ok(Math.abs(d08 - dBefore) < 1e-4, 'ramp formula continuous at .8');
  assert.ok(Math.abs(O.distance(50, 200, 0.8000001) - dAfter) < 1e-4,
    'cruise formula continuous at .8');
}
{
  // constant speed: initial === peak -> distance is initial*t throughout
  assert.ok(Math.abs(O.distance(120, 120, 0.4) - 48) < 1e-9, 'flat ramp t=.4');
  assert.ok(Math.abs(O.distance(120, 120, 2) - 240) < 1e-9, 'flat ramp t=2');
}

console.log('launch vector and motor ramp OK');
