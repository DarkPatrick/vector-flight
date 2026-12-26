'use strict';

/*
 * weapons.test.js — acceptance tests for the weapons upgrade of arena.js.
 *
 * Contract under test:
 *   input() additionally reads boolean brake and switchWeapon.
 *   snapshot planes gain weapon ('homing' default | 'straight'),
 *   snapshot missiles gain kind ('homing' default | 'straight').
 *   brake overrides thrust and uses 0.4/s drag.
 *   switchWeapon toggles the weapon on a false->true rising edge only.
 *   One active missile per pilot across both kinds.
 *   Straight missiles: great circle via advance, 900/s, no steering, 5s,
 *   same damage as homing.
 *   Repress fire (false->true) while own homing is in flight detonates it at
 *   the current position, splash only; the press is consumed until release.
 *   Switching away from homing detonates it; switching/firing never
 *   detonates a straight missile. Auto-repeat survives natural expiry/hit
 *   while fire is held. Repeated input(true) adds no presses.
 *   Owner immune. Allies take direct 5 / splash 3 like enemies, no score on
 *   ally kills. Locking only considers enemies.
 *   Bots: straight vs aligned nearby enemies (lead projected), homing
 *   otherwise, avoid allies in the firing lane, evade allied missiles,
 *   never switch while a missile is active.
 */

const assert = require('node:assert/strict');
const A = require('./arena');

/* ---- designated sentinel: must be the first check after module load ---- */
{
  const gw = A.create(false, 0);
  const gid = A.join(gw, 'guard', 0);
  const gp = A.snapshot(gw).planes.find((p) => p.id === gid);
  if (!gp || !('weapon' in gp) || (gp.weapon !== 'homing' && gp.weapon !== 'straight')) {
    console.error('WEAPONS_MISSING');
    process.exit(1);
  }
}

const R = A.R;
const TAU = Math.PI * 2;

function norm(a) {
  a = a % TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
}

function snap(w) { return A.snapshot(w); }
function planeSnap(w, id) { return snap(w).planes.find((p) => p.id === id); }
function missileOf(w, id) { return snap(w).missiles.find((m) => m.owner === id); }
function dist(x1, y1, x2, y2) { return A.relative({ x: x1, y: y1 }, { x: x2, y: y2 }).d; }

