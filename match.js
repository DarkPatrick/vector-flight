'use strict';

/**
 * match.js — scoreboard data, respawn reset, twin launch geometry.
 *
 * Exports: groups(snapshot), reset(p), tubes(base, planet, arena)
 *
 * Standalone: no module state, no arena require. tubes() receives the arena
 * module as a parameter and only ever clones {x, y, a} before advancing, so
 * arena.relative / arena.advance scratch buffers and the caller's base and
 * planet objects are never touched.
 */

(function () {
  const TUBE_OUT = 15;   // arc units along the outward normal
  const TUBE_SIDE = 21;  // arc units along the local tangent

  function num(v) {
    const n = Number(v);
    return isFinite(n) ? n : 0;
  }

  /* ---------------------------------------------------------------- */
  /* groups                                                            */
  /* ---------------------------------------------------------------- */

  /** score desc, assists desc, deaths asc, id asc */
  function byStanding(a, b) {
    const sa = num(a.score), sb = num(b.score);
    if (sa !== sb) return sb - sa;
    const aa = num(a.assists), ab = num(b.assists);
    if (aa !== ab) return ab - aa;
    const da = num(a.deaths), db = num(b.deaths);
    if (da !== db) return da - db;
    return num(a.id) - num(b.id);
  }

  /**
   * Scoreboard rows. snapshot.planes is never reordered or filtered in place:
   * the sort runs on a copy and every entry stays the original plane
   * reference (dead and bots included). total is the sum of score only.
   * bossDamage is the sum of num(p.bossDamage) over the same included pilots
   * (a missing value reads as zero); it never feeds the sort.
   * Team mode splits into teams 1 then 2; FFA keeps every plane in one group.
   */
  function groups(snapshot) {
    const src = (snapshot && Array.isArray(snapshot.planes)) ? snapshot.planes : [];
    const teamMode = !!(snapshot && snapshot.teams);
    const teams = teamMode ? [1, 2] : [0];
    const out = [];

    for (const team of teams) {
      const rows = [];
      let total = 0;
      let bossDamage = 0;
      for (const p of src) {
        if (!p) continue;
        if (teamMode && p.team !== team) continue;
        rows.push(p);
        total += num(p.score);
        bossDamage += num(p.bossDamage);
      }
      rows.sort(byStanding);
      out.push({ team: team, total: total, bossDamage: bossDamage, rows: rows });
    }
    return out;
  }

  /* ---------------------------------------------------------------- */
  /* reset                                                             */
  /* ---------------------------------------------------------------- */

  /**
   * Respawn reset. Writes exactly the nine launch/field/missile fields and
   * leaves keys, hp, position, velocity, weapon and every stat untouched.
   */
  function reset(p) {
    if (!p || typeof p !== 'object') return p;
    p.nextLaunch = 0;
    p.ready = 0;
    p.until = 0;
    p.firePressed = 0;
    p.switchPressed = 0;
    p.fieldPress = false;
    p.fireLatch = false;
    p.forceFirePress = false;
    p.missileId = null;
    return p;
  }

  /* ---------------------------------------------------------------- */
  /* tubes                                                             */
  /* ---------------------------------------------------------------- */

  /**
   * Twin launch tubes beside a base.
   *
   * Outward heading is rel(base, planet).a + PI. Each tube sits at arc
   * distance hypot(15, 21) from the base on bearing outward + sign *
   * atan2(21, 15) — the local-plane point (outward 15, tangent sign*21) —
   * with sign -1 (left) first, then +1 (right). The heading is parallel
   * transported by arena.advance on a {x, y, a} clone, so base and planet
   * are never mutated.
   */
  function tubes(base, planet, arena) {
    if (!base || !planet || !arena ||
        typeof arena.relative !== 'function' ||
        typeof arena.advance !== 'function') {
      return [{ x: 0, y: 0, a: 0 }, { x: 0, y: 0, a: 0 }];
    }

    const rel = arena.relative(base, planet) || { d: 0, a: 0 };
    const outward = num(rel.a) + Math.PI;
    const dist = Math.hypot(TUBE_OUT, TUBE_SIDE);
    const spread = Math.atan2(TUBE_SIDE, TUBE_OUT);
    const bx = num(base.x), by = num(base.y);
    const out = [];

    for (const sign of [-1, 1]) {
      const p = { x: bx, y: by, a: outward };
      arena.advance(p, dist, outward + sign * spread);
      out.push({ x: p.x, y: p.y, a: p.a });
    }
    return out;
  }

  const api = { groups: groups, reset: reset, tubes: tubes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.VectorMatch = api;
})();
