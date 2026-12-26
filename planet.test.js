'use strict';

/*
 * planet.test.js — acceptance tests for the sphere upgrade of arena.js.
 *
 * Contract under test:
 *   api.R === 1800
 *   x = longitude arc units in [0, 2*pi*R)
 *   y = south latitude arc units in [-pi*R/2, pi*R/2]
 *   a = radians, clockwise from local east toward south
 *   api.relative(from, to) -> { d, a }   shortest arc + initial bearing
 *   api.advance(p, d, a)   mutates x,y,a,frame,vx/vy along a great circle
 *   max speed 390, thrust 820, extra drag 0.18/s while turning
 *   missiles 555, up to 10% slower at full turn, recovering straight
 *   snapshot planes gain speed + frame, missiles gain speed (additive only)
 *
 * The SPHERE_MISSING guard below is the FIRST statement after module load:
 * it must run before any api.relative / api.advance call so a pre-upgrade
 * arena.js fails with the designated sentinel instead of a TypeError.
 */

const assert = require('node:assert/strict');
const api = require('./arena');

if (
  !api ||
  typeof api.relative !== 'function' ||
  typeof api.advance !== 'function' ||
  api.R !== 1800
) {
  console.error('SPHERE_MISSING');
  process.exit(1);
}

const R = api.R;
const TAU = Math.PI * 2;
const HALF_PI = Math.PI / 2;
const MAX_SPEED = 390;
const THRUST = 820;
const MISSILE_SPEED = 555;

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function norm(a) {
  a = a % TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
}

function angEq(got, want, tol, msg) {
  const d = Math.abs(norm(got - want));
  assert.ok(d <= tol, (msg || 'angle') + ': got ' + got + ' want ~' + want + ' (|d|=' + d + ')');
}

function near(got, want, tol, msg) {
  assert.ok(
    Number.isFinite(got) && Math.abs(got - want) <= tol,
    (msg || 'value') + ': got ' + got + ' want ~' + want
  );
}

function inBounds(p, msg) {
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), (msg || 'pos') + ': non-finite position');
  assert.ok(p.x >= 0 && p.x < TAU * R + 1e-6, (msg || 'pos') + ': x out of range ' + p.x);
  assert.ok(p.y >= -HALF_PI * R - 1e-6 && p.y <= HALF_PI * R + 1e-6, (msg || 'pos') + ': y out of range ' + p.y);
}

function plane(o) {
  return Object.assign({ x: 0, y: 0, a: 0, frame: 0, vx: 0, vy: 0 }, o || {});
}

function speedOf(p) {
  return Math.hypot(p.vx || 0, p.vy || 0);
}

function worldWith() {
  const w = api.create(false, 0);
  const id = api.join(w, 'pilot', 0);
  assert.equal(typeof id, 'number');
  return { w, id };
}

function place(w, id, x, y, a) {
  const p = w.planes.find((q) => q.id === id);
  assert.ok(p, 'plane exists');
  p.x = x;
  p.y = y;
  p.a = a;
  p.vx = 0;
  p.vy = 0;
  return p;
}

function snapPlane(w, id) {
  return api.snapshot(w).planes.find((p) => p.id === id);
}

/* ------------------------------------------------------------------ */
/* 1. surface shape                                                    */
/* ------------------------------------------------------------------ */

assert.equal(R, 1800, 'sphere radius');
assert.ok(typeof api.create === 'function');
assert.ok(typeof api.join === 'function');
assert.ok(typeof api.leave === 'function');
assert.ok(typeof api.input === 'function');
assert.ok(typeof api.step === 'function');
assert.ok(typeof api.snapshot === 'function');

{
  const w = api.create(false, 0);
  const id = api.join(w, 'spherical', 0);
  const p = snapPlane(w, id);
  assert.ok(p, 'plane present');
  assert.ok(Number.isFinite(p.x) && p.x >= 0 && p.x < TAU * R, 'spawn x in longitude range');
  assert.ok(Number.isFinite(p.y) && p.y >= -HALF_PI * R && p.y <= HALF_PI * R, 'spawn y in latitude range');
  assert.ok(Number.isFinite(p.a), 'spawn heading finite');
  assert.ok(Number.isFinite(p.speed), 'snapshot plane exposes numeric speed');
  assert.ok(Number.isFinite(p.frame), 'snapshot plane exposes numeric frame');
  assert.ok(p.hp > 0, 'gameplay fields preserved');
}

