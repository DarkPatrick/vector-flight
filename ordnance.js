'use strict';

/**
 * ordnance.js — straight missile course trim and one-way planet shields.
 *
 * Exports: steer, blocked, launch, distance, aim, trajectory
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
  const GUN_PEAK = 1400;            // peak speed used for every gun-mode term
  const RAMP = 0.8;                 // s, linear initial -> peak motor ramp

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

  /**
   * Launch vector for a missile at heading p.a carrying inherited velocity.
   *
   * The aim component points along p.a with magnitude gun ? 1400 : peak * .53
   * and the inherited velocity contributes .25 * (p.vx, p.vy). The inherited
   * part is limited as a VECTOR: its length is capped at peak * .30 — with peak
   * reading 1400 in gun mode, so the cap is 420 there — by scaling both
   * components together, never by clamping each component on its own. A
   * component-wise cap would let a diagonal carry reach .30 * peak * sqrt(2).
   *
   * Missing or non-finite p.a / p.vx / p.vy read as 0, so a bare {a} yields the
   * pure aim vector and never NaN. Returns {speed, a}, a in radians.
   */
  function launch(p, peak, gun) {
    const src = (p && typeof p === 'object') ? p : {};
    const base = gun ? GUN_PEAK : num(peak, 0);
    const a = num(src.a, 0);

    const mag = gun ? GUN_PEAK : base * .53;
    let vx = num(src.vx, 0) * .25;
    let vy = num(src.vy, 0) * .25;

    const cap = base * .30;
    const len = Math.sqrt(vx * vx + vy * vy);
    if (len > cap && len > 0) {
      const k = cap / len;
      vx *= k;
      vy *= k;
    }

    const dx = mag * Math.cos(a) + vx;
    const dy = mag * Math.sin(a) + vy;
    return { speed: Math.sqrt(dx * dx + dy * dy), a: Math.atan2(dy, dx) };
  }

  /**
   * Nose heading that makes launch travel along `bearing` despite inherited
   * velocity.
   *
   * The inherited carry is recovered by asking launch for the vector it would
   * produce at heading `bearing` — reusing the existing inherited cap instead
   * of recomputing it — and reading the signed transverse component off the
   * result: speed * sin(a - bearing). The aim component (peak * .53) has to
   * cancel that component, so the nose is offset by
   * -asin(transverse / (peak * .53)).
   *
   * launch caps the inherited vector at peak * .30, so the asin argument stays
   * inside [-1, 1] and the heading is always finite. p is never mutated (the
   * heading override goes into a copy); a non-positive or non-finite peak
   * yields the bare bearing.
   */
  function aim(p, peak, bearing) {
    const want = num(bearing, 0);
    const pk = num(peak, 0);
    if (!(pk > 0)) return want;

    const src = (p && typeof p === 'object') ? p : {};
    const r = launch({ ...src, a: want }, pk, false);
    const transverse = r.speed * Math.sin(r.a - want);

    let k = transverse / (pk * .53);
    if (k > 1) k = 1;
    else if (k < -1) k = -1;

    return want - Math.asin(k);
  }

  /**
   * Distance covered by a motor that ramps linearly from initial to peak.
   *
   * Speed climbs linearly from initial to peak over RAMP seconds and then
   * cruises at peak, so the integral is initial*t + (peak-initial)*t^2/1.6 for
   * t <= .8 and .4*(initial+peak) + peak*(t-.8) afterwards. Both branches agree
   * exactly at t = .8, so the acceleration segment is never double-counted and
   * the cruise leg starts from the true ramp total. Negative t reads as 0.
   */
  function distance(initial, peak, t) {
    const v0 = num(initial, 0);
    const v1 = num(peak, v0);
    const time = num(t, 0);
    if (!(time > 0)) return 0;
    if (time <= RAMP) return v0 * time + (v1 - v0) * time * time / (2 * RAMP);
    return RAMP * (v0 + v1) / 2 + v1 * (time - RAMP);
  }

  function flightTime(d,initial,peak){
    const rampDistance=distance(initial,peak,RAMP);
    if(d>=rampDistance)return RAMP+(d-rampDistance)/peak;
    return 2*d/(initial+Math.sqrt(initial*initial+2*d*(peak-initial)/RAMP));
  }

  function forecast(m,t){
    const age=m.motorTime||0;
    if(m.initial==null||age>=RAMP)return m.speed*t;
    return distance(m.initial,m.peak,age+t)-distance(m.initial,m.peak,age);
  }

  // The spherical arena supplies distance and bearing. Flat adapters supply a delta.
  function mix(A, lo, hi, f) {
    if (A && typeof A.relative === 'function' && typeof A.advance === 'function') {
      const from = { x: lo.x, y: lo.y };
      const to = { x: hi.x, y: hi.y };
      const off = A.relative(from, to);
      if (off && typeof off === 'object') {
        if(Number.isFinite(off.d))return A.advance(from,off.d*f,off.a);
        const ox = Number(off.x);
        const oy = Number(off.y);
        if (isFinite(ox) && isFinite(oy)) {
          const out = A.advance(from, off, f);
          if (out && typeof out === 'object') {
            const x = Number(out.x);
            const y = Number(out.y);
            if (isFinite(x) && isFinite(y)) return { x: x, y: y };
          }
        }
      }
    }
    return { x: lo.x + (hi.x - lo.x) * f, y: lo.y + (hi.y - lo.y) * f };
  }

  /**
   * Lazy sampled trajectory for one entity.
   *
   * trajectory clones `entity` shallowly and returns at(t) for t >= 0. The
   * clone is advanced by integrate(clone, step) — a fixed, caller supplied
   * step — only as far as the query demands: at(t) integrates exactly
   * ceil(t / step) times, so nothing runs at construction, t = 0 integrates
   * nothing, and an exact multiple t = k * step lands on sample k with
   * fraction 0 rather than overshooting into sample k + 1.
   *
   * Every sample is stored as a fresh {x, y} copy, so whatever integrate does
   * to the clone afterwards cannot reach an earlier sample, and every at()
   * hands back a brand new object: mutating a returned point never touches
   * the cache, the clone or a previously returned point.
   *
   * Samples accumulate in arrival order, so repeated and out-of-order queries
   * are served from cache with zero extra integration and never restart from
   * zero.
   *
   * A missing or non-positive step, or a missing integrate, degrades to the
   * initial point instead of spinning; negative or non-finite t reads as 0.
   */
  function trajectory(entity, step, integrate, A) {
    const src = (entity && typeof entity === 'object') ? entity : {};
    const clone = { ...src };
    const h = num(step, 0);
    const run = typeof integrate === 'function' ? integrate : null;
    const adapter = (A && typeof A === 'object') ? A : null;

    const points = [{ x: num(clone.x, 0), y: num(clone.y, 0) }];

    function sample(k) {
      while (points.length <= k && run && h > 0) {
        run(clone, h);
        points.push({ x: num(clone.x, 0), y: num(clone.y, 0) });
      }
      return points[k < points.length ? k : points.length - 1];
    }

    function at(t) {
      const time = num(t, 0);
      if (!(time > 0) || !(h > 0) || !run) {
        return { x: points[0].x, y: points[0].y };
      }

      // fp guard: an exact multiple must not land an ulp below its index.
      let q = time / h;
      const near = Math.round(q);
      if (near >= 0 && Math.abs(q - near) <= 1e-9 * Math.max(1, Math.abs(near))) q = near;

      const k = Math.floor(q);
      const f = q - k;
      const lo = sample(k);
      if (!(f > 0)) return { x: lo.x, y: lo.y };

      return mix(adapter, lo, sample(k + 1), f);
    }

    return at;
  }

  const api = { flightTime, forecast, steer, blocked, launch, distance, aim, trajectory };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.VectorOrdnance = api;
})();
