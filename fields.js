'use strict';

/**
 * fields.js — force fields and defense timers (pure, no dependencies).
 *
 * Exports: activate, active, absorb, recharge, intercept
 *
 * Every function takes a plain live object plus `now` in numeric seconds and
 * mutates that object in place. State lives entirely on the caller's object:
 *   o.until    end of the active field window
 *   o.ready    earliest time the field may be activated again
 *   pl.shield  remaining shield points
 *   pl.restore earliest time a depleted shield may be rebuilt
 *
 * No module-level clock, no cache, no arena access: `now` is always supplied
 * by the caller. hp, weapon and nextLaunch are never read or written.
 */

(function () {
  const SHIELD_MAX = 15;
  const FIELD_DURATION = 3;   // s, active window
  const FIELD_COOLDOWN = 15;  // s, from activation to next activation
  const INTERCEPT_COST = 5;   // shield points per intercept
  const RESTORE_DELAY = 30;   // s, from depletion to rebuild

  function time(now) {
    const n = Number(now);
    return isFinite(n) ? n : 0;
  }

  /**
   * Activate the field. True when the field is ready (a fresh object is ready),
   * in which case until = now + 3 and ready = now + 15. When it is not ready
   * nothing is touched. Readiness is inclusive: ready at exactly `ready`.
   */
  function activate(o, now) {
    if (!o || typeof o !== 'object') return false;
    const t = time(now);
    const ready = (o.ready == null) || (t >= o.ready);
    if (!ready) return false;
    o.until = t + FIELD_DURATION;
    o.ready = t + FIELD_COOLDOWN;
    return true;
  }

  /** True only while now is strictly before until; false before any activation. */
  function active(o, now) {
    if (!o || typeof o !== 'object') return false;
    const u = o.until;
    if (typeof u !== 'number' || !isFinite(u)) return false;
    return time(now) < u;
  }

  /**
   * Absorb a hit. True only while the field is active; then until = now, so
   * active() flips false immediately and stays false until activate() again.
   * ready is left untouched.
   */
  function absorb(o, now) {
    if (!active(o, now)) return false;
    o.until = time(now);
    return true;
  }

  /**
   * Rebuild a shield. Only an undefined shield initializes to full, and a zero
   * shield rebuilds once now >= restore. Partial shields never regenerate, and
   * a zero shield with no restore stays zero.
   */
  function recharge(pl, now) {
    if (!pl || typeof pl !== 'object') return false;
    if(pl.fieldLost || (Array.isArray(pl.bases)&&!pl.bases.some(b=>!b.dead && b.hp>0))){
      pl.fieldLost=true;
      pl.shield=0;
      pl.restore=Infinity;
      return false;
    }
    if (pl.shield === undefined) {
      pl.shield = SHIELD_MAX;
      return true;
    }
    if (pl.shield === 0 && typeof pl.restore === 'number' && isFinite(pl.restore) &&
        time(now) >= pl.restore) {
      pl.shield = SHIELD_MAX;
      return true;
    }
    return false;
  }

  /**
   * Spend shield on an intercept. True only when the shield is positive; then
   * 5 points are removed, clamped at zero. The restore timer is armed only on
   * the transition to zero, never on an already-depleted object.
   */
  function intercept(pl, now) {
    if (!pl || typeof pl !== 'object') return false;
    const s = pl.shield;
    if (typeof s !== 'number' || !isFinite(s) || s <= 0) return false;
    let next = s - INTERCEPT_COST;
    if (next < 0) next = 0;
    pl.shield = next;
    if (next === 0) pl.restore = time(now) + RESTORE_DELAY;
    return true;
  }

  const api = {
    activate: activate,
    active: active,
    absorb: absorb,
    recharge: recharge,
    intercept: intercept
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.VectorFields = api;
})();
