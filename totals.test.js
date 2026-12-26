'use strict';

/**
 * totals.test.js — acceptance tests for groups().bossDamage.
 *
 * Contract: every group carries a numeric bossDamage summing num(p.bossDamage)
 * over the pilots included in that group; missing reads as zero. Existing
 * behavior (team split, FFA grouping, row order, no mutation) is preserved.
 */

const assert = require('node:assert/strict');
const match = require('./match');

function clone(v) { return JSON.parse(JSON.stringify(v)); }

function plane(id, team, over) {
  return Object.assign({
    id: id, name: 'p' + id, team: team, bot: false,
    score: 0, deaths: 0, assists: 0, teamKills: 0,
    dead: false, bossDamage: 0
  }, over || {});
}

function snapshotOf(teams, planes) {
  return { time: 1, teams: !!teams, planes: planes, missiles: [], explosions: [] };
}

/* Red gate: baseline groups() emits no bossDamage. */
assert.equal(
  match.groups({ teams: true, planes: [{ team: 1, bossDamage: 123 }] })[0].bossDamage,
  123,
  'TEAM_DAMAGE'
);

/* ---------------------------------------------------------------- */
/* team split                                                        */
/* ---------------------------------------------------------------- */

{
  const planes = [
    plane(1, 1, { bossDamage: 40 }),
    plane(2, 1, { bossDamage: 60 }),
    plane(3, 2, { bossDamage: 25 }),
    plane(4, 2, { bossDamage: 5 })
  ];
  const groups = match.groups(snapshotOf(true, planes));
  assert.equal(groups.length, 2);
  assert.equal(groups[0].team, 1);
  assert.equal(groups[1].team, 2);
  assert.equal(typeof groups[0].bossDamage, 'number', 'team 1 bossDamage is numeric');
  assert.equal(typeof groups[1].bossDamage, 'number', 'team 2 bossDamage is numeric');
  assert.equal(groups[0].bossDamage, 100, 'team 1 sums only team 1 pilots');
  assert.equal(groups[1].bossDamage, 30, 'team 2 sums only team 2 pilots');
}

/* ---------------------------------------------------------------- */
/* FFA                                                               */
/* ---------------------------------------------------------------- */

{
  const planes = [
    plane(1, 1, { bossDamage: 10 }),
    plane(2, 2, { bossDamage: 20 }),
    plane(3, 3, { bossDamage: 30 })
  ];
  const groups = match.groups(snapshotOf(false, planes));
  assert.equal(groups.length, 1, 'FFA keeps a single group');
  assert.equal(groups[0].team, 0);
  assert.equal(groups[0].bossDamage, 60, 'FFA sums every included pilot');
  assert.equal(groups[0].rows.length, 3, 'FFA membership unchanged');
}

/* ---------------------------------------------------------------- */
/* missing reads as zero                                             */
/* ---------------------------------------------------------------- */

{
  const planes = [
    plane(1, 1, { bossDamage: 7 }),
    plane(2, 1)
  ];
  delete planes[1].bossDamage;
  const groups = match.groups(snapshotOf(true, planes));
  assert.equal(groups[0].bossDamage, 7, 'a pilot without bossDamage contributes 0');

  const empty = match.groups(snapshotOf(true, []));
  assert.equal(empty[0].bossDamage, 0, 'empty team total is 0');
  assert.equal(empty[1].bossDamage, 0, 'empty second team total is 0');
}

/* ---------------------------------------------------------------- */
/* existing behavior preserved: order, totals, no mutation           */
/* ---------------------------------------------------------------- */

{
  const planes = [
    plane(11, 1, { score: 3, assists: 1, bossDamage: 12 }),
    plane(12, 1, { score: 5, assists: 2, bossDamage: 8 }),
    plane(13, 1, { score: 5, assists: 2, deaths: 4, bot: true, bossDamage: 30 }),
    plane(14, 2, { score: 9, assists: 4, teamKills: 6, bossDamage: 4 })
  ];
  const snap = snapshotOf(true, planes);
  const before = clone(snap);
  const order = snap.planes.slice();

  const groups = match.groups(snap);

  // score desc, assists desc, deaths asc, id asc: 12 and 13 tie on score 5 and
  // assists 2, so the deaths tie-break puts 12 (deaths 0) before 13 (deaths 4);
  // score 3 (id 11) comes last. bossDamage never feeds the sort.
  assert.deepEqual(groups[0].rows.map((p) => p.id), [12, 13, 11],
    'row order is unchanged by bossDamage');
  assert.deepEqual(groups[1].rows.map((p) => p.id), [14]);
  assert.equal(groups[0].total, 13, 'total still sums score only');
  assert.equal(groups[1].total, 9);
  assert.equal(groups[0].bossDamage, 50);
  assert.equal(groups[1].bossDamage, 4);

  assert.equal(groups[0].rows[0], planes[1], 'rows keep original references');
  assert.equal(groups[0].rows[1], planes[2]);
  assert.equal(groups[0].rows[2], planes[0]);
  assert.deepEqual(snap.planes, order, 'snapshot.planes order untouched');
  assert.deepEqual(clone(snap), before, 'groups() does not mutate its inputs');
  for (const p of planes) {
    assert.equal(Object.prototype.hasOwnProperty.call(p, 'bossDamageTotal'), false,
      'no field is written onto the pilots');
  }
}

console.log('totals bossDamage OK');
