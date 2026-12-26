'use strict';

/*
 * triple.test.js — acceptance tests for the boss shield (triple charge).
 *
 * Contract under test (fields.js activate/absorb only, plain caller objects):
 *   activate(o, now) with o.boss === true grants o.charges = 3 and otherwise
 *     behaves exactly like a normal field: until = now + 3, ready = now + 15.
 *   absorb(o, now)   consumes exactly one charge per absorbed hit, whatever the
 *     damage; the field stays up between hits and ends on the third absorbed
 *     hit (or on normal expiry). Charges never go negative and a hit that is
 *     not absorbed never consumes one.
 *   Cooldown is unchanged for boss fields: reactivation before o.ready fails
 *     and changes nothing, reactivation while active cannot stack, and
 *     reactivation at/after o.ready grants a fresh 3 charges — never 6.
 *   Non-boss fields keep the regular behavior: no charges, exactly one
 *     absorbed hit, same window and same cooldown.
 *
 * fields must never touch hp, weapon or nextLaunch.
 */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const FIELDS_PATH = path.join(__dirname, 'fields.js');
if (!fs.existsSync(FIELDS_PATH)) {
  console.log('FIELDS_MISSING');
  process.exit(1);
}

const F = require('./fields.js');

for (const name of ['activate', 'active', 'absorb']) {
  assert.equal(typeof F[name], 'function', 'fields.js must export ' + name);
}

/* ------------------------------------------------------------------ */
/* boss activation grants three charges (baseline red)                 */
/* ------------------------------------------------------------------ */

{
  const b = { boss: true };
  F.activate(b, 0);
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');
  assert.equal(F.active(b, 0), true, 'boss field is active right after activation');
  assert.equal(b.until, 3, 'boss window is the regular 3s');
  assert.equal(b.ready, 15, 'boss cooldown is the regular 15s');
}

/* ------------------------------------------------------------------ */
/* three hits absorbed, field ends on the third, fourth rejected       */
/* ------------------------------------------------------------------ */

{
  const b = { boss: true };
  F.activate(b, 0);
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');

  assert.equal(F.absorb(b, 0.5), true, 'first hit is absorbed');
  assert.equal(b.charges, 2, 'TRIPLE_CHARGE');
  assert.equal(F.active(b, 0.5), true, 'field survives the first hit');

  assert.equal(F.absorb(b, 1.5), true, 'second hit is absorbed');
  assert.equal(b.charges, 1, 'TRIPLE_CHARGE');
  assert.equal(F.active(b, 1.5), true, 'field survives the second hit');

  assert.equal(F.absorb(b, 2.9), true, 'third hit is absorbed');
  assert.equal(b.charges, 0, 'TRIPLE_CHARGE');
  assert.equal(F.active(b, 2.9), false, 'field ends on the third absorbed hit');

  assert.equal(F.absorb(b, 2.95), false, 'fourth hit is not absorbed');
  assert.equal(b.charges, 0, 'TRIPLE_CHARGE');
  assert.equal(F.active(b, 2.99), false, 'an ended field stays ended');
}

/* ------------------------------------------------------------------ */
/* one charge per hit: spacing and damage never scale consumption      */
/* ------------------------------------------------------------------ */

{
  const b = { boss: true };
  F.activate(b, 0);
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');

  // Widely spaced hits inside the window each cost exactly one charge.
  assert.equal(F.absorb(b, 0.01), true, 'hit at 0.01 absorbed');
  assert.equal(b.charges, 2, 'TRIPLE_CHARGE');
  assert.equal(F.absorb(b, 1.4), true, 'hit at 1.4 absorbed');
  assert.equal(b.charges, 1, 'TRIPLE_CHARGE');
  assert.equal(F.absorb(b, 2.999), true, 'hit at 2.999 absorbed');
  assert.equal(b.charges, 0, 'TRIPLE_CHARGE');
  assert.equal(F.active(b, 2.999), false, 'third hit ends the field');
}

{
  // A hit on a field that was never activated is not absorbed and consumes
  // nothing (there is nothing to consume, and no state may appear).
  const b = { boss: true };
  assert.equal(F.absorb(b, 0), false, 'absorb on an inactive boss field is false');
  assert.ok(b.charges === undefined || b.charges === 0, 'TRIPLE_CHARGE');
}

