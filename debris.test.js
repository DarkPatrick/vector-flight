'use strict';

/**
 * debris.test.js — acceptance tests for the future debris.js API.
 *
 * Guard order is contractual: debris.js is probed BEFORE any require, so an
 * absent implementation prints DEBRIS_MISSING and exits 1 instead of throwing
 * MODULE_NOT_FOUND.
 *
 * Tests assert observable behaviour only. Every grid claim is checked as an
 * invariant (count preserved, revision semantics, mapping bijection) or by
 * diffing the cell buffer before/after a step.
 */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const DEBRIS_PATH = path.join(__dirname, 'debris.js');
if (!fs.existsSync(DEBRIS_PATH)) {
  console.log('DEBRIS_MISSING');
  process.exit(1);
}

const debris = require('./debris.js');

/* ---------------------------------------------------------------- */
/* helpers                                                           */
/* ---------------------------------------------------------------- */

function makeGrid(n, occupied, revision) {
  const cells = new Uint8Array(n * n);
  for (const idx of occupied) cells[idx] = 1;
  let count = 0;
  for (let i = 0; i < cells.length; i++) if (cells[i]) count++;
  return {
    n: n,
    size: 6,
    count: count,
    cells: cells,
    revision: revision || 0
  };
}

function sumCells(cells) {
  let s = 0;
  for (let i = 0; i < cells.length; i++) s += cells[i];
  return s;
}

function occupiedSet(cells) {
  const s = new Set();
  for (let i = 0; i < cells.length; i++) if (cells[i]) s.add(i);
  return s;
}

function assertMappingIntegrity(mapping, n, originalOccupied) {
  assert.equal(mapping.length, n * n, 'mapping length is n*n');
  const finalSet = new Set();
  for (let i = 0; i < mapping.length; i++) {
    const wasOccupied = originalOccupied.has(i);
    if (!wasOccupied) {
      assert.equal(mapping[i], -1, 'originally empty index maps to -1');
    } else {
      assert.ok(mapping[i] >= 0 && mapping[i] < n * n,
        'originally occupied index maps to a valid final index');
      assert.ok(!finalSet.has(mapping[i]), 'mapping is injective (no duplicates)');
      finalSet.add(mapping[i]);
    }
  }
  assert.equal(finalSet.size, originalOccupied.size,
    'mapping is surjective onto final occupied positions');
}

/* ---------------------------------------------------------------- */
/* 1. module surface                                                 */
/* ---------------------------------------------------------------- */

assert.equal(typeof debris.step, 'function', 'debris.step is a function');

/* ---------------------------------------------------------------- */
/* 2. zero components: no change, all -1                             */
/* ---------------------------------------------------------------- */

{
  const g = makeGrid(7, [], 0);
  const before = Uint8Array.from(g.cells);
  const mapping = debris.step(g);
  assert.ok(mapping instanceof Int32Array, 'step returns Int32Array');
  assert.equal(mapping.length, 49, 'mapping length is n*n');
  for (let i = 0; i < 49; i++) {
    assert.equal(mapping[i], -1, 'empty grid: all entries are -1');
  }
  assert.deepEqual(Array.from(g.cells), Array.from(before), 'cells unchanged');
  assert.equal(g.count, 0, 'count unchanged');
  assert.equal(g.revision, 0, 'revision unchanged on no-op');
}

/* ---------------------------------------------------------------- */
/* 3. one component: no change, mapping is identity for occupied     */
/* ---------------------------------------------------------------- */

{
  const g = makeGrid(7, [8, 9, 15], 5);
  const before = Uint8Array.from(g.cells);
  const origOcc = new Set([8, 9, 15]);
  const mapping = debris.step(g);
  assert.deepEqual(Array.from(g.cells), Array.from(before), 'cells unchanged');
  assert.equal(g.count, 3, 'count unchanged');
  assert.equal(g.revision, 5, 'revision unchanged on single-component no-op');
  assertMappingIntegrity(mapping, 7, origOcc);
  for (const idx of origOcc) {
    assert.equal(mapping[idx], idx, 'unmoved component: mapping[i] === i');
  }
}

/* ---------------------------------------------------------------- */
/* 4. basic two-component collapse + mapping                         */
/* ---------------------------------------------------------------- */