/* ------------------------------------------------------------------ */
/* 2. relative(): distance + bearing                                   */
/* ------------------------------------------------------------------ */

{
  // due east along the equator
  const r = api.relative({ x: 0, y: 0 }, { x: HALF_PI * R, y: 0 });
  near(r.d, HALF_PI * R, 1e-6, 'equatorial quarter arc');
  angEq(r.a, 0, 1e-9, 'east bearing is 0');

  // due north (south-latitude decreases)
  const n = api.relative({ x: 0, y: 0 }, { x: 0, y: -HALF_PI * R / 2 });
  near(n.d, HALF_PI * R / 2, 1e-6, 'meridional quarter arc');
  angEq(n.a, -HALF_PI, 1e-9, 'north bearing is -pi/2');

  // due south
  const s = api.relative({ x: 0, y: 0 }, { x: 0, y: HALF_PI * R / 2 });
  near(s.d, HALF_PI * R / 2, 1e-6, 'southward quarter arc');
  angEq(s.a, HALF_PI, 1e-9, 'south bearing is +pi/2');

  // crossing the seam: the short way from x=2piR-10 to x=10 runs EAST
  // (bearing ~0); the reverse pair runs WEST (bearing ~pi).
  const east = api.relative({ x: TAU * R - 10, y: 0 }, { x: 10, y: 0 });
  near(east.d, 20, 1e-6, 'seam-crossing distance');
  angEq(east.a, 0, 1e-9, 'east across the seam is bearing ~0');

  const west = api.relative({ x: 10, y: 0 }, { x: TAU * R - 10, y: 0 });
  near(west.d, 20, 1e-6, 'seam distance symmetric');
  angEq(west.a, Math.PI, 1e-9, 'west across the seam is bearing ~pi');
}

{
  // distance is symmetric and never exceeds half a circumference
  const pts = [
    { x: 0, y: 0 },
    { x: 100, y: -400 },
    { x: TAU * R - 1, y: HALF_PI * R - 1 },
    { x: Math.PI * R, y: 0 },
    { x: HALF_PI * R, y: -HALF_PI * R + 5 }
  ];
  for (let i = 0; i < pts.length; i++) {
    for (let j = 0; j < pts.length; j++) {
      const r = api.relative(pts[i], pts[j]);
      assert.ok(Number.isFinite(r.d) && r.d >= -1e-9, 'd finite and non-negative');
      assert.ok(r.d <= Math.PI * R + 1e-6, 'd within half circumference');
      assert.ok(Number.isFinite(r.a), 'bearing finite');
      const back = api.relative(pts[j], pts[i]);
      near(back.d, r.d, 1e-6, 'distance symmetric');
    }
  }
}

{
  // coincident points: any deterministic finite angle, d ~ 0
  const p = { x: 123.5, y: -77.25 };
  const r1 = api.relative(p, { x: p.x, y: p.y });
  const r2 = api.relative(p, { x: p.x, y: p.y });
  assert.ok(Number.isFinite(r1.d) && Math.abs(r1.d) < 1e-6, 'coincident distance ~ 0');
  assert.ok(Number.isFinite(r1.a), 'coincident bearing finite');
  assert.equal(r2.a, r1.a, 'coincident bearing deterministic');
  assert.equal(r2.d, r1.d, 'coincident distance deterministic');
}

{
  // exact antipodes: finite, deterministic, no pinned bearing
  const pairs = [
    [{ x: 0, y: 0 }, { x: Math.PI * R, y: 0 }],
    [{ x: 0, y: -HALF_PI * R }, { x: 0, y: HALF_PI * R }],
    [{ x: 100, y: 200 }, { x: 100 + Math.PI * R, y: -200 }]
  ];
  for (const [a, b] of pairs) {
    const r = api.relative(a, b);
    assert.ok(Number.isFinite(r.d), 'antipodal distance finite');
    assert.ok(r.d <= Math.PI * R + 1e-6, 'antipodal distance <= pi*R');
    assert.ok(Number.isFinite(r.a), 'antipodal bearing finite');
    const again = api.relative(a, b);
    assert.equal(again.a, r.a, 'antipodal bearing deterministic');
    assert.equal(again.d, r.d, 'antipodal distance deterministic');
  }
}

