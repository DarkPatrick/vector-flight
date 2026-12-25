'use strict';

/**
 * terrain.test.js — acceptance tests for the future terrain.js API.
 *
 * Guard order is contractual: the module is probed BEFORE any require of
 * terrain.js, so an absent implementation prints TERRAIN_MISSING and exits 1
 * instead of throwing MODULE_NOT_FOUND.
 *
 * Tests assert observable behaviour only. They deliberately avoid re-deriving
 * the grid (n from pl.r, fill rule, row/col order) so the coder and the tests
 * cannot diverge on geometry: every grid claim is checked as an invariant
 * (odd n, Uint8Array(n*n), count == sum(cells), revision semantics) or by
 * diffing the cell buffer before/after an operation.
 *
 * Bearings: arena.relative(from, to).a is the from->to bearing (bases.js
 * relies on that), so "toward the planet centre" is relative(ship, pl).a with
 * no PI flip. Velocity is (east, south) in the local frame, so a component
 * along bearing b is v . (cos b, sin b).
 */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const TERRAIN_PATH = path.join(__dirname, 'terrain.js');
if (!fs.existsSync(TERRAIN_PATH)) {
  console.log('TERRAIN_MISSING');
  process.exit(1);
}

const arena = require('./arena.js');
const terrain = require('./terrain.js');

/* ---------------------------------------------------------------- */
/* helpers                                                           */
/* ---------------------------------------------------------------- */

function planet(r, bases) {
  return { x: 900, y: 120, r: r, bases: bases || [], dead: false };
}

function base(pl, d, a) {
  const p = { x: pl.x, y: pl.y, a: 0 };
  arena.advance(p, d, a);
  return { x: p.x, y: p.y, hp: 200, dead: false };
}

function at(pl, d, a) {
  const p = { x: pl.x, y: pl.y, a: 0 };
  arena.advance(p, d, a);
  return { x: p.x, y: p.y };
}

function sumCells(cells) {
  let s = 0;
  for (let i = 0; i < cells.length; i++) s += cells[i];
  return s;
}

function flippedOnes(before, after) {
  let n = 0;
  for (let i = 0; i < before.length; i++) {
    if (before[i] === 1 && after[i] === 0) n++;
  }
  return n;
}

/** component of (vx,vy) along bearing b in the local east/south frame */
function along(vx, vy, b) {
  return vx * Math.cos(b) + vy * Math.sin(b);
}

/* ---------------------------------------------------------------- */
/* 1. module surface                                                 */
/* ---------------------------------------------------------------- */

for (const fn of ['init', 'solid', 'carve', 'push']) {
  assert.equal(typeof terrain[fn], 'function', 'terrain.' + fn + ' is a function');
}

/* ---------------------------------------------------------------- */
/* 2. init: grid shape and invariants                                */
/* ---------------------------------------------------------------- */

{
  const pl = planet(150);
  terrain.init(pl);
  const g = pl.ground;
  assert.ok(g, 'init attaches pl.ground');
  assert.equal(g.size, 6, 'cell size is 6');
  assert.ok(Number.isInteger(g.n) && g.n > 0 && g.n % 2 === 1, 'n is a positive odd integer');
  assert.ok(g.cells instanceof Uint8Array, 'cells is a Uint8Array');
  assert.equal(g.cells.length, g.n * g.n, 'row-major n*n storage');
  assert.equal(g.revision, 0, 'revision starts at 0');
  for (let i = 0; i < g.cells.length; i++) {
    assert.ok(g.cells[i] === 0 || g.cells[i] === 1, 'cells hold 0 or 1');
  }
  assert.equal(g.count, sumCells(g.cells), 'count matches the buffer');
  assert.ok(g.count > 0, 'a disk of radius 150 is not empty');
  assert.equal(pl.dead, false, 'init does not kill a populated planet');
}

/* ---------------------------------------------------------------- */
/* 3. solid(): boolean, centre solid, far outside empty              */
/* ---------------------------------------------------------------- */

