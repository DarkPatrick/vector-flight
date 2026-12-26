'use strict';

const assert = require('node:assert/strict');
const arena = require('./arena.js');
const B = require('./bases.js');

/* ------------------------------------------------------------------ */
/* HOME_API: the export must exist before anything else runs           */
/* ------------------------------------------------------------------ */

assert.equal(typeof B.home, 'function', 'HOME_API');

/* ------------------------------------------------------------------ */
/* fixtures                                                            */
/* ------------------------------------------------------------------ */

function planet(id, x, y, opts) {
  const pl = { id: id, x: x, y: y, team: 0, dead: false, bases: [] };
  if (opts) Object.assign(pl, opts);
  return pl;
}

function base(hp, dead) {
  return { hp: hp, dead: !!dead };
}

function boss(x, y, homeId) {
  const b = { x: x, y: y, homeId: homeId };
  return b;
}

function snapshot(w) {
  return JSON.stringify({
    planets: w.planets.map(function (pl) {
      return {
        id: pl.id, x: pl.x, y: pl.y, team: pl.team, dead: pl.dead,
        bases: pl.bases.map(function (b) { return { hp: b.hp, dead: b.dead }; })
      };
    })
  });
}

/* ------------------------------------------------------------------ */
/* nearest eligible planet when homeId is unset                        */
/* ------------------------------------------------------------------ */

(function testNearestEligible() {
  const near = planet(1, 100, 0, { bases: [base(20000, false)] });
  const far = planet(2, 900, 0, { bases: [base(20000, false)] });
  const w = { planets: [far, near] };
  const b = boss(0, 0);

  const got = B.home(w, b);
  assert.ok(got, 'an eligible planet is returned');
  assert.equal(got.id, 1, 'nearest eligible planet wins');
  assert.equal(got, near, 'the existing planet object is returned, not a copy');
})();

/* ------------------------------------------------------------------ */
/* sticky home while at least one base is alive                        */
/* ------------------------------------------------------------------ */

(function testStickyHomeWinsOverNearer() {
  const sticky = planet(7, 900, 0, { bases: [base(20000, false)] });
  const nearer = planet(8, 100, 0, { bases: [base(20000, false)] });
  const w = { planets: [nearer, sticky] };
  const b = boss(0, 0, 7);

  const got = B.home(w, b);
  assert.ok(got, 'sticky home is returned');
  assert.equal(got.id, 7, 'homeId planet wins while a base is alive');
  assert.equal(got, sticky, 'sticky home is the original object');
})();

/* ------------------------------------------------------------------ */
/* sticky loss: all bases dead -> fall back to nearest eligible        */
/* ------------------------------------------------------------------ */

(function testStickyLossFallsBack() {
  const home = planet(7, 900, 0, { bases: [base(0, true), base(0, false)] });
  home.bases[1].hp = 0; // both dead: one flagged, one at zero hp
  const fallback = planet(9, 300, 0, { bases: [base(20000, false)] });
  const w = { planets: [home, fallback] };
  const b = boss(0, 0, 7);

  const got = B.home(w, b);
  assert.ok(got, 'fallback planet is returned');
  assert.equal(got.id, 9, 'dead home is skipped for the nearest eligible');
})();

/* ------------------------------------------------------------------ */
/* homeId pointing at an enemy (team nonzero) planet                   */
/* ------------------------------------------------------------------ */

(function testEnemyHomeSkipped() {
  const enemy = planet(3, 100, 0, { team: 2, bases: [base(20000, false)] });
  const ok = planet(4, 500, 0, { bases: [base(20000, false)] });
  const w = { planets: [enemy, ok] };
  const b = boss(0, 0, 3);

  const got = B.home(w, b);
  assert.ok(got, 'a neutral fallback is returned');
  assert.equal(got.id, 4, 'enemy home is skipped');
})();

/* ------------------------------------------------------------------ */
/* homeId pointing at a dead planet                                    */
/* ------------------------------------------------------------------ */

(function testDeadHomeSkipped() {
  const dead = planet(5, 100, 0, { dead: true, bases: [base(20000, false)] });
  const ok = planet(6, 500, 0, { bases: [base(20000, false)] });
  const w = { planets: [dead, ok] };
  const b = boss(0, 0, 5);

  const got = B.home(w, b);
  assert.ok(got, 'a neutral fallback is returned');
  assert.equal(got.id, 6, 'dead home planet is skipped');
})();

/* ------------------------------------------------------------------ */
/* eligibility gaps: no bases, empty bases, dead bases                 */
/* ------------------------------------------------------------------ */

(function testIneligiblePlanetsSkipped() {
  const noBases = planet(10, 100, 0);
  delete noBases.bases;
  const emptyBases = planet(11, 200, 0, { bases: [] });
  const deadBases = planet(12, 300, 0, { bases: [base(0, true)] });
  const ok = planet(13, 800, 0, { bases: [base(20000, false)] });
  const w = { planets: [noBases, emptyBases, deadBases, ok] };
  const b = boss(0, 0);

  const got = B.home(w, b);
  assert.ok(got, 'the only eligible planet is returned');
  assert.equal(got.id, 13, 'planets without living bases are skipped');
})();

/* ------------------------------------------------------------------ */
/* null when nothing is eligible                                       */
/* ------------------------------------------------------------------ */

(function testNullWhenNoOptions() {
  const w = {
    planets: [
      planet(20, 100, 0, { bases: [] }),
      planet(21, 200, 0, { team: 1, bases: [base(20000, false)] }),
      planet(22, 300, 0, { dead: true, bases: [base(20000, false)] })
    ]
  };
  const b = boss(0, 0);
  assert.equal(B.home(w, b), null, 'null when no planet is eligible');
})();

(function testMissingPlanetsIsSafe() {
  const b = boss(0, 0);
  assert.doesNotThrow(function () { B.home({}, b); }, 'missing w.planets does not throw');
  assert.equal(B.home({}, b), null, 'missing w.planets yields null');
  assert.equal(B.home({ planets: [] }, b), null, 'empty planets yields null');
})();

/* ------------------------------------------------------------------ */
/* purity: no mutation, no reordering, spherical metric                */
/* ------------------------------------------------------------------ */

(function testPureAndSpherical() {
  const a = planet(30, 100, 0, { bases: [base(20000, false)] });
  const c = planet(31, 900, 0, { bases: [base(20000, false)] });
  const w = { planets: [a, c] };
  const b = boss(0, 0, 31);
  const before = snapshot(w);
  const bossBefore = JSON.stringify(b);

  const got = B.home(w, b);
  assert.equal(got.id, 31, 'sticky home still wins');
  assert.equal(snapshot(w), before, 'planets are not mutated or reordered');
  assert.equal(JSON.stringify(b), bossBefore, 'boss is not mutated');

  // Spherical metric: a planet on the far side of the sphere is nearer than
  // its raw coordinate difference suggests. Euclidean-style comparison of
  // (x, y) would pick the wrong one here.
  const R = arena.R;
  const east = planet(40, R * Math.PI, 0, { bases: [base(20000, false)] });
  const west = planet(41, 0, 0, { bases: [base(20000, false)] });
  const w2 = { planets: [east, west] };
  const b2 = boss(0, 0);
  const got2 = B.home(w2, b2);
  assert.ok(got2, 'a home is chosen');
  const dEast = arena.relative(b2, east).d;
  const dWest = arena.relative(b2, west).d;
  assert.equal(got2.id, dEast <= dWest ? 40 : 41,
    'nearest is judged by arena.relative great-circle distance');
})();

console.log('home tests OK');