{
  // poles are ordinary points for relative()
  const pole = { x: 0, y: -HALF_PI * R };
  const r = api.relative(pole, { x: HALF_PI * R, y: 0 });
  near(r.d, HALF_PI * R, 1e-6, 'pole to equator is a quarter arc');
  assert.ok(Number.isFinite(r.a), 'pole bearing finite');
  const rp = api.relative(pole, { x: pole.x, y: pole.y });
  assert.ok(Number.isFinite(rp.d) && Math.abs(rp.d) < 1e-6, 'pole coincident');
  assert.ok(Number.isFinite(rp.a), 'pole coincident bearing finite');
}

/* ------------------------------------------------------------------ */
/* 3. advance(): great-circle motion                                   */
/* ------------------------------------------------------------------ */

{
  // east along the equator stays on the equator
  const p = plane({ x: 0, y: 0, a: 0 });
  api.advance(p, HALF_PI * R, 0);
  inBounds(p, 'equator east');
  near(p.x, HALF_PI * R, 1e-6, 'east along equator advances longitude');
  near(p.y, 0, 1e-6, 'east along equator keeps latitude');
  angEq(p.a, 0, 1e-6, 'heading still east');
}

{
  // north along a meridian keeps longitude
  const p = plane({ x: 0, y: 0, a: -HALF_PI });
  api.advance(p, HALF_PI * R / 4, -HALF_PI);
  inBounds(p, 'meridian north');
  near(p.y, -HALF_PI * R / 4, 1e-6, 'north reduces south-latitude');
  near(norm(p.x/R)*R, 0, 1e-6, 'north keeps longitude');
  angEq(p.a, -HALF_PI, 1e-6, 'heading still north');
}

{
  // zero distance is a no-op on position
  const p = plane({ x: 250, y: -120, a: 0.7, frame: 0.3, vx: 40, vy: -10 });
  const before = { x: p.x, y: p.y, a: p.a, frame: p.frame, vx: p.vx, vy: p.vy };
  api.advance(p, 0, 1.234);
  assert.equal(p.x, before.x);
  assert.equal(p.y, before.y);
  assert.equal(p.a, before.a);
  assert.equal(p.frame, before.frame);
  assert.equal(p.vx, before.vx);
  assert.equal(p.vy, before.vy);
}

{
  // arc length travelled matches d, and the bearing out of the start matches a
  const bearings = [0, 0.4, HALF_PI, 2.1, -HALF_PI, Math.PI - 0.05];
  for (const a of bearings) {
    const start = { x: 300, y: -150 };
    const p = plane({ x: start.x, y: start.y, a: 0 });
    const d = 400;
    api.advance(p, d, a);
    inBounds(p, 'advance bearing ' + a);
    const r = api.relative(start, { x: p.x, y: p.y });
    near(r.d, d, 1e-6, 'travelled arc length for bearing ' + a);
    angEq(r.a, a, 1e-6, 'initial bearing honoured for bearing ' + a);
  }
}

{
  // round trip: forward then reverse returns to the start
  const cases = [
    [{ x: 0, y: 0 }, 0],
    [{ x: 0, y: 0 }, HALF_PI],
    [{ x: 1000, y: -800 }, 0.9],
    [{ x: TAU * R - 5, y: 100 }, -2.4],
    [{ x: 0, y: -HALF_PI * R + 1 }, 1.1]
  ];
  for (const [start, a] of cases) {
    const p = plane({ x: start.x, y: start.y, a });
    api.advance(p, 500, a);
    inBounds(p, 'round trip leg 1');
    api.advance(p, 500, norm(p.a + Math.PI));
    inBounds(p, 'round trip leg 2');
    near(p.x, start.x, 1e-3, 'round trip x (bearing ' + a + ')');
    near(norm(p.y - start.y), 0, 1e-3, 'round trip y (bearing ' + a + ')');
  }
}

{
  // great circle: a diagonal hop does not simply add dx/dy
  const p = plane({ x: 0, y: 0, a: 0 });
  api.advance(p, HALF_PI * R, Math.PI / 4);
  inBounds(p, 'diagonal');
  const r = api.relative({ x: 0, y: 0 }, { x: p.x, y: p.y });
  near(r.d, HALF_PI * R, 1e-6, 'diagonal arc length');
}

/* ------------------------------------------------------------------ */
/* 4. advance(): velocity and frame transport                          */
/* ------------------------------------------------------------------ */

