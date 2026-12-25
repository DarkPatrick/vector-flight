'use strict';

/**
 * match.test.js — acceptance tests for the future match.js API.
 *
 *   groups(snapshot) -> [{team,total,rows}, ...]
 *   reset(p)         -> mutates p on respawn
 *   tubes(base,planet,arena) -> [{x,y,a},{x,y,a}]
 *
 * Geometry expectations are hardcoded numbers (never recomputed through
 * arena), arena.js is only the reference under test.
 */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const MATCH_PATH = path.join(__dirname, 'match.js');
if (!fs.existsSync(MATCH_PATH)) {
  console.log('MATCH_MISSING');
  process.exit(1);
}

const arena = require('./arena.js');
const match = require('./match.js');

const R = arena.R;
const CIRC = Math.PI * 2 * R;
const HALF_PI = Math.PI / 2;
const POLE_Y = HALF_PI * R;

/* ---------------------------------------------------------------- */
/* helpers                                                           */
/* ---------------------------------------------------------------- */

function norm(a) {
  let x = Number(a) % (Math.PI * 2);
  if (x > Math.PI) x -= Math.PI * 2;
  if (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function close(actual, expected, tol, label) {
  assert.equal(typeof actual, 'number', label + ' must be a number');
  assert.ok(isFinite(actual), label + ' must be finite, got ' + actual);
  assert.ok(Math.abs(actual - expected) <= tol,
    label + ': expected ' + expected + ' +/- ' + tol + ', got ' + actual);
}

function closeAngle(actual, expected, tol, label) {
  close(Math.abs(norm(actual - expected)), 0, tol, label);
}

function clone(v) { return JSON.parse(JSON.stringify(v)); }

function plane(id, team, over) {
  const p = {
    id: id, name: 'p' + id, team: team, bot: false,
    x: 100 + id, y: 50, a: 0.5, frame: 0,
    speed: 10, vx: 1, vy: 2, hp: 7,
    score: 0, assists: 0, teamKills: 0,
    dead: false, respawnAt: 0, missileId: null,
    nextLaunch: 0, weapon: 'homing',
    firePressed: 0, switchPressed: 0,
    fireLatch: false, forceFirePress: false,
    keys: { left: false, right: false, thrust: false, brake: false, fire: false, switchWeapon: false }
  };
  return Object.assign(p, over || {});
}

function snapshotOf(teams, planes) {
  return { time: 12.5, teams: !!teams, planes: planes, missiles: [], explosions: [] };
}

/* ---------------------------------------------------------------- */
/* module shape                                                      */
/* ---------------------------------------------------------------- */

assert.equal(typeof match.groups, 'function', 'match.groups must be a function');
assert.equal(typeof match.reset, 'function', 'match.reset must be a function');
assert.equal(typeof match.tubes, 'function', 'match.tubes must be a function');

/* ---------------------------------------------------------------- */
/* groups: team mode                                                 */
/* ---------------------------------------------------------------- */

{
  const groups = match.groups(snapshotOf(true, []));
  assert.ok(Array.isArray(groups), 'teams mode always returns an array');
  assert.equal(groups.length, 2, 'teams mode returns exactly two groups');
  assert.equal(groups[0].team, 1, 'first group is team 1');
  assert.equal(groups[1].team, 2, 'second group is team 2');
  for (const g of groups) {
    assert.ok(Array.isArray(g.rows), 'group rows is an array');
    assert.equal(g.rows.length, 0, 'empty team has no rows');
    assert.equal(g.total, 0, 'empty team total is 0');
  }
}

{
  const planes = [
    plane(1, 1, { score: 3, assists: 1, dead: true }),
    plane(2, 1, { score: 5, assists: 0 }),
    plane(3, 1, { score: 5, assists: 2, bot: true }),
    plane(4, 2, { score: 9, assists: 4, teamKills: 6 }),
    plane(5, 2, { score: 9, assists: 4, dead: true }),
    plane(6, 2, { score: 1, assists: 9 })
  ];
  const snap = snapshotOf(true, planes);
  const before = clone(snap);
  const order = snap.planes.slice();

  const groups = match.groups(snap);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].team, 1);
  assert.equal(groups[1].team, 2);

  // total is the sum of score only — ally kills (teamKills) never count.
  assert.equal(groups[0].total, 13, 'team 1 total = 3+5+5');
  assert.equal(groups[1].total, 19, 'team 2 total = 9+9+1, teamKills excluded');

  // score desc, assists desc, deaths asc, id asc
  assert.deepEqual(groups[0].rows.map((p) => p.id), [3, 2, 1],
    'team 1 order: score 5/assists 2 bot first, then id 2, then dead id 1');
  assert.deepEqual(groups[1].rows.map((p) => p.id), [4, 5, 6],
    'team 2 order: id 4 before dead id 5, then score 1');

  // rows carry the ORIGINAL references, dead and bots included
  assert.equal(groups[0].rows[0], planes[2], 'row is the original plane object');
  assert.equal(groups[0].rows[2], planes[0], 'dead plane keeps its reference');
  assert.equal(groups[1].rows[0], planes[3]);
  assert.equal(groups[1].rows[1], planes[4]);
  assert.equal(groups[1].rows[2], planes[5]);
  assert.equal(groups[0].rows.length + groups[1].rows.length, planes.length,
    'every plane appears exactly once');

  // no mutation of the snapshot, its rows array or any plane
  assert.deepEqual(snap.planes, order, 'snapshot.planes order untouched');
  assert.deepEqual(clone(snap), before, 'snapshot deep-equal after groups()');
}

