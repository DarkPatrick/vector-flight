'use strict';

/**
 * debris.js — rigid particle island collapse on the caller-owned grid.
 *
 * Exports: step(g) -> Int32Array(n*n)
 *
 * g = { n, size, count, cells: Uint8Array(n*n) row-major 0/1, revision }
 *
 * One discrete rigid collapse step:
 *   - 4-connected components are found with an iterative flood fill.
 *   - 0 or 1 components: nothing changes.
 *   - The overall centroid (mean occupied column, row) is fixed once from the
 *     ORIGINAL occupancy and never recomputed. Component centroids are also
 *     taken from original occupancy.
 *   - Components are processed in ascending minimum original index. Each
 *     translates as a rigid whole by ONE cardinal cell toward the overall
 *     centroid from its own centroid, largest absolute axis delta first, x
 *     winning ties. If that axis is blocked, the other nonzero axis is tried;
 *     zero-delta axes are never tried.
 *   - A move is rejected when any cell would leave the grid or land on a cell
 *     owned by another component (including cells already moved this step).
 *     Overlapping the component's own former cells is allowed.
 *   - Cells are never deleted or duplicated; g.count is untouched.
 *   - g.revision is incremented exactly once when at least one component moved.
 *
 * The returned mapping[i] is the final index of the cell that originally
 * occupied index i, or -1 when index i was originally empty.
 *
 * No arena import: all grid math is pure integer arithmetic on g.cells.
 */

