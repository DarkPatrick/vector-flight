'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ARENA_PATH = path.join(__dirname, 'arena.js');
if (!fs.existsSync(ARENA_PATH)) {
  console.error('MISSING_arena');
  process.exit(1);
}

const arena = require('./arena.js');

const TAU=Math.PI*2, R=1800, WORLD=TAU*R;
function distance(x1,y1,x2,y2){
 const h=Math.sin((y2-y1)/(2*R))**2+Math.cos(y1/R)*Math.cos(y2/R)*Math.sin((x2-x1)/(2*R))**2;
 return 2*R*Math.asin(Math.sqrt(Math.min(1,h)));
}
function angleDelta(a1, a2) {
  let d = (a2 - a1) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

function findPlane(snap, id) {
  return snap.planes.find((p) => p.id === id);
}

function speedBetween(prev, cur, dt) {
  return distance(cur.x,cur.y,prev.x,prev.y) / dt;
}

function speedAfter(w, id, dt, steps) {
  let prev = findPlane(arena.snapshot(w), id);
  let v = 0;
  for (let i = 0; i < steps; i++) {
    arena.step(w, dt);
    const cur = findPlane(arena.snapshot(w), id);
    v = speedBetween(prev, cur, dt);
    prev = cur;
  }
  return v;
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// --- shape ---

test('create returns mutable world with snapshot shape', () => {
  const w = arena.create(true, 2);
  assert.ok(w && typeof w === 'object');
  const s = arena.snapshot(w);
  assert.strictEqual(s.teams, true);
  assert.ok(Array.isArray(s.planes));
  assert.ok(Array.isArray(s.missiles));
  assert.ok(Array.isArray(s.explosions));
  assert.ok(s.planes.some((p) => p.bot === true), 'configured bots present');
  for (const p of s.planes) {
    assert.strictEqual(typeof p.id, 'number');
    assert.strictEqual(typeof p.name, 'string');
    assert.ok([0, 1, 2].includes(p.team));
    assert.strictEqual(typeof p.bot, 'boolean');
    assert.ok(Number.isFinite(p.x) && p.x >= 0 && p.x < WORLD);
    assert.ok(Number.isFinite(p.y) && Math.abs(p.y) <= WORLD/4);
    assert.ok(Number.isFinite(p.a));
    assert.ok(p.hp >= 0 && p.hp <= 1500);
    assert.ok(Number.isFinite(p.score));
    assert.ok(!('token' in p), 'tokens are server-only');
  }
});

test('step mutates the world in place', () => {
  const w = arena.create(false, 0);
  const id = arena.join(w, 'Mover', 0);
  arena.input(w, id, { left: false, right: false, thrust: true, fire: false });
  const before = findPlane(arena.snapshot(w), id);
  arena.step(w, 1);
  const after = findPlane(arena.snapshot(w), id);
  assert.ok(distance(before.x, before.y, after.x, after.y) > 0, 'world advanced');
  assert.strictEqual(typeof arena.snapshot(w), 'object');
});

// --- join / teams ---

test('FFA forces team 0', () => {
  const w = arena.create(false, 0);
  const id = arena.join(w, 'Ace', 2);
  assert.strictEqual(typeof id, 'number');
  assert.strictEqual(findPlane(arena.snapshot(w), id).team, 0);
});

test('teams mode keeps requested team', () => {
  const w = arena.create(true, 0);
  const a = arena.join(w, 'A', 1);
  const b = arena.join(w, 'B', 2);
  const s = arena.snapshot(w);
  assert.strictEqual(findPlane(s, a).team, 1);
  assert.strictEqual(findPlane(s, b).team, 2);
});

test('join returns unique numeric ids', () => {
  const w = arena.create(true, 0);
  const ids = new Set();
  for (let i = 0; i < 5; i++) {
    const id = arena.join(w, 'P' + i, (i % 2) + 1);
    assert.strictEqual(typeof id, 'number');
    assert.ok(!ids.has(id));
    ids.add(id);
  }
});

// --- capacity ---

test('capacity: 10 humans max, bots shrink, 11th rejected', () => {
  const w = arena.create(true, 4);
  for (let i = 0; i < 10; i++) {
    const id = arena.join(w, 'H' + i, (i % 2) + 1);
    assert.strictEqual(typeof id, 'number', 'human ' + i + ' should join');
    const s = arena.snapshot(w);
    assert.ok(s.planes.length <= 10, 'never more than 10 entities');
    const humans = s.planes.filter((p) => !p.bot).length;
    const bots = s.planes.filter((p) => p.bot).length;
    assert.strictEqual(humans, i + 1);
    assert.strictEqual(bots, Math.min(4, 10 - humans));
  }
  assert.strictEqual(arena.join(w, 'H10', 1), null, '11th human rejected');
  const s = arena.snapshot(w);
  assert.strictEqual(s.planes.filter((p) => !p.bot).length, 10);
  assert.strictEqual(s.planes.filter((p) => p.bot).length, 0);
});

test('leave replenishes bots up to configured count', () => {
  const w = arena.create(true, 4);
  const ids = [];
  for (let i = 0; i < 10; i++) ids.push(arena.join(w, 'H' + i, (i % 2) + 1));
  assert.strictEqual(arena.snapshot(w).planes.filter((p) => p.bot).length, 0);
  arena.leave(w, ids[0]);
  const s = arena.snapshot(w);
  assert.strictEqual(s.planes.filter((p) => !p.bot).length, 9);
  assert.strictEqual(s.planes.filter((p) => p.bot).length, 1);
  assert.ok(s.planes.length <= 10);
});

test('bots=0 config never spawns bots', () => {
  const w = arena.create(true, 0);
  const id = arena.join(w, 'Solo', 1);
  arena.leave(w, id);
  assert.strictEqual(arena.snapshot(w).planes.filter((p) => p.bot).length, 0);
});

test('leave removes plane and its active missile; unknown ids are no-ops', () => {
  const w = arena.create(false, 0);
  const id = arena.join(w, 'Ghost', 0);
  arena.input(w, id, { left: false, right: false, thrust: true, fire: true });
  arena.step(w, 1 / 60);
  assert.ok(arena.snapshot(w).missiles.some((m) => m.owner === id));
  arena.leave(w, id);
  let s = arena.snapshot(w);
  assert.ok(!s.planes.some((p) => p.id === id));
  assert.ok(!s.missiles.some((m) => m.owner === id));
  assert.doesNotThrow(() => arena.leave(w, id));
  assert.doesNotThrow(() => arena.leave(w, 999999));
  assert.strictEqual(arena.snapshot(w).planes.length, 0);
});

test('input with unknown id does not throw or mutate', () => {
  const w = arena.create(true, 0);
  arena.join(w, 'A', 1);
  const before = arena.snapshot(w);
  assert.doesNotThrow(() =>
    arena.input(w, 123456, { left: true, right: false, thrust: true, fire: true })
  );
  const after = arena.snapshot(w);
  assert.deepStrictEqual(after.planes.map((p) => p.id), before.planes.map((p) => p.id));
});

// --- ship mechanics ---

test('turn rate is 4 rad/s', () => {
  const w = arena.create(false, 0);
  const id = arena.join(w, 'Turner', 0);
  arena.input(w, id, { left: false, right: false, thrust: false, fire: false });
  const a0 = findPlane(arena.snapshot(w), id).a;
  arena.input(w, id, { left: false, right: true, thrust: false, fire: false });
  arena.step(w, 0.5);
  const a1 = findPlane(arena.snapshot(w), id).a;
  const d = Math.abs(angleDelta(a0, a1));
  assert.ok(Math.abs(d - 2) < 0.35, 'expected ~2 rad turn in 0.5s, got ' + d);
});

test('thrust accelerates with inertia up to max speed 390', () => {
  const w = arena.create(false, 0);
  const id = arena.join(w, 'Rocket', 0);
  arena.input(w, id, { left: false, right: false, thrust: true, fire: false });
  const dt = 1 / 60;
  const v1 = speedAfter(w, id, dt, 1);
  assert.ok(v1 < 390, 'first step speed below max, got ' + v1);
  const vLate = speedAfter(w, id, dt, 60 * 8);
  assert.ok(vLate > v1, 'speed should increase under thrust');
  assert.ok(vLate <= 390.001, 'speed must not exceed 390, got ' + vLate);
  assert.ok(vLate >= 389, 'should approach max speed, got ' + vLate);
});

test('coasting retains momentum and slows gradually', () => {
  const w = arena.create(false, 0);
  const id = arena.join(w, 'Glider', 0);
  arena.input(w, id, { left: false, right: false, thrust: true, fire: false });
  const dt = 1 / 60;
  speedAfter(w, id, dt, 60 * 6);
  arena.input(w, id, { left: false, right: false, thrust: false, fire: false });
  const v0 = speedAfter(w, id, dt, 5);
  assert.ok(v0 > 200, 'should be near max before coasting, got ' + v0);
  const vEnd = speedAfter(w, id, dt, Math.ceil(2.5 / dt));
  assert.ok(Math.abs(vEnd-v0*Math.exp(-.06*2.5))<1e-5, 'coast speed after 2.5s: ' + vEnd);
  assert.ok(speedAfter(w,id,dt,60*8)>200);
  assert.equal(speedAfter(w,id,dt,60*52),0);
});

test('positions wrap on the longitude seam', () => {
  const w = arena.create(false, 0);
  const id = arena.join(w, 'Wanderer', 0);
  arena.input(w, id, { left: false, right: false, thrust: true, fire: false });
  const dt = 1 / 20;
  let prev = findPlane(arena.snapshot(w), id);
  let wrapped = false;
  for (let i = 0; i < 20 * 40; i++) {
    arena.step(w, dt);
    const cur = findPlane(arena.snapshot(w), id);
    assert.ok(cur.x >= 0 && cur.x < WORLD && Math.abs(cur.y) <= WORLD/4);
    // A wrap shows up as a large RAW coordinate jump (e.g. ~11310 -> ~0),
    // not a clamped shortest-path delta which is bounded by +/-5655.
    if (Math.abs(cur.x - prev.x) > WORLD / 2 || Math.abs(cur.y - prev.y) > WORLD / 2) {
      wrapped = true;
    }
    prev = cur;
  }
  assert.ok(wrapped, 'expected at least one longitude seam wrap during long flight');
});

// --- missiles ---

test('missile flies straight at ~555 and expires after ~5s', () => {
  const w = arena.create(false, 0);
  const id = arena.join(w, 'Shooter', 0);
  arena.input(w, id, { left: false, right: false, thrust: false, fire: true });
  const dt = 1 / 60;
  arena.step(w, dt);
  let s = arena.snapshot(w);
  const m0 = s.missiles.find((m) => m.owner === id);
  assert.ok(m0, 'missile exists after fire');
  const p0 = findPlane(s, id);
  assert.ok(Math.abs(angleDelta(p0.a, arena.relative(p0,m0).a)) < 0.2, 'missile initially straight');
  let prev = m0;
  let traveled = 0;
  let steps = 0;
  while (steps < 60 * 6) {
    arena.step(w, dt);
    s = arena.snapshot(w);
    const m = s.missiles.find((x) => x.owner === id);
    if (!m) break;
    traveled += distance(m.x,m.y,prev.x,prev.y);
    prev = m;
    steps++;
  }
  const elapsed = steps * dt;
  assert.ok(elapsed > 4.5 && elapsed < 5.6, 'missile should expire around 5s, got ' + elapsed);
  const speed = traveled / elapsed;
  assert.ok(speed > 532 && speed < 537, 'missile average speed ~534, got ' + speed);
});

test('one active missile per pilot; held fire re-arms once gone', () => {
  const w = arena.create(false, 0);
  const id = arena.join(w, 'Held', 0);
  arena.input(w, id, { left: false, right: false, thrust: false, fire: true });
  const dt = 1 / 60;
  let launches = 0;
  let prevCount = 0;
  let maxConcurrent = 0;
  for (let i = 0; i < 60 * 13; i++) {
    arena.step(w, dt);
    const mine = arena.snapshot(w).missiles.filter((m) => m.owner === id);
    maxConcurrent = Math.max(maxConcurrent, mine.length);
    if (mine.length > 0 && prevCount === 0) launches++;
    prevCount = mine.length;
  }
  assert.ok(launches >= 2, 'held fire should re-arm after missile gone, launches=' + launches);
  assert.ok(maxConcurrent <= 1, 'only one active missile per pilot');
});

test('missiles track enemies within 850 at <= 1.65 rad/s', () => {
  const w = arena.create(true, 4);
  const id = arena.join(w, 'Hunter', 1);
  const dt = 1 / 30;
  let prev = new Map();
  let maxTurn = 0;
  let sawTracking = false;
  for (let i = 0; i < 30 * 90; i++) {
    arena.input(w, id, { left: false, right: false, thrust: true, fire: true });
    arena.step(w, dt);
    const s = arena.snapshot(w);
    const cur = new Map();
    for (const m of s.missiles) {
      let best = null;
      let bestD = Infinity;
      for (const [k, pm] of prev) {
        if (pm.owner !== m.owner) continue;
        const d = distance(m.x,m.y,pm.x,pm.y);
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      }
      if (best !== null && bestD < 60) {
        const pm = prev.get(best);
        const rate = Math.abs(angleDelta(pm.a, arena.relative(pm,m).a)) / dt;
        maxTurn = Math.max(maxTurn, rate);
        if (rate > 0.1) sawTracking = true;
      }
      cur.set(m.owner + '|' + m.x + '|' + m.y, m);
    }
    prev = cur;
  }
  assert.ok(maxTurn <= 1.75, 'tracking turn rate capped near 1.65, got ' + maxTurn);
  assert.ok(sawTracking, 'expected missiles to lock and turn at some point');
});

// --- combat ---

test('combat: damage, kills, score, respawn within ~3s', () => {
  const w = arena.create(true, 4);
  const id = arena.join(w, 'Fighter', 1);
  const dt = 1 / 20;
  let sawDamage = false;
  let sawKill = false;
  let sawRespawn = false;
  let deadAt = null;
  let deadId = null;
  const startScores = new Map();
  for (let i = 0; i < 20 * 240; i++) {
    arena.input(w, id, { left: false, right: false, thrust: true, fire: true });
    arena.step(w, dt);
    const s = arena.snapshot(w);
    for (const p of s.planes) {
      if (!startScores.has(p.id)) startScores.set(p.id, p.score);
      if (p.hp < 1500 && p.hp > 0) sawDamage = true;
      if (p.score > (startScores.get(p.id) || 0)) sawKill = true;
      if (p.hp === 0 && deadId === null) {
        deadId = p.id;
        deadAt = i * dt;
      }
      if (deadId !== null && p.id === deadId && p.hp > 0) {
        sawRespawn = true;
        const gap = i * dt - deadAt;
        assert.ok(gap >= 2.5 && gap <= 4.5, 'respawn around 3s, gap=' + gap);
        deadId = null;
      }
    }
    if (sawDamage && sawKill && sawRespawn) break;
  }
  assert.ok(sawDamage, 'expected some damage during combat');
  assert.ok(sawKill, 'expected at least one kill/score');
  assert.ok(sawRespawn, 'expected a respawn');
});

test('explosion entries are well-formed when present', () => {
  const w = arena.create(true, 4);
  const id = arena.join(w, 'Observer', 1);
  const dt = 1 / 20;
  for (let i = 0; i < 20 * 120; i++) {
    arena.input(w, id, { left: false, right: false, thrust: true, fire: true });
    arena.step(w, dt);
    for (const e of arena.snapshot(w).explosions) {
      assert.ok(Number.isFinite(e.x) && e.x >= 0 && e.x < WORLD);
      assert.ok(Number.isFinite(e.y) && Math.abs(e.y) <= WORLD/4);
    }
  }
});

// --- bots ---

test('bots move, fire, and stay in bounds', () => {
  const w = arena.create(true, 4);
  const dt = 1 / 20;
  let botMoved = false;
  let botFired = false;
  const start = new Map();
  for (let i = 0; i < 20 * 60; i++) {
    arena.step(w, dt);
    const s = arena.snapshot(w);
    for (const p of s.planes) {
      if (!p.bot) continue;
      if (!start.has(p.id)) start.set(p.id, { x: p.x, y: p.y });
      else {
        const st = start.get(p.id);
        if (distance(st.x, st.y, p.x, p.y) > 50) botMoved = true;
      }
      assert.ok(p.x >= 0 && p.x < WORLD && Math.abs(p.y) <= WORLD/4);
    }
    if (s.missiles.some((m) => {
      const owner = s.planes.find((p) => p.id === m.owner);
      return owner && owner.bot;
    })) {
      botFired = true;
    }
    if (botMoved && botFired) break;
  }
  assert.ok(botMoved, 'bots should move');
  assert.ok(botFired, 'bots should fire');
});

// --- runner ---

(async () => {
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log('PASS ' + t.name);
    } catch (err) {
      failed++;
      console.error('FAIL ' + t.name);
      console.error(err && err.stack ? err.stack : String(err));
    }
  }
  console.log((tests.length - failed) + '/' + tests.length + ' passed');
  process.exit(failed ? 1 : 0);
})();
