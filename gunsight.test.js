'use strict';

/*
 * gunsight.test.js — acceptance tests for gunsight.js lead(from, target, A).
 *
 * The real arena module is injected as A. Every prediction is verified by
 * re-advancing a clone of the target with arena.advance and comparing the
 * result, so a bearing-convention mismatch between A.relative and A.advance
 * fails loudly instead of silently producing wrong intercepts.
 */

const assert = require('node:assert/strict');
const A = require('./arena.js');

const CIRC = 2 * Math.PI * A.R;
const BULLET = 1500;

/* ---- load: must expose lead, and must load cleanly under Node ---- */

let api = {};
let loadErr = null;
try {
  api = require('./gunsight.js');
} catch (e) {
  loadErr = e;
}
if (loadErr) {
  // Surface the real load failure (e.g. an unguarded window reference) while
  // still failing with the required LEAD_API marker.
  console.error('gunsight.js failed to load:', loadErr && (loadErr.stack || loadErr.message));
}
assert.equal(typeof api.lead, 'function', 'LEAD_API');
const lead = api.lead;

/* ---- helpers ---- */

function dist(p, q) {
  return A.relative(p, q).d;
}

function speedOf(t) {
  if (t.kind) return t.speed;
  return Math.hypot(t.vx || 0, t.vy || 0);
}

function bearingOf(t) {
  if (t.kind) return t.a;
  return Math.atan2(t.vy || 0, t.vx || 0);
}

/** Where the target actually is dt seconds from now, per the arena's own motion. */
function future(t, dt) {
  const p = { x: t.x, y: t.y };
  A.advance(p, speedOf(t) * dt, bearingOf(t));
  return p;
}

function assertSolutionShape(sol, from) {
  assert.ok(sol && typeof sol === 'object', 'solution object');
  assert.equal(typeof sol.x, 'number');
  assert.equal(typeof sol.y, 'number');
  assert.equal(typeof sol.t, 'number');
  assert.ok(Number.isFinite(sol.x) && Number.isFinite(sol.y) && Number.isFinite(sol.t));
  assert.ok(sol.t >= 0 && sol.t <= 1 + 1e-9, 'intercept within 1s budget');
  assert.ok(dist(from, sol) <= BULLET + 1e-6, 'intercept within 1500 range');
}

/* ---- 1. stationary target: exact straight-line lead ---- */

{
  const from = { x: 1000, y: 100 };
  const target = { x: 1600, y: 100, vx: 0, vy: 0 };
  const d = dist(from, target);
  assert.ok(d > 0 && d < BULLET);
  const sol = lead(from, target, A);
  assert.ok(sol, 'stationary target yields a solution');
  assertSolutionShape(sol, from);
  assert.ok(Math.abs(sol.t - d / BULLET) < 1e-3, 't = d / 1500 for a stationary target');
  assert.ok(dist(sol, target) < 0.5, 'stationary intercept point is the target');
}

/* ---- 2. crossing missile (kind homing): constant speed along bearing a ---- */

{
  const from = { x: 2000, y: 0 };
  const los = A.relative(from, { x: 2800, y: 0 }).a;
  const target = { x: 2800, y: 0, kind: 'homing', speed: 555, a: los + Math.PI / 2 };
  const d = dist(from, target);
  const sol = lead(from, target, A);
  assert.ok(sol, 'crossing missile yields a solution');
  assertSolutionShape(sol, from);
  assert.ok(sol.t >= d / BULLET - 1e-9, 'cannot beat the straight-line bullet time');
  assert.ok(dist(sol, future(target, sol.t)) < 15, 'intercept point matches arena motion');
}

/* ---- 3. approaching missile (kind straight): faster than straight-line time ---- */