(function () {
  function canMove(comp, dcol, drow, n, owner) {
    const src = comp.cells;
    for (let j = 0; j < src.length; j++) {
      const c = src[j];
      const row = (c / n) | 0;
      const col = c - row * n;
      const ncol = col + dcol;
      const nrow = row + drow;
      if (ncol < 0 || ncol >= n || nrow < 0 || nrow >= n) return false;
      const o = owner[nrow * n + ncol];
      if (o !== -1 && o !== comp.id) return false;
    }
    return true;
  }

  function applyMove(comp, dcol, drow, n, cells, owner, pos) {
    const off = dcol + drow * n;
    const src = comp.cells;
    for (let j = 0; j < src.length; j++) {
      const c = src[j];
      cells[c] = 0;
      owner[c] = -1;
    }
    for (let j = 0; j < src.length; j++) {
      const c = src[j];
      const t = c + off;
      cells[t] = 1;
      owner[t] = comp.id;
      pos[c] = t;
    }
  }

  function step(g, stick=false) {
    const n = g ? Number(g.n) : 0;
    const cells = g ? g.cells : null;
    if (!(n > 0) || !cells || cells.length < n * n) {
      const total = n > 0 ? n * n : 0;
      const m = new Int32Array(total);
      m.fill(-1);
      return m;
    }
    const total = n * n;

    /* snapshot original occupancy; accumulate the fixed overall centroid */
    const orig = new Uint8Array(total);
    let countAll = 0, sumColAll = 0, sumRowAll = 0;
    for (let i = 0; i < total; i++) {
      const v = cells[i] ? 1 : 0;
      orig[i] = v;
      if (v) {
        const row = (i / n) | 0;
        const col = i - row * n;
        sumColAll += col;
        sumRowAll += row;
        countAll++;
      }
    }

    /* pos[originalIndex] = current index; -1 for originally empty */
    const pos = new Int32Array(total);
    for (let i = 0; i < total; i++) pos[i] = orig[i] ? i : -1;

    const mapping = new Int32Array(total);
    if (countAll === 0) {
      mapping.fill(-1);
      return mapping;
    }

    /* iterative flood fill into 4-connected components */
    const compOf = new Int32Array(total).fill(-1);
    const comps = [];
    const stack = [];
    for (let i = 0; i < total; i++) {
      if (!orig[i] || compOf[i] !== -1) continue;
      const id = comps.length;
      const comp = { id: id, minIdx: i, cells: [], sumCol: 0, sumRow: 0 };
      compOf[i] = id;
      stack.length = 0;
      stack.push(i);
      while (stack.length > 0) {
        const c = stack.pop();
        comp.cells.push(c);
        if (c < comp.minIdx) comp.minIdx = c;
        const row = (c / n) | 0;
        const col = c - row * n;
        comp.sumCol += col;
        comp.sumRow += row;
        if (col > 0 && orig[c - 1] && compOf[c - 1] === -1) {
          compOf[c - 1] = id; stack.push(c - 1);
        }
        if (col < n - 1 && orig[c + 1] && compOf[c + 1] === -1) {
          compOf[c + 1] = id; stack.push(c + 1);
        }
        if (row > 0 && orig[c - n] && compOf[c - n] === -1) {
          compOf[c - n] = id; stack.push(c - n);
        }
        if (row < n - 1 && orig[c + n] && compOf[c + n] === -1) {
          compOf[c + n] = id; stack.push(c + n);
        }
      }
      comp.size = comp.cells.length;
      comps.push(comp);
    }

    // The centroid can fall in empty space inside an irregular fragment.
    // If the same pieces keep circling it, close the nearest gap instead.
    if(stick){
      // Count lack of progress, not frames elapsed since a split.
      const spread=comps.reduce((sum,c)=>sum+c.size*Math.hypot(
        c.sumCol/c.size-sumColAll/countAll,c.sumRow/c.size-sumRowAll/countAll),0);
      if(g.parts!==comps.length||spread<g.closest-.001){
        g.closest=spread;g.stalled=0;
      }else g.stalled++;
      g.parts=comps.length;
    }
    if(stick && comps.length>1 && g.stalled>=4){
      // Grow a wavefront from every fragment. Where fronts meet, record
      // the closest pair of source cells for each side in O(grid area).
      const origin=new Int32Array(total).fill(-1),queue=new Int32Array(total);
      let head=0,tail=0;
      for(const c of comps)for(const i of c.cells){origin[i]=i;queue[tail++]=i}
      while(head<tail){
        const i=queue[head++],a=origin[i],part=comps[compOf[a]];
        for(const j of [i-1,i+1,i-n,i+n]){
          if(j<0||j>=total||Math.abs(i%n-j%n)>1)continue;
          const b=origin[j];
          if(b<0){origin[j]=a;queue[tail++]=j;continue}
          if(compOf[b]===part.id)continue;
          const dx=b%n-a%n,dy=Math.floor(b/n)-Math.floor(a/n);
          const distance=Math.abs(dx)+Math.abs(dy);
          if(distance<(part.nearest??Infinity)){
            part.nearest=distance;part.dx=dx;part.dy=dy;
          }
        }
      }
    }
    if (comps.length > 1) {
      /* fixed overall centroid from original occupancy */
      const overallCol = sumColAll / countAll;
      const overallRow = sumRowAll / countAll;

      /* ascending minimum original index */
      comps.sort(function (a, b) { return a.minIdx - b.minIdx; });

      /* current owner of each index; updated as components move */
      const owner = Int32Array.from(compOf);
      let moved = false;

      for (let k = 0; k < comps.length; k++) {
        const comp = comps[k];
        // Once two fragments touch mid-step they must not pass through
        // a diagonal gap and exchange positions on the following tick.
        if(stick && moved && comp.cells.some(i=>{
          const other=j=>owner[j]>=0 && owner[j]!==comp.id;
          return (i%n && other(i-1)) || (i%n<n-1 && other(i+1)) || other(i-n) || other(i+n);
        }))continue;
        const cx = comp.sumCol / comp.size;
        const cy = comp.sumRow / comp.size;
        const dx = comp.dx ?? (overallCol - cx);
        const dy = comp.dy ?? (overallRow - cy);
        const absDx = Math.abs(dx), absDy = Math.abs(dy);

        /* cardinal order: largest absolute delta first, x wins ties */
        let pDcol = 0, pDrow = 0, pHas = false;
        let sDcol = 0, sDrow = 0, sHas = false;
        if (absDx >= absDy) {
          if (dx !== 0) { pHas = true; pDcol = dx > 0 ? 1 : -1; pDrow = 0; }
          if (dy !== 0) { sHas = true; sDcol = 0; sDrow = dy > 0 ? 1 : -1; }
        } else {
          if (dy !== 0) { pHas = true; pDcol = 0; pDrow = dy > 0 ? 1 : -1; }
          if (dx !== 0) { sHas = true; sDcol = dx > 0 ? 1 : -1; sDrow = 0; }
        }

        if (pHas && canMove(comp, pDcol, pDrow, n, owner)) {
          applyMove(comp, pDcol, pDrow, n, cells, owner, pos);
          moved = true;
        } else if (sHas && canMove(comp, sDcol, sDrow, n, owner)) {
          applyMove(comp, sDcol, sDrow, n, cells, owner, pos);
          moved = true;
        }
      }

      if (moved) g.revision = (Number(g.revision) || 0) + 1;
    }

    for (let i = 0; i < total; i++) mapping[i] = orig[i] ? pos[i] : -1;
    return mapping;
  }

  const api = { step: step };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.VectorDebris = api;
})();