{
  const pl = planet(150);
  terrain.init(pl);
  const centre = { x: pl.x, y: pl.y };
  assert.equal(typeof terrain.solid(pl, centre), 'boolean', 'solid returns a boolean');
  assert.equal(terrain.solid(pl, centre), true, 'the centre cell is solid');
  assert.equal(terrain.solid(pl, at(pl, pl.r + 200, 0.7)), false, 'far outside is empty');
  assert.equal(terrain.solid(pl, at(pl, pl.r + 40, 2.1)), false, 'just outside is empty');
}

/* ---------------------------------------------------------------- */
/* 4. carve: removed count, revision, crater traversability          */
/* ---------------------------------------------------------------- */

{
  const pl = planet(150);
  terrain.init(pl);
  const g = pl.ground;
  const before = Uint8Array.from(g.cells);
  const countBefore = g.count;

  const removed = terrain.carve(pl, { x: pl.x, y: pl.y });
  assert.ok(Number.isInteger(removed) && removed > 0, 'carve at the centre removes cells');
  assert.equal(removed, flippedOnes(before, g.cells), 'removed == cells flipped 1 -> 0');
  assert.equal(g.count, countBefore - removed, 'count tracks the buffer');
  assert.equal(g.revision, 1, 'revision bumps once per change');
  assert.equal(terrain.solid(pl, { x: pl.x, y: pl.y }), false, 'crater floor is traversable');
  assert.equal(terrain.solid(pl, at(pl, 15, 0.3)), false, 'inside the 24 unit crater is empty');

  // Repeated blast on already-empty ground: no change, no revision bump.
  const again = terrain.carve(pl, { x: pl.x, y: pl.y });
  assert.equal(again, 0, 'second carve removes nothing');
  assert.equal(g.revision, 1, 'revision is unchanged when nothing is removed');
  assert.equal(g.count, countBefore - removed, 'count unchanged');

  // Blast far from the planet touches nothing.
  const far = at(pl, pl.r + 300, 1.1);
  assert.equal(terrain.carve(pl, far), 0, 'carve outside the planet removes nothing');
  assert.equal(g.revision, 1, 'revision unchanged by an empty carve');
}

/* ---------------------------------------------------------------- */
/* 5. base support: total loss kills, partial support never does     */
/* ---------------------------------------------------------------- */

{
  // Small planet: every cell centre is well inside 34 of the base, so one
  // 24-unit blast removes all support.
  const pl = planet(18);
  const b = base(pl, 0, 0);
  pl.bases.push(b);
  terrain.init(pl);
  const countBefore = pl.ground.count;
  assert.ok(countBefore > 0, 'tiny planet still has ground');

  const removed = terrain.carve(pl, { x: pl.x, y: pl.y });
  assert.equal(removed, countBefore, 'the whole disk is removed');
  assert.equal(pl.ground.count, 0, 'no ground remains after the blast');
  assert.equal(b.hp, 0, 'base hp is zeroed on total support loss');
  assert.equal(b.dead, true, 'base is dead on total support loss');
}

{
  // Large planet: one blast leaves plenty of support, so the base survives.
  const pl = planet(200);
  const b = base(pl, 0, 0);
  pl.bases.push(b);
  terrain.init(pl);

  const removed = terrain.carve(pl, { x: pl.x, y: pl.y });
  assert.ok(removed > 0 && pl.ground.count > 0, 'partial crater only');
  assert.equal(b.hp, 200, 'partial support never damages the base');
  assert.equal(b.dead, false, 'partial support never kills the base');
  assert.equal(pl.dead, false, 'a supported planet stays alive');
}

/* ---------------------------------------------------------------- */
/* 6. empty planet                                                   */
/* ---------------------------------------------------------------- */