{
  const from = { x: 500, y: 300 };
  const los = A.relative(from, { x: 1100, y: 300 }).a;
  const target = { x: 1100, y: 300, kind: 'straight', speed: 900, a: los + Math.PI };
  const d = dist(from, target);
  const sol = lead(from, target, A);
  assert.ok(sol, 'approaching missile yields a solution');
  assertSolutionShape(sol, from);
  assert.ok(sol.t < d / BULLET - 1e-6, 'closing target intercepts sooner than d/1500');
  assert.ok(dist(sol, future(target, sol.t)) < 15, 'intercept point matches arena motion');
}

/* ---- 4. kind wins over stray vx/vy; planetary is also constant-speed ---- */

{
  const from = { x: 2000, y: 0 };
  const los = A.relative(from, { x: 2800, y: 0 }).a;
  const target = {
    x: 2800, y: 0, kind: 'planetary', speed: 277.5, a: los + Math.PI / 2,
    vx: 999, vy: -999 // must be ignored for missile kinds
  };
  const sol = lead(from, target, A);
  assert.ok(sol, 'planetary missile yields a solution');
  assertSolutionShape(sol, from);
  assert.ok(dist(sol, future(target, sol.t)) < 15, 'kind speed/bearing used, not vx/vy');
}

/* ---- 5. plane fallback: vx/vy, no kind ---- */

{
  const from = { x: 0, y: 0 };
  const target = { x: 700, y: 0, vx: 0, vy: 300 }; // moving due south
  const d = dist(from, target);
  const sol = lead(from, target, A);
  assert.ok(sol, 'moving plane yields a solution');
  assertSolutionShape(sol, from);
  assert.ok(dist(sol, future(target, sol.t)) < 15, 'plane lead matches arena motion');
}

/* ---- 6. fleeing target inside the 1s budget ---- */

{
  const from = { x: 3000, y: 0 };
  const target = { x: 4000, y: 0, kind: 'homing', speed: 390, a: 0 }; // fleeing east
  const d = dist(from, target);
  assert.ok(d < BULLET);
  const sol = lead(from, target, A);
  assert.ok(sol, 'fleeing target within 1s yields a solution');
  assertSolutionShape(sol, from);
  assert.ok(Math.abs(sol.t - d / (BULLET - 390)) < 0.02, 't = d / closing speed');
  assert.ok(dist(sol, future(target, sol.t)) < 15, 'intercept point matches arena motion');
}

/* ---- 7. lifetime: reject intercept later than target.remaining ---- */

{
  const from = { x: 100, y: 50 };
  const base = { x: 700, y: 50, vx: 0, vy: 0 };
  const d = dist(from, base);
  const tooLate = { ...base, remaining: 0.05 }; // intercept ~0.4s away
  const r = lead(from, tooLate, A);
  assert.ok(r === null || r === undefined, 'intercept beyond remaining is rejected');

  const inTime = { ...base, remaining: 0.8 };
  const sol = lead(from, inTime, A);
  assert.ok(sol, 'intercept within remaining is returned');
  assertSolutionShape(sol, from);
  assert.ok(sol.t <= 0.8 + 1e-9, 'intercept honours remaining');
  assert.ok(Math.abs(sol.t - d / BULLET) < 1e-3);

  // remaining far beyond the 1s budget must not stretch the search window.
  const generous = { ...base, remaining: 3 };
  const g = lead(from, generous, A);
  assert.ok(g, 'generous remaining still yields a solution');
  assertSolutionShape(g, from);
  assert.ok(Math.abs(g.t - d / BULLET) < 1e-3, 'remaining acts as an upper bound only');
}

/* ---- 8. range: out of 1500 is null ---- */

{
  const from = { x: 0, y: 0 };
  const far = { x: 1600, y: 0, vx: 0, vy: 0 };
  assert.ok(dist(from, far) > BULLET);
  const r = lead(from, far, A);
  assert.ok(r === null || r === undefined, 'target beyond 1500 is rejected');
}

/* ---- 9. time budget: fleeing target whose intercept exceeds 1s is null ---- */

