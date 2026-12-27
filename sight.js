'use strict';

/**
 * sight.js — passive target acquisition and spherical lead computer.
 *
 * Exports: solve
 *
 * solve(snapshot, selfId) is pure. It reads snapshot.teams / planes /
 * missiles, never mutates them, never touches a live arena world and never
 * issues input. It returns null when there is no lock, otherwise
 *   { id, aim: {x, y}, time, distance, fire }
 *
 * All geometry goes through arena.relative / arena.advance, so distances and
 * headings are great-circle quantities. Clone points are advanced, never the
 * snapshot objects.
 */

(function () {
  var arena = null;
  if (typeof module !== 'undefined' && module.exports) {
    arena = require('./arena.js');
  } else if (typeof window !== 'undefined') {
    arena = window.VectorArena || null;
  }

  const rounds=typeof module==='object'?require('./ordnance'):window.VectorOrdnance;
  const terrain=typeof module==='object'?require('./terrain.js'):window.VectorTerrain;
  var STRAIGHT_SPEED = 900;            // arc units/s, straight missile
  var HOMING_RANGE = 850;              // lock range, inclusive
  var STRAIGHT_RANGE = 2000;           // straight candidate range
  var CONE_HALF = 35 * Math.PI / 180;  // forward cone half-angle
  var MISS_RADIUS = 9;                // shot must pass this close to target
  var ALLY_RADIUS = 22;                // living teammate blocks the lane
  var MAX_TIME = 5;                    // intercept solve window, seconds
  var TWO_PI = Math.PI * 2;
  var EPS = 1e-9;
  var PATH_STEP = 8;                   // arc units per path sample

  /* ---------------------------------------------------------------- */
  /* small helpers                                                     */
  /* ---------------------------------------------------------------- */

  function num(v, d) {
    var n = Number(v);
    return isFinite(n) ? n : d;
  }

  function normAngle(a) {
    if (!isFinite(a)) return 0;
    a = a % TWO_PI;
    if (a > Math.PI) a -= TWO_PI;
    if (a < -Math.PI) a += TWO_PI;
    return a;
  }

  /**
   * Inclusive range test with a small relative tolerance: a target sitting
   * exactly on 850 / 2000 / 20 / 22 arc units must not be dropped by float
   * error in the great-circle distance.
   */
  function within(d, range) {
    return d <= range * (1 + 1e-9) + 1e-9;
  }

  /** hp <= 0 is dead; a missing hp is treated as alive. */
  function isDead(p) {
    if (!p) return true;
    if (p.dead === true || p.grace>0) return true;
    var hp = p.hp;
    if (typeof hp === 'number' && isFinite(hp)) return hp <= 0;
    return false;
  }

  /** FFA (no teams) makes everyone hostile; otherwise equal team is an ally. */
  function isAlly(snapshot, self, p) {
    if (!snapshot.teams) return false;
    return num(p.team, 0) === num(self.team, 0);
  }

  function px(p) { return num(p.x, 0); }
  function py(p) { return num(p.y, 0); }

  function arcDist(ax, ay, bx, by) {
    return arena.relative({ x: ax, y: ay }, { x: bx, y: by }).d;
  }

  /**
   * Constant-velocity clone position at time t: the base point advanced along
   * a great circle by speed*t on the velocity bearing (east/south axes).
   * out is reused; the snapshot plane is never touched.
   */
  function moveAt(p, t, out) {
    out.x = px(p);
    out.y = py(p);
    var vx = num(p.vx, 0), vy = num(p.vy, 0);
    var sp = Math.sqrt(vx * vx + vy * vy);
    if (sp > 0 && t > 0) arena.advance(out, sp * t, Math.atan2(vy, vx));
    return out;
  }

  /* ---------------------------------------------------------------- */
  /* selection                                                         */
  /* ---------------------------------------------------------------- */

  /** nearest living enemy (not self, not ally) within range of (ox,oy) */
  function visible(s,self,p){
    if(s.viewport && s.playerId===self.id){
      const r=arena.relative(self,p),a=r.a-(self.frame||0);
      if(Math.abs(r.d*Math.cos(a))>s.viewport.w/2-24 || Math.abs(r.d*Math.sin(a))>s.viewport.h/2-24)return false;
    }
    return true;
  }
  function nearestEnemy(snapshot, self, ox, oy, range) {
    var planes = snapshot.planes;
    var best = null, bestD = Infinity;
    for (var i = 0; i < planes.length; i++) {
      var p = planes[i];
      if (!p || p.id === self.id) continue;
      if (isDead(p)) continue;
      if (isAlly(snapshot, self, p)) continue;
      var d = arcDist(ox, oy, px(p), py(p));
      if (within(d, range) && d < bestD) { bestD = d; best = p; }
    }
    return best ? { plane: best, d: bestD } : null;
  }

  /**
   * Straight candidate: living enemy inside the forward cone and range,
   * ranked by smallest absolute bearing error against self.a, then distance.
   */
  function bestStraight(snapshot, self, sx, sy, sa) {
    var planes = snapshot.planes;
    var best = null, bestD = Infinity, bestErr = Infinity;
    for (var i = 0; i < planes.length; i++) {
      var p = planes[i];
      if (!p || p.id === self.id) continue;
      if (isDead(p)) continue;
      if (isAlly(snapshot, self, p)) continue;
      if(!visible(snapshot,self,p))continue;
      var rel = arena.relative({ x: sx, y: sy }, { x: px(p), y: py(p) });
      var d = rel.d;
      if (!within(d, STRAIGHT_RANGE)) continue;
      var err = Math.abs(normAngle(rel.a - sa));
      if (err > CONE_HALF) continue;
      if (err < bestErr - EPS || (Math.abs(err - bestErr) <= EPS && d < bestD)) {
        bestErr = err; bestD = d; best = p;
      }
    }
    return best ? { plane: best, d: bestD } : null;
  }

  /* ---------------------------------------------------------------- */
  /* spherical intercept                                               */
  /* ---------------------------------------------------------------- */

  /**
   * Solve f(t) = arcDist(self, clone(t)) - motorDistance(t) on [0,5] by bisection,
   * only across a verified sign change. Returns null when unreachable.
   */
  function solveIntercept(sx, sy, target, initial) {
    var scratch = { x: 0, y: 0 };

    function f(t) {
      moveAt(target, t, scratch);
      return arcDist(sx, sy, scratch.x, scratch.y) - rounds.distance(initial,STRAIGHT_SPEED,t);
    }

    var f0 = f(0);
    if (f0 <= 0) { // coincident: intercept now
      moveAt(target, 0, scratch);
      return { t: 0, point: { x: scratch.x, y: scratch.y }, distance: 0 };
    }
    var f5 = f(MAX_TIME);
    if (f5 > 0) return null; // no sign change in [0,5]

    var lo = 0, hi = MAX_TIME;
    for (var i = 0; i < 64; i++) {
      var mid = (lo + hi) * 0.5;
      var fm = f(mid);
      if (fm === 0) { lo = mid; hi = mid; break; }
      if (fm > 0) lo = mid; else hi = mid;
    }
    var t = (lo + hi) * 0.5;
    moveAt(target, t, scratch);
    var d = arcDist(sx, sy, scratch.x, scratch.y);
    return { t: t, point: { x: scratch.x, y: scratch.y }, distance: d };
  }

  /* ---------------------------------------------------------------- */
  /* shot feasibility                                                  */
  /* ---------------------------------------------------------------- */

  /**
   * Walk the real straight shot (including launch drift and acceleration) up to
   * the intercept time. True only when the path passes within MISS_RADIUS of
   * the moving target AND no living teammate comes within ALLY_RADIUS of the
   * path anywhere before intercept. Each moving body gets its own scratch
   * point so the target position survives the ally loop.
   */
  function shotClear(snapshot, self, target, t, solution) {
    var sx = num(self.x, 0), sy = num(self.y, 0), sa = num(self.a, 0);

    var allies = [];
    if (snapshot.teams) {
      var planes = snapshot.planes;
      for (var i = 0; i < planes.length; i++) {
        var a = planes[i];
        if (!a || a.id === self.id) continue;
        if (isDead(a)) continue;
        if (!isAlly(snapshot, self, a)) continue;
        allies.push(a);
      }
    }

    const friendly=solution&&allies.map(p=>arena.predict(snapshot,p));
    var steps = Math.ceil((STRAIGHT_SPEED * t) / PATH_STEP);
    if (steps < 1) steps = 1;
    if (steps > 600) steps = 600;
    var dt = t / steps;

    const launch=rounds.launch(self,STRAIGHT_SPEED);
    var m = { x:sx,y:sy,a:launch.a,initial:launch.speed,aim:solution?.aim||moveAt(target,t,{}) };
    var q = { x: 0, y: 0 };
    var ally = { x: 0, y: 0 };
    var hit = false;

    for (var s = 0; s <= steps; s++) {
      var tt = s * dt;
      if(s>0)arena.flyStraight(m,dt,snapshot.planets);
      for(const b of snapshot.planets||[]){
        if(!b.dead && b.shield>0 && arena.relative(m,b).d<=b.r+(b.margin||52))return false;
        if(!b.dead && arena.relative(m,b).d<(b.extent||b.r)+30 && (terrain.solid(b,m) || b.bases?.some(u=>u.hp>0&&arena.relative(m,u).d<=26)))return false;
      }

      if(solution)q=solution.path(tt);else moveAt(target, tt, q);
      if (within(arcDist(m.x, m.y, q.x, q.y), MISS_RADIUS)) hit = true;

      for (var k = 0; k < allies.length; k++) {
        if(friendly)ally=friendly[k](tt);else moveAt(allies[k], tt, ally);
        if (within(arcDist(m.x, m.y, ally.x, ally.y), ALLY_RADIUS)) return false;
      }
    }
    return hit;
  }

  function canFire(snapshot, self, selfId, target, t, solution) {
    if (num(self.cooldown, 0) > 0) return false; // missing cooldown is 0
    var missiles = Array.isArray(snapshot.missiles) ? snapshot.missiles : [];
    for (var i = 0; i < missiles.length; i++) {
      if (missiles[i] && missiles[i].owner === selfId) return false;
    }
    return shotClear(snapshot, self, target, t, solution);
  }

  /* ---------------------------------------------------------------- */
  /* public                                                            */
  /* ---------------------------------------------------------------- */

  function solve(snapshot, selfId, launchOnly) {
    if (!arena || typeof arena.relative !== 'function' ||
        typeof arena.advance !== 'function') return null;
    if (!snapshot || !Array.isArray(snapshot.planes)) return null;

    var self = null;
    for (var i = 0; i < snapshot.planes.length; i++) {
      var p = snapshot.planes[i];
      if (p && p.id === selfId) { self = p; break; }
    }
    if (!self || self.weapon==='planetary' || isDead(self)) return null; // no lock while dead

    var sx = num(self.x, 0), sy = num(self.y, 0), sa = num(self.a, 0);
    var straight = self.weapon === 'straight';

    if (!straight) {
      // Homing: lock from the own live homing missile when one is selected.
      var ox = sx, oy = sy;
      var missiles = Array.isArray(snapshot.missiles) ? snapshot.missiles : [];
      for (var j = 0; j < missiles.length; j++) {
        var m = missiles[j];
        if (m && m.owner === selfId && m.kind === 'homing') {
          ox = num(m.x, 0); oy = num(m.y, 0);
          break;
        }
      }
      var lock = nearestEnemy(snapshot, self, ox, oy, HOMING_RANGE);
      if (!lock || !visible(snapshot,self,lock.plane)) return null;
      return {
        id: lock.plane.id,
        aim: { x: px(lock.plane), y: py(lock.plane) },
        time: 0,
        distance: lock.d,
        fire: false
      };
    }

    var cand = bestStraight(snapshot, self, sx, sy, sa);
    if (!cand) return null;
    var target = cand.plane;

    if(snapshot.planets?.length){
      const sol=arena.ballistic(snapshot,self,target);
      const marker={x:sx,y:sy};
      arena.advance(marker,sol.d,sol.nose);
      return {id:target.id,aim:sol.aim,marker,time:sol.t,distance:sol.d,
        fire:!launchOnly&&canFire(snapshot,self,selfId,target,sol.t,sol)};
    }
    var hit = solveIntercept(sx, sy, target, rounds.launch(self,STRAIGHT_SPEED).speed);
    if (!hit) {
      return {
        id: target.id,
        aim: { x: px(target), y: py(target) },
        time: 0,
        distance: cand.d,
        fire: false
      };
    }

    return {
      id: target.id,
      aim: hit.point,
      time: hit.t,
      distance: hit.distance,
      fire: !launchOnly && canFire(snapshot, self, selfId, target, hit.t)
    };
  }

  var api = { solve: solve };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.VectorSight = api;
})();