{
  // n=7. A at (1,1)=8, B at (1,5)=12.
  // Overall centroid: col=(1+5)/2=3, row=1. C=(3,1).
  // A centroid (1,1): dx=2, dy=0. x axis, +x. Target (1,2)=9. Free.
  // B centroid (5,1): dx=-2, dy=0. x axis, -x. Target (1,4)=11. Free.
  const g = makeGrid(7, [8, 12], 0);
  const origOcc = new Set([8, 12]);
  const mapping = debris.step(g);
  assert.equal(g.count, 2, 'count preserved');
  assert.equal(g.revision, 1, 'revision bumped exactly once');
  assert.equal(g.cells[9], 1, 'A moved to (1,2)');
  assert.equal(g.cells[11], 1, 'B moved to (1,4)');
  assert.equal(g.cells[8], 0, 'A old cell cleared');
  assert.equal(g.cells[12], 0, 'B old cell cleared');
  assertMappingIntegrity(mapping, 7, origOcc);
  assert.equal(mapping[8], 9, 'mapping[8] -> 9');
  assert.equal(mapping[12], 11, 'mapping[12] -> 11');
}

/* ---------------------------------------------------------------- */
/* 5. centroid pinning (failure case 1)                              */
/* ---------------------------------------------------------------- */

{
  // n=9. A: vertical domino at (1,1)=10, (2,1)=19.
  //       B: single cell at (5,4)=49.
  // Original centroid: col=(1+1+4)/3=2, row=(1+2+5)/3=8/3≈2.667.
  // A centroid: col=1, row=1.5. dx=1, dy=1.167. |dy|>|dx|, y axis, +y.
  //   A moves down: (2,1)=19, (3,1)=28. Overlap at 19 (own old cell, allowed).
  //   Clear 10. Buffer: 19, 28, 49.
  // B centroid: col=4, row=5.
  //   Under ORIGINAL centroid: dx=2-4=-2, dy=2.667-5=-2.333. |dy|>|dx|, y axis.
  //     B moves up to (4,4)=40.
  //   Under RECOMPUTED centroid (after A moved): col=2, row=10/3≈3.333.
  //     dx=-2, dy=3.333-5=-1.667. |dx|>|dy|, x axis. B would move left to 48.
  // Test pins the ORIGINAL centroid behaviour: B must move to 40, not 48.
  const g = makeGrid(9, [10, 19, 49], 0);
  const origOcc = new Set([10, 19, 49]);
  debris.step(g);
  assert.equal(g.cells[40], 1, 'B moved up to (4,4) under original centroid');
  assert.equal(g.cells[48], 0, 'B did NOT move left (recomputed centroid bug)');
  assert.equal(g.cells[19], 1, 'A cell at (2,1) still occupied');
  assert.equal(g.cells[28], 1, 'A cell at (3,1) occupied after move');
  assert.equal(g.cells[10], 0, 'A old cell (1,1) cleared');
  assert.equal(g.count, 3, 'count preserved');
  assert.equal(g.revision, 1, 'revision bumped once');
}

/* ---------------------------------------------------------------- */
/* 6. tie-break: x wins (failure case 2)                             */
/* ---------------------------------------------------------------- */

{
  // n=9. A at (1,1)=10, B at (5,5)=50.
  // Centroid: col=3, row=3.
  // A: dx=2, dy=2. Tie, x wins. +x. Target (1,2)=11. Free.
  // B: dx=-2, dy=-2. Tie, x wins. -x. Target (5,4)=49. Free.
  const g = makeGrid(9, [10, 50], 0);
  const origOcc = new Set([10, 50]);
  debris.step(g);
  assert.equal(g.cells[11], 1, 'A moved +x to (1,2)');
  assert.equal(g.cells[49], 1, 'B moved -x to (5,4)');
  assert.equal(g.cells[10], 0, 'A old cell cleared');
  assert.equal(g.cells[50], 0, 'B old cell cleared');
  // If y won the tie, A would be at 19 and B at 41.
  assert.equal(g.cells[19], 0, 'A did not move +y');
  assert.equal(g.cells[41], 0, 'B did not move -y');
  assert.equal(g.count, 2, 'count preserved');
  assert.equal(g.revision, 1, 'revision bumped once');
}

