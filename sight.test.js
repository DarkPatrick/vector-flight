'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');

if (!fs.existsSync(path.join(__dirname, 'sight.js'))) {
  console.error('SIGHT_MISSING');
  process.exit(1);
}

const arena = require('./arena');
const sight = require('./sight');

const DEG = Math.PI / 180;

function plane(o) {
  return Object.assign({
    id: 0, name: 'p', team: 0, bot: false,
    x: 0, y: 0, a: 0, frame: 0, speed: 0,
    weapon: 'homing', hp: 15, score: 0
  }, o);
}
function snap(planes, missiles, teams) {
  return { teams: !!teams, planes: planes, missiles: missiles || [], explosions: [] };
}
function pointAt(from, d, bearing) {
  const p = { x: from.x, y: from.y };
  arena.advance(p, d, bearing);
  return { x: p.x, y: p.y };
}
function arcDist(p, q) { return arena.relative(p, q).d; }

/**
 * Independent geodesic intercept solve, written against the public arena
 * helpers only: clone the target, advance it along its velocity great circle,
 * and bisect f(t) = arcDist(self, clone(t)) - 900*t on [0,5].
 */
function intercept(self, target) {
  const vx = target.vx || 0, vy = target.vy || 0;
  const sp = Math.hypot(vx, vy);
  const vb = Math.atan2(vy, vx);
  const pos = (t) => {
    const c = { x: target.x, y: target.y, vx: vx, vy: vy };
    if (sp > 0) arena.advance(c, sp * t, vb);
    return c;
  };
  const f = (t) => arcDist(self, pos(t)) - 900 * t + 423*Math.min(.8,t)*(1-Math.min(.8,t)/1.6);
  let lo = 0, hi = 5;
  if (f(lo) * f(hi) > 0) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (f(lo) * f(mid) <= 0) hi = mid; else lo = mid;
  }
  const t = (lo + hi) / 2;
  return { t: t, point: pos(t) };
}
function near(p, q, tol) {
  assert.ok(p && typeof p.x === 'number' && typeof p.y === 'number', 'aim is a point');
  assert.ok(Math.abs(p.x - q.x) <= tol && Math.abs(p.y - q.y) <= tol,
    'aim ' + JSON.stringify(p) + ' near ' + JSON.stringify(q));
}

/* 1. no lock when self is dead (hp<=0) */
{
  const s = snap([plane({ id: 1, x: 0, y: 0, hp: 0 }), plane({ id: 2, x: 300, y: 0 })]);
  assert.equal(sight.solve(s, 1), null);
}

/* 2. no enemies -> null */
{
  const s = snap([plane({ id: 1, x: 0, y: 0 })]);
  assert.equal(sight.solve(s, 1), null);
}

/* 3. homing lock: aim at current target, time 0, fire false */
{
  const s = snap([plane({ id: 1, x: 0, y: 0 }), plane({ id: 2, x: 400, y: 0 })]);
  const r = sight.solve(s, 1);
  assert.ok(r);
  assert.equal(r.id, 2);
  near(r.aim, { x: 400, y: 0 }, 1e-6);
  assert.equal(r.time, 0);
  assert.equal(r.fire, false);
  assert.ok(Math.abs(r.distance - 400) < 1e-6);
}

/* 4. homing range 850 inclusive, measured from the shooter */
{
  const s = snap([plane({ id: 1, x: 0, y: 0 }), plane({ id: 2, x: 850, y: 0 })]);
  assert.equal(sight.solve(s, 1).id, 2);
  const s2 = snap([plane({ id: 1, x: 0, y: 0 }), plane({ id: 2, x: 851, y: 0 })]);
  assert.equal(sight.solve(s2, 1), null);
}

/* 5. dead selection: hp<=0 skipped, hp exactly 0 dead, missing hp alive */
{
  const s = snap([
    plane({ id: 1, x: 0, y: 0 }),
    plane({ id: 2, x: 100, y: 0, hp: 0 }),
    plane({ id: 3, x: 500, y: 0, hp: 15 })
  ]);
  assert.equal(sight.solve(s, 1).id, 3);
}
{
  const s = snap([
    plane({ id: 1, x: 0, y: 0 }),
    { id: 2, x: 500, y: 0 },
    plane({ id: 3, x: 600, y: 0, hp: 15 })
  ]);
  assert.equal(sight.solve(s, 1).id, 2);
}

