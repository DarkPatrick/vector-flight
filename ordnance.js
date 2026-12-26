'use strict';

/**
 * ordnance.js — straight missile course trim and one-way planet shields.
 *
 * Exports: steer, blocked
 *
 * No module state, no clock, no arena access and no allocation. Every bit of
 * persistence lives on the caller's objects, so both functions stay reentrant
 * across swept samples and across missiles:
 *   m.trim          radians of course already spent (missing reads as 0)
 *   m.exited        set once a base missile has left its launch planet
 *   m.launchPlanet  id of the launch planet, assigned ONLY to base missiles
 *   pl.id, pl.r, pl.shield
 *
 * Target selection, launch wiring and the sweep itself are the operator's
 * business; nothing here filters targets or reads the world.
 */

(function () {
  const TURN_RATE = 0.54;           // rad/s, largest correction per sample
  const TRIM_BUDGET = Math.PI / 6;  // rad, lifetime course budget (30 degrees)
  const SHIELD_MARGIN = 52;         // arc units above pl.r that count as outside

  function num(v, fallback) {
    const n = Number(v);
    return isFinite(n) ? n : fallback;
  }

  /**
   * Signed course correction for one sample.
   *
   * delta is the already normalized angular error in radians and dt positive
   * seconds. The correction carries delta's sign — the caller adds it straight
   * to the heading — and is clamped to min(TURN_RATE * dt, remaining budget),
   * where the remaining budget is TRIM_BUDGET minus what m.trim already holds.
   * Once the budget is spent the clamp is 0 and the correction is exactly 0.
   *
   * m.trim is the only field written and only ever grows by |correction|: a
   * missing trim reads as 0, so the first call sets it and every later call
   * adds to it (never NaN, never reset). Heading, speed, exited and the planet
   * are never touched.
   */
  function steer(m, delta, dt) {
    if (!m || typeof m !== 'object') return 0;

    const err = num(delta, 0);
    const step = num(dt, 0);

    let used = num(m.trim, 0);
    if (!(used > 0)) used = 0;
    if (used > TRIM_BUDGET) used = TRIM_BUDGET;

    let cap = step > 0 ? TURN_RATE * step : 0;
    const left = TRIM_BUDGET - used;
    if (cap > left) cap = left;
    if (!(cap > 0)) cap = 0;

    let turn = err;
    if (turn > cap) turn = cap;
    else if (turn < -cap) turn = -cap;

    const spent = used + (turn < 0 ? -turn : turn);
    // fp guard: the spent total never lands an ulp above the budget.
    m.trim = spent > TRIM_BUDGET ? TRIM_BUDGET : spent;
    return turn;
  }

  /**
   * One-way shield test for a single planet at numeric distance d.
   *
   * Outside (d > pl.r + 52) nothing blocks and a base missile is marked as
   * having left, permanently and even with the shield down. The boundary
   * d === pl.r + 52 counts as inside.
   *
   * Inside, the missile is blocked only while the shield holds, and a base
   * missile that has not yet left its own launch planet always passes — that
   * single outbound pass is the whole exemption. Once m.exited is set the
   * exemption is gone for good, so the return leg is blocked by the same
   * shield even if it was rebuilt in the meantime.
   *
   * m.launchPlanet is assigned only to base missiles, so the identity test is
   * guarded on a defined id: a missile without one never bypasses anything and
   * never gets m.exited set, and a planet with no id never matches.
   */
  function blocked(m, pl, d) {
    if (!m || typeof m !== 'object') return false;
    if (!pl || typeof pl !== 'object') return false;

    const dist = num(d, 0);
    const home = m.launchPlanet != null && pl.id === m.launchPlanet;

    if (dist > num(pl.r, 0) + (pl.margin||SHIELD_MARGIN)) {
      if (home) m.exited = true;
      return false;
    }

    if (!(num(pl.shield, 0) > 0)) return false;
    if (home && !m.exited) return false;
    return true;
  }

  const api = { steer: steer, blocked: blocked };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.VectorOrdnance = api;
})();