{
  // tie-break chain in isolation
  const planes = [
    plane(11, 1, { score: 4, assists: 2, deaths: 0 }),
    plane(12, 1, { score: 4, assists: 2, deaths: 3 }),
    plane(13, 1, { score: 4, assists: 5, deaths: 9 }),
    plane(14, 1, { score: 7, assists: 0, deaths: 9 })
  ];
  const groups = match.groups(snapshotOf(true, planes));
  assert.deepEqual(groups[0].rows.map((p) => p.id), [14, 13, 11, 12],
    'score, then assists, then deaths, then id');
}

/* ---------------------------------------------------------------- */
/* groups: FFA                                                       */
/* ---------------------------------------------------------------- */

{
  const groups = match.groups(snapshotOf(false, []));
  assert.equal(groups.length, 1, 'FFA returns a single group');
  assert.equal(groups[0].team, 0, 'FFA group team is 0');
  assert.equal(groups[0].total, 0);
  assert.deepEqual(groups[0].rows, []);
}

{
  const planes = [
    plane(21, 1, { score: 2, assists: 1 }),
    plane(22, 2, { score: 2, assists: 7, bot: true }),
    plane(23, 3, { score: 0, assists: 0, dead: true })
  ];
  const snap = snapshotOf(false, planes);
  const before = clone(snap);
  const groups = match.groups(snap);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].team, 0);
  assert.equal(groups[0].total, 4, 'FFA total sums every score');
  assert.deepEqual(groups[0].rows.map((p) => p.id), [22, 21, 23],
    'FFA rows sorted across all teams, bots and dead included');
  assert.equal(groups[0].rows[1], planes[0]);
  assert.deepEqual(clone(snap), before, 'FFA groups() does not mutate');
}

/* ---------------------------------------------------------------- */
/* reset                                                             */
/* ---------------------------------------------------------------- */

{
  const p = plane(31, 1, {
    score: 6, assists: 3, teamKills: 2, hp: 0, dead: true, respawnAt: 40,
    nextLaunch: 99, ready: 88, until: 77,
    firePressed: 4, switchPressed: 2,
    fieldPress: true, fireLatch: true, forceFirePress: true,
    missileId: 17, weapon: 'straight',
    x: 500, y: -120, a: -2.5, frame: 1.25, speed: 300, vx: 200, vy: -200
  });
  const keys = { left: true, right: false, thrust: true, brake: true, fire: true, switchWeapon: true };
  p.keys = keys;
  const before = clone(p);

  const ret = match.reset(p);

  assert.equal(p.nextLaunch, 0, 'reset zeroes nextLaunch');
  assert.equal(p.ready, 0, 'reset zeroes ready');
  assert.equal(p.until, 0, 'reset zeroes until');
  assert.equal(p.firePressed, 0, 'reset zeroes firePressed');
  assert.equal(p.switchPressed, 0, 'reset zeroes switchPressed');
  assert.equal(p.fieldPress, false, 'reset clears fieldPress');
  assert.equal(p.fireLatch, false, 'reset clears fireLatch');
  assert.equal(p.forceFirePress, false, 'reset clears forceFirePress');
  assert.equal(p.missileId, null, 'reset nulls missileId');

  // everything else untouched
  assert.equal(p.id, 31);
  assert.equal(p.name, 'p31');
  assert.equal(p.team, 1);
  assert.equal(p.bot, false);
  assert.equal(p.score, 6, 'score survives respawn');
  assert.equal(p.assists, 3, 'assists survive respawn');
  assert.equal(p.teamKills, 2, 'ally kills survive respawn');
  assert.equal(p.hp, 0, 'reset does not heal');
  assert.equal(p.dead, true, 'reset does not revive');
  assert.equal(p.respawnAt, 40, 'reset leaves respawnAt alone');
  assert.equal(p.weapon, 'straight', 'weapon survives respawn');
  assert.equal(p.x, 500);
  assert.equal(p.y, -120);
  assert.equal(p.a, -2.5);
  assert.equal(p.frame, 1.25);
  assert.equal(p.speed, 300);
  assert.equal(p.vx, 200);
  assert.equal(p.vy, -200);
  assert.equal(p.keys, keys, 'keys object identity preserved');
  assert.deepEqual(p.keys, before.keys, 'keys contents untouched');

  const after = clone(p);
  delete after.nextLaunch; delete after.ready; delete after.until;
  delete after.firePressed; delete after.switchPressed;
  delete after.fieldPress; delete after.fireLatch;
  delete after.forceFirePress; delete after.missileId;
  const expect = clone(before);
  delete expect.nextLaunch; delete expect.ready; delete expect.until;
  delete expect.firePressed; delete expect.switchPressed;
  delete expect.fieldPress; delete expect.fireLatch;
  delete expect.forceFirePress; delete expect.missileId;
  assert.deepEqual(after, expect, 'reset writes only the nine named fields');

  assert.ok(ret === undefined || ret === p, 'reset returns nothing or the plane');
}

