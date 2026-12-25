'use strict';

/**
 * physics.js — gravity, swept contacts and ram credit (pure, no dependencies).
 *
 * Exports: gravity, relative, ram, contact
 *
 * Pure functions only: no module clock, no scratch buffers, no arena access.
 * The caller supplies the metric through a callback with arena's shape
 *
 *   rel(from, to) -> { d, a }
 *
 * where `d` is the great-circle arc length and `a` is the initial bearing from
 * `from` toward `to`, radians clockwise from local east toward local south
 * (arena.relative's convention). The unit direction toward the target in the
 * local tangent plane is therefore (cos a, sin a) — the same projection arena
 * uses for vx/vy. Results are copied out immediately, never retained, because
 * the callback may hand back a shared scratch object.
 */

(function () {
  const GRAVITY_ACCEL = 620;   // arc units/s^2 at (or inside) the surface
  const GRAVITY_RANGE = 5;     // influence radius, in planet radii
  const RAM_MIN_CLOSING = 5;   // arc units/s; below this nobody is credited
  const RAM_SHARE = 0.5;       // both credited when each closes at >= half the max

  function num(v, fallback) {
    const n = Number(v);
    return isFinite(n) ? n : fallback;
  }

  /**
   * {d, a} between two points via the caller supplied callback. Missing
   * callback, missing point or a malformed result all read as {d: 0, a: 0},
   * which every caller below treats as "no interaction".
   */
  function relative(p, pl, cb) {
    if (typeof cb !== 'function' || !p || !pl) return { d: 0, a: 0 };
    const r = cb(p, pl);
    if (!r || typeof r !== 'object') return { d: 0, a: 0 };
    return { d: num(r.d, 0), a: num(r.a, 0) };
  }

  /**
   * Summed acceleration {x, y} (east, south) toward every live planet.
   *
   *   magnitude = 620 * (r / max(r, d))^2 * (1 - (d / 5r)^2)
   *
   * Coincident planets (d = 0) have no direction and are ignored, as is
   * anything at or beyond 5r. Dead planets, planets without a usable radius
   * and the ship itself are the caller's business; only `dead` is checked here.
   */
  function gravity(p, planets, rel) {
    const acc = { x: 0, y: 0 };
    if (!p || typeof rel !== 'function') return acc;
    if (!planets || typeof planets.length !== 'number') return acc;

    for (let i = 0; i < planets.length; i++) {
      const pl = planets[i];
      if (!pl || pl.dead) continue;
      const r = num(pl.r, 0);
      if (!(r > 0)) continue;

      const rr = relative(p, pl.massCenter || pl, rel);
      const d = rr.d;
      if (!(d > 0)) continue;                 // coincident: no bearing, no pull

      const reach = GRAVITY_RANGE * r;
      if (d >= reach) continue;               // outside the influence sphere

      const near = r / (d > r ? d : r);       // 1 at or inside the surface
      const ratio = d / reach;
      const g=pl.ground;
      const mass=g?.initialCount ? g.count/g.initialCount : 1;
      const mag = mass * GRAVITY_ACCEL * near * near * (1 - ratio * ratio);

      acc.x += mag * Math.cos(rr.a);
      acc.y += mag * Math.sin(rr.a);
    }
    return acc;
  }

  /** Closing speed of a ship along its own bearing toward the other ship. */
  function closing(ship, bearing) {
    const vx = num(ship.vx, 0);
    const vy = num(ship.vy, 0);
    const p = vx * Math.cos(bearing) + vy * Math.sin(bearing);
    return p > 0 ? p : 0;                     // negative projections clamp to 0
  }

  /**
   * Ram credit. Each ship projects its own velocity onto its own bearing
   * toward the other; a ship flying away contributes 0.
   *
   *   max < 5                     -> nobody
   *   both >= 0.5 * max           -> both (head on, or comparable closing)
   *   otherwise                   -> the faster closing ship only
   *
   * Equal projections always satisfy the half-max test, so a tie is never
   * ambiguous. Ids come back in input order (a before b).
   */
  function ram(a, b, rel) {
    const out = [];
    if (!a || !b || typeof rel !== 'function') return out;

    const pa = closing(a, relative(a, b, rel).a);
    const pb = closing(b, relative(b, a, rel).a);
    const max = pa > pb ? pa : pb;
    if (max < RAM_MIN_CLOSING) return out;

    if (pa >= RAM_SHARE * max && pb >= RAM_SHARE * max) {
      out.push(a.id);
      out.push(b.id);
    } else {
      out.push(pa > pb ? a.id : b.id);
    }
    return out;
  }

  /**
   * Earliest fractional time in [0, 1] at which the separation
   * |（x, y) + t (dx, dy)| drops to r, over one flat substep.
   *
   * (x, y) is the relative position and (dx, dy) the relative displacement
   * across the tick, both in the tangent plane. Already inside (separation
   * <= r, tangency included) returns 0; a miss returns null.
   */
  function contact(x, y, dx, dy, r) {
    x = Number(x); y = Number(y); dx = Number(dx); dy = Number(dy); r = Number(r);
    if (!isFinite(x) || !isFinite(y) || !isFinite(dx) || !isFinite(dy) ||
        !isFinite(r) || r < 0) return null;

    const c = x * x + y * y - r * r;
    if (c <= 0) return 0;                     // initial overlap or tangency

    const A = dx * dx + dy * dy;
    if (!(A > 0)) return null;                // stationary and outside

    const B = 2 * (x * dx + y * dy);
    const disc = B * B - 4 * A * c;
    if (!(disc >= 0)) return null;            // never reaches r

    const sq = Math.sqrt(disc);
    const t1 = (-B - sq) / (2 * A);           // earliest root (tangency: t1 === t2)
    if (t1 >= 0 && t1 <= 1) return t1;

    const t2 = (-B + sq) / (2 * A);           // fp guard only; c > 0 keeps roots positive
    if (t1 < 0 && t2 >= 0 && t2 <= 1) return t2;
    return null;
  }

  const api = {
    gravity: gravity,
    relative: relative,
    ram: ram,
    contact: contact
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.VectorPhysics = api;
})();
