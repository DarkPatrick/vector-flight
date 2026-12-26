'use strict';

/**
 * bases.js — neutral and team surface defenses on the arena sphere.
 *
 * Exports: populate(w), tick(w, dt), impact(w, m), blast(w, m), home(w, boss)
 *
 * Operator contract (per substep, after arena.join):
 *   populate(w)   once, builds w.planets (3 spaced disks with rim bases)
 *   tick(w, dt)   updates shields, runs base salvos into w.missiles
 *   ram(w, p)    resolve hull contact with bases and terrain
 *   impact(w, m)  boolean: did the missile touch a structure? caller explodes
 *   blast(w, m)   damage pass, called on every explosion BEFORE removal
 *
 * Only arena.relative / arena.advance are used for spherical math.
 * w.missiles is shared with arena.js; bases only ever push entries.
 */

(function () {
  const arena = (typeof module !== 'undefined' && module.exports)
    ? require('./arena.js')
    : (typeof window !== 'undefined' ? window.VectorArena : null);

  const TWO_PI = Math.PI * 2;
  const HALF_PI = Math.PI / 2;

  const PLANET_COUNT = 3;
  const PLANET_R_MIN = 800;
  const PLANET_R_MAX = 800;
  const fields=typeof module==='object'?require('./fields'):window.VectorFields;
  const terrain=typeof module==='object'?require('./terrain.js'):window.VectorTerrain;
  const PLANET_GAP = 2450;          // min center-to-center separation
  const PLANET_AVOID_PLANES = 1150; // keep centers away from starting planes
  const BASE_MIN = 6;
  const BASE_MAX = 6;
  const BASE_HP = 20000;
  const BASE_RADIUS = 26;
  const BASE_RANGE = 850;
  const BASE_COOLDOWN = 6;
  const match=typeof module==='object'?require('./match'):window.VectorMatch;
  const HOMING_SPEED = 555;
  const STRAIGHT_SPEED = 900;
  const STRAIGHT_RANGE = 700;      // "predictable close" band
  const BLAST_DIRECT = 32;
  const BLAST_DIRECT_DMG = 5000;
  const BLAST_SPLASH = 105;
  const BLAST_SPLASH_DMG = 2000;
  const RETRIES = 240;

  /* ---------------------------------------------------------------- */
  /* small helpers                                                      */
  /* ---------------------------------------------------------------- */

  function rel(from, to) {
    return arena.relative(from, to);
  }

  function normAngle(a) {
    if (!isFinite(a)) return 0;
    a = a % TWO_PI;
    if (a > Math.PI) a -= TWO_PI;
    if (a < -Math.PI) a += TWO_PI;
    return a;
  }

  function clampY(y, R) {
    const lim = HALF_PI * R;
    if (y > lim) return lim;
    if (y < -lim) return -lim;
    return y;
  }

  function alive(o) {
    return !!o && !o.dead && o.hp > 0;
  }

  function randPoint(R) {
    const x = Math.random() * TWO_PI * R;
    const y = -R * Math.asin(2 * Math.random() - 1);
    return { x: x, y: clampY(y, R) };
  }

  /** point at arc distance d from (x,y) along bearing a */
  function offset(x, y, d, a) {
    const p = { x: x, y: y, a: 0 };
    arena.advance(p, d, a);
    return { x: p.x, y: p.y };
  }

  function damage(target, amount) {
    if (!alive(target)) return;
    target.hp -= amount;
    if (target.hp < 0) target.hp = 0;
  }

  const rounds=typeof module==='object'?require('./ordnance'):window.VectorOrdnance;

  /* ---------------------------------------------------------------- */
  /* populate                                                           */
  /* ---------------------------------------------------------------- */

  function populate(w) {
    if (!w) return w;
    const R = arena.R;
    if (typeof w.nextBaseId !== 'number' || !isFinite(w.nextBaseId)) w.nextBaseId = -1;
    if (!Array.isArray(w.missiles)) w.missiles = [];

    const planes = Array.isArray(w.planes) ? w.planes : [];
    const planets = [];

    for (let i = 0; i < PLANET_COUNT; i++) {
      let best = null;
      let bestScore = -1;
      for (let attempt = 0; attempt < RETRIES; attempt++) {
        const cand = randPoint(R);
        const r = PLANET_R_MIN + Math.random() * (PLANET_R_MAX - PLANET_R_MIN);

        let minGap = Infinity;
        for (const other of planets) {
          const d = rel(cand, other).d;
          if (d < minGap) minGap = d;
        }
        let minPlane = Infinity;
        for (const p of planes) {
          if (p.dead) continue;
          const d = rel(cand, p).d;
          if (d < minPlane) minPlane = d;
        }

        const ok = minGap >= PLANET_GAP &&
                   minPlane >= PLANET_AVOID_PLANES;
        if (ok) { best = { c: cand, r: r }; break; }

        const score = Math.min(minGap / PLANET_GAP, 1) + Math.min(minPlane / PLANET_AVOID_PLANES, 1);
        if (score > bestScore) { bestScore = score; best = { c: cand, r: r }; }
      }
      if (!best) continue;

      const planet = {
        id: planets.length + 1,
        x: best.c.x,
        y: best.c.y,
        r: best.r, margin:180,
        dead: false,
        bases: []
      };

      const n = BASE_MIN + Math.floor(Math.random() * (BASE_MAX - BASE_MIN + 1));
      const phase = Math.random() * TWO_PI;
      for (let b = 0; b < n; b++) {
        const bearing = phase + (b / n) * TWO_PI;
        const pos = offset(planet.x, planet.y, planet.r, bearing);
        planet.bases.push({
          id: w.nextBaseId--,
          planet: planet.id,
          x: pos.x,
          y: pos.y,
          hp: BASE_HP,
          maxHp: BASE_HP,
          dead: false,
          nextFire: (w.time || 0) + (b / n) * BASE_COOLDOWN + (planets.length % 3) * 0.7
        });
      }
      planet.team=w.teams?planets.length%3:0;
      fields.recharge(planet,w.time);
      terrain.init(planet);
      planets.push(planet);
    }

    w.planets = planets;
    return w;
  }

  /* ---------------------------------------------------------------- */
  /* tick: field recovery + base salvos                                 */
  /* ---------------------------------------------------------------- */

  function ram(w,p){
    for(const pl of w.planets||[]){
      if(pl.dead||rel(pl,p).d>(pl.extent||pl.r)+40)continue;
      for(const b of pl.bases)if(alive(b)&&rel(b,p).d<=BASE_RADIUS+10){
        damage(b,1500);fields.recharge(pl,w.time);return true;
      }
      for(let i=0;i<9;i++){
        const point=i?offset(p.x,p.y,10,i*Math.PI/4):p;
        if(!terrain.solid(pl,point))continue;
        terrain.carve(pl,point,24*Math.sqrt(1.5));return true;
      }
    }
    return false;
  }

  /** nearest living plane inside range and above the base's local horizon */
  function pickTarget(w, base, pl) {
    let best = null;
    let bestD = Infinity;
    for (const p of w.planes) {
      if (!p || p.dead || p.hp <= 0) continue;
      if(w.time<p.safeUntil || (pl.team ? pl.team===p.team : p.boss))continue;
      const r = rel(base, p);
      if (r.d > BASE_RANGE || r.d >= bestD) continue;
      if (Math.cos(r.a-rel(base,pl).a)>0) continue; // far hemisphere: shot would cross the planet
      bestD = r.d;
      best = p;
    }
    return best;
  }

  /** projected intercept point for a straight salvo */
  function leadPoint(base, target, speed) {
    const p = { x: target.x, y: target.y, a: target.a, vx: target.vx || 0, vy: target.vy || 0 };
    let t = 0;
    for (let i = 0; i < 3; i++) {
      const d=rel(base,p).d;
      t=Math.min(1.8,speed===STRAIGHT_SPEED?rounds.flightTime(d,.53*speed,speed):d/speed);
      p.x = target.x; p.y = target.y; p.a = target.a;
      p.vx = target.vx || 0; p.vy = target.vy || 0;
      const sp = Math.hypot(p.vx, p.vy);
      if (sp > 1) arena.advance(p, target.kind?rounds.forecast(target,t):sp*t, Math.atan2(p.vy, p.vx));
    }
    return p;
  }

  /** close + aligned enough that a fixed-heading shot can connect */
  function predictable(base, target, directA, leadA, d) {
    if (d > STRAIGHT_RANGE) return false;
    const tol = Math.max(0.06, Math.atan2(BASE_RADIUS + 12, d));
    return Math.abs(normAngle(leadA - directA)) < tol;
  }

  function fireSalvo(w, base, target, pl) {
    if(pl.id==null)pl.id=w.planets.indexOf(pl)+1;
    const muzzle=offset(base.x,base.y,10,rel(base,pl).a+Math.PI);
    if (!Array.isArray(w.missiles)) w.missiles = [];
    const direct = rel(muzzle, target);
    const lead = leadPoint(base, target, STRAIGHT_SPEED);
    const leadRel = rel(muzzle, lead);
    const straight = !!target.kind || predictable(base, target, direct.a, leadRel.a, direct.d);
    const kind = straight ? 'straight' : 'homing';
    const speed = straight ? STRAIGHT_SPEED : HOMING_SPEED;
    // Aim the two guns at opposite edges of the target silhouette.
    const tubes=match.tubes(base,pl,arena);
    for(const [i,tube] of tubes.entries()){
      const center=straight?lead:target;
      const side=rel(center,base).a+(i?-1:1)*Math.PI/2;
      const aim=offset(center.x,center.y,6,side);
      w.missiles.push({
        id: w.nextMissileId++,
        owner: base.id, launchPlanet:pl.id, exited:false,
        lane:i?6:-6,
        x: tube.x,
        y: tube.y,
        a: rel(tube,aim).a,
        age: 0,
        turn: 0,
        aim: straight ? aim : null,
        kind: kind,hp:20,
        peak:speed,initial:speed*.53,speed:speed*.53
      });
    }
    base.nextFire = (w.time || 0) + BASE_COOLDOWN;
  }

  const defense=typeof module==='object'?require('./defense'):window.VectorDefense;
  function fireBases(w,dt) {
    const now = w.time || 0;
    for (const pl of w.planets) {
      if (pl.dead || !Array.isArray(pl.bases)) continue;
      for (const base of pl.bases) {
        if (!alive(base)) continue;
        if (typeof base.nextFire !== 'number') base.nextFire = now;
        if(now+1e-9<(base.nextGun||0)&&now+1e-9<base.nextFire)continue;
        const threat=defense.pick(w,base,pl,arena);
        const target=threat?{...threat,vx:threat.speed*Math.cos(threat.a),vy:threat.speed*Math.sin(threat.a)}:pickTarget(w,base,pl);
        if(!target)continue;
        if(now+1e-9>=(base.nextGun||0)){
          const tube=offset(base.x,base.y,29,rel(base,pl).a+Math.PI);
          const aim=leadPoint(tube,target,1400);
          (w.tracers??=[]).push({...tube,gun:true,owner:base.id,launchPlanet:pl.id,
            a:rel(tube,aim).a,age:0,speed:1400});
          base.nextGun=(base.nextGun>now-dt?base.nextGun:now)+arena.GUN_INTERVAL;
        }
        if(now+1e-9>=base.nextFire)fireSalvo(w,base,target,pl);
      }
    }
  }

  function tick(w, dt) {
    if (!w || !Array.isArray(w.planets) || !Array.isArray(w.planes)) return w;
    const d = Number(dt);
    if (!isFinite(d) || d <= 0) return w;
    for(const pl of w.planets){
      if(pl.dead)continue;
      terrain.settle(pl,d);
      fields.recharge(pl,w.time);
      if(pl.shield>0)continue;
      for(const b of pl.bases){
        if(!alive(b)||w.time<b.ready)continue;
        if(w.missiles?.some(m=>{
          const r=rel(m,b);
          return m.owner!==b.id && r.d<240 && Math.cos(m.a-r.a)>.8;
        }))fields.activate(b,w.time);
      }
    }
    fireBases(w,d);
    return w;
  }

  /* ---------------------------------------------------------------- */
  /* impact / blast                                                     */
  /* ---------------------------------------------------------------- */

  function impact(w, m, flight=m) {
    if (!w || !m || !Array.isArray(w.planets)) return false;
    for (const pl of w.planets) {
      if (pl.dead) continue;
      if(flight.kind==='planetary'){
        if(flight.fuse==null && rel(pl,m).d<=(pl.extent||pl.r)+4 && terrain.solid(pl,m)){
          flight.fuse=m.age+0.5;
        }
        if(flight.fuse==null && pl.bases.some(b=>alive(b)&&rel(b,m).d<=BASE_RADIUS))return true;
        continue;
      }
      if(rounds.blocked(flight,pl,rel(pl,m).d))return true;
      if (rel(pl,m).d>(pl.extent||pl.r)+30) continue;
      if (Array.isArray(pl.bases)) {
        for (const b of pl.bases) {
          if (!alive(b)) continue;
          if(b.id===m.owner && m.age<.12)continue;
          if (rel(m, b).d <= BASE_RADIUS) return true;
        }
      }
      if (terrain.solid(pl,m)) return true;
    }
    return false;
  }

  /**
   * Explosion damage, applied once per structure before the missile is
   * removed. Only the launch field permits outbound fire.
   */
  function buried(w,m){
    return w.planets.some(pl=>!pl.dead && terrain.solid(pl,m));
  }

  function hitGun(w,shot){
    for(const pl of w.planets){
      if(pl.dead)continue;
      if(rounds.blocked(shot,pl,rel(pl,shot).d))return;
      for(const b of pl.bases){
        if(!alive(b)||b.id===shot.owner||rel(b,shot).d>BASE_RADIUS)continue;
        if(!fields.absorb(b,w.time))damage(b,2);
        fields.recharge(pl,w.time);
        return;
      }
    }
  }

  function blast(w, m) {
    if (!w || !m || !Array.isArray(w.planets)) return w;
    const drill=m.kind==='planetary';
    for (const pl of w.planets) {
      if (pl.dead) continue;
      if(!drill && pl.shield>0 && !(m.launchPlanet!=null && m.launchPlanet===pl.id && !m.exited)){
        if(rel(pl,m).d<=pl.r+(pl.margin||52)+1e-6)fields.intercept(pl,w.time);
        continue;
      }

      if (Array.isArray(pl.bases)) {
        for (const b of pl.bases) {
          if (!alive(b)) continue;
          const d = rel(m, b).d;
          if(drill){
            if(d<=BASE_RADIUS)damage(b,2*BLAST_DIRECT_DMG);
            else if(m.underground&&d<=arena.DRILL_RADIUS)damage(b,2*BLAST_SPLASH_DMG);
            continue;
          }
          if(d<=BLAST_SPLASH && fields.absorb(b,w.time))continue;
          if (d <= BLAST_DIRECT) damage(b, BLAST_DIRECT_DMG);
          else if (d <= BLAST_SPLASH) damage(b, BLAST_SPLASH_DMG);
        }
      }

      if(drill){if(m.underground&&terrain.solid(pl,m))terrain.carve(pl,m,arena.DRILL_RADIUS)}
      else if(rel(m,pl).d<(pl.extent||pl.r)+26)terrain.carve(pl,m);
      if(!pl.bases.some(alive))fields.recharge(pl,w.time);
    }
    return w;
  }

  /* ---------------------------------------------------------------- */
  /* home: which planet the Titan calls home                            */
  /* ---------------------------------------------------------------- */

  /**
   * Eligible home candidate: a living, neutral planet that still holds at
   * least one living base. Dead planets (dead flag, or hp when present),
   * planets owned by a nonzero team, and planets with missing/empty bases
   * are skipped. Nothing is read or written beyond these fields.
   */
  function planetOk(pl) {
    if (!pl || pl.dead) return false;
    if (typeof pl.hp === 'number' && !(pl.hp > 0)) return false;
    if (pl.team) return false;
    if (!Array.isArray(pl.bases)) return false;
    return pl.bases.some(b => alive(b));
  }

  /**
   * home(w, boss) -> the eligible planet object (caller's own reference),
   * or null when no planet qualifies.
   *
   * Sticky: while boss.homeId names an eligible planet it wins outright, even
   * when another eligible planet is nearer. Once that planet is gone (dead,
   * team-owned, or every base destroyed) the sticky pick is dropped and the
   * nearest eligible planet by rel(boss, pl).d is returned; ties keep the
   * earlier planet.
   *
   * Pure: w.planets is never reordered, boss and planets are never written,
   * and nothing is spawned or moved — that is the operator's job.
   */
  function home(w, boss) {
    if (!w || !Array.isArray(w.planets)) return null;
    const planets = w.planets;

    if (boss && boss.homeId != null) {
      const sticky = planets.find(pl => pl && pl.id === boss.homeId);
      if (planetOk(sticky)) return sticky;
    }

    let best = null;
    let bestD = Infinity;
    for (const pl of planets) {
      if (!planetOk(pl)) continue;
      const d = rel(boss, pl).d;
      if (d < bestD) { bestD = d; best = pl; }
    }
    return best;
  }

  const api = { buried,hitGun,ram, populate: populate, tick: tick, impact: impact, blast: blast, home: home };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.VectorBases = api;
})();