{
  // a fresh plane needs no defensive defaults beyond the nine fields
  const p = plane(32, 2, { nextLaunch: 5, ready: 6, until: 7, firePressed: 1, switchPressed: 1 });
  match.reset(p);
  assert.equal(p.nextLaunch, 0);
  assert.equal(p.ready, 0);
  assert.equal(p.until, 0);
  assert.equal(p.firePressed, 0);
  assert.equal(p.switchPressed, 0);
  assert.equal(p.fieldPress, false);
  assert.equal(p.fireLatch, false);
  assert.equal(p.forceFirePress, false);
  assert.equal(p.missileId, null);
}

/* ---------------------------------------------------------------- */
/* tubes: hardcoded geometry                                         */
/* ---------------------------------------------------------------- */

const DIST = Math.sqrt(666);              // hypot(15, 21) = 25.8069758...
const TILT = Math.atan2(21, 15);          // 0.9505468495626828
const OUT_EAST = Math.PI;                 // rel(base,planet).a + PI for due-east planet
const TUBE_X_EQUATOR = 11294.733868;      // 0 - 14.999685, wrapped
const TUBE_X_SEAM = 11299.733868;         // 5 - 14.999685, wrapped across x = 0
const TUBE_Y = 20.999756;                 // great-circle sag of the 21-unit tangent leg

function checkTubes(base, planet, label) {
  const bx = base.x, by = base.y, ba = base.a;
  const px = planet.x, py = planet.y;
  const snapBase = clone(base);
  const snapPlanet = clone(planet);

  const out = match.tubes(base, planet, arena);

  assert.ok(Array.isArray(out), label + ': tubes returns an array');
  assert.equal(out.length, 2, label + ': two tubes');
  for (const t of out) {
    assert.equal(typeof t, 'object', label + ': tube is an object');
    assert.equal(typeof t.x, 'number', label + ': tube.x is a number');
    assert.equal(typeof t.y, 'number', label + ': tube.y is a number');
    assert.equal(typeof t.a, 'number', label + ': tube.a is a number');
    assert.ok(isFinite(t.x) && isFinite(t.y) && isFinite(t.a), label + ': tube is finite');
    assert.ok(t.x >= 0 && t.x < CIRC, label + ': tube.x inside [0, 2*pi*R)');
    assert.ok(t.y >= -POLE_Y - 1e-9 && t.y <= POLE_Y + 1e-9, label + ': tube.y inside the sphere');
    assert.ok(t.a >= -Math.PI - 1e-12 && t.a <= Math.PI + 1e-12,
      label + ': tube.a normalized to [-pi, pi]');
  }

  // left tube first (sign -1), right tube second (sign +1). The tube heading
  // is transported outward, so both tubes point along the outward heading;
  // the ∓TILT term belongs to the bearing-from-base check below.
  closeAngle(out[0].a, OUT_EAST, 0.05, label + ': left tube heading');
  closeAngle(out[1].a, OUT_EAST, 0.05, label + ': right tube heading');
  assert.ok(Math.abs(norm(out[0].a - out[1].a)) < 0.05,
    label + ': tube headings stay within the outward tolerance');

  for (let i = 0; i < 2; i++) {
    const t = out[i];
    const sign = i === 0 ? -1 : 1;
    const r = arena.relative({ x: bx, y: by }, t);
    close(r.d, DIST, 1e-3, label + ': tube ' + i + ' distance from base');
    closeAngle(r.a, OUT_EAST + sign * TILT, 1e-3, label + ': tube ' + i + ' bearing from base');
  }

  close(arena.relative(out[0], out[1]).d, 42, 5e-3, label + ': tube separation');

  // inputs untouched
  assert.deepEqual(clone(base), snapBase, label + ': base not mutated');
  assert.deepEqual(clone(planet), snapPlanet, label + ': planet not mutated');
  return out;
}

