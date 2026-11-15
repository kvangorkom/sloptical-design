// Optics held in the room through an edit (poseOf, placeRow, applySolves' place): Stigmatic's holding foci and foci
// following put the optics after the one edited back where they were, or carried along, rather than on the re-aimed axis.
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const mirror = o => surf({ type: 'mirror', ...o });
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const nearV = (a, b, tol, msg = '') => near(Math.hypot(...O.add(a, b, -1)), 0, tol, msg);

/** Each surface in `poses` from `from` on is where it has it: vertex and axis (and the rest of its frame in a planar
 *  design: in 3D a round surface's spin about its axis is only the clock's, which puts the beam's landing point on y). */
function same(rows, poses, from, tol = 1e-9) {
  const S = O.build(rows);
  const three = O.is3D(rows);
  for (const [ri, q] of poses) {
    if (ri < from) continue;
    const p = O.poseOf(S[ri - 1]);
    nearV(p.V, q.V, tol, `row ${ri} vertex`);
    p.F.forEach((f, k) => (k === 2 || !three) && nearV(f, q.F[k], tol, `row ${ri} axis ${k}`));
  }
}
const posesFrom = (rows, from) =>
  new Map(O.build(rows).flatMap((s, i) => (i + 1 >= from ? [[i + 1, O.poseOf(s)]] : [])));

describe('placing rows back where they were', () => {
  // a Cassegrain, then a fold, an off-axis paraboloid collimating, a lens and a plane
  const design = () => [
    { t: 100, ap: 20, R: 0 },
    mirror({ R: -400, k: -1, t: -150 }),
    mirror({ R: -150, k: -2.5, t: 250 }),
    mirror({ tilt: 30, t: 80 }),
    mirror({ R: -300, k: -1, d: 40, t: -120 }),
    surf({ R: 60, n: 1.5, t: 5 }),
    surf({ R: -60, t: 50 }),
    surf(),
  ];

  test('an upstream move leaves the rest in the room (planar)', () => {
    const rows = design();
    const poses = posesFrom(rows, 3);
    rows[1].t -= 2; // the secondary 2 mm closer
    rows[2].tilt = 0.4; // and turned: the beam after it re-aims
    const fails = O.applySolves(rows, { place: poses });
    assert.equal(fails.size, 0, [...fails].join());
    same(rows, poses, 3);
    assert.notEqual(rows[2].t, 250, 'the gap after it took up the move');
  });

  test('an off-axis segment lands elsewhere on its parent: the off-axis value follows, the parent stays', () => {
    const rows = design();
    const poses = posesFrom(rows, 4);
    const d0 = rows[4].d;
    rows[3].tilt += 0.5; // the fold turned: the beam lands elsewhere on the paraboloid
    O.applySolves(rows, { place: poses });
    same(rows, poses, 4);
    assert.ok(Math.abs(rows[4].d - d0) > 0.5, `${d0} → ${rows[4].d}`);
  });

  test('with the off-axis value as an angle, and a pivot (posed where it is, swing 0)', () => {
    const rows = design();
    O.offAxisAs(rows, 4, 'angle');
    rows[4].pivot = { at: 'coc', ref: rows[4].tilt };
    const poses = posesFrom(rows, 4);
    rows[3].tilt += 0.5;
    O.applySolves(rows, { place: poses });
    same(rows, poses, 4);
    assert.equal(rows[4].pivot.ref, rows[4].tilt);
  });

  test('in 3D: tilts out of the plane and a round parent’s clock', () => {
    const rows = design();
    rows[3].tiltY = 10;
    const poses = posesFrom(rows, 4);
    rows[3].tiltY = 10.4;
    rows[3].tilt = 30.3;
    O.applySolves(rows, { place: poses });
    same(rows, poses, 4);
  });

  test('carried: every pose moved rigidly, and the optics follow exactly', () => {
    const rows = design();
    const turn = v => O.turn(v, [1, 0, 0], 0.01);
    const Q = O.build(rows)[1].P;
    const poses = new Map(
      [...posesFrom(rows, 3)].map(([ri, p]) => [
        ri,
        { ...p, V: O.add(Q, turn(O.add(p.V, Q, -1))), F: p.F.map(turn) },
      ]),
    );
    rows[2].tilt = 0.29; // (about where the beam out turns by that much)
    O.applySolves(rows, { place: poses });
    same(rows, poses, 4, 1e-6);
  });

  test('a distance in that is solved is the solve’s: that row isn’t placed', () => {
    const rows = design();
    rows[6].solve = { t: { type: 'focus' } };
    const poses = posesFrom(rows, 3);
    rows[1].t -= 2;
    O.applySolves(rows, { place: poses });
    const S = O.build(rows);
    near(1 - rows[6].t * O.curv(S, 5, 1e-3), 0, 1e-5, 'the plane on the focus');
    same(rows, new Map([...poses].filter(([ri]) => ri < 7)), 3);
  });

  test('a mirror whose lock holds where it is placed keeps its shape, and the passes settle', () => {
    // a fold slid along the collimated beam shifts it across the paraboloid after it; held in the room, that still
    // focuses on the point its lock holds, the beam now landing elsewhere on it
    const rows = [
      { t: 100, ap: 10, R: 0 },
      mirror({ tilt: 45, t: 100 }),
      mirror({ R: -400, k: -1, d: 50, t: 200 }),
      surf(),
    ];
    const F = O.foci(O.build(rows)[1])[0];
    rows[2].lock = { f1: { at: 'pt', p: [F[1], F[2]] }, f2: { at: 'inf' }, vary: ['R', 'd'] };
    assert.equal(O.applySolves(rows).size, 0);
    const poses = posesFrom(rows, 2);
    rows[0].t += 3;
    const fails = O.applySolves(rows, { place: poses });
    assert.equal(fails.size, 0, [...fails].join());
    near(rows[2].R, -400, 1e-9);
    assert.ok(Math.abs(rows[2].d - 50) > 1, `d ${rows[2].d}`);
    same(rows, poses, 2, 1e-7);
  });
});
