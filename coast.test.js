const a = require('./arena');
const assert = require('node:assert/strict');

const TOL = 1e-5;   // absolute tolerance on snapshot speed
const V0 = 300;

// Deterministic initial state: explicit position/heading/velocity removes the
// Math.random spawn, no planets, no field, no missiles.
function setup(v0) {
  const w = a.create(false, 0);
  const id = a.join(w, 'coast', 0);
  const p = w.planes.find(q => q.id === id);
  assert.ok(p, 'join returned a plane');
  p.x = 1000; p.y = 0; p.a = 0; p.frame = 0;
  p.vx = v0; p.vy = 0; p.speed = v0;
  p.dead = false;
  return { w, id };
}

function speed(w, id) {
  const s = a.snapshot(w).planes.find(q => q.id === id);
  assert.ok(s, 'plane present in snapshot');
  return s.speed;   // snapshot speed, never raw vx/vy
}

function run(seconds, dt, keys, v0) {
  const { w, id } = setup(v0 == null ? V0 : v0);
  a.input(w, id, keys || {});
  let left = seconds;
  while (left > 1e-9) {
    const h = Math.min(dt, left);
    a.step(w, h);
    left -= h;
  }
  return speed(w, id);
}

function near(actual, expected, msg) {
  assert.ok(Math.abs(actual - expected) < TOL,
    msg + ': expected ' + expected + ' got ' + actual);
}

// 1. Baseline-fail: one second of pure coast must damp at COAST_DRAG = 0.06.
//    Against the unmodified arena (COAST_DRAG = 0.4) this fails.
near(run(1, 1), V0 * Math.exp(-0.06), 'COAST_RATE');

// 2. Frame-rate invariance: the same 1s coast driven at different step rates.
for (const dt of [1, 0.5, 1 / 30, 1 / 60, 0.011]) {
  near(run(1, dt), V0 * Math.exp(-0.06), 'COAST_RATE');
}

// 3. Brake alone equals the old passive drag 0.4, total not extra.
near(run(1, 1, { brake: true }), V0 * Math.exp(-0.4), 'BRAKE_RATE');

// 4. Brake overrides thrust: gas+brake decelerates exactly like brake alone.
const gasBrake = run(1, 1, { brake: true, thrust: true });
near(gasBrake, V0 * Math.exp(-0.4), 'BRAKE_OVERRIDES_THRUST');
assert.ok(gasBrake < V0, 'BRAKE_OVERRIDES_THRUST: gas+brake must decelerate');

// 5. Turning adds TURN_DRAG on top of the selected base drag, exactly once.
near(run(1, 1, { right: true }), V0 * Math.exp(-(0.06 + 0.18)), 'TURN_DRAG_COAST');
near(run(1, 1, { brake: true, right: true }), V0 * Math.exp(-(0.4 + 0.18)), 'TURN_DRAG_BRAKE');

// 6. Powered maximum unchanged: thrust alone still reaches MAX_SPEED = 390.
const powered = run(3, 1, { thrust: true }, 0);
assert.ok(Math.abs(powered - 390) < 1e-9, 'POWERED_MAX: expected 390 got ' + powered);

// 7. Stop threshold preserved: coasting below COAST_STOP = 10 still rests.
near(run(1, 1, {}, 5), 0, 'COAST_STOP');
near(run(1, 1, {}, 20), 20 * Math.exp(-0.06), 'COAST_STOP');

console.log('coast drag, brake override, turn drag, frame rates OK');
