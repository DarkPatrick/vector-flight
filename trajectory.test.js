'use strict';
const assert = require('node:assert/strict');
const O = require('./ordnance');

/* 0. Baseline API shape. trajectory must be an export on the existing api
      object; a new export shape or a wrong name fails here first. */
assert.equal(typeof O.trajectory, 'function', 'PATH_API');

const EPS = 1e-9;
const STEP = 0.5;

/* ---------------------------------------------------------------------------
 * Pinned A contract (the interpolation adapter).
 *
 *   A.relative(from, to)              -> {x, y} delta from `from` to `to`
 *   A.advance(from, delta, fraction)  -> {x, y} point `fraction` of the way
 *                                            from `from` along `delta`
 *
 * Both return fresh objects and mutate nothing they are handed. The points
 * handed to A are always plain {x, y} objects built by trajectory — never the
 * internal integration clone and never the input entity — so A sees exactly
 * two keys and finite numbers.
 * ------------------------------------------------------------------------- */
function makeA(rec) {
  return {
    relative: function (from, to) {
      const args = Array.prototype.slice.call(arguments);
      rec.push({ kind: 'relative', args: args, from: from, to: to });
      if (args.length !== 2 || !from || !to) return { x: NaN, y: NaN };
      return { x: to.x - from.x, y: to.y - from.y };
    },
    advance: function (from, delta, fraction) {
      const args = Array.prototype.slice.call(arguments);
      rec.push({ kind: 'advance', args: args, from: from, delta: delta, fraction: fraction });
      if (args.length !== 3 || !from || !delta || typeof fraction !== 'number') {
        return { x: NaN, y: NaN };
      }
      return { x: from.x + delta.x * fraction, y: from.y + delta.y * fraction };
    }
  };
}

function assertPlainPoint(p, label) {
  assert.ok(p && typeof p === 'object', label + ' is an object');
  const keys = Object.keys(p).sort();
  assert.deepEqual(keys, ['x', 'y'], label + ' carries only {x, y}');
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), label + ' finite');
}

/* integrate advances the clone linearly: (0,0) + k*step*(10,5).
   Samples: k=0 (0,0), k=1 (5,2.5), k=2 (10,5), k=3 (15,7.5). */
function makeIntegrator(count) {
  return function (clone, step) {
    count.n += 1;
    assert.equal(step, STEP, 'integrate receives the fixed step');
    assert.ok(clone && typeof clone === 'object', 'integrate receives a clone');
    clone.x += 10 * step;
    clone.y += 5 * step;
  };
}

/* 1. Nothing is integrated at construction, and t = 0 is the entity itself.
      The returned start point is fresh and is not mutated by later work. */
{
  const count = { n: 0 };
  const rec = [];
  const entity = { x: 3, y: -2, id: 'm', hp: 10 };
  const at = O.trajectory(entity, STEP, makeIntegrator(count), makeA(rec));

  assert.equal(typeof at, 'function', 'trajectory returns a function');
  assert.equal(count.n, 0, 'construction integrates nothing');
  assert.equal(rec.length, 0, 'construction touches A');

  const p0 = at(0);
  assert.equal(count.n, 0, 'at(0) integrates nothing');
  assert.equal(rec.length, 0, 'at(0) touches A');
  assertPlainPoint(p0, 'at(0) point');
  assert.ok(Math.abs(p0.x - 3) < EPS && Math.abs(p0.y + 2) < EPS, 'at(0) is the start point');
  assert.notEqual(p0, entity, 'at(0) is not the input entity');

  const p1 = at(STEP);
  assert.equal(count.n, 1, 'at(step) integrates once');
  assert.ok(Math.abs(p0.x - 3) < EPS && Math.abs(p0.y + 2) < EPS,
    'at(0) point is not mutated by later integration');
  assert.ok(Math.abs(p1.x - 8) < EPS && Math.abs(p1.y - 0.5) < EPS, 'at(step) is sample 1');
}