{
  // equatorial fixture: planet due east, outward heading is due west
  const base = { x: 0, y: 0, a: OUT_EAST };
  const planet = { x: 900, y: 0, r: 150 };
  const out = checkTubes(base, planet, 'equator');
  close(out[0].x, TUBE_X_EQUATOR, 1e-3, 'equator left tube x');
  close(out[0].y, TUBE_Y, 1e-3, 'equator left tube y');
  close(out[1].x, TUBE_X_EQUATOR, 1e-3, 'equator right tube x');
  close(out[1].y, -TUBE_Y, 1e-3, 'equator right tube y');
}

{
  // seam fixture: same geometry five units east of x = 0, tubes wrap past 2*pi*R
  const base = { x: 5, y: 0, a: OUT_EAST };
  const planet = { x: 500, y: 0, r: 150 };
  const out = checkTubes(base, planet, 'seam');
  close(out[0].x, TUBE_X_SEAM, 1e-3, 'seam left tube x');
  close(out[0].y, TUBE_Y, 1e-3, 'seam left tube y');
  close(out[1].x, TUBE_X_SEAM, 1e-3, 'seam right tube x');
  close(out[1].y, -TUBE_Y, 1e-3, 'seam right tube y');
  assert.ok(out[0].x > CIRC - 20, 'seam tubes actually wrapped past the seam');
}

{
  // polar fixture: base at the north pole, planet on the equator.
  // rel(base, planet).a = atan2(cos(600/R), sin(600/R)) = pi/2 - 600/R, so the
  // outward heading is norm(pi/2 - 600/R + pi) = -pi/2 - 600/R (hardcoded, not
  // re-derived through arena). The transported heading at a pole is
  // ill-defined, so only distance, bearing-from-base and no-mutation are checked.
  const base = { x: 0, y: -POLE_Y, a: 0 };
  const planet = { x: 600, y: 0, r: 150 };
  const outward = -Math.PI / 2 - 600 / R;
  const snapBase = clone(base);
  const snapPlanet = clone(planet);

  const out = match.tubes(base, planet, arena);
  assert.equal(out.length, 2);
  for (let i = 0; i < 2; i++) {
    const t = out[i];
    const sign = i === 0 ? -1 : 1;
    assert.ok(isFinite(t.x) && isFinite(t.y) && isFinite(t.a), 'pole: finite tube');
    assert.ok(t.x >= 0 && t.x < CIRC, 'pole: tube.x wrapped');
    assert.ok(Math.abs(t.y) <= POLE_Y + 1e-9, 'pole: tube.y on the sphere');
    assert.ok(t.a >= -Math.PI - 1e-12 && t.a <= Math.PI + 1e-12, 'pole: tube.a normalized');
    close(arena.relative(base, t).d, DIST, 1e-3, 'pole: tube ' + i + ' distance');
    closeAngle(arena.relative(base, t).a, outward + sign * TILT, 1e-3, 'pole: tube ' + i + ' bearing');
  }
  close(arena.relative(out[0], out[1]).d, 42, 5e-3, 'pole: tube separation');
  assert.deepEqual(clone(base), snapBase, 'pole: base not mutated');
  assert.deepEqual(clone(planet), snapPlanet, 'pole: planet not mutated');
}

{
  // repeated calls are stable and never cache or mutate
  const base = { x: 3000, y: -400, a: 1.1 };
  const planet = { x: 3600, y: -250, r: 180 };
  const first = match.tubes(base, planet, arena);
  const second = match.tubes(base, planet, arena);
  assert.equal(first.length, 2);
  close(first[0].x, second[0].x, 1e-12, 'tubes are deterministic (x)');
  close(first[0].y, second[0].y, 1e-12, 'tubes are deterministic (y)');
  close(first[0].a, second[0].a, 1e-12, 'tubes are deterministic (a)');
  close(first[1].x, second[1].x, 1e-12, 'tubes are deterministic (right x)');
  assert.notEqual(first[0], second[0], 'each call returns fresh objects');
}

console.log('match groups/reset/tubes OK');
