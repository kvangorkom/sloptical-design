// Reordering rows (moveRows, moveRowsAll): a block of rows taken out and put in another gap, the gaps it leaves closed
// and the one it goes to split about it, so the optics after stay put along the axis.
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const nearV = (a, b, tol, msg = '') => near(Math.hypot(...O.add(a, b, -1)), 0, tol, msg);

// a plane, a lens (rows 2–3), two planes and an image
const design = () => [
  { t: 100, ap: 20, R: 0 },
  surf({ name: 'A', t: 50 }),
  surf({ name: 'L1', R: 60, n: 1.5, t: 5 }),
  surf({ name: 'L2', R: -60, t: 100 }),
  surf({ name: 'B', t: 200 }),
  surf({ name: 'C', t: 30 }),
  surf({ name: 'Img' }),
];
const names = rows => rows.slice(1).map(r => r.name);
/** Axis hit points of the rows (by name) in the system. */
const hits = rows => new Map(O.build(rows).map((s, i) => [rows[i + 1].name, s.P]));

describe('moveRows', () => {
  test('a single row moves into a gap, centred; the rest stay put', () => {
    const rows = design();
    const { rows: R, map } = O.moveRows(rows, [1], 4);
    assert.deepEqual(names(R), ['L1', 'L2', 'B', 'A', 'C', 'Img']);
    assert.deepEqual(map, [0, 4, 1, 2, 3, 5, 6]);
    const h0 = hits(rows);
    const h1 = hits(R);
    for (const n of ['L1', 'L2', 'B', 'C', 'Img']) nearV(h1.get(n), h0.get(n), 1e-9, n);
    near(h1.get('A')[2], h0.get('B')[2] + 100, 1e-9, 'A in the middle of the gap');
  });

  test('a lens moves as one, centred in the gap; downstream unchanged', () => {
    const rows = design();
    const { rows: R, note } = O.moveRows(rows, [2, 3], 4);
    assert.deepEqual(names(R), ['A', 'B', 'L1', 'L2', 'C', 'Img']);
    assert.equal(note, '');
    const h0 = hits(rows);
    const h1 = hits(R);
    for (const n of ['A', 'B', 'C', 'Img']) nearV(h1.get(n), h0.get(n), 1e-9, n);
    near(h1.get('L1')[2] - h0.get('B')[2], 97.5, 1e-9, 'before');
    near(h1.get('L2')[2] - h1.get('L1')[2], 5, 1e-12, 'thickness');
    near(R[4].t, 97.5, 1e-12, 'after');
  });

  test('a block longer than the gap pushes what follows on, half the gap either side', () => {
    const rows = design();
    const { rows: R } = O.moveRows(rows, [3, 4], 5); // L2 → B is 100 long, into the 30 gap (L1 → C closes)
    assert.deepEqual(names(R), ['A', 'L1', 'C', 'L2', 'B', 'Img']);
    near(R[3].t, 15, 1e-12);
    near(R[4].t, 100, 1e-12);
    near(R[5].t, 15, 1e-12);
    near(hits(R).get('Img')[2], hits(rows).get('Img')[2] + 100, 1e-9, 'pushed on by the block');
  });

  test('rows apart are gathered in order, keeping their offsets', () => {
    const rows = design();
    const { rows: R, map } = O.moveRows(rows, [1, 4], 5);
    assert.deepEqual(names(R), ['L1', 'L2', 'C', 'A', 'B', 'Img']);
    assert.deepEqual(map, [0, 4, 1, 2, 5, 3, 6]);
    near(R[4].t, 155, 1e-12, 'A → B as before'); // longer than the 30 gap: 15 either side
    const h0 = hits(rows);
    near(hits(R).get('L1')[2], h0.get('L1')[2], 1e-12, 'upstream rows stay');
  });

  test('to the end: the block keeps the gap it had before it', () => {
    const rows = design();
    const { rows: R } = O.moveRows(rows, [1], 6);
    assert.deepEqual(names(R), ['L1', 'L2', 'B', 'C', 'Img', 'A']);
    near(R[5].t, 100, 1e-12);
    near(R[6].t, 0, 1e-12);
  });

  test('a lens taken past a fold mirror keeps its thickness (distances run along the light); the fold and what follows stay put', () => {
    const rows = [
      { t: 50, ap: 20, R: 0 },
      surf({ name: 'L1', R: 120, n: 1.5, t: 6 }),
      surf({ name: 'L2', R: -120, t: 60 }),
      surf({ name: 'Fold', type: 'mirror', tilt: 45, t: 80 }),
      surf({ name: 'Plane', t: 60 }),
      surf({ name: 'Img' }),
    ];
    const { rows: R } = O.moveRows(rows, [1, 2], 4);
    assert.deepEqual(names(R), ['Fold', 'Plane', 'L1', 'L2', 'Img']);
    assert.deepEqual(
      R.map(r => r.t),
      [116, 80, 27, 6, 27, 0],
    );
    const h0 = hits(rows);
    const h1 = hits(R);
    for (const n of ['Fold', 'Plane', 'Img']) nearV(h1.get(n), h0.get(n), 1e-9, n);
  });

  test('a block moved across a mirror keeps its thicknesses (a prism after a fold, put before it)', () => {
    const rows = [
      { t: 50, ap: 5, R: 0 },
      surf({ name: 'Fold', type: 'mirror', tilt: 45, t: 40 }),
      surf({ name: 'P1', R: 80, n: 1.5, t: 4.75 }),
      surf({ name: 'P2', tilt: -20, n: 1.6, t: 0 }),
      surf({ name: 'P3', tilt: 20, n: 1.6, t: 4.75 }),
      surf({ name: 'P4', t: 30 }),
      surf({ name: 'Img' }),
    ];
    const { rows: R } = O.moveRows(rows, [2, 3, 4, 5], 0);
    assert.deepEqual(names(R), ['P1', 'P2', 'P3', 'P4', 'Fold', 'Img']);
    assert.deepEqual(
      R.slice(1, 5).map(r => r.t),
      [4.75, 0, 4.75, 20.25],
      'its own distances, centred in the 50 mm before the fold',
    );
    assert.equal(R[0].t, 20.25);
    near(R[5].t, 40 + 4.75 + 4.75 + 30, 1e-12, 'the gap it left, closed');
    const back = O.moveRows(R, [1, 2, 3, 4], 5).rows; // (and back after the fold: centred in its 79.5 mm)
    assert.deepEqual(names(back), ['Fold', 'P1', 'P2', 'P3', 'P4', 'Img']);
    assert.deepEqual(
      back.map(r => r.t),
      [50, 35, 4.75, 0, 4.75, 35, 0],
    );
  });

  test('references follow their rows; solves on split gaps are dropped', () => {
    const rows = design();
    rows[5].pivot = { at: 2, ref: 0 };
    rows[5].lock = { f1: { at: 3 }, f2: { at: 'pt', p: [0, 0, 0], space: 1 }, vary: ['R', 'tin'] };
    rows[1].solve = { t: { type: 'focus' } };
    rows[2].solve = { t: { type: 'focus' } };
    rows[4].solve = { t: { type: 'focus' } };
    const snap = JSON.stringify(rows);
    const { rows: R } = O.moveRows(rows, [2, 3], 0);
    assert.equal(JSON.stringify(rows), snap, 'input untouched');
    assert.deepEqual(names(R), ['L1', 'L2', 'A', 'B', 'C', 'Img']);
    const C = R[5];
    assert.equal(C.pivot.at, 1);
    assert.equal(C.lock.f1.at, 2);
    assert.equal(C.lock.f2.space, 0);
    assert.deepEqual(C.lock.vary, ['R', 'tin'], 'B → C untouched: still varied');
    assert.ok(R[1].solve.t, 'inside the lens: kept');
    assert.ok(!R[3].solve.t, 'A → B, merged: dropped');
    assert.ok(R[4].solve.t, 'B → C: kept');
  });

  test('the light left in another index gives a note', () => {
    const rows = design();
    const { note } = O.moveRows(rows, [2], 4); // L1 alone: glass after it
    assert.ok(note);
  });

  test('nothing to move, or no change: the rows as they were', () => {
    const rows = design();
    for (const [sel, after] of [
      [[0], 3],
      [[2, 3], 1],
      [[2, 3], 3],
    ]) {
      const { rows: R, map } = O.moveRows(rows, sel, after);
      assert.deepEqual(R, rows);
      assert.deepEqual(map, [0, 1, 2, 3, 4, 5, 6]);
    }
  });
});