{
  // The centre cell is always solid, so tiny radii only reach the empty
  // state by carving; r=0 may already start empty. Either way the rule is
  // the same: no solid cell means a dead planet.
  for (const r of [0, 1, 3, 18]) {
    const pl = planet(r);
    terrain.init(pl);
    const start = pl.ground.count;
    assert.ok(start >= 0, 'r=' + r + ' has a non-negative cell count');

    if (start === 0) {
      assert.equal(pl.dead, true, 'r=' + r + ' starts empty and is dead');
      continue;
    }

    assert.equal(pl.dead, false, 'r=' + r + ' has ground and stays alive');
    assert.equal(terrain.solid(pl, { x: pl.x, y: pl.y }), true,
      'r=' + r + ' centre is solid');

    const removed = terrain.carve(pl, { x: pl.x, y: pl.y });
    assert.equal(removed, start, 'r=' + r + ' blast clears the disk');
    assert.equal(pl.ground.count, 0, 'r=' + r + ' has no ground left');
    assert.equal(pl.dead, true, 'an empty planet is dead');
  }
}

/* ---------------------------------------------------------------- */
/* 7. push(): collision resolution, no-op off terrain, determinism   */
/* ---------------------------------------------------------------- */

{
  const pl = planet(150);
  terrain.init(pl);
  const rev = pl.ground.revision;

  // Ship well outside the terrain is untouched.
  const free = at(pl, pl.r + 300, 0.4);
  const ship = { x: free.x, y: free.y, a: 1.0, vx: 120, vy: -40, speed: 126.49 };
  const snapshot = { x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy, speed: ship.speed };
  terrain.push(pl, ship);
  assert.equal(ship.x, snapshot.x, 'push leaves a free ship in place');
  assert.equal(ship.y, snapshot.y, 'push leaves a free ship in place');
  assert.equal(ship.vx, snapshot.vx, 'push leaves velocity alone');
  assert.equal(ship.vy, snapshot.vy, 'push leaves velocity alone');
  assert.equal(ship.speed, snapshot.speed, 'push leaves speed alone');
  assert.equal(pl.ground.revision, rev, 'push never mutates terrain');
}

{
  const pl = planet(150);
  terrain.init(pl);

  // Ship buried in solid ground, flying inward (toward the planet centre).
  // arena.relative(from, to).a is the from->to bearing, so relative(spot, pl).a
  // already points at the centre: no PI flip.
  const spot = at(pl, 10, 0);           // 10 units east of the centre
  const inward = arena.relative(spot, pl).a;
  const sp = 200;
  const ship = {
    x: spot.x, y: spot.y, a: inward,
    vx: Math.cos(inward) * sp, vy: Math.sin(inward) * sp, speed: sp
  };
  assert.equal(terrain.solid(pl, ship), true, 'test premise: ship starts inside terrain');

  terrain.push(pl, ship);

  assert.equal(terrain.solid(pl, ship), false, 'ship is resolved out of solid terrain');
  assert.ok(isFinite(ship.x) && isFinite(ship.y), 'ship position stays finite');
  assert.equal(ship.speed, Math.hypot(ship.vx, ship.vy), 'speed matches the velocity');

  // Inward motion is removed: the component along the bearing from the ship's
  // resolved position back to the centre is no longer positive.
  const toCentre = arena.relative(ship, pl).a;
  const radial = along(ship.vx, ship.vy, toCentre);
  assert.ok(radial <= 1e-6, 'inward velocity is removed');
}

{
  // Determinism: identical inputs produce identical resolutions.
  function run() {
    const pl = planet(150);
    terrain.init(pl);
    const spot = at(pl, 10, 0);
    const ship = { x: spot.x, y: spot.y, a: 0, vx: -200, vy: 0, speed: 200 };
    terrain.push(pl, ship);
    return { x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy, speed: ship.speed };
  }
  const a = run();
  const b = run();
  assert.equal(a.x, b.x);
  assert.equal(a.y, b.y);
  assert.equal(a.vx, b.vx);
  assert.equal(a.vy, b.vy);
  assert.equal(a.speed, b.speed);
}

console.log('terrain grid, carve, base support and push OK');
