'use strict';

/*
 * fields.test.js — acceptance tests for the future fields.js API.
 *
 * Contract under test (pure timers on plain caller-supplied objects):
 *   activate(o, now)   -> boolean; true when ready (initially ready),
 *                        sets o.until = now + 3 and o.ready = now + 15,
 *                        no changes when not ready.
 *   active(o, now)     -> boolean; now strictly before o.until; initially false.
 *   absorb(o, now)     -> boolean; true only while active, then o.until = now,
 *                        o.ready unchanged.
 *   recharge(pl, now)  -> pl.shield = 15 when undefined, or when zero and
 *                        now >= pl.restore; partial shield never regenerates.
 *   intercept(pl, now) -> boolean; true when pl.shield is positive, then
 *                        subtract 5 clamped at zero; o.restore = now + 30 only
 *                        on the transition to zero.
 *
 * fields must never touch hp, weapon or nextLaunch; arena.js:nextLaunch and
 * missile timing stay independent.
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

/* ------------------------------------------------------------------ */
/* exports                                                             */
/* ------------------------------------------------------------------ */

for (const name of ['activate', 'active', 'absorb', 'recharge', 'intercept']) {
  assert.equal(typeof F[name], 'function', 'fields.js must export ' + name);
}

/* ------------------------------------------------------------------ */
/* activate: readiness boundary                                        */
/* ------------------------------------------------------------------ */

{
  const o = {};
  assert.equal(F.activate(o, 0), true, 'initially ready');
  assert.equal(o.until, 3);
  assert.equal(o.ready, 15);
}

{
  // activate at 2 -> ready = 17. Re-activation at exactly 17 must succeed
  // (inclusive), at 16.99 must fail with no changes.
  const o = {};
  assert.equal(F.activate(o, 2), true);
  assert.equal(o.ready, 17);
  assert.equal(o.until, 5);

  assert.equal(F.activate(o, 16.99), false, 'not ready at 16.99');
  assert.equal(o.until, 5, 'until unchanged when not ready');
  assert.equal(o.ready, 17, 'ready unchanged when not ready');

  assert.equal(F.activate(o, 17), true, 'ready at exactly 17');
  assert.equal(o.until, 20);
  assert.equal(o.ready, 32);
}

/* ------------------------------------------------------------------ */
/* active: strictly-before window                                      */
/* ------------------------------------------------------------------ */

{
  const o = {};
  assert.equal(F.active(o, 0), false, 'initially not active');
  assert.equal(F.active(o, 100), false);
}

{
  const o = {};
  F.activate(o, 2); // until = 5
  assert.equal(F.active(o, 2), true);
  assert.equal(F.active(o, 4.999), true);
  assert.equal(F.active(o, 5), false, 'active is strictly before until');
  assert.equal(F.active(o, 5.001), false);
}

/* ------------------------------------------------------------------ */
/* absorb: only while active, ready untouched, no re-arm window        */
/* ------------------------------------------------------------------ */

{
  const o = {};
  assert.equal(F.absorb(o, 0), false, 'absorb on inactive object is false');
}

{
  const o = {};
  F.activate(o, 0); // until = 3, ready = 15
  assert.equal(F.active(o, 1), true);
  assert.equal(F.absorb(o, 1), true);
  assert.equal(o.until, 1, 'absorb zeroes the window at now');
  assert.equal(o.ready, 15, 'absorb leaves ready unchanged');
  assert.equal(F.active(o, 1), false, 'absorb flips active false at same now');
  assert.equal(F.active(o, 1.5), false, 'stays false until activate again');

  // No re-activatable window: ready is still 15, so activate at 1 fails.
  assert.equal(F.activate(o, 1), false);
  assert.equal(o.until, 1, 'failed activate changes nothing');
  assert.equal(F.activate(o, 15), true, 'ready again at 15');
  assert.equal(o.until, 18);
  assert.equal(o.ready, 30);
}

/* ------------------------------------------------------------------ */
/* recharge: initialize, zero-with-restore, never partial              */
/* ------------------------------------------------------------------ */

{
  const pl = {};
  F.recharge(pl, 0);
  assert.equal(pl.shield, 15, 'undefined shield initializes to 15');
}

{
  // Partial shield never regenerates, no matter how much time passes.
  const pl = { shield: 10 };
  F.recharge(pl, 1000);
  assert.equal(pl.shield, 10, 'partial shield never regenerates');
}

