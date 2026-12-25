const T=require('./terrain.js');
'use strict';

// Fixtures disable the planetary field for direct base and ground checks.

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');

if (!fs.existsSync(path.join(__dirname, 'bases.js'))) {
  console.log('BASES_MISSING');
  process.exit(1);
}

const arena = require('./arena.js');
const bases = require('./bases.js');

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function withSeed(seed, fn) {
  const orig = Math.random;
  let s = seed >>> 0;
  Math.random = function () {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try {
    return fn();
  } finally {
    Math.random = orig;
  }
}

function makePlane(w, x, y, opts) {
  const p = {
    id: w.nextPlaneId++,
    name: 't', team: 0, bot: false,
    x: x, y: y, a: 0, frame: 0,
    speed: 0, vx: 0, vy: 0,
    hp: 15, score: 0, dead: false, respawnAt: 0,
    missileId: null, nextLaunch: 0, weapon: 'homing',
    firePressed: 0, switchPressed: 0, fireLatch: false, forceFirePress: false,
    keys: { left: false, right: false, thrust: false, brake: false, fire: false, switchWeapon: false }
  };
  if (opts) Object.assign(p, opts);
  w.planes.push(p);
  return p;
}

function makeMissile(w, owner, x, y, a) {
  const m = {
    id: w.nextMissileId++,
    owner: owner,
    x: x, y: y,
    a: a == null ? 0 : a,
    age: 0, turn: 0,
    kind: 'homing', speed: 555
  };
  w.missiles.push(m);
  return m;
}

// A populated world reduced to a single planet with a single base moved to the
// east rim, plus a stationary plane 300 arc units further east (in range,
// outward hemisphere). Base objects keep whatever internal fields populate
// initialized, so tick() sees a fully-formed base.
function singleBaseSetup(seed) {
  return withSeed(seed, function () {
    const w = arena.create(false, 0);
    bases.populate(w);
    assert.ok(Array.isArray(w.planets) && w.planets.length > 0, 'populate produced planets');
    const pl = w.planets[0];pl.shield=0;pl.restore=Infinity;
    w.planets = [pl];
    const b = pl.bases[0];
    pl.bases = [b];
    const rim = arena.advance({ x: pl.x, y: pl.y }, pl.r, 0);
    b.x = rim.x; b.y = rim.y;
    const pp = arena.advance({ x: b.x, y: b.y }, 300, 0);
    const plane = makePlane(w, pp.x, pp.y);
    return { w: w, pl: pl, b: b, plane: plane };
  });
}

// Planet with one base at east rim; returns center/bearing helpers.
function rimSetup(seed) {
  return withSeed(seed, function () {
    const w = arena.create(false, 0);
    bases.populate(w);
    const pl = w.planets[0];pl.shield=0;pl.restore=Infinity;
    w.planets = [pl];
    const b = pl.bases[0];
    pl.bases = [b];
    const rim = arena.advance({ x: pl.x, y: pl.y }, pl.r, 0);
    b.x = rim.x; b.y = rim.y;
    return { w: w, pl: pl, b: b };
  });
}

/* ------------------------------------------------------------------ */
/* module surface                                                      */
/* ------------------------------------------------------------------ */

(function testSurface() {
  assert.equal(typeof bases, 'object', 'bases exports an object');
  for (const fn of ['populate', 'tick', 'impact', 'blast']) {
    assert.equal(typeof bases[fn], 'function', 'bases.' + fn + ' is a function');
  }
})();

/* ------------------------------------------------------------------ */
/* populate                                                            */
/* ------------------------------------------------------------------ */

(function testPopulate() {
  const w = withSeed(12345, function () {
    const w = arena.create(false, 0);
    for (let i = 0; i < 3; i++) arena.join(w, 'p' + i, 0);
    bases.populate(w);
    return w;
  });

  assert.ok(Array.isArray(w.planets), 'w.planets is an array');
  assert.equal(w.planets.length, 9, 'nine disks');

  const seen = new Set();
  for (const pl of w.planets) {
    assert.ok(pl.id > 0, 'planet id positive');
    assert.ok(!seen.has(pl.id), 'planet ids unique');
    seen.add(pl.id);
    assert.ok(pl.r >= 130 && pl.r <= 200, 'r within 130..200');
    assert.ok(!('hp' in pl)&&pl.ground.count>0);
    assert.ok(Array.isArray(pl.bases), 'bases array');
    assert.ok(pl.bases.length >= 4 && pl.bases.length <= 6, '4..6 bases');

    const bids = new Set();
    const angles = [];
    for (const b of pl.bases) {
      assert.ok(b.id < 0, 'base id negative');
      assert.ok(!bids.has(b.id), 'base ids unique');
      bids.add(b.id);
      assert.equal(b.hp, 200, 'base hp 200');
      const rel = arena.relative({ x: pl.x, y: pl.y }, b);
      assert.ok(Math.abs(rel.d - pl.r) < 1, 'base sits on the rim');
      angles.push(rel.a);
    }
    // evenly around the rim: sorted angular gaps roughly equal
    angles.sort(function (p, q) { return p - q; });
    const gaps = [];
    for (let i = 0; i < angles.length; i++) {
      const next = i + 1 === angles.length ? angles[0] + Math.PI * 2 : angles[i + 1];
      gaps.push(next - angles[i]);
    }
    const mean = gaps.reduce(function (s, g) { return s + g; }, 0) / gaps.length;
    for (const g of gaps) {
      assert.ok(Math.abs(g - mean) < 0.5, 'bases evenly spaced around rim');
    }
  }

  // planet centers spaced at least 1250 apart
  for (let i = 0; i < w.planets.length; i++) {
    for (let j = i + 1; j < w.planets.length; j++) {
      const d = arena.relative(w.planets[i], w.planets[j]).d;
      assert.ok(d >= 1250 - 1e-6, 'planet centers spaced >= 1250');
    }
  }
  // initial planes kept clear of planet centers
  for (const pl of w.planets) {
    for (const p of w.planes) {
      const d = arena.relative(pl, p).d;
      assert.ok(d >= 700 - 1e-6, 'planet centers avoid initial planes (>= 700)');
    }
  }
})();

(function testPopulateNoPlanes() {
  const w = withSeed(777, function () {
    const w = arena.create(false, 0);
    bases.populate(w);
    return w;
  });
  assert.ok(Array.isArray(w.planets) && w.planets.length === 9, 'populate works with no planes');
})();

/* ------------------------------------------------------------------ */
/* ram: terrain collisions                                             */
/* ------------------------------------------------------------------ */

(function testCrashInDisk() {
  const { w, pl } = rimSetup(42);
  // place a plane inside the disk, moving inward (toward the center)
  const inward = arena.advance({ x: pl.x, y: pl.y }, pl.r * 0.5, 0); // a point at r/2 east of center
  const rel = arena.relative({ x: pl.x, y: pl.y }, inward);
  const towardCenter = arena.relative(inward,pl).a;
  const sp = 120;
  const plane = makePlane(w, inward.x, inward.y, {
    vx: Math.cos(towardCenter) * sp,
    vy: Math.sin(towardCenter) * sp
  });

  w.defenses=bases;
  arena.step(w,1/60);
  assert(plane.dead);
  assert(!T.solid(pl,inward));
})();

(function testTickLeavesShipOutsideDiskAlone() {
  const { w, pl } = rimSetup(43);
  const out = arena.advance({ x: pl.x, y: pl.y }, pl.r + 120, 0);
  const plane = makePlane(w, out.x, out.y, { vx: 50, vy: -30 });
  const before = { x: plane.x, y: plane.y, vx: plane.vx, vy: plane.vy };

  bases.tick(w, 1 / 60);

  assert.equal(plane.x, before.x, 'position untouched outside disk');
  assert.equal(plane.y, before.y, 'position untouched outside disk');
  assert.equal(plane.vx, before.vx, 'velocity untouched outside disk');
  assert.equal(plane.vy, before.vy, 'velocity untouched outside disk');
})();

(function testTickIgnoresDeadPlanet() {
  const { w, pl } = rimSetup(44);
  pl.dead = true; // dead planet is ignored
  const inward = arena.advance({ x: pl.x, y: pl.y }, pl.r * 0.5, 0);
  const plane = makePlane(w, inward.x, inward.y);
  const d0 = arena.relative({ x: pl.x, y: pl.y }, plane).d;

  bases.tick(w, 1 / 60);

  const d1 = arena.relative({ x: pl.x, y: pl.y }, plane).d;
  assert.ok(Math.abs(d1 - d0) < 1e-9, 'dead planet does not push ships');
  assert.ok(d1 < pl.r, 'ship stays inside the dead disk');
})();

(function testTickMissingPlanetsIsNoOp() {
  const w = arena.create(false, 0);
  const plane = makePlane(w, 100, 20, { vx: 10, vy: 10 });
  delete w.planets;
  assert.doesNotThrow(function () { bases.tick(w, 1 / 60); }, 'tick tolerates missing w.planets');
  assert.equal(plane.x, 100);
  assert.equal(plane.vx, 10);

  const w2 = arena.create(false, 0);
  w2.planets = [];
  const p2 = makePlane(w2, 5, 5);
  assert.doesNotThrow(function () { bases.tick(w2, 1 / 60); }, 'tick tolerates empty w.planets');
  assert.equal(p2.x, 5);
})();

/* ------------------------------------------------------------------ */
/* tick: base salvos                                                   */
/* ------------------------------------------------------------------ */

(function testBaseFiresTwoMissilesPerSalvoOnCooldown() {
  const { w, b, plane } = singleBaseSetup(42);
  const dt = 1 / 60;
  let t = 0;
  while (w.missiles.length === 0 && t < 12) {
    w.time+=dt; bases.tick(w, dt);
    t += dt;
  }
  assert.ok(w.missiles.length >= 2, 'base fires a salvo once a plane is in range');
  assert.equal(w.missiles.length, 2, 'exactly 2 missiles per salvo');

  const n0 = w.nextMissileId;
  assert.equal(n0,w.missiles[1].id+1);
})();

// Check missile schema and time between salvos independently.
(function testSalvoShapeAndCooldown() {
  const { w, b, plane } = singleBaseSetup(42);
  const dt = 1 / 60;
  let t = 0;
  while (w.missiles.length === 0 && t < 12) {
    w.time+=dt; bases.tick(w, dt);
    t += dt;
  }
  assert.equal(w.missiles.length, 2, 'first salvo has exactly 2 missiles');

  const ids = new Set();
  for (const m of w.missiles) {
    assert.ok(m.id > 0, 'missile id positive');
    assert.ok(!ids.has(m.id), 'missile ids unique');
    ids.add(m.id);
    assert.equal(m.owner, b.id, 'missile owner is the base id');
    assert.equal(m.age, 0, 'missile age starts at 0');
    assert.equal(m.turn, 0, 'missile turn starts at 0');
    assert.ok(m.kind === 'homing' || m.kind === 'straight', 'kind is homing|straight');
    assert.ok(m.speed === 555 || m.speed === 900, 'speed is 555|900');
    assert.ok(typeof m.x === 'number' && typeof m.y === 'number', 'missile has position');
    assert.ok(typeof m.a === 'number', 'missile has heading');
  }
  assert.ok(w.nextMissileId > 0, 'nextMissileId advanced');

  // slight spread: the two salvo missiles are not identical
  const [m1, m2] = w.missiles;
  const identical = m1.x === m2.x && m1.y === m2.y && m1.a === m2.a;
  assert.ok(!identical, 'salvo missiles have slight spread');

  // cooldown ~6s before the next salvo
  const t1 = t;
  let elapsed = 0;
  while (w.missiles.length <= 2 && elapsed < 10) {
    w.time+=dt; bases.tick(w, dt);
    elapsed += dt;
  }
  assert.ok(w.missiles.length > 2, 'base fires again after cooldown');
  assert.ok(elapsed >= 6 - 0.2, 'cooldown is about 6s (got ' + elapsed.toFixed(2) + ')');
  assert.ok(elapsed <= 6 + 1.0, 'cooldown not much longer than 6s');
})();

/* ------------------------------------------------------------------ */
/* impact                                                              */
/* ------------------------------------------------------------------ */

(function testImpactBasics() {
  const { w, pl, b } = rimSetup(50);

  // near a live base, owner is a plane (not a base) -> hit
  const near = arena.advance({ x: b.x, y: b.y }, 10, 0);
  const mHit = makeMissile(w, 999, near.x, near.y, 0);
  assert.equal(bases.impact(w, mHit), true, 'impact true within base radius 26');

  // far from every structure -> no hit
  const far = arena.advance({ x: pl.x, y: pl.y }, pl.r + 2000, 0);
  const mFar = makeMissile(w, 999, far.x, far.y, 0);
  assert.equal(bases.impact(w, mFar), false, 'impact false when far from structures');

  // inside the disk of another planet, owned by a base on this planet -> hit
  const other = withSeed(51, function () {
    const w2 = arena.create(false, 0);
    bases.populate(w2);
    return w2.planets[1];
  });
  w.planets.push(other); const mOther = makeMissile(w, b.id, other.x, other.y, 0);
  assert.equal(bases.impact(w, mOther), true, 'impact true inside another disk');

  // Return shots must hit home terrain too.
  const mOwn = makeMissile(w, b.id, pl.x, pl.y, 0);
  assert.equal(bases.impact(w, mOwn), true, 'home ground also blocks missiles');

  // dead planet ignored
  pl.dead = true;
  const mDead = makeMissile(w, 999, pl.x, pl.y, 0);
  assert.equal(bases.impact(w, mDead), false, 'impact ignores dead planet');
})();

(function testImpactDeadBaseInert() {
  const { w, pl, b } = rimSetup(52);
  // point 20 outward from the base: within base radius 26, outside the disk
  const out = arena.advance({ x: b.x, y: b.y }, 20, 0);
  const relOut = arena.relative({ x: pl.x, y: pl.y }, out);
  assert.ok(relOut.d > pl.r, 'fixture point is outside the disk');

  const mA = makeMissile(w, 999, out.x, out.y, 0);
  assert.equal(bases.impact(w, mA), true, 'live base is hit');

  b.hp = 0; // dead base inert
  const mB = makeMissile(w, 999, out.x, out.y, 0);
  assert.equal(bases.impact(w, mB), false, 'dead base is not hit');
})();

(function testImpactNoPlanets() {
  const w = arena.create(false, 0);
  w.planets = [];
  const m = makeMissile(w, 1, 10, 10, 0);
  assert.equal(bases.impact(w, m), false, 'impact false with no planets');
})();

/* ------------------------------------------------------------------ */
/* blast                                                               */
/* ------------------------------------------------------------------ */

(function testBlastBaseDamage() {
  // base within 32 of blast center takes 50 (per-structure, applied once)
  {
    const { w, b } = rimSetup(60);
    const m = makeMissile(w, 999, b.x, b.y, 0);
    const hp0 = b.hp;
    bases.blast(w, m);
    assert.equal(b.hp, hp0 - 50, 'base within 32 takes 50');
  }
  // base within 105 but outside 32 takes 20
  {
    const { w, b } = rimSetup(61);
    const spot = arena.advance({ x: b.x, y: b.y }, 60, 0);
    const m = makeMissile(w, 999, spot.x, spot.y, 0);
    const hp0 = b.hp;
    bases.blast(w, m);
    assert.equal(b.hp, hp0 - 20, 'base within 105 (outside 32) takes 20');
  }
  // clamp at 0
  {
    const { w, b } = rimSetup(62);
    b.hp = 30;
    const m = makeMissile(w, 999, b.x, b.y, 0);
    bases.blast(w, m);
    assert.equal(b.hp, 0, 'base hp clamped at 0');
  }
  // dead base inert
  {
    const { w, b } = rimSetup(63);
    b.hp = 0;
    const m = makeMissile(w, 999, b.x, b.y, 0);
    bases.blast(w, m);
    assert.equal(b.hp, 0, 'dead base takes no damage');
  }
})();

(function testExcavation(){
 const {w,pl,b}=rimSetup(70)
 const old=pl.ground.count
 const m=makeMissile(w,999,pl.x,pl.y,0)
 bases.blast(w,m)
 assert(pl.ground.count<old && pl.ground.count>0)
 assert(!bases.impact(w,m))
 assert.equal(b.hp,200)
 const left=pl.ground.count
 pl.dead=true
 bases.blast(w,makeMissile(w,999,b.x,b.y,0))
 assert.equal(pl.ground.count,left)
})();

(function testBlastHitsSourcePlanetAndBases() {
  const { w, pl, b } = rimSetup(80);
  const hp0 = pl.ground.count;
  const bHp0 = b.hp;
  const m = makeMissile(w, b.id, b.x, b.y, 0);
  bases.blast(w, m);
  assert(pl.ground.count<hp0);
  assert.equal(b.hp,bHp0-50);
})();

(function testBlastNoPlanets() {
  const w = arena.create(false, 0);
  w.planets = [];
  const m = makeMissile(w, 1, 10, 10, 0);
  assert.doesNotThrow(function () { bases.blast(w, m); }, 'blast tolerates no planets');
})();

console.log('bases tests OK');


