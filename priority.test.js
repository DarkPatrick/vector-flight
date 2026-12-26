'use strict';
const assert = require('node:assert/strict');
const A = require('./arena');

/* ---- API surface: must fail here (DEFENSE_API) when defense.js is absent ---- */
let D = null;
try { D = require('./defense'); } catch (e) { D = null; }
assert.ok(D && typeof D.pick === 'function', 'DEFENSE_API');

/* ---- browser export shape when a window stub exists (unguarded global guard) ---- */
{
  const prev = global.window;
  global.window = {};
  const path = require.resolve('./defense');
  delete require.cache[path];
  try {
    const mod = require('./defense');
    const api = (mod && typeof mod.pick === 'function') ? mod : global.window.VectorDefense;
    assert.ok(api && typeof api.pick === 'function', 'DEFENSE_API');
  } finally {
    if (prev === undefined) delete global.window;
    else global.window = prev;
    delete require.cache[path];
  }
}

/* ---- fixtures (arena only; no bases/terrain dependency) ---- */
function world(){
  const w = A.create(true, 0);
  A.join(w, 'one', 1);
  A.join(w, 'two', 2);
  const [ally, foe] = w.planes;
  ally.x = 0; ally.y = 0;
  foe.x = 0; foe.y = 0;
  const pl = { id: 1, x: 500, y: 0, r: 150, dead: false, team: 1, bases: [] };
  const b = { id: -1, planet: 1, x: 350, y: 0, hp: 200, dead: false };
  pl.bases.push(b);
  w.planets = [pl];
  return { w, pl, b, ally, foe };
}
function missile(w, over){
  const m = Object.assign({
    id: w.nextMissileId++, owner: -2, kind: 'straight',
    x: 0, y: 0, a: 0, speed: 555, age: 0
  }, over);
  w.missiles.push(m);
  return m;
}
function snap(w){
  return JSON.stringify({
    missiles: w.missiles,
    planets: w.planets,
    planes: w.planes.map(p => ({ id: p.id, x: p.x, y: p.y, a: p.a, team: p.team }))
  });
}

{ // hostile approaching missile is returned by identity
  const { w, pl, b } = world();
  const m = missile(w, { x: 150, y: 0 });
  m.a = A.relative(m, b).a;
  assert.equal(D.pick(w, b, pl, A), m);
}

{ // no mutation of world, missiles or candidates
  const { w, pl, b } = world();
  const m1 = missile(w, { x: 150, y: 0 });
  m1.a = A.relative(m1, b).a;
  const m2 = missile(w, { x: 100, y: 200, speed: 900 });
  m2.a = A.relative(m2, b).a;
  const before = snap(w);
  D.pick(w, b, pl, A);
  assert.equal(snap(w), before);
}

{ // missile launched from the defended planet is ignored
  const { w, pl, b } = world();
  const m = missile(w, { x: 150, y: 0, launchPlanet: pl.id });
  m.a = A.relative(m, b).a;
  assert.equal(D.pick(w, b, pl, A), null);
}

{ // missile owned by the defended base is ignored
  const { w, pl, b } = world();
  const m = missile(w, { x: 150, y: 0, owner: b.id });
  m.a = A.relative(m, b).a;
  assert.equal(D.pick(w, b, pl, A), null);
}

{ // same nonzero team plane owner ignored; other team picked
  const { w, pl, b, ally, foe } = world();
  const m = missile(w, { x: 150, y: 0, owner: ally.id });
  m.a = A.relative(m, b).a;
  assert.equal(D.pick(w, b, pl, A), null);
  const m2 = missile(w, { x: 150, y: 40, owner: foe.id });
  m2.a = A.relative(m2, b).a;
  assert.equal(D.pick(w, b, pl, A), m2);
}

{ // outgoing (receding) missile is ignored
  const { w, pl, b } = world();
  const m = missile(w, { x: 150, y: 0 });
  m.a = A.relative(b, m).a; // heading away from the base
  assert.equal(D.pick(w, b, pl, A), null);
}

{ // missile that misses base, planet and shield band is ignored
  const { w, pl, b } = world();
  const m = missile(w, { x: 150, y: 400, a: -Math.PI / 2 }); // north along meridian, passes 200 from base
  assert.equal(D.pick(w, b, pl, A), null);
}

{ // beyond 1400 range is ignored even when approaching
  const { w, pl, b } = world();
  const m = missile(w, { x: 350, y: 1500 });
  m.a = A.relative(m, b).a;
  assert.equal(D.pick(w, b, pl, A), null);
}

{ // far hemisphere: shot would cross the planet, excluded (contract formula)
  const { w, pl, b } = world();
  const m = missile(w, { x: 700, y: 0 });
  m.a = A.relative(m, b).a;
  assert.equal(D.pick(w, b, pl, A), null);
}

{ // imminent base threat (within 38) outranks an earlier surface threat
  const { w, pl, b } = world();
  const surface = missile(w, { x: 100, y: 300, speed: 900 });
  surface.a = A.relative(surface, pl).a; // heading for the planet
  const near = missile(w, { x: 320, y: 0, speed: 30 });
  near.a = A.relative(near, b).a; // 30 from base, slow
  assert.equal(D.pick(w, b, pl, A), near);
}

{ // same tier: earliest impact wins
  const { w, pl, b } = world();
  const slow = missile(w, { x: 0, y: 200, speed: 300 });
  slow.a = 0;
  const fast = missile(w, { x: 100, y: 200, speed: 900 });
  fast.a = 0;
  assert.equal(D.pick(w, b, pl, A), fast);
}

console.log('Point defense API, filters, horizon, range and priority OK');
