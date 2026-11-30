// A Stigmatic mirror reshaped by its vertex (Optics.vertexTo): holding foci, the confocal conic with the vertex moved
// along the axis, met by the incoming beam where it now meets it; foci following, the conic through where the beam hits
// it with the vertex anywhere, its image moving. Each case is applied as the app does (a move along the incoming axis, or
// the image pin moved) and the lock's solve must give the conic asked for, still imaging perfectly.
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const mirror = o => surf({ type: 'mirror', ...o });
const dist = (a, b) => Math.hypot(...O.add(a, b, -1));
const nearV = (a, b, tol, msg) => assert.ok(dist(a, b) <= tol, `${msg}: ${dist(a, b)} off`);
/** The same two points, in either order (a null: at infinity). */
const sameFoci = (A, B, tol, msg) => {
  const d = (p, q) => (p && q ? dist(p, q) : p || q ? Infinity : 0);
  assert.ok(Math.min(d(A[0], B[0]) + d(A[1], B[1]), d(A[0], B[1]) + d(A[1], B[0])) <= tol, msg);
};

/** Lock row ri as Stigmatic holding foci does: its incoming focus and its image now (held), its shape solved. */
function lockStig(rows, ri) {
  const S = O.build(rows);
  const i = ri - 1;
  const fin = O.inFocus(S, i);
  const img = O.inFocus(S, i + 1);
  if (fin && img) O.offAxisAs(rows, ri, 'angle');
  const pin = Q => ({ at: 'pt', p: [Q[1], Q[2]] });
  rows[ri].lock = !fin ? { f1: pin(img), f2: { at: 'inf' } } : { f1: { at: 'in' }, f2: pin(img) };
  rows[ri].lock.vary = O.stigVary(rows, ri);
  assert.equal(O.applySolves(rows).size, 0);
  assert.ok(O.stigmatic(O.build(rows), i), 'imaging perfectly');
}
/** A collimated beam onto an off-axis paraboloid, then a mirror reimaging its focus: an ellipsoid (R > 0 here) or a
 *  hyperboloid (R < 0), locked. */
function design(R) {
  const rows = [
    { t: 100, ap: 5, R: 0 },
    mirror({ R: -400, k: -1, d: 60, t: -350 }),
    mirror({ R, tilt: 8, t: 200 }),
    surf(),
  ];
  lockStig(rows, 2);
  return rows;
}
const pt = Q => [Q[1], Q[2]];
/** The lock's pin on the image: the one not on the incoming focus (the lock swaps them for a hyperboloid's far branch). */
const imgPin = L => (L.f1?.at === 'in' ? 'f2' : 'f1');