/* 2. Lazy bracketing: at(t) integrates exactly ceil(t/step) times, never
      upfront and never one step past the bracket. */
{
  const count = { n: 0 };
  const at = O.trajectory({ x: 0, y: 0 }, STEP, makeIntegrator(count), makeA([]));

  const p = at(0.25);
  assert.equal(count.n, 1, 'at(0.25) integrates exactly once');
  assertPlainPoint(p, 'at(0.25) point');
  assert.ok(Math.abs(p.x - 2.5) < EPS, 'x interpolated inside first bracket');
  assert.ok(Math.abs(p.y - 1.25) < EPS, 'y interpolated inside first bracket');

  const q = at(1.2);
  assert.equal(count.n, 3, 'at(1.2) integrates exactly ceil(1.2/0.5) = 3 times');
  assertPlainPoint(q, 'at(1.2) point');
  assert.ok(Math.abs(q.x - 12) < EPS, 'x at t=1.2');
  assert.ok(Math.abs(q.y - 6) < EPS, 'y at t=1.2');
}

/* 3. Exact multiples land on the sample, not the next one and not extrapolated. */
{
  const count = { n: 0 };
  const at = O.trajectory({ x: 0, y: 0 }, STEP, makeIntegrator(count), makeA([]));

  const a1 = at(STEP);
  assert.equal(count.n, 1, 'at(step) integrates once');
  assert.ok(Math.abs(a1.x - 5) < EPS, 'at(step) is sample 1 x');
  assert.ok(Math.abs(a1.y - 2.5) < EPS, 'at(step) is sample 1 y');

  const a2 = at(2 * STEP);
  assert.equal(count.n, 2, 'at(2*step) integrates twice');
  assert.ok(Math.abs(a2.x - 10) < EPS, 'at(2*step) is sample 2 x');
  assert.ok(Math.abs(a2.y - 5) < EPS, 'at(2*step) is sample 2 y');

  const a3 = at(3 * STEP);
  assert.equal(count.n, 3, 'at(3*step) integrates three times');
  assert.ok(Math.abs(a3.x - 15) < EPS, 'at(3*step) is sample 3 x');
  assert.ok(Math.abs(a3.y - 7.5) < EPS, 'at(3*step) is sample 3 y');
}

/* 4. Repeated and out-of-order queries are served from cache: no re-integration
      from zero, no extra steps, stable values. */
{
  const count = { n: 0 };
  const at = O.trajectory({ x: 0, y: 0 }, STEP, makeIntegrator(count), makeA([]));

  const hi = at(2 * STEP);
  assert.equal(count.n, 2, 'first far query integrates twice');

  const lo = at(STEP);
  assert.equal(count.n, 2, 'earlier query served from cache, zero new steps');
  assert.ok(Math.abs(lo.x - 5) < EPS && Math.abs(lo.y - 2.5) < EPS, 'cached earlier point correct');

  const hi2 = at(2 * STEP);
  assert.equal(count.n, 2, 'repeat far query adds no steps');
  assert.ok(Math.abs(hi2.x - hi.x) < 1e-12 && Math.abs(hi2.y - hi.y) < 1e-12, 'far point stable');

  /* Samples 0..2 are already cached, so t = 1.5*step brackets [1,2] and must
     be interpolated from the cache with zero additional integrate calls. */
  const mid = at(1.5 * STEP);
  assert.equal(count.n, 2, 'bracket 1..2 already cached, zero new steps');
  assert.ok(Math.abs(mid.x - 7.5) < EPS, 'midpoint of cached bracket 1..2');
  assert.ok(Math.abs(mid.y - 3.75) < EPS, 'y midpoint of cached bracket 1..2');

  const lo2 = at(STEP);
  assert.equal(count.n, 2, 'cached point still cached after later work');
  assert.ok(Math.abs(lo2.x - 5) < EPS, 'earlier point unchanged');

  /* A genuinely new bracket still integrates exactly one more step. */
  const beyond = at(2.5 * STEP);
  assert.equal(count.n, 3, 'new bracket integrates exactly one more step');
  assert.ok(Math.abs(beyond.x - 12.5) < EPS, 'midpoint of bracket 2..3');
  assert.ok(Math.abs(beyond.y - 6.25) < EPS, 'y midpoint of bracket 2..3');
}

