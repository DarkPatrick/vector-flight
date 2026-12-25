'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

if (!fs.existsSync(path.join(__dirname, 'ordnance.js'))) {
  console.log('ORDNANCE_MISSING');
  process.exit(1);
}
const ordnance = require('./ordnance');

const BUDGET = Math.PI / 6;

/* 1. Budget exhaustion across sweeps: cumulative |correction| reaches exactly
      PI/6, never exceeds it; per-call clamp is min(0.54*dt, remaining). */
{
  const m = {};
  const dt = 0.1;
  let total = 0;
  for (let i = 0; i < 50; i++) {
    const c = Math.abs(ordnance.steer(m, 1.0, dt));
    assert.ok(c <= 0.54 * dt + 1e-12, 'per-call clamp min(0.54*dt, remaining)');
    total += c;
    assert.ok(total <= BUDGET + 1e-12, 'cumulative never exceeds PI/6');
  }
  assert.ok(Math.abs(total - BUDGET) < 1e-9, 'cumulative reaches exactly PI/6');
  assert.ok(Math.abs(ordnance.steer(m, 1.0, dt)) < 1e-9, 'exhausted budget -> zero correction');
}
{
  const m = {};
  const c = Math.abs(ordnance.steer(m, 1.0, 0.01));
  assert.ok(Math.abs(c - 0.0054) < 1e-12, '0.54*dt cap binds when small');
}
{
  const m = {};
  const c = Math.abs(ordnance.steer(m, 1.0, 1.0));
  assert.ok(Math.abs(c - BUDGET) < 1e-12, 'budget cap binds when 0.54*dt is larger');
}

/* 2. trim accumulation with missing trim: first call sets trim = |correction|,
      later calls add |correction|; never NaN; steer mutates nothing else. */
{
  const m = {};
  const c1 = Math.abs(ordnance.steer(m, 0.3, 0.01));
  assert.equal(m.trim, c1, 'missing trim treated as 0');
  const c2 = Math.abs(ordnance.steer(m, -0.3, 0.01));
  assert.equal(m.trim, c1 + c2, 'trim accumulates absolute corrections');
  assert.ok(Number.isFinite(m.trim), 'trim never NaN');
  assert.deepEqual(Object.keys(m), ['trim'], 'steer mutates only m.trim');
}
{
  const m = { id: 7, a: 0.25, exited: false };
  ordnance.steer(m, 0.3, 0.01);
  assert.equal(m.id, 7);
  assert.equal(m.a, 0.25);
  assert.equal(m.exited, false, 'steer never touches exited');
}

/* 3. Threshold boundary d = pl.r + 52 is INSIDE (<= branch): blocked per
      shield/exit rules, exited NOT set. Off-by-one to > is the failure. */
{
  const pl = { id: 'home', r: 100, shield: 5 };
  const m = { launchPlanet: 'home' };
  assert.equal(ordnance.blocked(m, pl, pl.r + 52), false, 'home outbound passes at boundary');
  assert.equal(m.exited, undefined, 'exited NOT set at boundary');
}
{
  const pl = { id: 'other', r: 100, shield: 5 };
  const m = { launchPlanet: 'home' };
  assert.equal(ordnance.blocked(m, pl, pl.r + 52), true, 'inside boundary blocked by shield');
  assert.equal(m.exited, undefined);
}

/* 4. exited permanence with shield down at exit: outside pass sets exited even
      with shield 0; later restore + return leg is blocked. exited NOT set when
      pl.id !== m.launchPlanet. */
{
  const pl = { id: 'home', r: 100, shield: 0 };
  const m = { launchPlanet: 'home' };
  assert.equal(ordnance.blocked(m, pl, 200), false, 'outside pass');
  assert.equal(m.exited, true, 'exited set even when shield down');
  pl.shield = 15;
  assert.equal(ordnance.blocked(m, pl, 100), true, 'return leg blocked after restore');
  assert.equal(pl.shield, 15, 'blocked mutates no planet state');
}
{
  const pl = { id: 'other', r: 100, shield: 0 };
  const m = { launchPlanet: 'home' };
  assert.equal(ordnance.blocked(m, pl, 200), false);
  assert.ok(!m.exited, 'exited NOT set when pl.id !== launchPlanet');
}

/* 5. Non-base missiles never bypass: no launchPlanet -> exited never set, and
      blocked iff pl.shield > 0 exactly like any other planet. */
{
  const pl = { id: 'home', r: 100, shield: 5 };
  const m = {};
  assert.equal(ordnance.blocked(m, pl, 200), false, 'outside pass');
  assert.ok(!m.exited, 'exited never set for non-base missile');
  assert.equal(ordnance.blocked(m, pl, 100), true, 'blocked by shield like any planet');
  pl.shield = 0;
  assert.equal(ordnance.blocked(m, pl, 100), false, 'shield down -> not blocked');
  assert.ok(!m.exited);
}

console.log('ordnance steer budget/trim and one-way shield OK');
