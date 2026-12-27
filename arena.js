'use strict';
const ordnance=typeof module==='object'?require('./ordnance'):window.VectorOrdnance;
const matchRules=typeof module==='object'?require('./match'):window.VectorMatch;
const physics=typeof module==='object'?require('./physics'):window.VectorPhysics;
const shields=typeof module==='object'?require('./fields'):window.VectorFields;

/**
 * arena.js — zero-gravity multiplayer simulation on a sphere (no dependencies).
 *
 * Exports: create, join, leave, input, step, snapshot, R, relative, advance
 *
 * World is a sphere of radius R = 1800 arc units.
 *   x     : longitude arc length, [0, 2*pi*R)
 *   y     : south latitude arc length, [-pi*R/2, pi*R/2]
 *   a     : heading, radians clockwise from local east toward local south
 *   frame : camera screen-right bearing, same angular convention as a
 *
 * Distances are great-circle arc lengths. Movement follows great circles and
 * parallel transports headings (a, frame) and velocity (vx, vy).
 */

const R = 1800;
const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI / 2;
const CIRC = TWO_PI * R;          // equator circumference
const POLE_Y = HALF_PI * R;       // |y| at either pole

const MAX_ENTITIES = 10;      // hard ceiling: humans + bots
const MAX_HUMANS = 10;        // 11th human is rejected
const MAX_HP = 1500;

const COAST_DRAG = 0.06;       // gentle passive drag while coasting (no input)
const LAUNCH_INTERVAL = 2;
const TURN_RATE = 4;          // rad/s
const THRUST_ACCEL = 820;     // arc units/s^2
const DRAG = 2.0;             // 1/s linear drag
const TURN_DRAG = 0.18;       // extra 1/s drag while turning
const MAX_SPEED = 390;        // arc units/s
const COAST_STOP = 10;        // below this while coasting the ship is at rest

const MISSILE_SPEED = 555;    // arc units/s (homing)
const STRAIGHT_MISSILE_SPEED = 900; // arc units/s (straight, no steering)
const MISSILE_LOCK_RANGE = 850;
const MISSILE_TURN_RATE = 1.65; // rad/s
const MISSILE_TURN_SPEED_LOSS = 0.10; // fraction of speed lost at full turn
const MISSILE_LIFETIME = 5;   // s (both kinds)

const BRAKE_DRAG = 0.4;        // total 1/s drag while braking (replaces DRAG, overrides thrust)

const DIRECT_HIT_RADIUS = 22;
const SPLASH_RADIUS = 105;
const DRILL_RADIUS = SPLASH_RADIUS * 1.5;
const GUN_INTERVAL = 1 / 5;
const DIRECT_HIT_DAMAGE = 500;
const SPLASH_DAMAGE = 300;

const RESPAWN_DELAY = 3;      // s
const EXPLOSION_LIFETIME = 0.5;

const MAX_SUBSTEP = 1 / 30;   // keeps fast missiles from tunnelling
const MAX_STEP = 10;          // s, guard against absurd dt

/* ------------------------------------------------------------------ */
/* spherical geometry                                                  */
/* ------------------------------------------------------------------ */
/*
 * Unit vector for (x, y):
 *   lambda = x / R   (longitude)
 *   theta  = y / R   (south latitude angle, positive south)
 *   u = ( cos(theta)cos(lambda), cos(theta)sin(lambda), -sin(theta) )
 * with +z the north pole. Local east  = d/dlambda, local south = d/dtheta.
 */

const _u = new Float64Array(3);
const _v = new Float64Array(3);
const _e = new Float64Array(3);
const _s = new Float64Array(3);
const _e2 = new Float64Array(3);
const _s2 = new Float64Array(3);

const _n = new Float64Array(3);
const _h = new Float64Array(3);
const _g = new Float64Array(3);
const _cA = { v: 0 };
const _sA = { v: 0 };

let _rd = 0; // scratch great-circle distance
let _ra = 0; // scratch initial bearing

function vecAt(x, y, out) {
  const lam = x / R;
  const th = y / R;
  const cl = Math.cos(lam), sl = Math.sin(lam);
  const ct = Math.cos(th), st = Math.sin(th);
  out[0] = ct * cl;
  out[1] = ct * sl;
  out[2] = -st;
  return out;
}