{
  // A hit that arrives after the window expired is not absorbed.
  const b = { boss: true };
  F.activate(b, 0);
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');
  assert.equal(F.active(b, 3), false, 'normal expiry ends the field');
  assert.equal(F.absorb(b, 9), false, 'hit after expiry is not absorbed');
}

/* ------------------------------------------------------------------ */
/* cooldown and reactivation semantics                                 */
/* ------------------------------------------------------------------ */

{
  const b = { boss: true };
  F.activate(b, 0);
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');

  // Reactivation while active cannot stack and cannot bypass the cooldown.
  assert.equal(F.activate(b, 1), false, 'cooldown blocks reactivation while active');
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');
  assert.equal(b.until, 3, 'failed activation leaves the window alone');
  assert.equal(b.ready, 15, 'failed activation leaves ready alone');
  assert.equal(F.active(b, 1), true, 'window untouched by the failed activation');

  assert.equal(F.activate(b, 14.99), false, 'still not ready at 14.99');
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');

  // Ready at exactly 15: a fresh three, never six.
  assert.equal(F.activate(b, 15), true, 'ready again at exactly 15');
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');
  assert.equal(b.until, 18);
  assert.equal(b.ready, 30);
}

{
  // Partially spent field expires unused; the next activation is fresh.
  const b = { boss: true };
  F.activate(b, 0);
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');
  assert.equal(F.absorb(b, 1), true, 'one hit absorbed');
  assert.equal(b.charges, 2, 'TRIPLE_CHARGE');

  assert.equal(F.active(b, 2.999), true, 'still inside the window');
  assert.equal(F.active(b, 3), false, 'normal expiry ends the field');
  assert.equal(F.absorb(b, 3), false, 'nothing is absorbed after expiry');

  assert.equal(F.activate(b, 10), false, 'cooldown still applies after expiry');
  assert.equal(F.activate(b, 15), true, 'ready again at 15');
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');
  assert.equal(F.absorb(b, 15.5), true, 'the fresh field absorbs again');
  assert.equal(b.charges, 2, 'TRIPLE_CHARGE');
}

/* ------------------------------------------------------------------ */
/* regular-field regression: the boss branch must not leak             */
/* ------------------------------------------------------------------ */

{
  const n = {};
  assert.equal(F.activate(n, 0), true, 'normal activation still succeeds');
  assert.ok(n.charges === undefined || n.charges === 0, 'non-boss fields get no charges');
  assert.equal(n.until, 3);
  assert.equal(n.ready, 15);

  assert.equal(F.absorb(n, 1), true, 'normal shield absorbs exactly one hit');
  assert.equal(n.until, 1, 'absorb still zeroes the window');
  assert.equal(F.active(n, 1), false);
  assert.equal(F.absorb(n, 1.5), false, 'a second hit is not absorbed');

  assert.equal(F.activate(n, 14.99), false, 'normal cooldown unchanged');
  assert.equal(F.activate(n, 15), true);
  assert.equal(n.until, 18);
  assert.equal(n.ready, 30);
  assert.ok(n.charges === undefined || n.charges === 0, 'non-boss fields never grow charges');
}

{
  const n = { boss: false };
  assert.equal(F.activate(n, 0), true);
  assert.ok(n.charges === undefined || n.charges === 0, 'boss:false is a normal field');
  assert.equal(F.absorb(n, 1), true, 'normal shield absorbs one hit');
  assert.equal(F.absorb(n, 2), false, 'and only one');
}

/* ------------------------------------------------------------------ */
/* isolation: hp, weapon and nextLaunch are never touched              */
/* ------------------------------------------------------------------ */

{
  const b = { boss: true, hp: 1500, weapon: 'homing', nextLaunch: 7 };
  F.activate(b, 0);
  assert.equal(b.charges, 3, 'TRIPLE_CHARGE');
  F.absorb(b, 1);
  F.absorb(b, 2);
  F.absorb(b, 2.5);
  assert.equal(b.hp, 1500);
  assert.equal(b.weapon, 'homing');
  assert.equal(b.nextLaunch, 7);
}

console.log('triple: boss shield charges OK');