/* 5. Mutation isolation: the input entity, the integration clone and every
      previously returned point stay untouched. */
{
  const count = { n: 0 };
  const entity = { x: 0, y: 0, id: 'm', hp: 10 };
  const seen = [];
  const integrate = function (clone, step) {
    count.n += 1;
    seen.push(clone);
    assert.notEqual(clone, entity, 'integrate gets a clone, not the entity');
    /* hp is never written by this integrator, so it must survive every call. */
    assert.equal(clone.hp, 10, 'shallow clone carries untouched entity fields');
    /* The clone is persistent across calls, so only the first call can still
       observe the original id before this integrator overwrites it. */
    if (count.n === 1) assert.equal(clone.id, 'm', 'first integrate sees carried-over field');
    clone.x += 10 * step;
    clone.y += 5 * step;
    clone.id = 'mutated';
  };
  const at = O.trajectory(entity, STEP, integrate, makeA([]));

  const first = at(0.25);
  assert.equal(entity.x, 0, 'entity x never mutated');
  assert.equal(entity.y, 0, 'entity y never mutated');
  assert.equal(entity.id, 'm', 'entity untouched by integrate');
  assert.equal(entity.hp, 10, 'entity hp untouched by integrate');

  const later = at(1.2);
  assert.ok(Math.abs(later.x - 12) < EPS, 'later query unaffected by earlier work');
  assert.ok(Math.abs(later.y - 6) < EPS, 'later y unaffected by earlier work');
  assert.ok(Math.abs(first.x - 2.5) < EPS && Math.abs(first.y - 1.25) < EPS,
    'previous returned point is not mutated by later integration');
  assert.equal(count.n, 3, 'later query integrates to its own bracket');

  first.x = 999;
  first.y = -999;
  const again = at(0.25);
  assert.ok(Math.abs(again.x - 2.5) < EPS, 'mutating a returned point does not corrupt the cache');
  assert.ok(Math.abs(again.y - 1.25) < EPS, 'y stable after caller mutation');
  assert.equal(count.n, 3, 'repeat query adds no steps');

  assert.ok(seen.length >= 1, 'integration clone recorded for identity check');
  assert.notEqual(first, seen[0], 'returned point is not the integration clone');
  assert.notEqual(later, seen[0], 'later returned point is not the integration clone');
  assert.equal(entity.x, 0, 'entity still pristine');
}

/* 6. A is driven with fresh {x, y} points and the pinned call shapes. */
{
  const count = { n: 0 };
  const rec = [];
  const clones = [];
  const entity = { x: 0, y: 0, id: 'm', hp: 10 };
  const integrate = function (clone, step) {
    count.n += 1;
    clones.push(clone);
    clone.x += 10 * step;
    clone.y += 5 * step;
  };
  const at = O.trajectory(entity, STEP, integrate, makeA(rec));

  const p = at(0.25);
  assert.ok(rec.length >= 2, 'interpolation goes through A');
  const rel = rec.filter(function (c) { return c.kind === 'relative'; });
  const adv = rec.filter(function (c) { return c.kind === 'advance'; });
  assert.ok(rel.length >= 1, 'A.relative used');
  assert.ok(adv.length >= 1, 'A.advance used');
  assert.ok(clones.length >= 1, 'integration clone recorded for identity check');

  rel.forEach(function (c) {
    assert.equal(c.args.length, 2, 'A.relative called with exactly two points');
    assertPlainPoint(c.from, 'A.relative from');
    assertPlainPoint(c.to, 'A.relative to');
    assert.notEqual(c.from, entity, 'A.relative from is not the input entity');
    assert.notEqual(c.to, entity, 'A.relative to is not the input entity');
    clones.forEach(function (cl) {
      assert.notEqual(c.from, cl, 'A.relative from is not the integration clone');
      assert.notEqual(c.to, cl, 'A.relative to is not the integration clone');
    });
  });

  adv.forEach(function (c) {
    assert.equal(c.args.length, 3, 'A.advance called with point, delta, fraction');
    assertPlainPoint(c.from, 'A.advance from');
    assert.ok(c.delta && typeof c.delta === 'object', 'A.advance delta object');
    assert.ok(Number.isFinite(c.delta.x) && Number.isFinite(c.delta.y), 'delta finite');
    assert.equal(typeof c.fraction, 'number', 'fraction is a number');
    assert.ok(c.fraction >= 0 && c.fraction <= 1, 'fraction inside [0,1]');
    assert.notEqual(c.from, entity, 'A.advance from is not the input entity');
    clones.forEach(function (cl) {
      assert.notEqual(c.from, cl, 'A.advance from is not the integration clone');
      assert.notEqual(c.delta, cl, 'A.advance delta is not the integration clone');
    });
  });

  assert.ok(Math.abs(p.x - 2.5) < EPS && Math.abs(p.y - 1.25) < EPS, 'interpolated value');
}

console.log('trajectory lazy sampling, caching and mutation isolation OK');