{
  const from = { x: 3000, y: 0 };
  const target = { x: 4400, y: 0, kind: 'homing', speed: 390, a: 0 }; // 1400 away
  const d = dist(from, target);
  assert.ok(d < BULLET, 'still inside range');
  assert.ok(d / (BULLET - 390) > 1, 'intercept would exceed the 1s budget');
  const r = lead(from, target, A);
  assert.ok(r === null || r === undefined, 'intercept beyond 1s is rejected');
}

/* ---- 10. seam: bearing and advance agree across x = 0 ---- */

{
  // Stationary target just across the seam.
  const from = { x: CIRC - 50, y: 0 };
  const target = { x: 150, y: 0, vx: 0, vy: 0 };
  const d = dist(from, target);
  assert.ok(Math.abs(d - 200) < 1e-6, 'seam distance is 200');
  const sol = lead(from, target, A);
  assert.ok(sol, 'seam stationary target yields a solution');
  assertSolutionShape(sol, from);
  assert.ok(dist(sol, target) < 0.5, 'seam intercept point is the target');

  // Moving target that crosses the seam mid-flight.
  const from2 = { x: CIRC - 400, y: 0 };
  const target2 = { x: CIRC - 100, y: 0, kind: 'straight', speed: 900, a: 0 };
  const sol2 = lead(from2, target2, A);
  assert.ok(sol2, 'seam moving target yields a solution');
  assertSolutionShape(sol2, from2);
  const at = future(target2, sol2.t);
  assert.ok(at.x < CIRC / 2, 'target wrapped past the seam');
  assert.ok(dist(sol2, at) < 15, 'seam intercept matches arena motion');
}

/* ---- 11. injected A is used, and callers' objects are never mutated ---- */

{
  const from = { x: 1000, y: 100, a: 0.3, frame: 0.1, vx: 10, vy: -5 };
  const target = { x: 1600, y: 100, kind: 'homing', speed: 555, a: 1.2 };
  const calls = { relative: 0, advance: 0, touchedCaller: false };
  const spy = {
    R: A.R,
    relative: (f, t) => { calls.relative++; return A.relative(f, t); },
    advance: (p, d, a) => {
      calls.advance++;
      if (p === from || p === target) calls.touchedCaller = true;
      return A.advance(p, d, a);
    }
  };
  const sol = lead(from, target, spy);
  assert.ok(sol, 'spy A produces a solution');
  assert.ok(calls.relative > 0, 'lead uses the injected A.relative');
  assert.ok(calls.advance > 0, 'lead uses the injected A.advance');
  assert.ok(!calls.touchedCaller, 'A.advance is only ever called on clones');
}

/* ---- 12. no mutation of from/target, including on the null path ---- */

{
  const from = { x: 1000, y: 100, a: 0.3, frame: 0.1, vx: 10, vy: -5 };
  const cases = [
    { x: 1600, y: 100, vx: 0, vy: 0 },
    { x: 2800, y: 0, kind: 'homing', speed: 555, a: 1.2 },
    { x: 0, y: 0, vx: 0, vy: 300 },
    { x: CIRC - 100, y: 0, kind: 'straight', speed: 900, a: 0 },
    { x: 1600, y: 0, vx: 0, vy: 0 }, // in-range solution path
    { x: 700, y: 50, vx: 0, vy: 0, remaining: 0.05 } // lifetime -> null path
  ];
  for (const t of cases) {
    const f0 = JSON.stringify(from);
    const t0 = JSON.stringify(t);
    lead(from, t, A);
    assert.equal(JSON.stringify(from), f0, 'from is not mutated');
    assert.equal(JSON.stringify(t), t0, 'target is not mutated');
  }
}

/* ---- 13. deterministic across repeated calls ---- */

{
  const from = { x: 2000, y: 0 };
  const target = { x: 2800, y: 0, kind: 'homing', speed: 555, a: 1.2 };
  const a = lead(from, target, A);
  const b = lead(from, target, A);
  assert.ok(a && b);
  assert.equal(a.x, b.x);
  assert.equal(a.y, b.y);
  assert.equal(a.t, b.t);
}

console.log('gunsight lead: stationary, crossing, approaching, lifetime, seam, no-mutation OK');