function frameAt(x, y, e, s) {
  const lam = x / R;
  const th = y / R;
  const cl = Math.cos(lam), sl = Math.sin(lam);
  const ct = Math.cos(th), st = Math.sin(th);
  e[0] = -sl; e[1] = cl; e[2] = 0;
  s[0] = -st * cl; s[1] = -st * sl; s[2] = -ct;
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function wrapX(x) {
  x = x % CIRC;
  if (x < 0) x += CIRC;
  if (x >= CIRC) return 0;
  return x;
}

function clampY(y) {
  if (y > POLE_Y) return POLE_Y;
  if (y < -POLE_Y) return -POLE_Y;
  return y;
}

function normAngle(a) {
  if (!isFinite(a)) return 0;
  a = a % TWO_PI;
  if (a > Math.PI) a -= TWO_PI;
  if (a < -Math.PI) a += TWO_PI;
  return a;
}

/**
 * Great-circle distance and initial bearing from (fx,fy) to (tx,ty).
 * Results land in the module scratch _rd / _ra (allocation free).
 *
 * Distance uses the numerically stable atan2(|u x v|, u . v) form:
 *   - coincident points give an exact 0 (the cross product vanishes),
 *   - antipodal points give exactly pi*R (atan2(0, -1) = pi),
 *   - no acos near +/-1, so no 1e-5..1e-4 precision loss.
 * Coincident and antipodal points yield a deterministic a = 0.
 */
function sphereRel(fx, fy, tx, ty) {
  vecAt(fx, fy, _u);
  vecAt(tx, ty, _v);
  const dot = dot3(_u, _v);
  const cx = _u[1] * _v[2] - _u[2] * _v[1];
  const cy = _u[2] * _v[0] - _u[0] * _v[2];
  const cz = _u[0] * _v[1] - _u[1] * _v[0];
  const crossLen = Math.sqrt(cx * cx + cy * cy + cz * cz);
  _rd = R * Math.atan2(crossLen, dot);

  const t0 = _v[0] - dot * _u[0];
  const t1 = _v[1] - dot * _u[1];
  const t2 = _v[2] - dot * _u[2];
  const tl = Math.sqrt(t0 * t0 + t1 * t1 + t2 * t2);
  if (!(tl > 1e-9)) { _ra = 0; return; } // coincident or antipode

  frameAt(fx, fy, _e, _s);
  _ra = Math.atan2(t0 * _s[0] + t1 * _s[1] + t2 * _s[2],
                   t0 * _e[0] + t1 * _e[1] + t2 * _e[2]);
}

function sphereDist(fx, fy, tx, ty) {
  sphereRel(fx, fy, tx, ty);
  return _rd;
}

/** public: shortest arc length and initial bearing between two points */
function relative(from, to) {
  if (!from || !to) return { d: 0, a: 0 };
  sphereRel(Number(from.x) || 0, Number(from.y) || 0,
            Number(to.x) || 0, Number(to.y) || 0);
  return { d: _rd, a: _ra };
}

/**
 * Rotate v about the unit axis _n by the stored angle; full Rodrigues form
 * (the n(n.v)(1-cos) term is required unless v is perpendicular to _n, which
 * headings/frames/velocities generally are not).
 */
function rotAbout(v, out) {
  const c = _cA.v, s = _sA.v;
  const nv = _n[0] * v[0] + _n[1] * v[1] + _n[2] * v[2];
  const cx = _n[1] * v[2] - _n[2] * v[1];
  const cy = _n[2] * v[0] - _n[0] * v[2];
  const cz = _n[0] * v[1] - _n[1] * v[0];
  const k = nv * (1 - c);
  out[0] = v[0] * c + cx * s + _n[0] * k;
  out[1] = v[1] * c + cy * s + _n[1] * k;
  out[2] = v[2] * c + cz * s + _n[2] * k;
  return out;
}

/**
 * Move p a great-circle distance d along initial bearing a, then parallel
 * transport p.a, p.frame and p.vx/p.vy (when present). Mutates in place,
 * allocates nothing, and is safe at the poles and across the seam.
 */
function advance(p, d, a) {
  if (!p) return p;
  d = Number(d);
  if (!isFinite(d) || d === 0) return p;
  a = Number(a);
  if (!isFinite(a)) a = 0;

  vecAt(p.x, p.y, _u);
  frameAt(p.x, p.y, _e, _s);

  const ca = Math.cos(a), sa = Math.sin(a);
  const w0 = ca * _e[0] + sa * _s[0];
  const w1 = ca * _e[1] + sa * _s[1];
  const w2 = ca * _e[2] + sa * _s[2];

  let nx = _u[1] * w2 - _u[2] * w1;
  let ny = _u[2] * w0 - _u[0] * w2;
  let nz = _u[0] * w1 - _u[1] * w0;
  const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (!(nl > 1e-12)) return p; // degenerate: direction parallel to radius
  nx /= nl; ny /= nl; nz /= nl;
  _n[0] = nx; _n[1] = ny; _n[2] = nz;

  const alpha = d / R;
  _cA.v = Math.cos(alpha);
  _sA.v = Math.sin(alpha);
  const cA = _cA.v, sA = _sA.v;

  // new position on the sphere
  const ux = cA * _u[0] + sA * w0;
  const uy = cA * _u[1] + sA * w1;
  const uz = cA * _u[2] + sA * w2;
  let sy = -uz;
  if (sy > 1) sy = 1; else if (sy < -1) sy = -1;
  const newY = clampY(R * Math.atan2(sy,Math.hypot(ux,uy)));
  const newX = wrapX(R * Math.atan2(uy, ux));

  frameAt(newX, newY, _e2, _s2);

  // heading
  const pa = Number(p.a);
  if (isFinite(pa)) {
    const hca = Math.cos(pa), hsa = Math.sin(pa);
    _h[0] = hca * _e[0] + hsa * _s[0];
    _h[1] = hca * _e[1] + hsa * _s[1];
    _h[2] = hca * _e[2] + hsa * _s[2];
    rotAbout(_h, _g);
    p.a = normAngle(Math.atan2(dot3(_g, _s2), dot3(_g, _e2)));
  }

  // camera frame
  const fr = Number(p.frame);
  if (isFinite(fr)) {
    const fca = Math.cos(fr), fsa = Math.sin(fr);
    _h[0] = fca * _e[0] + fsa * _s[0];
    _h[1] = fca * _e[1] + fsa * _s[1];
    _h[2] = fca * _e[2] + fsa * _s[2];
    rotAbout(_h, _g);
    p.frame = normAngle(Math.atan2(dot3(_g, _s2), dot3(_g, _e2)));
  }

  // velocity (arc units/s): east component vx, south component vy
  const vx = Number(p.vx), vy = Number(p.vy);
  if (isFinite(vx) && isFinite(vy)) {
    _h[0] = vx * _e[0] + vy * _s[0];
    _h[1] = vx * _e[1] + vy * _s[1];
    _h[2] = vx * _e[2] + vy * _s[2];
    rotAbout(_h, _g);
    p.vx = dot3(_g, _e2);
    p.vy = dot3(_g, _s2);
  }

  p.x = newX;
  p.y = newY;
  return p;
}

/* ------------------------------------------------------------------ */
/* world construction                                                  */
/* ------------------------------------------------------------------ */

function clampBots(bots) {
  let n = Math.floor(Number(bots));
  if (!isFinite(n)) n = 0;
  if (n < 0) n = 0;
  if (n > 9) n = 9;
  return n;
}

function normalizeTeam(world, team) {
  if (!world.teams) return 0; // FFA forces team 0
  const t = Math.floor(Number(team));
  return t === 2 ? 2 : 1;
}

function makePlane(world, name, team, bot) {
  const spawn = pickSpawn(world, null);
  return {
    id: world.nextPlaneId++,
    name: name == null ? '' : String(name),
    team: team,
    bot: !!bot,
    x: spawn.x,
    y: spawn.y,
    a: Math.random() * TWO_PI - Math.PI,
    frame: 0,
    speed: 0,
    vx: 0,
    vy: 0,
    hp: MAX_HP,
    score: 0, bossDamage:0, deaths:0, assists:0, teamKills:0, attackers:new Set(),
    dead: false,
    respawnAt: 0,
    missileId: null,
    nextLaunch: 0,
    weapon: 'homing',        // 'homing' (default) | 'straight' | 'planetary'
    firePressed: 0,          // queued false->true rising edges, consumed per substep
    switchPressed: 0,        // queued switchWeapon rising edges
    fireLatch: false,        // held fire consumed by a manual detonation
    forceFirePress: false,   // bot-requested synthetic rising edge
    keys: {
      left: false, right: false, thrust: false, brake: false,
      fire: false, switchWeapon: false
    }
  };
}

/**
 * Uniform-area point on the sphere. y is arc length, so the area element
 * carries cos(lat); sampling sin(lat) uniformly cancels that weighting.
 */
function randPoint() {
  const x = Math.random() * CIRC;
  const y = -R * Math.asin(2 * Math.random() - 1);
  return { x: x, y: clampY(y) };
}

/** random point, preferring one far from living enemies */
function pickSpawn(world, self) {
  let best = randPoint();
  let bestD = -1;
  for (let i = 0; i < 8; i++) {
    const cand = randPoint();
    if (world.planets?.some(b=>!b.dead && relative(b,cand).d<b.r+500)) continue;
    let nearest = Infinity;
    for (const p of world.planes) {
      if (p.dead) continue;
      if (self && p.id === self.id) continue;
      if (!isEnemyPlane(world, self || { id: -1, team: -999 }, p)) continue;
      const d = sphereDist(cand.x, cand.y, p.x, p.y);
      if (d < nearest) nearest = d;
    }
    if (nearest === Infinity) return cand;
    if (nearest > bestD) { bestD = nearest; best = cand; }
  }
  return best;
}

function botTeam(world) {
  if (!world.teams) return 0;
  let c1 = 0;
  let c2 = 0;
  for (const p of world.planes) {
    if (p.team === 1) c1++;
    else if (p.team === 2) c2++;
  }
  return c2 < c1 ? 2 : 1;
}

function spawnBot(world) {
  const p = makePlane(world, 'Bot ' + world.nextBotName++, botTeam(world), true);
  world.planes.push(p);
  return p;
}

function addBoss(world){
  const existing=world.planes.find(p=>p.boss);
  if(existing)return existing;
  const boss=makePlane(world,'ТИТАН',0,true);
  Object.assign(boss,{boss:true,hp:MAX_HP*10,extra:{missileId:null,nextLaunch:0}});
  world.planes.push(boss);
  return boss;
}

function create(teams, bots) {
  const world = {
    teams: !!teams,
    bots: clampBots(bots),
    planes: [],
    missiles: [],
    explosions: [],
    nextPlaneId: 1,
    nextMissileId: 1,
    nextBotName: 1,
    time: 0
  };
  rebalance(world);
  return world;
}

/* ------------------------------------------------------------------ */
/* membership / capacity                                               */
/* ------------------------------------------------------------------ */

function humanCount(world) {
  let n = 0;
  for (const p of world.planes) if (!p.bot) n++;
  return n;
}

function botCount(world) {
  let n = 0;
  for (const p of world.planes) if (p.bot && !p.boss) n++;
  return n;
}

/**
 * Atomic per-world slot allocation.
 * bots = min(configured, MAX_ENTITIES - humans); never exceeds configured,
 * never exceeds the 10 entity ceiling, and stays 0 when configured is 0.
 */
function rebalance(world) {
  const humans = humanCount(world);
  let target = Math.min(world.bots, MAX_ENTITIES - humans);
  if (target < 0) target = 0;

  let guard = MAX_ENTITIES + world.bots + 2;
  while (botCount(world) > target && guard-- > 0) {
    let idx = -1;
    for (let i = world.planes.length - 1; i >= 0; i--) {
      if (world.planes[i].bot && !world.planes[i].boss) { idx = i; break; }
    }
    if (idx < 0) break;
    removePlane(world, idx);
  }

  guard = MAX_ENTITIES + world.bots + 2;
  while (botCount(world) < target && guard-- > 0) {
    spawnBot(world);
  }
  if (world.teams) {
    // Preserve human choices. Move only bots from the larger side.
    for (;;) {
      const delta = world.planes.reduce((n,p) => n + (p.boss?0:p.team === 1 ? 1 : -1), 0);
      if (Math.abs(delta) <= 1) break;
      const bot = world.planes.find(p => p.bot && p.team === (delta > 0 ? 1 : 2));
      if (!bot) break;
      removeMissileByOwner(world, bot.id);
      bot.team = 3 - bot.team;
    }
  }
}

function join(world, name, team) {
  if (!world || !Array.isArray(world.planes)) return null;
  if (humanCount(world) >= MAX_HUMANS) return null; // reject 11th human

  const p = makePlane(world, name, normalizeTeam(world, team), false);
  world.planes.push(p);
  rebalance(world); // replaces a bot when the room is full
  return p.id;
}

function removePlane(world, idx) {
  const p = world.planes[idx];
  if (!p) return false;
  if (p.missileId != null) removeMissile(world, p.missileId);
  world.planes.splice(idx, 1);
  return true;
}

function leave(world, id) {
  if (!world || !Array.isArray(world.planes)) return false;
  const idx = world.planes.findIndex((p) => p.id === id);
  if (idx < 0) return false;
  removePlane(world, idx);
  rebalance(world); // replenish bots on leave
  return true;
}

/**
 * Full-state input. Rising edges are detected here (not in step) so a tap
 * that goes true->false between two frames is still counted exactly once.
 * Repeated input(true) with no intervening false adds no presses.
 */
function applyKeys(p, k) {
  const fire = !!k.fire;
  const sw = !!k.switchWeapon;
  if (!p.dead && fire && !p.keys.fire) p.firePressed++;
  if (!p.dead && sw && !p.keys.switchWeapon) p.switchPressed++;
  if(k.field && !p.keys.field && !p.dead)p.fieldPress=true;
  p.keys.field=!!k.field;
  p.keys.left = !!k.left;
  p.keys.right = !!k.right;
  p.keys.thrust = !!k.thrust;
  p.keys.gun = !!k.gun;
  p.keys.brake = !!k.brake;
  p.keys.fire = fire;
  p.keys.switchWeapon = sw;
}

function input(world, id, keys) {
  if (!world || !Array.isArray(world.planes)) return false;
  const p = world.planes.find((q) => q.id === id);
  if (!p) return false;
  applyKeys(p, keys || {});
  return true;
}

/* ------------------------------------------------------------------ */
/* hostility                                                           */
/* ------------------------------------------------------------------ */

function isEnemyPlane(world, a, b) {
  if (!a || !b || a.id === b.id) return false;
  if (!world.teams) return true; // FFA: everyone is hostile
  return a.team !== b.team;
}

function isEnemyOfOwner(world, ownerId, plane) {
  if (ownerId === plane.id) return false;
  if(ownerId<0){
    const home=world.planets?.find(b=>b.bases.some(u=>u.id===ownerId));
    if(home && !home.team && plane.boss)return false;
    return !home?.team || home.team!==plane.team;
  }
  if (!world.teams) return true;
  const owner = world.planes.find((p) => p.id === ownerId);
  if (!owner) return true; // orphaned missile still detonates
  return owner.team !== plane.team;
}

function nearestEnemyTo(world, x, y, ownerId, range) {
  let best = null;
  let bestD = Infinity;
  for (const p of world.planes) {
    if (p.dead || p.hp <= 0) continue;
    if (protectedNow(world,p))continue;
    if (!isEnemyOfOwner(world, ownerId, p)) continue;
    const d = sphereDist(x, y, p.x, p.y);
    if (d <= range && d < bestD) { bestD = d; best = p; }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* missiles                                                            */
/* ------------------------------------------------------------------ */

function removeMissile(world, missileId) {
  const idx = world.missiles.findIndex((m) => m.id === missileId);
  if (idx < 0) return false;
  world.missiles.splice(idx, 1);
  const owner = world.planes.find((p) => p.missileId === missileId);
  if (owner) owner.missileId = null;
  const second=world.planes.find(p=>p.extra?.missileId===missileId);
  if(second)second.extra.missileId=null;
  return true;
}

function removeMissileByOwner(world, planeId) {
  const m = world.missiles.find((q) => q.owner === planeId);
  if (m) removeMissile(world, m.id);
}

/** one active missile per pilot across all weapon kinds */
function findMissileById(world, missileId) {
  if (missileId == null) return null;
  return world.missiles.find((m) => m.id === missileId) || null;
}

function tryFire(world, p, launcher=p, kind=p.weapon||"homing") {
  if (p.dead || p.hp <= 0) return false;
  if (launcher.missileId != null || world.time + 1e-9 < launcher.nextLaunch) return false;
  const peak=kind==='planetary'?MISSILE_SPEED/2:kind==='straight'?STRAIGHT_MISSILE_SPEED:MISSILE_SPEED;
  const launch=ordnance.launch(p,peak);
  const m = {
    id: world.nextMissileId++,
    owner: p.id,
    kind: kind, hp:20,
    x: p.x,
    y: p.y,
    a:launch.a, speed:launch.speed, initial:launch.speed, peak,
    turn: 0,
    age: 0
  };
  if(p.boss){
    advance(m,12,p.a+(launcher===p?-1:1)*Math.PI/2);
  }
  if(kind==='straight' && world.sight){
    const solution=world.sight.solve(snapshot(world),p.id,true);
    if(solution && solution.time>0) m.aim=solution.aim;
  }
  world.missiles.push(m);
  launcher.missileId = m.id;
  launcher.nextLaunch = world.time + LAUNCH_INTERVAL;
  return true;
}

/**
 * One fire press. A press while an own HOMING missile is in flight detonates
 * it in place (splash only) and consumes held fire until release. A press
 * never detonates a straight missile and never launches a second missile.
 */
function firePress(world, p) {
  if (p.dead || p.hp <= 0) return;
  if (p.missileId != null) {
    const m = findMissileById(world, p.missileId);
    if (m && m.kind === 'homing') {
      explode(world, m, null);
      p.fireLatch = true; // held fire is spent until the key is released
    }
    return; // straight in flight: firing does nothing
  }
  tryFire(world, p);
}

/** Toggle weapon on a rising edge only; switching away from homing detonates it. */
function switchWeapon(world, p) {
  if (p.dead || p.hp <= 0) return;
  const wasHoming = p.weapon === 'homing';
  p.weapon = wasHoming ? 'straight' : p.weapon==='straight'?'planetary':'homing';
  if (wasHoming && p.missileId != null) {
    const m = findMissileById(world, p.missileId);
    if (m && m.kind === 'homing') { explode(world, m, null); p.fireLatch = true; }
  }
}

/** Per-substep weapon state machine: edges first, then held auto-repeat. */
function protectedNow(world,p){return world.time+1e-9<p.safeUntil}
function handleWeapons(world, p) {
  if(protectedNow(world,p)){
    p.firePressed=0;
    if(p.switchPressed>0 && p.missileId==null)switchWeapon(world,p);
    p.switchPressed=0;
    return;
  }
  if (p.dead || p.hp <= 0) return;

  if(p.boss){
    p.firePressed=0;
    if(botShouldDetonate(world,p))explode(world,findMissileById(world,p.missileId),null);
    if(p.keys.fire){
      tryFire(world,p);
      const target=nearestEnemyTo(world,p.x,p.y,p.id,850);
      const secondary=p.weapon==='homing'?'straight':'homing';
      if(target && Math.abs(normAngle(relative(p,target).a-p.a))<.55)
        tryFire(world,p,p.extra,secondary);
    }
    return;
  }
  if (p.switchPressed > 0) {
    p.switchPressed--;
    switchWeapon(world, p);
  }

  let press = false;
  if (p.firePressed > 0) {
    p.firePressed--;
    press = true;
  }
  const held = !!p.keys.fire;
  if (!held) p.fireLatch = false; // release re-arms auto-repeat

  if (press) {
    p.fireLatch = false;
    firePress(world, p);
  } else if (held && !p.fireLatch && p.missileId == null) {
    tryFire(world, p); // natural expiry / hit while held keeps auto-repeat
  }
}

function steerMissile(world, m, dt) {
  const target = nearestEnemyTo(world, m.x, m.y, m.owner, MISSILE_LOCK_RANGE);
  steerToward(m,target,dt);
}
function steerToward(m,target,dt){
  if (!target) { m.turn = 0; return; }
  sphereRel(m.x, m.y, target.x, target.y);
  // Opposite guns aim at opposite halves of the hull.
  const want = _ra + Math.atan2(m.lane||0,Math.max(16,_rd));
  let diff = normAngle(want - m.a);
  const maxTurn = MISSILE_TURN_RATE * dt;
  if (diff > maxTurn) diff = maxTurn;
  else if (diff < -maxTurn) diff = -maxTurn;
  m.a = normAngle(m.a + diff);
  m.turn = maxTurn > 0 ? Math.min(1, Math.abs(diff) / maxTurn) : 0;
}

// Swept separating axes for two translating triangles in the ship's tangent frame.
function triangleTime(a,b,dx,dy){
  let enter=0,exit=1;
  for(const tri of [a,b])for(let i=0;i<3;i++){
    const u=tri[i],v=tri[(i+1)%3],nx=v[1]-u[1],ny=u[0]-v[0];
    const project=p=>p[0]*nx+p[1]*ny;
    const left=a.map(project),right=b.map(project);
    const lo=Math.min(...left)-Math.max(...right),hi=Math.max(...left)-Math.min(...right);
    const drift=nx*dx+ny*dy;
    if(Math.abs(drift)<1e-10){
      if(lo>0||hi<0)return Infinity;
      continue;
    }
    enter=Math.max(enter,Math.min(lo/drift,hi/drift));
    exit=Math.min(exit,Math.max(lo/drift,hi/drift));
    if(exit<enter)return Infinity;
  }
  return enter;
}

// Match drawJet and drawMissile, excluding exhaust and both visual trails.
function hullTime(p,from,start,m,size){
  const end=relative(p,m);
  if(end.d>85)return Infinity;
  const begin=relative(from,start);
  const x=begin.d*Math.cos(begin.a-from.a),y=begin.d*Math.sin(begin.a-from.a);
  const dx=end.d*Math.cos(end.a-p.a)-x,dy=end.d*Math.sin(end.a-p.a)-y;
  const a=end.d<1e-6?m.a-p.a:m.a-relative(m,p).a+Math.PI+end.a-p.a;
  const c=Math.cos(a),s=Math.sin(a);
  const rocket=[[9,0],[-6,3.2],[-6,-3.2]].map(([u,v])=>[x+c*u-s*v,y+s*u+c*v]);
  const wing=sign=>[[size,0],[-size*.72,sign*size*.62],[-size*.34,0]];
  return Math.min(triangleTime(wing(-1),rocket,dx,dy),triangleTime(wing(1),rocket,dx,dy));
}

/** direct === null means splash only (timeout or manual detonation). */
function explode(world, m, direct) {
  const drill=m.kind==='planetary';
  m.underground=drill && !!world.defenses?.buried?.(world,m);
  const radius=drill?(m.underground?DRILL_RADIUS:0):SPLASH_RADIUS;
  if(world.defenses) world.defenses.blast(world,m);
  world.explosions.push({ x: m.x, y: m.y, radius, t: EXPLOSION_LIFETIME });
  for (const p of world.planes) {
    if (p.dead || p.hp <= 0) continue;
    if (p.id === m.owner) continue; // owner is always immune
    if (direct && p.id === direct.id) {
      applyDamage(world, p, DIRECT_HIT_DAMAGE*(drill?2:1), m.owner, drill);
    } else if (radius && sphereDist(m.x, m.y, p.x, p.y) <= radius) {
      applyDamage(world, p, SPLASH_DAMAGE*(drill?2:1), m.owner, drill);
    }
  }
  removeMissile(world, m.id);
}

// Trim toward the predicted intercept, with a thirty-degree lifetime budget.
function bend(m,dt,planets,speed){
  if(!planets?.length)return speed;
  const g=physics.gravity(m,planets,relative);
  // Thrust gradually restores cruise speed after a gravity assist.
  const v=speed+(m.drift||0)*Math.exp(-1.6*dt);
  const x=v*Math.cos(m.a)+g.x*dt,y=v*Math.sin(m.a)+g.y*dt;
  m.a=Math.atan2(y,x);
  m.drift=Math.max(-speed*.35,Math.min(speed*.35,Math.hypot(x,y)-speed));
  return speed+m.drift;
}
// Integrate motor speed over this tick, then apply gravity and steering losses.
function propel(m,dt,planets){
  const peak=m.peak??(m.kind==='homing'?MISSILE_SPEED:m.kind==='planetary'?MISSILE_SPEED/2:STRAIGHT_MISSILE_SPEED);
  const initial=m.initial??peak;
  const start=m.motorTime||0;
  m.motorTime=start+dt;
  const average=(ordnance.distance(initial,peak,start+dt)-ordnance.distance(initial,peak,start))/dt;
  const end=initial+(peak-initial)*Math.min(1,m.motorTime/.8);
  const turnLoss=MISSILE_TURN_SPEED_LOSS*(m.turn||0);
  m.loss=turnLoss+((m.loss||0)-turnLoss)*Math.exp(-4*dt);
  const speed=bend(m,dt,planets,average*(1-m.loss));
  m.speed=end*(1-m.loss)+(m.drift||0);
  advance(m,speed*dt,m.a);
}
function flyStraight(m,dt,planets){
  if(m.aim){
    const r=relative(m,m.aim);
    const delta=normAngle(r.a-m.a);
    if(Math.abs(delta)<=35*Math.PI/180 && r.d>14){
      const turn=ordnance.steer(m,delta,dt);
      m.a=normAngle(m.a+turn);
    }
  }
  propel(m,dt,planets);
}
function updateMissiles(world, dt, previous) {
  const paths=[],events=[];
  for(const m of world.missiles.concat(world.tracers||[])){
    const start={x:m.x,y:m.y};
    m.age += dt;

    if(m.gun)advance(m,m.speed*dt,m.a);
    else if(m.kind==='planetary')propel(m,dt,null);
    else if(m.kind==='straight')flyStraight(m,dt,world.planets);
    else{
      steerMissile(world,m,dt);
      propel(m,dt,world.planets);
    }

    const path=relative(start,m);
    const track={m,start,path};
    paths.push(track);
    if(world.defenses && world.planets.some(b=>!b.dead && relative(start,b).d < Math.max(b.extent||0,b.r)+182+path.d)){
      const n=Math.ceil(path.d/2);
      for(let j=1;j<=n;j++){
        const point={...start,owner:m.owner,age:m.age-dt*(1-j/n)};
        advance(point,path.d*j/n,path.a);
        if(!world.defenses.impact(world,point,m))continue;
        events.push({t:j/n,a:track,ground:true});break;
      }
    }
    for(const p of world.planes){
      if(p.dead || p.id===m.owner || protectedNow(world,p))continue;
      const t=hullTime(p,previous.get(p)||p,start,m,p.boss?20:p.id===world.playerId?15:12);
      if(t<=1)events.push({t,a:track,direct:p});
    }
    const lifetime=m.gun?1:(m.fuse??MISSILE_LIFETIME);
    if(m.age+1e-9>=lifetime)events.push({t:Math.max(0,Math.min(1,1-(m.age-lifetime)/dt)),a:track});
  }
  // Project both endpoints into the same local frame, including at the seam.
  for(let i=0;i<paths.length;i++)for(let j=i+1;j<paths.length;j++){
    const a=paths[i],b=paths[j],r=relative(a.start,b.start);
    if((a.m.gun && b.m.gun)||((a.m.gun||b.m.gun)&&a.m.owner===b.m.owner))continue;
    if(r.d>a.path.d+b.path.d+8)continue;
    const end=relative(a.start,b.m);
    const x=r.d*Math.cos(r.a),y=r.d*Math.sin(r.a);
    const dx=end.d*Math.cos(end.a)-a.path.d*Math.cos(a.path.a)-x;
    const dy=end.d*Math.sin(end.a)-a.path.d*Math.sin(a.path.a)-y;
    const t=physics.contact(x,y,dx,dy,8);
    if(t!=null)events.push({t,a,b});
  }
  const spent=new Set();
  for(let {a,b,t,direct,ground} of events.sort((u,v)=>u.t-v.t)){
    if(spent.has(a)||spent.has(b)||direct?.dead)continue;
    const bullet=a.m.gun?a:b?.m.gun?b:null;
    if(bullet){
      const shot=bullet.m;
      const point={...shot,x:bullet.start.x,y:bullet.start.y};
      advance(point,bullet.path.d*t,bullet.path.a);
      if(ground && !world.defenses.impact(world,point,shot))continue;
      spent.add(bullet);
      world.tracers.splice(world.tracers.indexOf(shot),1);
      if(direct)applyDamage(world,direct,2,shot.owner);
      if(ground)world.defenses.hitGun(world,point);
      if(!b)continue;
      const target=bullet===a?b:a;
      target.m.hp=(target.m.hp??20)-2;
      if(target.m.hp>0)continue;
      a=target;b=null;
    }
    for(const track of b?[a,b]:[a]){
      const {m,start,path}=track;
      const point={...start,owner:m.owner,age:m.age};
      advance(point,path.d*t,path.a);
      if(ground&&!world.defenses.impact(world,point,m))continue;
      m.x=point.x;m.y=point.y;
      spent.add(track);
      explode(world,m,direct);
    }
  }
}

/* ------------------------------------------------------------------ */
/* damage / death / respawn                                            */
/* ------------------------------------------------------------------ */

function applyDamage(world, p, amount, killerId, pierce=false) {
  if (p.dead || p.hp <= 0) return;
  if(protectedNow(world,p)||(!pierce && shields.absorb(p,world.time)))return;
  const source=world.planes.find(q=>q.id===killerId);
  if(source && isEnemyPlane(world,source,p))p.attackers.add(source.id);
  if(p.boss && source && source!==p)source.bossDamage+=Math.min(p.hp,amount);
  if(p.boss && killerId<0){
    const home=world.planets?.find(pl=>pl.bases.some(b=>b.id===killerId));
    if(home?.team){
      const totals=world.baseDamage??=[0,0,0];
      totals[home.team]+=Math.min(p.hp,amount);
    }
  }
  p.hp -= amount;
  if (p.hp <= 0) {
    p.hp = 0;
    killPlane(world, p, killerId);
  }
}

function killPlane(world, p, killerId) {
  p.deaths=(p.deaths||0)+1;
  p.hp = 0;
  p.speed = p.vx = p.vy = 0;
  p.fieldPress=false;p.until=0;
  p.dead = true;
  p.respawnAt = world.time + RESPAWN_DELAY;
  p.firePressed = 0;
  p.switchPressed = 0;
  p.fireLatch = false;
  p.forceFirePress = false;
  // In-flight missiles survive the pilot.
  const killer=world.planes.find(q=>q.id===killerId);
  if(killer && killer!==p){
    if(isEnemyPlane(world,killer,p))killer.score++;
    else killer.teamKills++;
  }
  if(killerId!=null)for(const q of world.planes){
    if(q!==killer && p.attackers?.has(q.id))q.assists++;
  }
  if(p.boss)world.finished={time:world.time,killer:killer?.name||(killerId<0?'База':null)};
  p.attackers?.clear();
}

function respawn(world, p) {
  let spawn = pickSpawn(world, p);
  for(let n=0;n<40 && world.planets?.some(b=>!b.dead && relative(b,spawn).d<b.r+400);n++)spawn=randPoint();
  p.dead = false;
  p.nextGun=0;
  p.hp = MAX_HP;
  p.x = spawn.x;
  p.y = spawn.y;
  p.a = Math.random() * TWO_PI - Math.PI;
  p.frame = 0;
  p.vx = 0;
  p.vy = 0;
  p.speed = 0;
  p.respawnAt = 0;
  p.safeUntil=world.time+2;
  p.passUntil=0;
  p.nextDodge=0;
  p.blockedSince = null;
  p.flankUntil = 0;
  removeMissileByOwner(world,p.id);
  matchRules.reset(p);
}

/* ------------------------------------------------------------------ */
/* ship movement                                                       */
/* ------------------------------------------------------------------ */

function movePlane(p, dt, factor, planets) {
  // Store actual velocity between ticks for guidance and intercept predictions.
  // Undo the previous field multiplier before integrating the next tick.
  p.vx/=p.motionScale||1;
  p.vy/=p.motionScale||1;
  p.motionScale=factor;
  const turning = !!p.keys.left !== !!p.keys.right;
  const braking = !!p.keys.brake;      // overrides thrust
  const driving = !!p.keys.thrust && !braking;
  const boost=p.boss?1.5:1,limit=MAX_SPEED*boost;
  const fraction = Math.min(1, Math.hypot(p.vx,p.vy)/limit);
  const turnRate = TURN_RATE * boost * (1 - 0.55 * fraction * fraction);
  // Powered turns carry most of the momentum around the curve. Coasting preserves drift.
  if (turning && driving) {
    const turn = (p.keys.right ? 1 : -1) * turnRate * dt * (0.9 - 0.3 * fraction);
    const c = Math.cos(turn), s = Math.sin(turn);
    const x = p.vx;
    p.vx = c*x - s*p.vy;
    p.vy = s*x + c*p.vy;
  }
  if (p.keys.left) p.a -= turnRate * dt;
  if (p.keys.right) p.a += turnRate * dt;
  p.a = normAngle(p.a);

  if (driving) {
    p.vx += Math.cos(p.a) * THRUST_ACCEL * boost * dt;
    p.vy += Math.sin(p.a) * THRUST_ACCEL * boost * dt;
  }

  // Brake is a total drag: it replaces the powered drag and suppresses thrust.
  // Coasting keeps only the gentle passive drag. Turning drag is added on top.
  const drag = braking ? BRAKE_DRAG : driving ? DRAG : COAST_DRAG;
  const damp = Math.exp(-(drag + (turning ? TURN_DRAG : 0)) * dt);
  p.vx *= damp;
  p.vy *= damp;

  const g=planets?.length?physics.gravity(p,planets,relative):null;
  if(g){
    p.vx+=g.x*dt;
    p.vy+=g.y*dt;
  }
  let speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
  if (speed > limit) {
    const k = limit / speed;
    p.vx *= k;
    p.vy *= k;
    speed = limit;
  }
  if ((!driving) && speed < COAST_STOP && !g?.x && !g?.y) {
    p.vx = 0;
    p.vy = 0;
    speed = 0;
  }
  p.vx*=factor;
  p.vy*=factor;
  p.speed = speed*factor;

  if (speed > 0) advance(p, speed * factor * dt, Math.atan2(p.vy,p.vx));
}

/* ------------------------------------------------------------------ */
/* bots: hunt closest, turn, thrust, fire, evade                       */
/* ------------------------------------------------------------------ */

function botSpeed(p) {
  return Math.sqrt((p.vx || 0) * (p.vx || 0) + (p.vy || 0) * (p.vy || 0));
}

/** true when the bot is already flying away from (px,py) and still close/fast */
function overshooting(bot, px, py, d, range) {
  const sp = botSpeed(bot);
  if (sp < 40 || d > range) return false;
  sphereRel(bot.x, bot.y, px, py);
  const toward = _ra;
  const vel = Math.atan2(bot.vy || 0, bot.vx || 0);
  return Math.abs(normAngle(vel - toward)) > 2.2;
}

/** allies sitting in the bot's firing lane (lateral offset inside the blast) */
function allyInFiringLane(world, bot, range,course=bot.a) {
  for (const p of world.planes) {
    if (p.id === bot.id || p.dead || p.hp <= 0) continue;
    if (isEnemyPlane(world, bot, p)) continue; // allies only
    sphereRel(bot.x, bot.y, p.x, p.y);
    const d = _rd;
    if (d < 1 || d > range) continue;
    const off = Math.abs(normAngle(_ra - course));
    if (off < 0.6 && d * Math.sin(off) <= SPLASH_RADIUS + DIRECT_HIT_RADIUS) return true;
  }
  return false;
}

/**
 * Detonate our own near-miss homing: we are already moving away from the
 * enemy, the missile is inside splash of it, and no ally is caught in the blast.
 */
function botShouldDetonate(world,bot) {
  const m = findMissileById(world,bot.missileId);
  if (!m || m.kind !== 'homing') return false;
  let missed = false;
  for (const p of world.planes) {
    if (p.dead || p.id === bot.id) continue;
    const r = relative(m,p);
    if (!isEnemyPlane(world,bot,p)) {
      if (r.d <= SPLASH_RADIUS + 20) return false;
      continue;
    }
    if (r.d > SPLASH_RADIUS) continue;
    // Positive closing speed means direct contact is still possible.
    const back = relative(p,m).a;
    const course=p.speed>10?Math.atan2(p.vy,p.vx):p.a;
    if(Math.cos(back-course)<-.8 || protectedNow(world,p))continue;
    const closing = m.speed * Math.cos(r.a-m.a) + p.vx*Math.cos(back) + p.vy*Math.sin(back);
    if (closing <= 0) missed = true;
    else if (r.d < DIRECT_HIT_RADIUS + 30) return false;
  }
  return missed;
}

// Transport the other pilot's velocity to this ship's frame and predict
// closest approach. Choose a consistent passing side in a head-on encounter.
function avoidTraffic(world,bot,k){
  let risk=null,soonest=1.5;
  for(const other of world.planes){
    if(other===bot||other.dead)continue;
    const r=relative(bot,other);
    if(r.d>1200)continue;
    const angle=r.a+Math.PI-relative(other,bot).a;
    const c=Math.cos(angle),s=Math.sin(angle);
    const vx=c*other.vx-s*other.vy-bot.vx;
    const vy=s*other.vx+c*other.vy-bot.vy;
    const x=r.d*Math.cos(r.a),y=r.d*Math.sin(r.a);
    const t=-(x*vx+y*vy)/(vx*vx+vy*vy||1);
    if(t<0||t>=soonest||t===0&&r.d>68)continue;
    if(world.time+t<Math.max(bot.safeUntil||0,other.safeUntil||0))continue;
    const miss=Math.hypot(x+t*vx,y+t*vy);
    if(miss>80)continue;
    soonest=t;
    risk=other;
  }
  if(!risk && !(bot.passUntil>world.time))return false;
  if(risk && !(world.time<bot.nextDodge && risk.id===bot.yieldTo)){
    // Try both powered turns and a braking turn against the projected course.
    // The other pilot may not yield. Prefer passing right in a symmetric tie.
    const path=[],other={...risk},dt=.06;
    for(let i=0;i<Math.ceil(Math.min(1.5,soonest+.3)/dt);i++){
      advance(other,Math.hypot(other.vx,other.vy)*dt,Math.atan2(other.vy,other.vx));
      path.push({x:other.x,y:other.y});
    }
    // Two bots on opposing courses both yield to their own right.
    const opposing=risk.bot && Math.cos(relative(bot,risk).a-bot.a)>.8 &&
      Math.cos(relative(risk,bot).a-risk.a)>.8;
    let best=-Infinity;
    for(const braking of [false,true])for(const right of [true,false]){
      const ship={...bot,keys:{right,left:!right,thrust:!braking,brake:braking}};
      let clearance=Infinity;
      for(const point of path){
        movePlane(ship,dt,shields.active(bot,world.time) ? .7 : 1,null);
        clearance=Math.min(clearance,relative(ship,point).d);
      }
      const score=clearance+(right?(opposing?25:1):0);
      if(score>best){
        best=score;bot.passRight=right;bot.passBrake=braking;
      }
    }
    bot.yieldTo=risk.id;
    bot.nextDodge=world.time+.16;
    bot.passUntil=world.time+0.28;
  }
  k.right=bot.passRight;k.left=!k.right;
  k.brake=bot.passBrake;k.thrust=!k.brake;
  return true;
}

const PATROL_HEIGHT=350;

// Start over a defended sector, keeping clear of the pilots' spawn points.
function deployBoss(world,boss){
  const home=world.defenses?.home?.(world,boss);
  if(!home)return;
  boss.homeId=home.id;
  let best=-1;
  for(const base of home.bases){
    if(base.dead||base.hp<=0)continue;
    const point={x:home.x,y:home.y};
    advance(point,home.r+PATROL_HEIGHT,relative(home,base).a);
    let room=Infinity;
    for(const p of world.planes)if(p!==boss)room=Math.min(room,relative(point,p).d);
    for(const pl of world.planets)if(pl!==home)room=Math.min(room,relative(point,pl).d-pl.r);
    if(room<=best)continue;
    best=room;boss.x=point.x;boss.y=point.y;
  }
  boss.a=normAngle(relative(boss,home).a+Math.PI/2);
  boss.speed=500;boss.vx=500*Math.cos(boss.a);boss.vy=500*Math.sin(boss.a);
}

// Forecast on copies with the same gravity, motor, steering and speed caps
// as live flight. Hold current controls until the next decision.
function predict(world,entity){
  const planets=world.planets;
  let time=0;
  if(!entity.kind){
    const ship={vx:0,vy:0,a:0,keys:{},...entity};
    const field=ship.field??((ship.until||0)-(world.time||0));
    return ordnance.trajectory(ship,MAX_SUBSTEP,(p,dt)=>{
      time+=dt;
      movePlane(p,dt,time < field ? .7 : 1,planets);
    },api);
  }
  const lock=entity.kind==='homing'&&world.planes&&nearestEnemyTo(world,entity.x,entity.y,entity.owner,MISSILE_LOCK_RANGE);
  const chase=lock&&predict(world,lock);
  return ordnance.trajectory(entity,MAX_SUBSTEP,(m,dt)=>{
    time+=dt;
    if(m.kind==='straight')flyStraight(m,dt,planets);
    else if(m.kind==='planetary')propel(m,dt,null);
    else{
      steerToward(m,chase&&chase(time),dt);
      propel(m,dt,planets);
    }
  },api);
}

// Correct the launch bearing and arrival time by the simulated miss vector.
// The guidance point remains the predicted target, not the HUD marker.
function ballistic(world,from,target){
  const path=target.fixed?()=>target:predict(world,target),peak=STRAIGHT_MISSILE_SPEED;
  let t=Math.min(5,ordnance.flightTime(relative(from,target).d,peak*.53,peak));
  let bias=0,best=null;
  for(let pass=0;pass<10;pass++){
    const aim=path(t),r=relative(from,aim);
    const nose=ordnance.aim(from,peak,r.a+bias);
    const launch=ordnance.launch({a:nose,vx:from.vx,vy:from.vy},peak);
    const m={x:from.x,y:from.y,a:launch.a,initial:launch.speed,aim};
    for(let u=0;u<t-1e-9;u+=MAX_SUBSTEP)flyStraight(m,Math.min(MAX_SUBSTEP,t-u),world.planets);
    const actual=relative(from,m),miss=relative(m,aim).d;
    if(!best||miss<best.miss)best={nose,d:r.d,t,aim,miss,path};
    if(miss<2)break;
    bias+=2.2*normAngle(r.a-actual.a);
    t=Math.max(.001,Math.min(5,t+(r.d-actual.d)/Math.max(peak*.4,m.speed)));
  }
  return best;
}

function gunLead(world,bot,target){
  const sight=typeof module==='object'?require('./gunsight'):window.VectorGunSight;
  return sight.lead(bot,target,api,world);
}

// Iterate both flight time and muzzle direction: the inherited velocity
// along the eventual shot changes as the pilot turns to compensate.
function firingSolution(world,bot,target){
  if(world.planets?.length && relative(bot,target).d<950)return ballistic(world,bot,target);
  const speed=botSpeed(target),peak=STRAIGHT_MISSILE_SPEED;
  const point={x:target.x,y:target.y};
  let bearing=relative(bot,point),nose=ordnance.aim(bot,peak,bearing.a);
  for(let i=0;speed>1 && i<4;i++){
    const launch=ordnance.launch({a:nose,vx:bot.vx,vy:bot.vy},peak);
    const t=Math.min(1.4,ordnance.flightTime(bearing.d,launch.speed,peak));
    point.x=target.x;point.y=target.y;
    advance(point,speed*t,Math.atan2(target.vy,target.vx));
    bearing=relative(bot,point);
    nose=ordnance.aim(bot,peak,bearing.a);
  }
  return {nose,d:bearing.d};
}

function patrol(world,bot,home,k){
  const r=relative(bot,home),height=r.d-home.r;
  if(bot.homeId!==home.id){
    bot.homeId=home.id;
    bot.orbitSign=Math.sin(bot.a-r.a)<0?-1:1;
  }
  // Estimate radial drift before steering back toward the patrol circle.
  const approach=bot.vx*Math.cos(r.a)+bot.vy*Math.sin(r.a);
  const correction=Math.max(-1.35,Math.min(1.35,(height-PATROL_HEIGHT-approach*.55)/320));
  let course=r.a+(bot.orbitSign||1)*(Math.PI/2-correction);
  const target=nearestEnemyTo(world,bot.x,bot.y,bot.id,820);
  if(target){
    const enemy=firingSolution(world,bot,target);
    const error=Math.abs(normAngle(enemy.nose-bot.a));
    if(height>270 && height<500 && relative(target,home).d<home.r+670){
      course+=Math.max(-.38,Math.min(.38,normAngle(enemy.nose-course)));
    }
    if(error<.65 && height>210){
      bot.weapon=error<.1?'straight':'homing';
      k.fire=true;
    }
  }
  const turn=normAngle(course-bot.a);
  k.left=turn<-.035;k.right=turn>.035;k.thrust=true;
  return k;
}

function botThink(world, bot) {
  const k = {
    left: false, right: false, thrust: false, brake: false,
    fire: false, switchWeapon: false
  };

  if (!bot.boss && botShouldDetonate(world,bot)) {
    k.fire = true;
    bot.forceFirePress = true;
  }
  // Estimate time to closest approach in the bot's tangent plane.
  let dodge = null, earliest = 0.75;
  let ownPath;
  for (const m of world.missiles) {
    if (m.owner === bot.id) continue;
    const r = relative(bot,m);
    const horizon=Math.min(.75,(m.fuse??MISSILE_LIFETIME)-(m.age||0));
    const reach=world.planets?.length ? 1350 : ordnance.forecast(m,horizon)+bot.speed*horizon+170;
    if(horizon<=0 || r.d>reach)continue;
    const curve=world.planets?.length&&predict(world,m);
    if(curve)ownPath??=predict(world,bot);
    const angle=m.a-relative(m,bot).a+r.a+Math.PI;
    const rx=r.d*Math.cos(r.a),ry=r.d*Math.sin(r.a);
    // Find closest approach inside each swept segment, including the ramp.
    let x=rx,y=ry,miss=r.d,t=0,vx=0,vy=0,side=0;
    const steps=Math.ceil(horizon/.05);
    for(let i=1;i<=steps;i++){
      const end=horizon*i/steps,travel=ordnance.forecast(m,end);
      let nx,ny;
      if(curve){
        const a=relative(bot,curve(end)),b=relative(bot,ownPath(end));
        nx=a.d*Math.cos(a.a)-b.d*Math.cos(b.a);
        ny=a.d*Math.sin(a.a)-b.d*Math.sin(b.a);
      }else{
        nx=rx+travel*Math.cos(angle)-bot.vx*end;
        ny=ry+travel*Math.sin(angle)-bot.vy*end;
      }
      const dx=nx-x,dy=ny-y;
      const u=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1)));
      const gap=Math.hypot(x+dx*u,y+dy*u);
      if(gap<miss){
        miss=gap;t=horizon*(i-1+u)/steps;
        vx=dx;vy=dy;side=dx*y-dy*x;
      }
      x=nx;y=ny;
    }
    if(t<=0||t>=earliest||miss>(m.kind==='homing'?170:85))continue;
    earliest=t;
    const normal=Math.atan2(vy,vx)+Math.PI/2;
    dodge = normal + ((Math.abs(side)<1 ? Math.cos(normal-bot.a)<0 : side>0) ? Math.PI : 0);
  }
  if(earliest<.36 && world.time>=(bot.ready||0))k.field=true;
  const pull=world.planets?.length?physics.gravity(bot,world.planets,relative):{x:0,y:0};
  // Brake before committing to a dodge into terrain or another hull.
  for(const o of world.planets||[]){
    if(o===bot||o.dead)continue;
    const r=relative(bot,o), gap=r.d-(o.extent||o.r)-38;
    const closing=bot.vx*Math.cos(r.a)+bot.vy*Math.sin(r.a);
    const inward=pull.x*Math.cos(r.a)+pull.y*Math.sin(r.a);
    if(inward>60 && gap<160+Math.max(0,closing)*1.25){
      const turn=normAngle(Math.atan2(-pull.y,-pull.x)-bot.a);
      k.left=turn<-.04;k.right=turn>.04;
      k.brake=bot.speed<90 && Math.abs(turn)>1.05;k.thrust=!k.brake;
      return k;
    }
    // Begin a tangential escape before braking distance runs out.
    if(gap>Math.max(50,closing*1.45+Math.max(0,inward)*.32)||closing<0)continue;
    const turn=normAngle(r.a+Math.PI-bot.a);
    k.left=turn<0;k.right=!k.left;k.brake=bot.speed<90 && Math.abs(turn)>.85;k.thrust=!k.brake;
    return k;
  }
  if(avoidTraffic(world,bot,k))return k;
  if (dodge !== null) {
    const diff = normAngle(dodge-bot.a);
    k.right = diff>0.04;
    k.left = diff< -0.04;
    k.thrust = true;
    return k;
  }

  const home=bot.boss && world.defenses?.home?.(world,bot);
  if(home)return patrol(world,bot,home,k);
  const target = nearestEnemyTo(world, bot.x, bot.y, bot.id, Infinity);
  for(const body of world.planets||[]){
    if(body.dead)continue;
    const r=relative(bot,body);
    if(r.d>body.r+900)continue;
    const enemyDistance=target?relative(bot,target).d:Infinity;
    const crossing=Math.abs(normAngle((target?relative(bot,target).a:bot.a)-r.a)) <
      Math.asin(Math.min(1,(body.r+80)/Math.max(1,r.d))) && enemyDistance>r.d-body.r;
    const friendly=body.team ? bot.team===body.team : bot.boss;
    const base=!friendly && body.bases.filter(b=>b.hp>0 && relative(bot,b).d<r.d)
      .sort((a,b)=>relative(bot,a).d-relative(bot,b).d)[0];
    const close=r.d<body.r+185;
    if(!close && !crossing && (!base || enemyDistance<r.d))continue;
    const bearing=base?relative(bot,base).a:r.a;
    const peak=body.shield>0?MISSILE_SPEED/2:STRAIGHT_MISSILE_SPEED;
    const nose=base && !body.shield && relative(bot,base).d<950
      ? ballistic(world,bot,{x:base.x,y:base.y,fixed:true}).nose
      : ordnance.aim(bot,peak,bearing);
    const aim=normAngle(nose-bot.a);
    if(!friendly && bot.missileId==null && Math.abs(aim)<0.08 && !allyInFiringLane(world,bot,r.d,ordnance.launch(bot,peak).a)){
      bot.weapon=body.shield>0?'planetary':'straight'; k.fire=true;
    }
    const turn=close||friendly?normAngle(r.a+(normAngle(bot.a-r.a)>=0?1:-1)*1.95-bot.a):aim;
    k.left=turn<-.035;k.right=turn>.035;
    k.brake=close && Math.abs(turn)>.8;
    k.thrust=!k.brake && (close || r.d>body.r+520);
    return k;
  }
  if (!target) {
    k.thrust = true;
    return k;
  }

  const shot=firingSolution(world,bot,target),d=shot.d;
  const reloading=!bot.boss && (bot.missileId!=null||world.time<bot.nextLaunch);
  const mark=reloading&&d<900&&gunLead(world,bot,target);
  const homing=d>=700;
  const nose=homing?ordnance.aim(bot,MISSILE_SPEED,relative(bot,target).a):shot.nose;
  const diff=normAngle((mark?relative(bot,mark).a:nose)-bot.a);

  if (diff > 0.05) k.right = true;
  else if (diff < -0.05) k.left = true;

  // weapon choice: straight on an aligned, nearby, leading shot; homing otherwise.
  // Bots never switch while a missile is in flight, so they set it directly while idle.
  if (bot.missileId == null) {
    const aligned = Math.abs(diff) < Math.max(0.055,Math.atan2(22,d));
    bot.weapon = (aligned && d < 700) ? 'straight' : 'homing';
  }

  if (Math.abs(diff) > 0.2 || d > 260) k.thrust = true;

  // Vary braking by pilot to break symmetric close-range circles.
  const tightTurn = d < 330 && Math.abs(diff) > 0.65 &&
    (world.time + bot.id * 0.47) % 2 < 0.75;
  if (tightTurn || overshooting(bot, target.x, target.y, d, 320)) {
    k.thrust = false;
    k.brake = true;
  }

  // Briefly wait for an ally to clear the lane, then flank instead of stalling.
  const blocked = d < 820 && Math.abs(diff) < 0.6 && allyInFiringLane(world,bot,d+110,ordnance.launch(bot,bot.weapon==="straight"?STRAIGHT_MISSILE_SPEED:MISSILE_SPEED).a);
  if (blocked) {
    if (bot.blockedSince == null) bot.blockedSince = world.time;
    if (world.time - bot.blockedSince > 2) {
      bot.flankUntil = world.time + 0.85;
      bot.blockedSince = null;
    }
  } else bot.blockedSince = null;
  if (world.time < bot.flankUntil) {
    const turn = normAngle(diff + (bot.id%2 ? 1 : -1)*1.5);
    k.left = turn < -0.07;
    k.right = turn > 0.07;
    k.thrust = true;
    k.brake = false;
  } else if (blocked) {
    k.thrust = false;
    k.brake = true;
  } else if ((bot.missileId == null || bot.boss && bot.extra.missileId==null) && d < 820 && Math.abs(diff) < (d < 700 ? 0.08 : 0.55)) {
    k.fire = true;
  }

  return k;
}