/* 6. teams: allies never selected even when nearer */
{
  const s = snap([
    plane({ id: 1, x: 0, y: 0, team: 1 }),
    plane({ id: 2, x: 200, y: 0, team: 1 }),
    plane({ id: 3, x: 500, y: 0, team: 2 })
  ], [], true);
  assert.equal(sight.solve(s, 1).id, 3);
}

/* 7. FFA: everyone on team 0 is hostile, nearest wins */
{
  const s = snap([
    plane({ id: 1, x: 0, y: 0, team: 0 }),
    plane({ id: 2, x: 400, y: 0, team: 0 }),
    plane({ id: 3, x: 300, y: 0, team: 0 })
  ]);
  assert.equal(sight.solve(s, 1).id, 3);
}

/* 8. homing weapon with own live homing missile: range measured from missile */
{
  const s = snap([
    plane({ id: 1, x: 0, y: 0, weapon: 'homing' }),
    plane({ id: 2, x: 800, y: 0 }),
    plane({ id: 3, x: 1050, y: 0 })
  ], [{ id: 9, owner: 1, kind: 'homing', x: 1000, y: 0, a: 0, speed: 555 }]);
  const r = sight.solve(s, 1);
  assert.equal(r.id, 3);
  near(r.aim, { x: 1050, y: 0 }, 1e-6);
  assert.equal(r.time, 0);
  assert.equal(r.fire, false);
}

/* 8b. missile owned by someone else does not move the lock origin */
{
  const s = snap([
    plane({ id: 1, x: 0, y: 0, weapon: 'homing' }),
    plane({ id: 2, x: 800, y: 0 })
  ], [{ id: 9, owner: 3, kind: 'homing', x: 2000, y: 0, a: 0, speed: 555 }]);
  assert.equal(sight.solve(s, 1).id, 2);
}

/* 8c. straight weapon: acquisition uses the shooter only; an own missile in
   flight does not extend the 2000 range (target sits within 850 of the
   missile but beyond 2000 of the shooter, so no lock) */
{
  const s = snap([
    plane({ id: 1, x: 0, y: 0, weapon: 'straight' }),
    plane({ id: 2, x: 2300, y: 0 })
  ], [{ id: 9, owner: 1, kind: 'homing', x: 1500, y: 0, a: 0, speed: 555 }]);
  assert.equal(sight.solve(s, 1), null);
}

/* 9. straight ranking: smallest bearing error beats smaller distance */
{
  const self = plane({ id: 1, x: 0, y: 0, a: 0, weapon: 'straight', cooldown: 0 });
  const e1 = plane(Object.assign({ id: 2 }, pointAt(self, 500, 10 * DEG)));
  const e2 = plane(Object.assign({ id: 3 }, pointAt(self, 1500, 5 * DEG)));
  const r = sight.solve(snap([self, e1, e2]), 1);
  assert.equal(r.id, 3);
}

/* 10. straight cone (35 deg half-angle) and 2000 range are hard limits */
{
  const self = plane({ id: 1, x: 0, y: 0, a: 0, weapon: 'straight', cooldown: 0 });
  const off = plane(Object.assign({ id: 2 }, pointAt(self, 500, 40 * DEG)));
  assert.equal(sight.solve(snap([self, off]), 1), null);
  const out = plane({ id: 3, x: 2100, y: 0 });
  assert.equal(sight.solve(snap([self, out]), 1), null);
}

/* 11. straight on a stationary target: lead time d/900, fire true */
{
  const self = plane({ id: 1, x: 0, y: 0, a: 0, weapon: 'straight', cooldown: 0 });
  const tgt = plane({ id: 2, x: 600, y: 0 });
  const r = sight.solve(snap([self, tgt]), 1);
  assert.equal(r.id, 2);
  near(r.aim, { x: 600, y: 0 }, 1);
  assert.ok(Math.abs(r.time - (600+169.2) / 900) < 5e-3);
  assert.equal(r.fire, true);
}