describe('moveRowsAll', () => {
  test('two configurations reorder in both, each with its own distances', () => {
    const sys = { rows: design() };
    O.addConfig(sys); // the copy is active
    O.setIn(sys, 1, 'r4', 't', 300); // config 2: B → C is 300
    sys.rows = O.configRows(sys, 1);
    const snap = O.configRows(sys, 0);
    const h0 = [0, 1].map(ci => hits(O.configRows(sys, ci)));
    const { map } = O.moveRowsAll(sys, ['r2', 'r3'], 'r4');
    assert.deepEqual(map, [0, 1, 3, 4, 2, 5, 6]);
    assert.deepEqual(names(sys.rows), ['A', 'B', 'L1', 'L2', 'C', 'Img']);
    for (const ci of [0, 1]) {
      const R = O.configRows(sys, ci);
      assert.deepEqual(names(R), ['A', 'B', 'L1', 'L2', 'C', 'Img']);
      const h1 = hits(R);
      for (const n of ['A', 'B', 'C', 'Img']) nearV(h1.get(n), h0[ci].get(n), 1e-9, `config ${ci + 1} ${n}`);
      near(h1.get('L1')[2] - h1.get('B')[2], ci ? 147.5 : 97.5, 1e-9, `config ${ci + 1} centred`);
    }
    assert.ok(!O.variesByConfig(sys, 'r1', 't'), 'A → B is the same in both: still shared');
    assert.notDeepEqual(O.configRows(sys, 0), snap);
  });

  test('a row only one configuration has moves there alone', () => {
    const sys = { rows: design() };
    O.addConfig(sys);
    O.setMember(sys, 'r5', 0, false); // C only in config 2
    const before0 = O.configRows(sys, 0);
    O.moveRowsAll(sys, ['r5'], 'r1');
    assert.deepEqual(names(O.configRows(sys, 1)), ['A', 'C', 'L1', 'L2', 'B', 'Img']);
    assert.deepEqual(O.configRows(sys, 0), before0);
  });
});