/* ------------------------------------------------------------------ */
/* step                                                                */
/* ------------------------------------------------------------------ */

function ageExplosions(world, dt) {
  for (let i = world.explosions.length - 1; i >= 0; i--) {
    const e = world.explosions[i];
    e.t -= dt;
    if (e.t <= 0) world.explosions.splice(i, 1);
  }
}

function substep(world, dt) {
  const previous=new Map();
  world.time += dt;
  ageExplosions(world, dt);

  for (const p of world.planes) {
    if (p.dead && !p.boss && world.time >= p.respawnAt) respawn(world, p);
  }

  for (const p of world.planes) {
    if (p.bot && !p.dead) {
      const nk = botThink(world, p);
      applyKeys(p, nk);
      if (p.forceFirePress) {
        p.forceFirePress = false;
        p.firePressed = 1; // exactly one synthetic rising edge
      }
    }
  }

  for (const p of world.planes) {
    if (p.dead) continue;
    if(p.fieldPress)shields.activate(p,world.time);
    p.fieldPress=false;
    previous.set(p,{x:p.x,y:p.y,a:p.a});
    movePlane(p, dt,shields.active(p,world.time) ? 0.7 : 1,world.planets);
  }

  const wrecks=new Set(), credit=new Map();
  for(const [i,p] of world.planes.entries()){
    if(p.dead||protectedNow(world,p))continue;
    for(let j=i+1;j<world.planes.length;j++){
      const q=world.planes[j];
      if(q.dead||protectedNow(world,q)||relative(p,q).d>(p.boss||q.boss?33:25))continue;
      if(p.boss||q.boss){
        const boss=p.boss?p:q,ship=p.boss?q:p;
        if(wrecks.has(ship)||wrecks.has(boss))continue;
        wrecks.add(ship);credit.set(ship,boss.id);
        boss.attackers.add(ship.id);
        ship.bossDamage+=Math.min(boss.hp,300);
        boss.hp-=300;
        if(boss.hp<=0){wrecks.add(boss);credit.set(boss,ship.id)}
        continue;
      }
      wrecks.add(p);wrecks.add(q);
      for(const id of physics.ram(p,q,relative)){
        const victim=id===p.id?q:p;
        if(!credit.has(victim))credit.set(victim,id);
      }
    }
    if(world.defenses?.ram?.(world,p)){
      if(!p.boss || (p.hp-=MAX_HP)<=0)wrecks.add(p);
      else{
        const body=world.planets.filter(b=>!b.dead).sort((a,b)=>relative(p,a).d-relative(p,b).d)[0];
        if(body){
          p.a=relative(p,body).a+Math.PI;
          advance(p,45,p.a);
          p.vx=Math.cos(p.a)*300;p.vy=Math.sin(p.a)*300;p.speed=300;
        }
      }
    }
  }
  for(const p of wrecks){
    killPlane(world,p,credit.get(p));
    world.explosions.push({x:p.x,y:p.y,t:EXPLOSION_LIFETIME});
  }
  if(world.finished)return;
  if(world.defenses) world.defenses.tick(world,dt);
  // Weapon edges first: a missile launched this substep must still be able to
  // move, detonate or expire inside the same substep.
  for (const p of world.planes) {
    if (p.dead) continue;
    handleWeapons(world, p);
    if(protectedNow(world,p)||world.time+1e-9<(p.nextGun||0))continue;
    const firing=p.bot ? !allyInFiringLane(world,p,900,ordnance.launch(p,1400,true).a) &&
      [...world.missiles,...world.planes].some(q=>{
        if(q.dead||(q.kind?!isEnemyOfOwner(world,q.owner,p):!isEnemyPlane(world,p,q)))return false;
        const r=relative(p,q);
        if(r.d>=900||Math.abs(normAngle(r.a-p.a))>1.3)return false;
        const mark=gunLead(world,p,q);
        if(!mark||q.kind&&mark.t>(q.fuse??MISSILE_LIFETIME)-q.age)return false;
        return Math.abs(normAngle(relative(p,mark).a-p.a))<Math.max(.018,Math.atan2(q.kind?8:12,r.d));
      }) : p.keys.gun;
    if(firing){
      (world.tracers??=[]).push({gun:true,owner:p.id,x:p.x,y:p.y,age:0,...ordnance.launch(p,1400,true)});
      p.nextGun=(p.nextGun>world.time-dt?p.nextGun:world.time)+GUN_INTERVAL;
    }
  }

  updateMissiles(world, dt,previous);
}