/* ---------------------------------------------------------------- */
/* 7. blocked-axis fallback (failure case 2)                         */
/* ---------------------------------------------------------------- */

{
  // n=9. A: horizontal domino at (4,1)=37, (4,2)=38.
  //       B: single cell at (4,4)=40.
  // Centroid: col=(1+2+4)/3=7/3≈2.333, row=4.
  // A centroid: col=1.5, row=4. dx=0.833, dy=0. x axis, +x.
  //   Target: (4,2)=38 (own), (4,3)=39 (empty). Legal. A moves to cols 2-3.
  // B centroid: col=4, row=4. dx=2.333-4=-1.667, dy=0. x axis, -x.
  //   Target: (4,3)=39. But A already moved there! Collision.
  //   Fallback: dy=0, so no y axis. B stalls.
  // This tests that a zero-delta axis is never tried as fallback.
  const g = makeGrid(9, [37, 38, 40], 0);
  const origOcc = new Set([37, 38, 40]);
  debris.step(g);
  // A moved to cols 2-3: cells at 38, 39.
  assert.equal(g.cells[38], 1, 'A cell at (4,2) occupied');
  assert.equal(g.cells[39], 1, 'A moved to (4,3)');
  assert.equal(g.cells[37], 0, 'A old cell (4,1) cleared');
  // B stalled at (4,4)=40 because x was blocked and y delta was 0.
  assert.equal(g.cells[40], 1, 'B stalled at original position');
  assert.equal(g.count, 3, 'count preserved');
  assert.equal(g.revision, 1, 'revision bumped once (A moved)');
}

/* ---------------------------------------------------------------- */
/* 8. own-old-cell overlap allowed (failure case 3)                  */
/* ---------------------------------------------------------------- */

{
  // n=9. A: horizontal domino at (4,1)=37, (4,2)=38.
  //       B: single cell at (4,6)=42.
  // Centroid: col=(1+2+6)/3=3, row=4.
  // A centroid: col=1.5, row=4. dx=1.5, dy=0. x axis, +x.
  //   Target: (4,2)=38 (own old cell), (4,3)=39 (empty).
  //   Own-old-cell overlap is ALLOWED. A moves to cols 2-3.
  // B centroid: col=6, row=4. dx=3-6=-3, dy=0. x axis, -x.
  //   Target: (4,5)=41. Empty. B moves to 41.
  const g = makeGrid(9, [37, 38, 42], 0);
  const origOcc = new Set([37, 38, 42]);
  debris.step(g);
  assert.equal(g.cells[38], 1, 'A: (4,2) still occupied (overlap with own old)');
  assert.equal(g.cells[39], 1, 'A moved to (4,3)');
  assert.equal(g.cells[37], 0, 'A old cell (4,1) cleared');
  assert.equal(g.cells[41], 1, 'B moved to (4,5)');
  assert.equal(g.cells[42], 0, 'B old cell cleared');
  assert.equal(g.count, 3, 'count preserved');
  assert.equal(g.revision, 1, 'revision bumped once');
}

/* ---------------------------------------------------------------- */
/* 9. collision with other component's moved cells (failure case 3)  */
/* ---------------------------------------------------------------- */

{
  // n=9. A: single cell at (4,1)=37.
  //       B: single cell at (4,3)=39.
  // Centroid: col=(1+3)/2=2, row=4.
  // A: dx=1, dy=0. x axis, +x. Target (4,2)=38. Empty. A moves to 38.
  // B: dx=-1, dy=0. x axis, -x. Target (4,2)=38. A already moved there!
  //   Collision with another component's already-moved cell. B stalls.
  const g = makeGrid(9, [37, 39], 0);
  const origOcc = new Set([37, 39]);
  debris.step(g);
  assert.equal(g.cells[38], 1, 'A moved to (4,2)');
  assert.equal(g.cells[37], 0, 'A old cell cleared');
  assert.equal(g.cells[39], 1, 'B stalled (collision with A moved cell)');
  assert.equal(g.count, 2, 'count preserved');
  assert.equal(g.revision, 1, 'revision bumped once (A moved)');
}

/* ---------------------------------------------------------------- */
/* 10. mapping bijection and -1 for empty (failure case 4)           */
/* ---------------------------------------------------------------- */