describe('a mirror reshaped by its vertex (vertexTo)', () => {
  for (const [kind, R] of [
    ['ellipsoid', 150],
    ['hyperboloid', -150],
  ]) {
    test(`holding foci, a ${kind}: the confocal conic with the vertex moved along its axis`, () => {
      const rows = design(R);
      const S = O.build(rows);
      const s = S[1];
      assert.ok(R > 0 ? s.k > -1 : s.k < -1, `a ${kind} (k ${s.k})`);
      const F = O.foci(s);
      const stay = O.vertexTo(S, 1, s.V, 'hold');
      nearV(stay.hit, s.P, 1e-9, 'the vertex where it is: the mirror where it is');
      // the pointer off the axis too: only its move along the axis counts
      const W = O.add(O.add(s.V, s.ez, R > 0 ? -4 : 3), s.ey, 7);
      const res = O.vertexTo(S, 1, W, 'hold');
      nearV(res.V, O.add(s.V, s.ez, R > 0 ? -4 : 3), 1e-9, 'the vertex asked for');
      const moved = O.moveOptic(rows, 1, res.hit, { along: true });
      assert.equal(O.applySolves(moved).size, 0);
      const S2 = O.build(moved);
      nearV(S2[1].V, res.V, 1e-6, 'the vertex');
      nearV(S2[1].P, res.hit, 1e-9, 'where the beam meets it');
      sameFoci(O.foci(S2[1]), F, 1e-6, 'the foci held');
      assert.ok(O.stigmatic(S2, 1), 'still imaging perfectly');
      assert.notEqual(moved[2].R, rows[2].R, 'reshaped');
    });

    test(`foci following, a ${kind}: the mirror stays, the vertex goes anywhere, its image moves`, () => {
      const rows = design(R);
      const S = O.build(rows);
      const s = S[1];
      const img = O.inFocus(S, 2);
      nearV(O.vertexTo(S, 1, s.V, 'follow').image, img, 1e-6, 'the vertex where it is: the image where it is');
      const W = O.add(O.add(s.V, s.ez, 5), s.ey, -6);
      const res = O.vertexTo(S, 1, W, 'follow');
      const next = structuredClone(rows);
      next[2].lock[imgPin(next[2].lock)] = { at: 'pt', p: pt(res.image) };
      assert.equal(O.applySolves(next).size, 0);
      const S2 = O.build(next);
      nearV(S2[1].P, s.P, 1e-9, 'where the beam hits it');
      nearV(S2[1].V, W, 1e-6, 'the vertex under the pointer');
      sameFoci(O.foci(S2[1]), [O.inFocus(S, 1), res.image], 1e-6, 'its foci: the incoming focus and the new image');
      assert.ok(O.stigmatic(S2, 1), 'still imaging perfectly');
    });
  }

  test('a paraboloid facing a collimated beam: holding, its focus stays; following, its axis stays along the beam', () => {
    const rows = design(150);
    const S = O.build(rows);
    const s = S[0];
    lockStig(rows, 1);
    const hold = O.vertexTo(S, 0, O.add(s.V, s.ez, 10), 'hold');
    const moved = O.moveOptic(rows, 0, hold.hit, { along: true });
    O.applySolves(moved);
    const S2 = O.build(moved);
    nearV(S2[0].V, hold.V, 1e-6, 'holding: the vertex');
    nearV(O.foci(S2[0])[0], O.foci(s)[0], 1e-6, 'holding: the focus');
    const W = O.add(O.add(s.V, s.ez, 6), s.ey, 4);
    const fol = O.vertexTo(S, 0, W, 'follow');
    const next = structuredClone(rows);
    next[1].lock.f1 = { at: 'pt', p: pt(fol.image) };
    O.applySolves(next);
    const S3 = O.build(next);
    nearV(S3[0].P, s.P, 1e-9, 'following: where the beam hits it');
    nearV(S3[0].V, W, 1e-6, 'following: the vertex');
    nearV(O.foci(S3[0])[0], fol.image, 1e-6, 'following: its focus, the image');
    assert.equal(S3[0].k, -1);
  });

  test('a paraboloid collimating stays one, following: the pointer turns its axis, and the beam out with it', () => {
    const rows = [
      { t: 100, ap: 5, R: 0 },
      mirror({ R: -400, k: -1, d: 60, t: -350 }),
      mirror({ R: 150, k: -1, tilt: 8, t: 200 }),
      surf(),
    ]; // (locked as Stigmatic locks one: collimating along the beam out it has now)
    rows[2].lock = { f1: { at: 'in' }, f2: { at: 'inf', u: [...O.build(rows)[1].uOut] } };
    rows[2].lock.vary = O.stigVary(rows, 2);
    assert.equal(O.applySolves(rows).size, 0);
    const S = O.build(rows);
    const s = S[1];
    assert.ok(O.stigmatic(S, 1));
    const res = O.vertexTo(S, 1, O.add(s.V, s.ey, 0.5), 'follow'); // (its vertex 10 mm from its focus, 560 from P)
    const next = structuredClone(rows);
    const u0 = next[2].lock.f2.u; // (its direction to infinity, either way along the beam: kept so)
    next[2].lock.f2 = { at: 'inf', u: res.out.map(v => v * Math.sign(O.dot(u0, s.uOut))) };
    assert.equal(O.applySolves(next).size, 0);
    const S2 = O.build(next);
    nearV(S2[1].P, s.P, 1e-9, 'where the beam hits it');
    nearV(S2[1].V, res.V, 1e-6, 'the vertex');
    nearV(S2[1].uOut, res.out, 1e-9, 'collimated along the new axis');
    assert.ok(O.stigmatic(S2, 1));
  });

  test('no such conic: holding, a vertex past its focus; not a Stigmatic curved mirror at all', () => {
    const rows = design(150);
    const S = O.build(rows);
    const s = S[1];
    const [G1] = O.foci(s);
    const past = O.add(G1, s.ez, 1e-3 * Math.sign(O.dot(O.add(G1, s.V, -1), s.ez))); // (just beyond F1)
    assert.equal(O.vertexTo(S, 1, past, 'hold'), null);
    assert.equal(O.vertexTo(O.build([{ t: 10, ap: 5, R: 0 }, mirror({ tilt: 45 })]), 0, [0, 0, 10], 'hold'), null);
  });
});