{
  // speed is preserved and the velocity vector rides along with the path
  const p = plane({ x: 0, y: 0, a: 0, frame: 0, vx: 100, vy: 0 });
  api.advance(p, 200, 0);
  near(speedOf(p), 100, 1e-6, 'speed preserved going east');
  near(p.vx, 100, 1e-6, 'velocity still eastward');
  near(p.vy, 0, 1e-6, 'no southward velocity gained');
}

{
  // Non-meridian path: parallel transport along a geodesic preserves the
  // angle between the velocity and the path tangent (and the speed).
  // A meridian would keep an eastward velocity purely east, so this block
  // deliberately uses a diagonal heading.
  const a = 0.7; // diagonal: neither a meridian nor the equator
  const p = plane({ x: 0, y: 0, a: 0, frame: 0, vx: 100, vy: 0 });
  p.a = a;
  api.advance(p, 400, a);
  inBounds(p, 'velocity transport');
  near(speedOf(p), 100, 1e-6, 'speed preserved while curving');

  // velocity direction relative to the path bearing is unchanged
  const relBefore = -a;
  const relAfter = norm(Math.atan2(p.vy, p.vx) - p.a);
  near(Math.abs(norm(relAfter - relBefore)), 0, 1e-6, 'velocity/path angle preserved');

  // the path is not a meridian, so the velocity genuinely rotated
  assert.ok(Math.abs(norm(p.a - a)) > 1e-3, 'diagonal path changes heading, a=' + p.a);
  assert.ok(Math.abs(p.vy) > 1, 'velocity picked up a component, vy=' + p.vy);
}

{
  // parallel transport along a meridian leaves the frame untouched
  const p = plane({ x: 0, y: 0, a: 0, frame: 0.7, vx: 0, vy: 0 });
  api.advance(p, HALF_PI * R / 4, -HALF_PI);
  inBounds(p, 'meridian frame');
  angEq(p.frame, 0.7, 1e-6, 'frame invariant along a meridian');

  const s = plane({ x: 0, y: 0, a: 0, frame: -2.2, vx: 0, vy: 0 });
  api.advance(s, HALF_PI * R / 3, HALF_PI);
  inBounds(s, 'south meridian frame');
  angEq(s.frame, -2.2, 1e-6, 'frame invariant along a southbound meridian');
}

{
  // Octant triangle: equator -> north pole -> equator -> start.
  const f0=0.35;
  function loop(){
    const p=plane({x:0,y:0,a:0,frame:f0});
    for(const to of [{x:0,y:-R*HALF_PI},{x:R*HALF_PI,y:0},{x:0,y:0}]){
      const path=api.relative(p,to);
      near(path.d,R*HALF_PI,1e-6,'quarter circumference');
      api.advance(p,path.d,path.a);
      inBounds(p,'triangle vertex');
    }
    return p;
  }
  const p=loop();
  near(norm(p.x/R)*R,0,1e-3,'loop closes in x');
  near(p.y,0,1e-3,'loop closes in y');
  near(Math.abs(norm(p.frame-f0)),HALF_PI,1e-6,'octant holonomy');
  assert.equal(loop().frame,p.frame,'holonomy deterministic');
}

{  // a full lap of the equator is a closed loop that returns the frame home
  const p = plane({ x: 0, y: 0, a: 0, frame: 1.1, vx: 30, vy: 0 });
  api.advance(p, TAU * R, 0);
  inBounds(p, 'equator lap');
  near(norm(p.x/R)*R, 0, 1e-3, 'equator lap closes in x');
  near(p.y, 0, 1e-3, 'equator lap closes in y');
  angEq(p.frame, 1.1, 1e-3, 'equator lap returns the frame');
  near(speedOf(p), 30, 1e-6, 'equator lap preserves speed');
}

/* ------------------------------------------------------------------ */
/* 5. poles and the seam                                               */
/* ------------------------------------------------------------------ */

{
  // exact poles: every bearing stays finite and in bounds
  const poles = [
    { x: 0, y: -HALF_PI * R },
    { x: TAU * R - 1, y: -HALF_PI * R },
    { x: 0, y: HALF_PI * R },
    { x: Math.PI * R, y: HALF_PI * R }
  ];
  for (const pole of poles) {
    for (const a of [0, 0.5, HALF_PI, Math.PI, -HALF_PI, 3.0]) {
      const p = plane({ x: pole.x, y: pole.y, a: 0, frame: 0.2, vx: 12, vy: -5 });
      api.advance(p, 300, a);
      inBounds(p, 'advance from pole ' + pole.x + ',' + pole.y + ' bearing ' + a);
      assert.ok(Number.isFinite(p.a), 'heading finite after pole advance');
      assert.ok(Number.isFinite(p.frame), 'frame finite after pole advance');
      near(speedOf(p), Math.hypot(12, 5), 1e-6, 'speed preserved from pole');
      const r = api.relative(pole, { x: p.x, y: p.y });
      assert.ok(Number.isFinite(r.d) && Number.isFinite(r.a), 'relative from pole finite');
    }
  }
}