{
  // Zero without restore stays zero (now >= undefined must not coerce true).
  const pl = { shield: 0 };
  F.recharge(pl, 0);
  assert.equal(pl.shield, 0, 'zero without restore stays zero');
  F.recharge(pl, 1e6);
  assert.equal(pl.shield, 0, 'zero without restore stays zero at any now');
}

{
  // Zero with restore: inclusive boundary at restore.
  const pl = { shield: 0, restore: 5 };
  F.recharge(pl, 4.999);
  assert.equal(pl.shield, 0, 'not yet at restore');
  F.recharge(pl, 5);
  assert.equal(pl.shield, 15, 'zero with now >= restore regenerates');
}

/* ------------------------------------------------------------------ */
/* intercept: subtract 5, clamp at zero, arm restore on depletion      */
/* ------------------------------------------------------------------ */

{
  // Three direct hits on a 15-shield planet: 15 -> 10 -> 5 -> 0,
  // restore armed on the third hit only.
  const pl = { shield: 15 };
  assert.equal(F.intercept(pl, 0), true);
  assert.equal(pl.shield, 10);
  assert.equal(pl.restore, undefined, 'no restore before depletion');

  assert.equal(F.intercept(pl, 1), true);
  assert.equal(pl.shield, 5);
  assert.equal(pl.restore, undefined, 'no restore before depletion');

  assert.equal(F.intercept(pl, 2), true);
  assert.equal(pl.shield, 0);
  assert.equal(pl.restore, 32, 'restore armed on the transition to zero');

  // Further hits at zero: false, no change, restore not re-armed.
  assert.equal(F.intercept(pl, 3), false);
  assert.equal(pl.shield, 0);
  assert.equal(pl.restore, 32, 'restore not re-armed after depletion');
}

{
  // Clamp at zero: a 3-shield target absorbs one hit and lands on 0, not -2.
  const pl = { shield: 3 };
  assert.equal(F.intercept(pl, 10), true);
  assert.equal(pl.shield, 0, 'shield clamps at zero');
  assert.equal(pl.restore, 40);
}

{
  // Undefined shield is not positive: false, nothing changes.
  const pl = {};
  assert.equal(F.intercept(pl, 0), false);
  assert.equal(pl.shield, undefined);
  assert.equal(pl.restore, undefined);
}

{
  // No implicit recharge: depletion is permanent until recharge() runs.
  const pl = { shield: 5 };
  F.intercept(pl, 0);
  assert.equal(pl.shield, 0);
  assert.equal(pl.restore, 30);
  F.intercept(pl, 1);
  assert.equal(pl.shield, 0, 'intercept never recharges');
  F.recharge(pl, 30);
  assert.equal(pl.shield, 15, 'recharge restores at restore time');
}

/* ------------------------------------------------------------------ */
/* isolation: hp, weapon and nextLaunch are never touched              */
/* ------------------------------------------------------------------ */

{
  const o = { hp: 15, weapon: 'homing', nextLaunch: 7 };
  F.activate(o, 0);
  F.absorb(o, 1);
  F.activate(o, 15);
  F.intercept(o, 16);
  F.recharge(o, 17);
  assert.equal(o.hp, 15);
  assert.equal(o.weapon, 'homing');
  assert.equal(o.nextLaunch, 7);
}

/* ------------------------------------------------------------------ */
/* arena dependency of timing: fields run on caller-supplied clock,    */
/* arena.js:nextLaunch and missile timing stay independent             */
/* ------------------------------------------------------------------ */

{
  const arena = require('./arena.js');
  const w = arena.create(false, 0);
  const id = arena.join(w, 'x', 0);
  arena.input(w, id, { fire: true });
  arena.step(w, 0.5);

  const p = w.planes.find((q) => q.id === id);
  const nextLaunch = p.nextLaunch;
  const weapon = p.weapon;

  const o = {};
  const pl = { shield: 15 };
  assert.equal(F.activate(o, w.time), true, 'fields accept arena time as now');
  assert.equal(o.until, w.time + 3);
  assert.equal(F.intercept(pl, w.time), true);
  assert.equal(pl.shield, 10);

  assert.equal(p.nextLaunch, nextLaunch, 'fields never touch nextLaunch');
  assert.equal(p.weapon, weapon, 'fields never touch weapon');
  assert.equal(p.hp, 1500, 'fields never touch hp');

  // Missile timing is untouched by any fields call.
  const m = arena.snapshot(w).missiles[0];
  assert.ok(m && Math.abs(m.remaining - 4.5) < 1e-8, 'missile countdown independent');
}

console.log('fields: activate/active/absorb/recharge/intercept OK');
