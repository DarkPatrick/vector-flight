'use strict';

/**
 * defense.js — base point defense: which incoming missile deserves the shot.
 *
 * Exports: pick(w, b, pl, A)
 *
 * A is the arena module, injected by the operator exactly the way match.tubes
 * receives it; only A.relative and A.advance are used, so this file requires
 * nothing and holds no state.
 *
 * Nothing is mutated. The flight projection runs on a private {x, y, a} clone
 * (A.advance writes in place), and w, b, pl and every candidate missile are
 * byte-identical before and after the call. The value returned is the caller's
 * own missile object, never a copy.
 *
 * Horizon: a target on the far side of the planet cannot be engaged without
 * the round crossing terrain, so it is dropped by the same test bases.js
 * applies to its own salvos — cos(bearing(base, target) - bearing(base,
 * planet)) > 0 means the target sits in the planet's shadow.
 */

(function () {
  const rounds=typeof module==='object'?require('./ordnance'):window.VectorOrdnance;
  const RANGE = 1400;         // arc units from the defended base
  const BASE_URGENT = 38;     // projected pass this close to the base is imminent
  const PLANET_CROSS = 10;    // projected pass inside pl.r + 10
  const SHIELD_BAND = 180;    // projected pass inside pl.r + 180 (surface or shield)
  const STEP = 0.08;          // s between projected samples
  const LIFETIME = 5;         // s, missile lifetime budget
  const MAX_STEPS = 256;      // guard against a bogus negative age

  function num(v, fallback) {
    const n = Number(v);
    return isFinite(n) ? n : fallback;
  }

  /**
   * pick(w, b, pl, A) -> the highest priority hostile missile object, or null.
   *
   * Filters: launched from this planet, owned by this base, owned by a plane
   * on the planet's own nonzero team, beyond RANGE from the base, in the
   * planet's shadow, receding from the base, or flying outward without ever
   * threatening the base.
   *
   * Priority: a projected pass within BASE_URGENT of the base first, then a
   * pass inside pl.r + PLANET_CROSS, then a pass inside pl.r + SHIELD_BAND.
   * Within a tier the earliest impact wins; a later missile never displaces an
   * earlier one on an exact tie.
   */
  function pick(w, b, pl, A) {
    if (!w || !b || !pl || !A ||
        typeof A.relative !== 'function' || typeof A.advance !== 'function') return null;

    const rel = A.relative;
    const adv = A.advance;
    const missiles = Array.isArray(w.missiles) ? w.missiles : [];
    const planes = Array.isArray(w.planes) ? w.planes : [];

    const pr = num(pl.r, 0);
    const team = num(pl.team, 0);
    const crossR = pr + PLANET_CROSS;
    const bandR = pr + SHIELD_BAND;
    const planetA = num(rel(b, pl).a, 0);

    let best = null;
    let bestTier = Infinity;
    let bestT = Infinity;
    let bestD = Infinity;

    for (const m of missiles) {
      if (!m || typeof m !== 'object') continue;

      /* ---- who may be shot ---- */
      if (m.launchPlanet != null && m.launchPlanet === pl.id) continue; // own planet
      const owner = m.owner;
      if (owner != null && owner === b.id) continue;                    // own base
      if (owner != null) {
        const pilot = planes.find((p) => p && p.id === owner);
        if (pilot && (team ? num(pilot.team, 0) === team : pilot.boss)) continue;             // same team
      }

      /* ---- geometry from the defended base ---- */
      const here = rel(b, m);
      const d0 = num(here.d, 0);
      if (!(d0 <= RANGE)) continue;                                     // out of range
      if (Math.cos(num(here.a, 0) - planetA) > 0) continue;             // far hemisphere

      /* ---- project along the fixed heading on a clone ---- */
      const heading = num(m.a, 0);
      const speed = num(m.speed, 0);
      const left = LIFETIME - num(m.age, 0);
      const steps = (left > 0 && speed > 0)
        ? Math.min(MAX_STEPS, Math.ceil(left / STEP))
        : 0;

      const p = { x: num(m.x, 0), y: num(m.y, 0), a: heading };
      const pl0 = num(rel(p, pl).d, 0);

      let minD = d0;
      let minPlanet = pl0;
      let tBase = Infinity;
      let tCross = Infinity;
      let tBand = Infinity;

      for (let i = 1; i <= steps; i++) {
        const t=Math.min(left,i*STEP);
        adv(p,rounds.forecast(m,t)-rounds.forecast(m,(i-1)*STEP),p.a);
        const db = num(rel(b, p).d, 0);
        const dp = num(rel(p, pl).d, 0);
        if (db < minD) minD = db;
        if (dp < minPlanet) minPlanet = dp;
        if (tBase === Infinity && db <= BASE_URGENT) tBase = t;
        if (tCross === Infinity && dp <= crossR) tCross = t;
        if (tBand === Infinity && dp <= bandR) tBand = t;
      }

      if (minD >= d0 - 1e-9) continue;                                  // receding
      if (minPlanet >= pl0 - 1e-9 && tBase === Infinity) continue;      // outgoing

      /* ---- rank ---- */
      let tier = -1;
      let tImpact = Infinity;
      if (minD <= BASE_URGENT) { tier = 0; tImpact = tBase; }
      else if (m.kind==='planetary' && tCross < Infinity) { tier = 1; tImpact = tCross; }
      else if (tBand < Infinity) { tier = 2; tImpact = tBand; }
      if (tier < 0) continue;                                          // misses everything

      if (tier < bestTier) {
        best = m; bestTier = tier; bestT = tImpact; bestD = minD;
      } else if (tier === bestTier &&
                 (tImpact < bestT - 1e-9 ||
                  (Math.abs(tImpact - bestT) <= 1e-9 && minD < bestD))) {
        best = m; bestT = tImpact; bestD = minD;
      }
    }

    return best;
  }

  const api = { pick: pick };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.VectorDefense = api;
})();