{
  // arriving exactly on a pole
  const p = plane({ x: 0, y: 0, a: 0 });
  api.advance(p, HALF_PI * R, -HALF_PI);
  inBounds(p, 'arrive at north pole');
  near(p.y, -HALF_PI * R, 1e-6, 'reached the north pole');
  const r = api.relative({ x: 0, y: 0 }, { x: p.x, y: p.y });
  near(r.d, HALF_PI * R, 1e-6, 'pole arrival distance');
  assert.ok(Number.isFinite(r.a), 'pole arrival bearing finite');
}

{
  // repeated seam crossings never drift out of range
  const p = plane({ x: TAU * R - 20, y: 0, a: 0, frame: 0, vx: 0, vy: 0 });
  for (let i = 0; i < 50; i++) {
    api.advance(p, 50, 0);
    inBounds(p, 'seam crossing ' + i);
  }
  const q = plane({ x: 0, y: 100, a: HALF_PI, frame: 0 });
  for (let i = 0; i < 50; i++) {
    api.advance(q, 60, HALF_PI + 0.01);
    inBounds(q, 'southbound drift ' + i);
  }
}

{
  // long random-ish flight stays on the sphere
  const p = plane({ x: 0, y: 0, a: 0, frame: 0 });
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < 400; i++) {
    api.advance(p, 25 + rnd() * 60, (rnd() - 0.5) * TAU);
    inBounds(p, 'long flight step ' + i);
    assert.ok(Number.isFinite(p.a) && Number.isFinite(p.frame), 'state finite at step ' + i);
  }
}

/* ------------------------------------------------------------------ */
/* 6. flight envelope: max speed, thrust, turn drag                    */
/* ------------------------------------------------------------------ */

{
  const { w, id } = worldWith();
  const p = place(w, id, 0, 0, 0);
  api.input(w, id, { thrust: true });
  const dt = 1 / 60;
  let peak = 0;
  for (let i = 0; i < 60 * 12; i++) {
    api.step(w, dt);
    const s = snapPlane(w, id);
    assert.ok(Number.isFinite(s.speed), 'speed numeric during flight');
    peak = Math.max(peak, s.speed);
    assert.ok(s.speed <= MAX_SPEED + 1e-6, 'max speed 390 respected, got ' + s.speed);
    inBounds(p, 'flight bounds');
  }
  const final = snapPlane(w, id).speed;
  assert.ok(final > MAX_SPEED - 5, 'straight-line thrust reaches the 390 cap, got ' + final);
  assert.ok(peak <= MAX_SPEED + 1e-6);
}

{
  // thrust 820: initial acceleration from rest
  const { w, id } = worldWith();
  const p = place(w, id, 0, 0, 0);
  p.vx = 0;
  p.vy = 0;
  api.input(w, id, { thrust: true });
  const dt = 1 / 1000;
  api.step(w, dt);
  const v = speedOf(p);
  const accel = v / dt;
  assert.ok(
    accel > THRUST * 0.95 && accel < THRUST * 1.05,
    'thrust ~820 arc units/s^2, measured ' + accel
  );
}

{
  // turning adds 0.18/s of drag. The heading also rotates at TURN_RATE,
  // so thrust is spent off-axis and the terminal speed is not a clean
  // 820/2.18; the contract only requires the extra drag to slow turning
  // flight relative to straight flight.
  const straight = worldWith();
  place(straight.w, straight.id, 0, 0, 0);
  api.input(straight.w, straight.id, { thrust: true });
  for (let i = 0; i < 60 * 12; i++) api.step(straight.w, 1 / 60);
  const vStraight = snapPlane(straight.w, straight.id).speed;

  const turning = worldWith();
  place(turning.w, turning.id, 0, 0, 0);
  api.input(turning.w, turning.id, { thrust: true, right: true });
  for (let i = 0; i < 60 * 12; i++) {
    api.step(turning.w, 1 / 60);
    const s = snapPlane(turning.w, turning.id);
    assert.ok(s.speed <= MAX_SPEED + 1e-6, 'turning never exceeds max speed');
    inBounds(turning.w.planes.find((q) => q.id === turning.id), 'turning bounds');
  }
  const vTurn = snapPlane(turning.w, turning.id).speed;

  assert.ok(
    vTurn > 120 && vTurn < MAX_SPEED,
    'turning flight keeps a sane terminal speed, got ' + vTurn
  );
  assert.ok(vStraight > vTurn + 5, 'straight flight is faster than turning flight');
}

