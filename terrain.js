'use strict';

/**
 * terrain.js — particle ground on the spherical arena.
 *
 * Exports: init(pl), solid(pl, point), carve(pl, point), push(pl, ship)
 *
 * Ground is a flat particle grid projected into the tangent plane of the
 * planet at pl = {x, y, r, bases:[{x, y, hp, dead, ...}]}. Local coordinates
 * come from arena.relative(pl, point): the great-circle distance d and initial
 * bearing a give the projected offsets (d*cos a east, d*sin a south).
 *
 * Grid: cell size 6, n = 2*floor(pl.r/6)+1 (odd), row-major Uint8Array(n*n),
 * 1 = solid, 0 = empty. Cell (row, col) center is
 *   x = (col - floor(n/2)) * 6,  y = (row - floor(n/2)) * 6
 * and is filled at init when its center lies within pl.r of the planet center.
 *
 * There is no planet hp. Bases die only on total loss of support: when no
 * solid cell center lies within 34 local units of the base. Partial support
 * never kills a base. A planet with zero solid cells is dead.
 *
 * Only arena.relative / arena.advance are used for spherical math. arena's
 * scratch distance/bearing are copied out before any advance call.
 */

(function () {
  const arena = (typeof module !== 'undefined' && module.exports)
    ? require('./arena.js')
    : (typeof window !== 'undefined' ? window.VectorArena : null);

  const SIZE = 6;        // cell spacing, local units
  const BLAST = 24;      // carve radius, local units
  const SUPPORT = 34;    // base support radius, local units

  /* scratch projected coordinates (copied out of arena scratch immediately) */
  let _lx = 0;
  let _ly = 0;

  /* ---------------------------------------------------------------- */
  /* helpers                                                           */
  /* ---------------------------------------------------------------- */

  const debris=typeof module==='object'?require('./debris'):window.VectorDebris;
  const fields=typeof module==='object'?require('./fields'):window.VectorFields;
  function halfOf(g) {
    return (g.n - 1) / 2;
  }

  /** project a sphere point into planet-local tangent-plane coordinates */
  function localOf(pl, pt) {
    if (!arena || !pl || !pt) { _lx = 0; _ly = 0; return; }
    const r = arena.relative(pl, pt);
    const d = r.d;          // copy before any arena.advance call
    const a = r.a;
    _lx = d * Math.cos(a);
    _ly = d * Math.sin(a);
  }

  /** local coordinates -> sphere point, via arena.advance from the center */
  function localToPoint(pl, lx, ly, out) {
    out.x = pl.x;
    out.y = pl.y;
    const d = Math.sqrt(lx * lx + ly * ly);
    if (d > 0 && arena) arena.advance(out, d, Math.atan2(ly, lx));
    return out;
  }

  function cellCenter(g, row, col, out) {
    const half = halfOf(g);
    out.lx = (col - half) * SIZE;
    out.ly = (row - half) * SIZE;
    return out;
  }

  /* ---------------------------------------------------------------- */
  /* support / death                                                   */
  /* ---------------------------------------------------------------- */

  /** true when at least one solid cell center is within SUPPORT of base */
  function hasSupport(pl, base) {
    const g = pl.ground;
    if (!g) return false;
    localOf(pl, base);
    const bx = _lx, by = _ly;
    const half = halfOf(g);
    const rad = Math.ceil(SUPPORT / SIZE);
    const c0 = Math.round(bx / SIZE) + half;
    const r0 = Math.round(by / SIZE) + half;
    const lim = SUPPORT * SUPPORT;
    for (let dr = -rad; dr <= rad; dr++) {
      const row = r0 + dr;
      if (row < 0 || row >= g.n) continue;
      const cy = (row - half) * SIZE;
      const dy = cy - by;
      for (let dc = -rad; dc <= rad; dc++) {
        const col = c0 + dc;
        if (col < 0 || col >= g.n) continue;
        if (!g.cells[row * g.n + col]) continue;
        const dx = (col - half) * SIZE - bx;
        if (dx * dx + dy * dy <= lim) return true;
      }
    }
    return false;
  }

  /** total loss of support kills a base; an empty planet is dead */
  function updateSupport(pl) {
    const g = pl.ground;
    if (!g) return;
    pl.dead = g.count === 0;
    const bases = pl.bases;
    if (!Array.isArray(bases)) return;
    for (let i = 0; i < bases.length; i++) {
      const b = bases[i];
      if (!b || b.dead) continue;
      if (!hasSupport(pl, b)) {
        b.hp = 0;
        b.dead = true;
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* init                                                              */
  /* ---------------------------------------------------------------- */

  function init(pl) {
    if (!pl) return null;
    const r = Number(pl.r);
    const radius = isFinite(r) && r > 0 ? r : 0;
    const half = Math.floor(radius / SIZE) + 1;
    const n = 2 * half + 1;
    const cells = new Uint8Array(n * n);
    let count = 0;

    if (radius > 0) {
      const lim = radius * radius;
      for (let row = 0; row < n; row++) {
        const cy = (row - half) * SIZE;
        for (let col = 0; col < n; col++) {
          const cx = (col - half) * SIZE;
          if (cx * cx + cy * cy <= lim) {
            cells[row * n + col] = 1;
            count++;
          }
        }
      }
    }

    pl.ground = {
      size: SIZE,
      n: n,
      cells: cells,
      count: count, initialCount:count, settling:false, elapsed:0,
      revision: 0
    };
    pl.massCenter=null;pl.extent=pl.r;
    if (!Array.isArray(pl.bases)) pl.bases = [];
    updateSupport(pl);
    return pl.ground;
  }

  /* ---------------------------------------------------------------- */
  /* solid                                                             */
  /* ---------------------------------------------------------------- */

  /** O(1): nearest cell center to point, 1 = solid */
  function solid(pl, point) {
    const g = pl && pl.ground;
    if (!g) return false;
    localOf(pl, point);
    const half = halfOf(g);
    const col = Math.round(_lx / SIZE) + half;
    const row = Math.round(_ly / SIZE) + half;
    if (col < 0 || col >= g.n || row < 0 || row >= g.n) return false;
    return g.cells[row * g.n + col] === 1;
  }

  /* ---------------------------------------------------------------- */
  /* carve                                                             */
  /* ---------------------------------------------------------------- */

  /** remove every solid cell center within BLAST of point; returns removed */
  function carve(pl, point, radius=BLAST) {
    const g = pl && pl.ground;
    if (!g) return 0;
    localOf(pl, point);
    const ex = _lx, ey = _ly;
    const half = halfOf(g);
    const rad = Math.ceil(radius / SIZE);
    const c0 = Math.round(ex / SIZE) + half;
    const r0 = Math.round(ey / SIZE) + half;
    const lim = radius * radius;
    let removed = 0;

    for (let dr = -rad; dr <= rad; dr++) {
      const row = r0 + dr;
      if (row < 0 || row >= g.n) continue;
      const cy = (row - half) * SIZE;
      const dy = cy - ey;
      for (let dc = -rad; dc <= rad; dc++) {
        const col = c0 + dc;
        if (col < 0 || col >= g.n) continue;
        const idx = row * g.n + col;
        if (!g.cells[idx]) continue;
        const dx = (col - half) * SIZE - ex;
        if (dx * dx + dy * dy <= lim) {
          g.cells[idx] = 0;
          removed++;
        }
      }
    }

    if (removed > 0) {
      g.count -= removed;
      g.revision++;
      updateSupport(pl);
      if(!pl.bases.some(b=>!b.dead && b.hp>0))fields.recharge(pl,0);
      g.settling=!pl.dead;
      g.steps=0;g.parts=0;g.stalled=0;
      g.anchors=null;
      measure(pl);
    }
    return removed;
  }

  /* ---------------------------------------------------------------- */
  /* push                                                              */
  /* ---------------------------------------------------------------- */

  /**
   * Nearest empty cell center to (lx, ly), measured in the projected plane.
   * Ties break by row then col so the result is deterministic. Null when the
   * grid is entirely solid.
   */
  function nearestFree(g, lx, ly) {
    const half = halfOf(g);
    let best = -1;
    let bestD = Infinity;
    let bestRow = -1;
    let bestCol = -1;
    for (let row = 0; row < g.n; row++) {
      const cy = (row - half) * SIZE;
      const dy = cy - ly;
      const base = row * g.n;
      for (let col = 0; col < g.n; col++) {
        if (g.cells[base + col]) continue;
        const dx = (col - half) * SIZE - lx;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = base + col;
          bestRow = row;
          bestCol = col;
        }
      }
    }
    if (best < 0) return null;
    return {
      idx: best,
      row: bestRow,
      col: bestCol,
      lx: (bestCol - half) * SIZE,
      ly: (bestRow - half) * SIZE
    };
  }

  /**
   * Resolve a ship center buried in solid terrain: relocate it to the nearest
   * free cell center with arena.advance, cancel the inward (toward planet
   * center) velocity component, and refresh speed. Empty craters are
   * traversable and never trigger this. Returns true when it acted.
   */
  function push(pl, ship) {
    const g = pl && pl.ground;
    if (!g || !ship || ship.dead) return false;
    if (!solid(pl, ship)) return false;

    localOf(pl, ship);
    const sx = _lx, sy = _ly;
    const free = nearestFree(g, sx, sy);
    if(!free)return false;
    const dest=localToPoint(pl,free.lx,free.ly,{});
    const travel=arena.relative(ship,dest);
    const old={x:ship.x,y:ship.y};
    arena.advance(ship,travel.d,travel.a);
    // Resolve against the crater wall in the ship's transported tangent frame.
    const inward=arena.relative(ship,g.revision ? old : pl).a;
    const c=Math.cos(inward),s=Math.sin(inward);
    const v=(ship.vx||0)*c+(ship.vy||0)*s;
    if(v>0){ship.vx-=v*c;ship.vy-=v*s;}
    ship.speed = Math.hypot(ship.vx || 0, ship.vy || 0);
    return true;
  }

  // Particle mass is uniform. Cache the centroid until the next grid edit.
  function measure(pl){
    const g=pl.ground,h=halfOf(g);
    let sx=0,sy=0,max2=0;
    for(let i=0;i<g.cells.length;i++)if(g.cells[i]){
      const x=i%g.n-h,y=Math.floor(i/g.n)-h;
      sx+=x;sy+=y;max2=Math.max(max2,x*x+y*y);
    }
    g.cx=sx*g.size/(g.count||1);
    g.cy=sy*g.size/(g.count||1);
    pl.extent=Math.max(pl.r,Math.sqrt(max2)*g.size);
    pl.massCenter=localToPoint(pl,g.cx,g.cy,{});
  }

  function anchors(pl){
    const g=pl.ground,h=halfOf(g),list=[];
    for(const b of pl.bases){
      if(b.dead||b.hp<=0)continue;
      localOf(pl,b);
      let best=-1,min=Infinity;
      for(let i=0;i<g.cells.length;i++)if(g.cells[i]){
        const dx=_lx-(i%g.n-h)*g.size,dy=_ly-(Math.floor(i/g.n)-h)*g.size;
        const d=dx*dx+dy*dy;
        if(d<min){min=d;best=i}
      }
      if(best>=0)list.push({b,index:best,x:_lx,y:_ly});
    }
    return list;
  }

  function settle(pl,dt){
    const g=pl.ground;
    if(!g?.settling||pl.dead)return;
    g.elapsed+=dt;
    const period=.085/Math.sqrt(Math.max(.12,g.count/g.initialCount));
    if(g.elapsed<period)return;
    g.elapsed-=period;
    if(!g.anchors)g.anchors=anchors(pl);
    const before=g.revision,center=pl.massCenter;
    const map=debris.step(g,true);
    if(before===g.revision){
      if(g.parts>1 && g.stalled<4){g.stalled=4;return}
      g.settling=false;g.elapsed=0;g.anchors=null;return;
    }
    measure(pl);
    // Keep the system's barycentre fixed while unequal pieces fall together.
    // Correct in the local frame (longitude can wrap during the collapse).
    for(let pass=0;pass<4;pass++){
      localOf(pl,center);
      const dx=_lx-g.cx,dy=_ly-g.cy;
      if(Math.hypot(dx,dy)<.001)break;
      localToPoint(pl,dx,dy,pl);
    }
    pl.massCenter=localToPoint(pl,g.cx,g.cy,{});
    for(const a of g.anchors){
      if(a.b.dead||a.b.hp<=0)continue;
      const i=a.index,j=map[i];
      a.x+=(j%g.n-i%g.n)*g.size;
      a.y+=(Math.floor(j/g.n)-Math.floor(i/g.n))*g.size;
      a.index=j;
      localToPoint(pl,a.x,a.y,a.b);
      pl.extent=Math.max(pl.extent,Math.hypot(a.x,a.y));
    }
    updateSupport(pl);
    if(++g.steps>g.n*3)g.settling=false;
  }

  const api = { settle, init: init, solid: solid, carve: carve, push: push };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.VectorTerrain = api;
})();