function step(world, dtSeconds) {
  if (!world || !Array.isArray(world.planes)) return world;
  const dt = Number(dtSeconds);
  if (!isFinite(dt) || dt <= 0) return world;

  let remaining = dt > MAX_STEP ? MAX_STEP : dt;
  while (!world.finished && remaining > 1e-9) {
    const h = remaining > MAX_SUBSTEP ? MAX_SUBSTEP : remaining;
    substep(world, h);
    remaining -= h;
  }
  return world;
}

/* ------------------------------------------------------------------ */
/* snapshot                                                            */
/* ------------------------------------------------------------------ */

function snapshot(world) {
  if (!world) {
    return { teams: false, planes: [], missiles: [], explosions: [] };
  }
  return {
    time:world.time,viewport:world.viewport,playerId:world.playerId,planets: world.planets || [],
    finished:world.finished,baseDamage:world.baseDamage?.slice(),
    teams: !!world.teams,
    planes: world.planes.map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,boss:!!p.boss,charges:p.charges,
      bot: !!p.bot,
      x: p.x,
      y: p.y,
      a: p.a,
      vx: p.vx, vy: p.vy,keys:{...p.keys},motionScale:p.motionScale,
      field:Math.max(0,(p.until||0)-world.time),
      recovery:Math.max(0,(p.ready||0)-world.time),
      cooldown: Math.max(0, p.nextLaunch - world.time),
      frame: p.frame == null ? 0 : p.frame,
      speed: p.speed == null
        ? Math.sqrt((p.vx || 0) * (p.vx || 0) + (p.vy || 0) * (p.vy || 0))
        : p.speed,
      weapon: p.weapon || 'homing',
      hp: p.hp,
      score: p.score, bossDamage:p.bossDamage, deaths:p.deaths, assists:p.assists, teamKills:p.teamKills, grace:Math.max(0,(p.safeUntil||0)-world.time)
    })),
    tracers:(world.tracers||[]).map(t=>({...t})),
    missiles: world.missiles.map((m) => ({
      id: m.id,
      aim:m.aim&&{...m.aim},drift:m.drift,loss:m.loss,trim:m.trim,lane:m.lane,
      initial:m.initial,peak:m.peak,motorTime:m.motorTime,
      remaining: Math.max(0, (m.fuse??MISSILE_LIFETIME) - m.age),
      owner: m.owner,
      kind: m.kind || 'homing', hp:m.hp??20,
      x: m.x,
      y: m.y,
      a: m.a,
      speed: m.speed == null ? MISSILE_SPEED : m.speed
    })),
    explosions: world.explosions.map((e) => ({ x: e.x, y: e.y, radius:e.radius, t: e.t }))
  };
}

const api = { predict, ballistic, deployBoss, addBoss, DRILL_RADIUS, GUN_INTERVAL, flyStraight, create, join, leave, input, step, snapshot, R, relative, advance };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else if (typeof window !== 'undefined') window.VectorArena = api;