{
  // turning changes heading; coasting still bleeds speed
  const { w, id } = worldWith();
  const p = place(w, id, 0, 0, 0);
  api.input(w, id, { right: true });
  const a0 = p.a;
  api.step(w, 0.25);
  assert.ok(Math.abs(norm(p.a - a0)) > 1e-6, 'right key changes heading');

  api.input(w, id, { right: false, left: false, thrust: true });
  for (let i = 0; i < 60 * 6; i++) api.step(w, 1 / 60);
  const vFast = speedOf(p);
  assert.ok(vFast > 200, 'built up speed before coasting, got ' + vFast);
  api.input(w, id, { thrust: false });
  for (let i = 0; i < Math.ceil(2.5 * 60); i++) api.step(w, 1 / 60);
  near(speedOf(p),vFast*Math.exp(-.06*2.5),1e-5,'coasting drag over 2.5s');
  api.step(w,8);
  near(speedOf(p),vFast*Math.exp(-.06*10.5),1e-5,"extended coast");
  for(let i=0;i<60;i++)api.step(w,1);
  assert.equal(speedOf(p),0);
}

/* ------------------------------------------------------------------ */
/* 7. missiles                                                         */
/* ------------------------------------------------------------------ */

{
  // no enemies in range: straight flight at 555 for the whole lifetime
  const { w, id } = worldWith();
  place(w, id, 0, 0, 0);
  api.input(w, id, { fire: true });
  api.step(w, 1 / 60);
  api.input(w, id, { fire: false });
  let s = api.snapshot(w);
  const m0 = s.missiles.find((m) => m.owner === id);
  assert.ok(m0, 'missile launched');
  assert.ok(Number.isFinite(m0.speed), 'snapshot missile exposes numeric speed');
  near(m0.speed, 299.584375, .01, 'first tick speed');

  let prev = { x: m0.x, y: m0.y };
  let travelled = 0;
  let steps = 0;
  let minSpeed = Infinity;
  let maxSpeed = 0;
  while (steps < 60 * 6) {
    api.step(w, 1 / 60);
    const m = api.snapshot(w).missiles.find((q) => q.owner === id);
    if (!m) break;
    travelled += api.relative(prev, { x: m.x, y: m.y }).d;
    prev = { x: m.x, y: m.y };
    minSpeed = Math.min(minSpeed, m.speed);
    maxSpeed = Math.max(maxSpeed, m.speed);
    steps++;
  }
  const elapsed = steps / 60;
  assert.ok(elapsed > 4.5 && elapsed < 5.6, 'missile lifetime ~5s, got ' + elapsed);
  const avg = travelled / elapsed;
  assert.ok(avg > 530 && avg < 538, 'average speed ~534, got ' + avg);
  assert.ok(maxSpeed <= MISSILE_SPEED + 1e-6, 'missile never exceeds 555');
  assert.ok(Math.abs(minSpeed-305.01875)<.01 && maxSpeed===MISSILE_SPEED, 'ramp through cruise, got ' + minSpeed);
}