function place(w, id, x, y, a) {
  const p = w.planes.find((q) => q.id === id);
  assert.ok(p, 'plane exists');
  p.x = x; p.y = y; p.a = a;
  p.vx = 0; p.vy = 0; p.speed = 0;
  p.hp = 1500; p.dead = false; p.respawnAt = 0;
  return p;
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

/* ------------------------------------------------------------------ */
/* surface shape                                                        */
/* ------------------------------------------------------------------ */

test('snapshot exposes plane.weapon and missile.kind', () => {
  const w = A.create(false, 0);
  const id = A.join(w, 'p', 0);
  assert.equal(planeSnap(w, id).weapon, 'homing', 'default weapon is homing');

  A.input(w, id, { fire: true });
  A.step(w, 1 / 60);
  const m = missileOf(w, id);
  assert.ok(m, 'missile launched');
  assert.equal(m.kind, 'homing', 'default missile kind is homing');

  A.input(w, id, { fire: false });
  A.step(w, 1 / 60);
  A.input(w, id, { switchWeapon: true });
  A.step(w, 1 / 60);
  assert.equal(planeSnap(w, id).weapon, 'straight', 'switch toggles to straight');

  A.input(w, id, { switchWeapon: false });
  A.step(w, 1 / 60);
  A.input(w, id, { switchWeapon: true });
  A.step(w, 1 / 60);
  assert.equal(planeSnap(w, id).weapon, 'planetary');
  A.input(w,id,{}); A.step(w,1/60);
  A.input(w,id,{switchWeapon:true}); A.step(w,1/60);
  assert.equal(planeSnap(w,id).weapon,'homing','cycle wraps');

  A.input(w, id, { switchWeapon: false });
  A.step(w, 1 / 60);
  A.input(w, id, { fire: true });
  A.step(w, 1 / 60);
  assert.equal(missileOf(w,id),undefined,'switch cannot bypass cooldown');
  A.step(w,2);
  assert.equal(missileOf(w, id).kind, 'homing', 'homing weapon fires homing missile');
});

/* ------------------------------------------------------------------ */
/* rising-edge fire counting                                           */
/* ------------------------------------------------------------------ */

test('fire counts one press per rising edge, never per substep', () => {
  const w = A.create(false, 0);
  const id = A.join(w, 'p', 0);
  place(w, id, 0, 0, 0);

  A.input(w, id, { fire: true });
  A.step(w, 1); // 30 substeps with fire held
  assert.equal(w.missiles.filter((m) => m.owner === id).length, 1,
    'held fire across many substeps launches exactly one missile');

  // repeated input(true) without an intervening false adds no presses
  A.input(w, id, { fire: true });
  A.step(w, 1 / 60);
  A.input(w, id, { fire: true });
  A.step(w, 1 / 60);
  assert.equal(w.missiles.filter((m) => m.owner === id).length, 1,
    'repeated input(true) adds no presses');
});

test('quick tap between frames is preserved', () => {
  const w = A.create(false, 0);
  const id = A.join(w, 'p', 0);
  place(w, id, 0, 0, 0);

  A.input(w, id, { fire: true });
  A.input(w, id, { fire: false }); // true->false between two frame inputs
  A.step(w, 1 / 60);
  assert.equal(w.missiles.filter((m) => m.owner === id).length, 1,
    'a tap that ends before the step still launches one missile');
});

/* ------------------------------------------------------------------ */
/* manual detonation                                                   */
/* ------------------------------------------------------------------ */

test('repress fire detonates own homing: splash only, owner immune', () => {
  const w = A.create(true, 0);
  const s = A.join(w, 'shooter', 1);
  const e = A.join(w, 'enemy', 2);
  place(w, s, 0, 0, 0);
  place(w, e, 0, 60, 0); // off-axis, inside splash (105), outside direct (22)

  A.input(w, s, { fire: true });
  A.step(w, 1 / 60);
  assert.equal(missileOf(w, s).kind, 'homing');
  A.input(w, s, { fire: false });
  A.step(w, 1 / 60);
  A.input(w, s, { fire: true }); // rising edge while own homing is in flight
  A.step(w, 1 / 60);

  assert.equal(missileOf(w, s), undefined, 'homing detonated at current position');
  assert.ok(snap(w).explosions.length >= 1, 'explosion recorded');
  assert.equal(planeSnap(w, e).hp, 1200, 'enemy takes splash 3, not direct 5');
  assert.equal(planeSnap(w, s).hp, 1500, 'owner is immune to own explosion');
});

test('manual explosion consumes held fire until release', () => {
  const w = A.create(false, 0);
  const id = A.join(w, 'p', 0);
  place(w, id, 0, 0, 0);

  A.input(w, id, { fire: true });
  A.step(w, 1 / 60);
  A.input(w, id, { fire: false });
  A.step(w, 1 / 60);
  A.input(w, id, { fire: true }); // manual detonation
  A.step(w, 1 / 60);
  assert.equal(missileOf(w, id), undefined);

  // fire stays held: no auto-repeat after a manual explosion
  for (let i = 0; i < 30; i++) A.step(w, 1 / 60);
  assert.equal(missileOf(w, id), undefined, 'held fire does not re-fire after manual detonation');

  A.input(w, id, { fire: false });
  A.step(w, 1 / 60);
  A.input(w, id, { fire: true });
  A.step(w, 1 / 60);
  assert.equal(missileOf(w,id),undefined,'repress cannot bypass cooldown');
  A.step(w,1.3);
  assert.equal(missileOf(w,id),undefined,'still below two seconds');
  A.step(w,.2);
  assert.ok(missileOf(w,id),'held trigger re-arms after release and cooldown');
});

/* ------------------------------------------------------------------ */
/* switchWeapon state machine                                          */
/* ------------------------------------------------------------------ */

test('switchWeapon toggles on rising edge only', () => {
  const w = A.create(false, 0);
  const id = A.join(w, 'p', 0);
  place(w, id, 0, 0, 0);

  A.input(w, id, { switchWeapon: true });
  A.step(w, 1); // held across 30 substeps
  assert.equal(planeSnap(w, id).weapon, 'straight', 'one toggle per rising edge');

  A.input(w, id, { switchWeapon: true }); // no new edge
  A.step(w, 1 / 60);
  assert.equal(planeSnap(w, id).weapon, 'straight', 'repeated input(true) adds no toggles');

  A.input(w, id, { switchWeapon: false });
  A.step(w, 1 / 60);
  A.input(w, id, { switchWeapon: true });
  A.step(w, 1 / 60);
  assert.equal(planeSnap(w, id).weapon, 'planetary', 'next rising edge selects planetary');
});

test('switching away from homing detonates the active homing', () => {
  const w = A.create(false, 0);
  const id = A.join(w, 'p', 0);
  place(w, id, 0, 0, 0);

  A.input(w, id, { fire: true });
  A.step(w, 1 / 60);
  assert.equal(missileOf(w, id).kind, 'homing');
  A.input(w, id, { fire: false });
  A.step(w, 1 / 60);

  A.input(w, id, { switchWeapon: true });
  A.step(w, 1 / 60);
  assert.equal(planeSnap(w, id).weapon, 'straight');
  assert.equal(missileOf(w, id), undefined, 'homing detonated by the switch');
  assert.ok(snap(w).explosions.length >= 1, 'explosion recorded');
});

test('switching or firing never detonates a straight missile', () => {
  const w = A.create(false, 0);
  const id = A.join(w, 'p', 0);
  place(w, id, 0, 0, 0);

  A.input(w, id, { switchWeapon: true });
  A.step(w, 1 / 60);
  assert.equal(planeSnap(w, id).weapon, 'straight');

  A.input(w, id, { switchWeapon: false });
  A.step(w, 1 / 60);
  A.input(w, id, { fire: true });
  A.step(w, 1 / 60);
  const m = missileOf(w, id);
  assert.ok(m && m.kind === 'straight', 'straight missile in flight');

  // repress fire: straight is not detonated
  A.input(w, id, { fire: false });
  A.step(w, 1 / 60);
  A.input(w, id, { fire: true });
  A.step(w, 1 / 60);
  assert.ok(missileOf(w, id), 'straight survives a fire repress');

  // switch weapon: straight is not detonated
  A.input(w, id, { fire: false });
  A.step(w, 1 / 60);
  A.input(w, id, { switchWeapon: true });
  A.step(w, 1 / 60);
  assert.equal(planeSnap(w, id).weapon, 'planetary');
  assert.ok(missileOf(w, id), 'straight survives a weapon switch');
});

/* ------------------------------------------------------------------ */
/* straight missile flight                                             */
/* ------------------------------------------------------------------ */

test('straight missile: 900/s great circle, no steering', () => {
  // speed check with an enemy far off the flight path so nothing interferes
  const w = A.create(true, 0);
  const s = A.join(w, 'shooter', 1);
  const e = A.join(w, 'enemy', 2);
  place(w, s, 0, 0, 0);
  place(w, e, 0, 3000, 0); // far away, off the eastward path

  A.input(w, s, { switchWeapon: true });
  A.step(w, 1 / 60);
  A.input(w, s, { switchWeapon: false });
  A.step(w, 1 / 60);
  A.input(w, s, { fire: true });
  A.step(w, 1 / 60);
  A.input(w, s, { fire: false });

  const m0 = missileOf(w, s);
  assert.ok(m0 && m0.kind === 'straight');
  assert.ok(Math.abs(m0.speed - 485.8125) < .01, 'first tick speed, got ' + m0.speed);

  // no steering: an enemy off-axis must not bend the path
  const w2 = A.create(true, 0);
  const s2 = A.join(w2, 's2', 1);
  const e2 = A.join(w2, 'e2', 2);
  place(w2, s2, 0, 0, 0);
  place(w2, e2, 0, 300, 0); // due north, off the eastward path
  A.input(w2, s2, { switchWeapon: true });
  A.step(w2, 1 / 60);
  A.input(w2, s2, { switchWeapon: false });
  A.step(w2, 1 / 60);
  A.input(w2, s2, { fire: true });
  A.step(w2, 1 / 60);
  A.input(w2, s2, { fire: false });
  A.step(w2, 1);
  const m2 = missileOf(w2, s2);
  assert.ok(m2, 'straight missile still in flight after 1s');
  assert.ok(Math.abs(norm(m2.a)) < 0.05, 'straight missile does not steer, a=' + m2.a);
  assert.ok(Math.abs(m2.y) < 5, 'straight missile stays on its great circle, y=' + m2.y);
});

test('straight missile lifetime ~5s with no target in path', () => {
  // no enemies at all: the missile cannot direct-hit and must reach timeout
  const w = A.create(false, 0);
  const s = A.join(w, 's', 0);
  place(w, s, 0, 0, 0);
  A.input(w, s, { switchWeapon: true });
  A.step(w, 1 / 60);
  A.input(w, s, { switchWeapon: false });
  A.step(w, 1 / 60);
  A.input(w, s, { fire: true });
  A.step(w, 1 / 60);
  A.input(w, s, { fire: false });
  assert.ok(missileOf(w, s), 'straight missile launched');

  let elapsed = 0;
  const dt = 1 / 60;
  while (elapsed < 6 && missileOf(w, s)) { A.step(w, dt); elapsed += dt; }
  assert.ok(elapsed > 4.5 && elapsed < 5.6, 'straight lifetime ~5s, got ' + elapsed);
});

test('straight missile deals direct 5', () => {
  const w = A.create(true, 0);
  const s = A.join(w, 'shooter', 1);
  const e = A.join(w, 'enemy', 2);
  place(w, s, 0, 0, 0);
  place(w, e, 300, 0, 0); // dead ahead

  A.input(w, s, { switchWeapon: true });
  A.step(w, 1 / 60);
  A.input(w, s, { switchWeapon: false });
  A.step(w, 1 / 60);
  A.input(w, s, { fire: true });
  A.step(w, 1 / 60);
  A.input(w, s, { fire: false });

  // fly until the missile reaches the enemy (~0.3s at 900/s)
  let elapsed = 0;
  const dt = 1 / 60;
  while (elapsed < 2 && missileOf(w, s)) { A.step(w, dt); elapsed += dt; }
  assert.equal(planeSnap(w, e).hp, 1000, 'straight direct hit deals 5');
});

/* ------------------------------------------------------------------ */
/* friendly fire                                                        */
/* ------------------------------------------------------------------ */

test('allies take direct 5 and splash 3 like enemies; no score on ally kill', () => {
  const w = A.create(true, 0);
  const s = A.join(w, 'shooter', 1);
  const ally = A.join(w, 'ally', 1);
  const e = A.join(w, 'enemy', 2);
  place(w, s, 0, 0, 0);
  place(w, e, 300, 0, 0);   // dead ahead: direct hit
  place(w, ally, 300, 60, 0); // near the impact point: splash

  A.input(w, s, { fire: true });
  // 555/s homing needs ~0.54s to cover 300; step until the missile is gone
  let t = 0;
  const dt = 1 / 60;
  A.step(w, dt); assert.ok(missileOf(w,s)); while (t < 2 && missileOf(w, s)) { A.step(w, dt); t += dt; }
  A.input(w, s, { fire: false });

  assert.equal(planeSnap(w, e).hp, 1000, 'enemy takes direct 5');
  assert.equal(planeSnap(w, ally).hp, 1200, 'ally takes splash 3');

  // ally kill awards no score
  const w2 = A.create(true, 0);
  const s2 = A.join(w2, 'shooter', 1);
  const ally2 = A.join(w2, 'ally', 1);
  const e2 = A.join(w2, 'enemy', 2);
  place(w2, s2, 0, 0, 0);
  place(w2, e2, 300, 0, 0);
  place(w2, ally2, 300, 60, 0);
  w2.planes.find(p=>p.id===ally2).hp = 300; // one splash finishes it
  A.input(w2, s2, { fire: true });
  let t2 = 0;
  A.step(w2,dt); assert.ok(missileOf(w2,s2)); while (t2 < 2 && missileOf(w2, s2)) { A.step(w2, dt); t2 += dt; }
  A.input(w2, s2, { fire: false });
  assert.equal(planeSnap(w2, ally2).hp, 0, 'ally dies to splash');
  assert.equal(planeSnap(w2, s2).score, 0, 'no score for an ally kill');
});

test('homing locks only enemies, never allies', () => {
  const w = A.create(true, 0);
  const s = A.join(w, 'shooter', 1);
  const ally = A.join(w, 'ally', 1);
  const e = A.join(w, 'enemy', 2);
  place(w, s, 0, 0, 0);
  place(w, ally, 100, 200, 0); // nearest plane but well off the flight path
  place(w, e, 3000, 0, 0);     // far outside lock range

  A.input(w, s, { fire: true });
  A.step(w, 1 / 60);
  A.input(w, s, { fire: false });
  A.step(w, 1);
  const m = missileOf(w, s);
  assert.ok(m, 'missile in flight');
  assert.ok(Math.abs(norm(m.a)) < 0.05, 'missile does not lock onto the ally, a=' + m.a);
  assert.equal(planeSnap(w, ally).hp, 1500, 'ally is not locked or damaged');
});

/* ------------------------------------------------------------------ */
/* brake                                                                */
/* ------------------------------------------------------------------ */

test('brake overrides thrust and uses 0.4/s drag', () => {
  function toMax() {
    const w = A.create(false, 0);
    const id = A.join(w, 'p', 0);
    place(w, id, 0, 0, 0);
    A.input(w, id, { thrust: true });
    for (let i = 0; i < 60 * 12; i++) A.step(w, 1 / 60);
    return { w, id };
  }

  const coast = toMax();
  A.input(coast.w, coast.id, { thrust: false });
  A.step(coast.w, 1);
  const vCoast = planeSnap(coast.w, coast.id).speed;

  const brake = toMax();
  A.input(brake.w, brake.id, { thrust: true, brake: true }); // brake overrides thrust
  A.step(brake.w, 1);
  const vBrake = planeSnap(brake.w, brake.id).speed;

  assert.ok(Math.abs(vCoast-390*Math.exp(-.06))<1e-5, 'coasting from max keeps some speed, got ' + vCoast);
  assert.ok(Math.abs(vBrake-390*Math.exp(-.4))<1e-5, 'brake matches former coast, got ' + vBrake);
  assert.ok(vBrake < vCoast, 'brake is stronger than coasting');
});

/* ------------------------------------------------------------------ */
/* auto-repeat                                                          */
/* ------------------------------------------------------------------ */

test('auto-repeat preserved after natural expiry while fire is held', () => {
  const w = A.create(false, 0);
  const id = A.join(w, 'p', 0);
  place(w, id, 0, 0, 0);

  A.input(w, id, { fire: true });
  const seen = new Set();
  let launches = 0;
  let maxConcurrent = 0;
  const dt = 1 / 60;
  for (let i = 0; i < 60 * 12; i++) {
    A.step(w, dt);
    const mine = snap(w).missiles.filter((m) => m.owner === id);
    maxConcurrent = Math.max(maxConcurrent, mine.length);
    for (const m of mine) {
      if (!seen.has(m.id)) { seen.add(m.id); launches++; }
    }
  }
  assert.ok(launches >= 2, 'held fire re-arms after expiry, launches=' + launches);
  assert.ok(maxConcurrent <= 1, 'only one active missile per pilot');
});

/* ------------------------------------------------------------------ */
/* bots                                                                 */
/* ------------------------------------------------------------------ */

test('bots fire missiles with a valid kind', () => {
  const w = A.create(true, 1);
  const dt = 1 / 20;
  A.join(w,'target',2);
  let botMissiles = 0;
  for (let i = 0; i < 20 * 30; i++) {
    A.step(w, dt);
    const s = snap(w);
    for (const m of s.missiles) {
      const owner = s.planes.find((p) => p.id === m.owner);
      if (owner && owner.bot) {
        botMissiles++;
        assert.ok(m.kind === 'homing' || m.kind === 'straight', 'valid kind, got ' + m.kind);
      }
    }
    if (botMissiles > 0) break;
  }
  assert.ok(botMissiles > 0, 'bots fire missiles');
});

test('bot chooses straight against an aligned nearby enemy', () => {
  const w = A.create(true, 1);
  const bot = w.planes.find((p) => p.bot);
  const enemy = A.join(w, 'enemy', 2);
  place(w, bot.id, 0, 0, 0);
  place(w, enemy, 250, 0, 0); // aligned, nearby, stationary

  let kind = null;
  const dt = 1 / 60;
  for (let i = 0; i < 60 * 3 && kind === null; i++) {
    A.step(w, dt);
    const m = missileOf(w, bot.id);
    if (m) kind = m.kind;
  }
  assert.equal(kind, 'straight', 'aligned nearby enemy draws a straight missile, got ' + kind);
});

test('bot avoids shooting into allies in the firing lane', () => {
  const w = A.create(true, 1);
  const bot = w.planes.find((p) => p.bot);
  const enemy = A.join(w, 'enemy', 2);
  const ally = A.join(w, 'ally', 1);
  place(w, bot.id, 0, 0, 0);
  place(w, enemy, 400, 0, 0);
  place(w, ally, 200, 0, 0); // directly in the firing lane

  const dt = 1 / 60;
  for (let i = 0; i < 60 * 2; i++) A.step(w, dt);
  assert.equal(missileOf(w, bot.id), undefined, 'bot holds fire while an ally blocks the lane');

  place(w, ally, 0, 600, 0); // clear the lane
  let fired = false;
  for (let i = 0; i < 60 * 3 && !fired; i++) {
    A.step(w, dt);
    if (missileOf(w, bot.id)) fired = true;
  }
  assert.ok(fired, 'bot fires once the lane is clear');
});

test('bot never switches weapon while a missile is active', () => {
  const w = A.create(true, 1);
  const bot = w.planes.find((p) => p.bot);
  const enemy = A.join(w, 'enemy', 2);
  place(w, enemy, 500, 0, 0);
  const dt = 1 / 60;
  let prevWeapon = planeSnap(w, bot.id).weapon;
  for (let i = 0; i < 60 * 20; i++) {
    const hadMissile = !!missileOf(w, bot.id);
    A.step(w, dt);
    const weapon = planeSnap(w, bot.id).weapon;
    if (hadMissile) {
      assert.equal(weapon, prevWeapon, 'weapon must not change while a missile is active');
    }
    prevWeapon = weapon;
  }
});

test('bot evades incoming allied missiles', () => {
  const w = A.create(true, 1);
  const bot = w.planes.find((p) => p.bot);
  const ally = A.join(w, 'ally', 1);
  place(w, bot.id, 0, 0, 0);
  bot.team = w.planes.find(p=>p.id===ally).team; // join balances bots onto opposing teams
  place(w, ally, 300, 0, Math.PI); // ally east of bot, firing west at it

  A.input(w, ally, { switchWeapon: true });
  A.step(w, 1 / 60);
  A.input(w, ally, { switchWeapon: false });
  A.step(w, 1 / 60);
  A.input(w, ally, { fire: true });
  A.step(w, 1 / 60);
  A.input(w, ally, { fire: false });
  assert.ok(missileOf(w, ally), 'ally missile launched');

  const a0 = planeSnap(w, bot.id).a;
  const dt = 1 / 60;
  for (let i = 0; i < 60 * 1; i++) A.step(w, dt);
  const a1 = planeSnap(w, bot.id).a;
  assert.ok(Math.abs(norm(a1 - a0)) > 0.3,
    'bot turns to evade an allied missile, delta=' + Math.abs(norm(a1 - a0)));
  assert.ok(planeSnap(w, bot.id).hp>0, 'bot survives the encounter');
});

/* ------------------------------------------------------------------ */
/* runner                                                              */
/* ------------------------------------------------------------------ */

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