/* 12. cooldown suppresses fire but not the solution */
{
  const self = plane({ id: 1, x: 0, y: 0, a: 0, weapon: 'straight', cooldown: 2 });
  const tgt = plane({ id: 2, x: 600, y: 0 });
  const r = sight.solve(snap([self, tgt]), 1);
  assert.equal(r.id, 2);
  assert.equal(r.fire, false);
  assert.ok(r.time > 0);
}

/* 13. any own missile in flight suppresses fire */
{
  const self = plane({ id: 1, x: 0, y: 0, a: 0, weapon: 'straight', cooldown: 0 });
  const tgt = plane({ id: 2, x: 600, y: 0 });
  const s = snap([self, tgt],
    [{ id: 5, owner: 1, kind: 'straight', x: 100, y: 0, a: 0, speed: 900 }]);
  assert.equal(sight.solve(s, 1).fire, false);
}

/* 14. living teammate on the shot path blocks fire */
{
  const self = plane({ id: 1, x: 0, y: 0, a: 0, weapon: 'straight', cooldown: 0, team: 1 });
  const tgt = plane({ id: 2, x: 600, y: 0, team: 2 });
  const ally = plane({ id: 3, x: 300, y: 0, team: 1 });
  const r = sight.solve(snap([self, tgt, ally], [], true), 1);
  assert.equal(r.id, 2);
  assert.equal(r.fire, false);
}

/* 15. moving target along the shot axis: geodesic lead, fire true */
{
  const self = plane({ id: 1, x: 0, y: 0, a: 0, weapon: 'straight', cooldown: 0 });
  const tgt = plane({ id: 2, x: 600, y: 0, vx: 100, vy: 0 });
  const exp = intercept(self, tgt);
  assert.ok(exp);
  const r = sight.solve(snap([self, tgt]), 1);
  assert.equal(r.id, 2);
  assert.ok(Math.abs(r.time - exp.t) < 5e-3);
  near(r.aim, exp.point, 5);
  assert.equal(r.fire, true);
}

/* 16. target crossing the shot axis: aim leads, but the straight shot misses */
{
  const self = plane({ id: 1, x: 0, y: 0, a: 0, weapon: 'straight', cooldown: 0 });
  const tgt = plane({ id: 2, x: 600, y: 0, vx: 0, vy: 200 });
  const exp = intercept(self, tgt);
  assert.ok(exp);
  const r = sight.solve(snap([self, tgt]), 1);
  assert.equal(r.id, 2);
  assert.ok(Math.abs(r.time - exp.t) < 5e-3);
  near(r.aim, exp.point, 5);
  assert.ok(r.aim.y > 50, 'aim is led south of the current position');
  assert.equal(r.fire, false);
}

/* 17. missing vx/vy/cooldown default to 0, not to the 2s interval */
{
  const explicit = snap([
    plane({ id: 1, x: 0, y: 0, a: 0, weapon: 'straight', vx: 0, vy: 0, cooldown: 0 }),
    plane({ id: 2, x: 600, y: 0, vx: 0, vy: 0 })
  ]);
  const bare = {
    teams: false,
    planes: [
      { id: 1, x: 0, y: 0, a: 0, weapon: 'straight' },
      { id: 2, x: 600, y: 0 }
    ],
    missiles: [], explosions: []
  };
  const a = sight.solve(explicit, 1);
  const b = sight.solve(bare, 1);
  assert.ok(a);
  assert.deepEqual(b, a);
  assert.equal(a.fire, true);
}

/* 18. purity: snapshot is not mutated, no side effects */
{
  const s = snap([
    plane({ id: 1, x: 0, y: 0, a: 0, weapon: 'straight', cooldown: 0 }),
    plane({ id: 2, x: 600, y: 0, vx: 100, vy: 50 })
  ], [{ id: 7, owner: 1, kind: 'homing', x: 100, y: 0, a: 0, speed: 555 }]);
  const before = JSON.stringify(s);
  sight.solve(s, 1);
  assert.equal(JSON.stringify(s), before);
}

console.log('sight OK');