{
  // n=7. A: (1,1)=8, (1,2)=9. B: (5,5)=40.
  // Centroid: col=(1+2+5)/3=8/3≈2.667, row=(1+1+5)/3=7/3≈2.333.
  // A centroid: col=1.5, row=1. dx=1.167, dy=1.333. |dy|>|dx|, y axis, +y.
  //   A moves down: (2,1)=15, (2,2)=16. Old: 8,9. Clear 8,9. Set 15,16.
  // B centroid: col=5, row=5. dx=2.667-5=-2.333, dy=2.333-5=-2.667.
  //   |dy|>|dx|, y axis, -y. B moves up to (4,5)=33.
  const g = makeGrid(7, [8, 9, 40], 0);
  const origOcc = new Set([8, 9, 40]);
  const mapping = debris.step(g);
  assertMappingIntegrity(mapping, 7, origOcc);
  // Verify specific mappings.
  assert.equal(mapping[8], 15, 'mapping[8] -> 15 (A moved down)');
  assert.equal(mapping[9], 16, 'mapping[9] -> 16 (A moved down)');
  assert.equal(mapping[40], 33, 'mapping[40] -> 33 (B moved up)');
  // Verify empty cells map to -1.
  assert.equal(mapping[0], -1, 'empty cell maps to -1');
  assert.equal(mapping[7], -1, 'empty cell maps to -1');
  assert.equal(mapping[48], -1, 'empty cell maps to -1');
  assert.equal(g.count, 3, 'count preserved');
  assert.equal(g.revision, 1, 'revision bumped once');
}

/* ---------------------------------------------------------------- */
/* 11. revision/count discipline (failure case 5)                    */
/* ---------------------------------------------------------------- */

{
  // Multiple steps: revision increments exactly once per step with movement.
  // n=7, A at (1,1)=8, B at (1,5)=12.
  //   Step 1: overall centroid col 3 -> A to 9, B to 11 (revision 1).
  //   Step 2: cells 9,11 -> centroid col 3 -> A to 10; B's only nonzero axis
  //     (-x) targets 10, already taken by A's moved cell, and dy=0 forbids a
  //     fallback, so B stalls (revision 2).
  //   Step 3: cells 10,11 -> centroid col 3.5 -> each component's only nonzero
  //     axis points at the other component's cell and dy=0 forbids any
  //     fallback, so the contract mandates a stall: no movement, no bump.
  const g = makeGrid(7, [8, 12], 0);
  assert.equal(g.revision, 0, 'starts at revision 0');
  debris.step(g);
  assert.equal(g.revision, 1, 'first step with movement: revision 1');
  debris.step(g);
  assert.equal(g.revision, 2, 'second step with movement: revision 2');
  const stalled = Uint8Array.from(g.cells);
  debris.step(g);
  assert.equal(g.revision, 2, 'third step stalls: revision stays 2');
  assert.deepEqual(Array.from(g.cells), Array.from(stalled),
    'third step leaves the adjacent pair in place');
  assert.equal(g.count, 2, 'count never changes');
}

{
  // No-op step: revision does not increment.
  const g = makeGrid(7, [8], 10);
  debris.step(g);
  assert.equal(g.revision, 10, 'single component: no revision bump');
  assert.equal(g.count, 1, 'count unchanged');
}

{
  // Empty grid: no revision bump.
  const g = makeGrid(7, [], 5);
  debris.step(g);
  assert.equal(g.revision, 5, 'empty grid: no revision bump');
  assert.equal(g.count, 0, 'count unchanged');
}

/* ---------------------------------------------------------------- */
/* 12. determinism                                                   */
/* ---------------------------------------------------------------- */

{
  function run() {
    const g = makeGrid(9, [10, 19, 49], 0);
    debris.step(g);
    return {
      cells: Array.from(g.cells),
      count: g.count,
      revision: g.revision
    };
  }
  const a = run();
  const b = run();
  assert.deepEqual(a.cells, b.cells, 'deterministic cell state');
  assert.equal(a.count, b.count, 'deterministic count');
  assert.equal(a.revision, b.revision, 'deterministic revision');
}

console.log('debris collapse, mapping, centroid and revision OK');