{
  // hard turn sheds up to 10% of speed, then recovers
  const w = api.create(false, 0);
  const shooter = api.join(w, 'shooter', 0);
  const target = api.join(w, 'target', 0);
  place(w, shooter, 0, 0, 0);            // heading east
  place(w, target, 0, -600, 0);          // dead north, inside lock range
  api.input(w, shooter, { fire: true });
  api.step(w, 1 / 60);
  api.input(w, shooter, { fire: false });

  let s = api.snapshot(w);
  const m0 = s.missiles.find((m) => m.owner === shooter);
  assert.ok(m0, 'missile launched at a nearby enemy');
  near(m0.speed, 299.584375*(.9+.1*Math.exp(-4/60)), .1, 'first powered turn');

  let minSpeed = Infinity;
  let maxSpeed = 0;
  let sawTurn = false;
  for (let i = 0; i < 60 * 5; i++) {
    api.step(w, 1 / 60);
    s = api.snapshot(w);
    const m = s.missiles.find((q) => q.owner === shooter);
    if (!m) break;
    assert.ok(Number.isFinite(m.speed), 'missile speed numeric');
    assert.ok(m.speed <= MISSILE_SPEED + 1e-6, 'missile speed capped at 555, got ' + m.speed);
    assert.ok(m.speed >= MISSILE_SPEED*(.53+.47*Math.min(1,m.motorTime/.8)) * 0.9 - 1e-6, 'missile slowdown capped at 10%, got ' + m.speed);
    if(m.motorTime<.8)continue;
    minSpeed = Math.min(minSpeed, m.speed);
    maxSpeed = Math.max(maxSpeed, m.speed);
    if (maxSpeed - minSpeed > 3) sawTurn = true;
  }
  assert.ok(sawTurn, 'missile speed drops while it steers, min=' + minSpeed + ' max=' + maxSpeed);
  assert.ok(minSpeed < MISSILE_SPEED - 3, 'observed a real slowdown, min=' + minSpeed);
}

/* ------------------------------------------------------------------ */
/* 8. snapshot is additive only                                        */
/* ------------------------------------------------------------------ */

{
  const w = api.create(true, 2);
  const id = api.join(w, 'observer', 1);
  api.input(w, id, { fire: true });
  api.step(w, 1 / 60);
  const s = api.snapshot(w);
  assert.equal(s.teams, true);
  assert.ok(Array.isArray(s.planes) && Array.isArray(s.missiles) && Array.isArray(s.explosions));
  for (const p of s.planes) {
    for (const k of ['id', 'name', 'team', 'bot', 'x', 'y', 'a', 'hp', 'score']) {
      assert.ok(k in p, 'plane keeps field ' + k);
    }
    assert.ok(!('token' in p), 'tokens stay server-side');
    assert.ok(Number.isFinite(p.speed) && Number.isFinite(p.frame), 'plane speed/frame numeric');
    assert.ok(p.x >= 0 && p.x < TAU * R && p.y >= -HALF_PI * R && p.y <= HALF_PI * R, 'plane in bounds');
  }
  for (const m of s.missiles) {
    for (const k of ['id', 'remaining', 'owner', 'x', 'y', 'a']) {
      assert.ok(k in m, 'missile keeps field ' + k);
    }
    assert.ok(Number.isFinite(m.speed), 'missile speed numeric');
    assert.ok(m.x >= 0 && m.x < TAU * R && m.y >= -HALF_PI * R && m.y <= HALF_PI * R, 'missile in bounds');
  }
  for (const e of s.explosions) {
    assert.ok(Number.isFinite(e.x) && Number.isFinite(e.y), 'explosion well formed');
  }
}

/* ------------------------------------------------------------------ */
/* 9. uniform-area spawn                                               */
/* ------------------------------------------------------------------ */

{
  const N = 3000;
  let polar = 0;
  let west = 0;
  for (let i = 0; i < N; i++) {
    const w = api.create(false, 0);
    const id = api.join(w, 's' + i, 0);
    const p = w.planes.find((q) => q.id === id);
    assert.ok(p, 'spawned plane');
    assert.ok(p.x >= 0 && p.x < TAU * R, 'spawn x in range');
    assert.ok(p.y >= -HALF_PI * R && p.y <= HALF_PI * R, 'spawn y in range');
    if (Math.abs(p.y) > HALF_PI * R / 2) polar++;   // |latitude| > 45deg
    if (p.x < Math.PI * R) west++;                  // half the longitudes
  }
  const polarFrac = polar / N;
  const westFrac = west / N;
  // Area element carries cos(lat): uniform-area spawn gives
  // P(|lat| > 45deg) = 1 - 2*sin(pi/4) = 1 - sqrt(2) ~ 0.293,
  // while uniform-in-y would give 0.5.
  assert.ok(
    polarFrac > 0.18 && polarFrac < 0.40,
    'spawn is area weighted, not uniform in y: polar fraction ' + polarFrac.toFixed(4)
  );
  assert.ok(
    Math.abs(westFrac - 0.5) < 0.06,
    'longitude spawn is uniform, got ' + westFrac.toFixed(4)
  );
}

console.log('sphere geometry, transport, speeds and turns OK');

