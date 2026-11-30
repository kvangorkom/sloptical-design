// 3D envelope shapes (src/engine/shapes.js): boxes and cylinders in the world or riding on a surface's beam frame, per
// configuration, and the silhouette hull they are drawn with. Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const mirror = o => surf({ type: 'mirror', ...o });
const full = rows => rows.map((r, i) => (i ? surf(r) : { R: 0, ...r }));
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const nearV = (a, b, tol, msg = '') => near(Math.hypot(...O.add(a, b, -1)), 0, tol, msg);
const span = (pts, k) => Math.max(...pts.map(p => p[k])) - Math.min(...pts.map(p => p[k]));

// a paraboloid focusing a collimated beam, 3D (rolled), then a plane at its focus
const rows = full([
  { t: 100, ap: 10 },
  mirror({ name: 'OAP', R: -400, k: -1, d: 50, tilt: 4, tiltY: 9, clock: 30, t: 203.125 }),
  { name: 'Focus' },
]);
const S = O.build(rows);

describe('envelope shapes', () => {
  test('a box in the world: its corners, edges and centre', () => {
    const w = O.shapeWire({ type: 'box', size: [10, 20, 30], p: [1, 2, 3] }, rows, S);
    assert.equal(w.pts.length, 8);
    assert.equal(w.edges.length, 12);
    nearV(w.c, [1, 2, 3], 1e-12, 'centre');
    near(span(w.pts, 0), 10, 1e-12, 'x');
    near(span(w.pts, 1), 20, 1e-12, 'y');
    near(span(w.pts, 2), 30, 1e-12, 'z');
    for (const [a, b] of w.edges)
      assert.ok([10, 20, 30].some(L => Math.abs(Math.hypot(...O.add(a, b, -1)) - L) < 1e-9));
  });

  test('rot turns the box about its own centre: 90° about z swaps its x and y', () => {
    const w = O.shapeWire({ type: 'box', size: [10, 20, 30], p: [5, 0, 0], rot: [0, 0, 90] }, rows, S);
    nearV(w.c, [5, 0, 0], 1e-12, 'centre stays');
    near(span(w.pts, 0), 20, 1e-9, 'x');
    near(span(w.pts, 1), 10, 1e-9, 'y');
  });

  test('a cylinder riding on the beam leaving the OAP: its axis along the beam, from the hit point', () => {
    const sh = { type: 'cylinder', d: 40, L: 260, p: [0, 0, 130], at: { row: 'OAP' } };
    const w = O.shapeWire(sh, rows, S);
    const s = S[0];
    nearV(w.c, O.add(s.P, s.uOut, 130), 1e-9, 'centre: 130 mm down the beam');
    // every point is 20 mm from the beam's line
    for (const q of w.pts) {
      const v = O.add(q, s.P, -1);
      const along = O.dot(v, s.uOut);
      near(Math.hypot(...O.add(v, s.uOut, -along)), 20, 1e-9, 'radius');
      assert.ok(along > -1e-9 && along < 260 + 1e-9, 'within its length');
    }
    // the incoming frame instead: along the beam arriving
    const wi = O.shapeWire({ ...sh, at: { row: 'OAP', frame: 'in' } }, rows, S);
    nearV(wi.c, O.add(s.P, s.uIn, 130), 1e-9, 'frame in');
    // by index too
    nearV(O.shapeWire({ ...sh, at: { row: 1 } }, rows, S).c, w.c, 1e-12, 'row by index');
  });

  test('the pupil (row 0) is the design frame; a missing row or another configuration hides it', () => {
    const b = { type: 'box', size: [1, 1, 1], p: [0, 0, -50], at: { row: 0 } };
    nearV(O.shapeWire(b, rows, S).c, [0, 0, -50], 1e-12, 'pupil frame');
    assert.equal(O.shapeWire({ ...b, at: { row: 'Nowhere' } }, rows, S), null);
    assert.equal(O.shapeWire({ ...b, only: ['c2'] }, rows, S, 'c1'), null);
    assert.ok(O.shapeWire({ ...b, only: ['c2'] }, rows, S, 'c2'));
    assert.ok(O.shapeWire({ ...b, only: ['c2'] }, rows, S, null), 'a design without configurations shows it');
    assert.equal(
      O.shapeWire({ type: 'rect', w: 1, h: 1, z: 0, y: 0 }, rows, S),
      null,
      'flat shapes are the app’s',
    );
  });

  test('hull2: the silhouette of a box seen along x is its y–z rectangle', () => {
    const w = O.shapeWire({ type: 'box', size: [10, 20, 30] }, rows, S);
    const H = O.hull2(w.pts.map(p => [p[2], p[1]]));
    assert.equal(H.length, 4);
    const area = H.reduce((a, p, i) => a + (p[0] * H[(i + 1) % 4][1] - H[(i + 1) % 4][0] * p[1]) / 2, 0);
    near(area, 600, 1e-9, 'counter-clockwise, 20 × 30');
  });
});

// Sketched shapes (the app's rect, circle, line in the y–z plane) made 3D: a depth along x, an x, turns out of the plane.
describe('sketched shapes made 3D', () => {
  const box = { type: 'rect', z: 10, y: 5, w: 40, h: 20, t: 6, x: 3 };
  const spans = w => [0, 1, 2].map(k => span(w.pts, k));

  test('only a sketched shape with a depth (even 0) is 3D', () => {
    assert.ok(O.is3(box));
    assert.ok(O.is3({ ...box, t: 0 }));
    assert.ok(!O.is3({ type: 'rect', z: 0, y: 0, w: 1, h: 1 }));
    assert.ok(!O.is3({ type: 'box', size: [1, 1, 1], t: 1 }));
    assert.equal(O.sketchWire({ type: 'circle', z: 0, y: 0, d: 4 }), null);
  });

  test('a rectangle with a depth is a box: w along z, h along y, the depth along x, centred on (x, y, z)', () => {
    const w = O.sketchWire(box);
    assert.equal(w.pts.length, 8);
    assert.equal(w.edges.length, 12);
    nearV(w.c, [3, 5, 10], 1e-12, 'centre');
    spans(w).forEach((v, k) => near(v, [6, 20, 40][k], 1e-12, 'xyz'[k]));
  });

  test('without turns out of the plane, its face is the flat rectangle, in-plane angle and all', () => {
    const sh = { type: 'rect', z: 10, y: 5, w: 40, h: 20, a: 30, t: 0 };
    const t = (30 * Math.PI) / 180;
    // the app's corners (SH.at): u along the width, v along the height, turned counter-clockwise from z toward y
    const at = (u, v) => [0, 5 + u * Math.sin(t) + v * Math.cos(t), 10 + u * Math.cos(t) - v * Math.sin(t)];
    const want = [at(-20, -10), at(20, -10), at(20, 10), at(-20, 10)];
    const w = O.sketchWire(sh);
    assert.equal(w.pts.length, 4, 'a face only');
    w.pts.forEach((p, k) => nearV(p, want[k], 1e-12, `corner ${k}`));
  });

  test('tilt y swings the width out of the plane, tilt z then tips the height; the in-plane angle turns all of it last', () => {
    // a door: 90° about its own height axis puts the width along x and the depth along −z
    spans(O.sketchWire({ ...box, ry: 90 })).forEach((v, k) => near(v, [40, 20, 6][k], 1e-9, `ry ${'xyz'[k]}`));
    // a hatch: 90° about its own width axis puts the height along x
    spans(O.sketchWire({ ...box, rz: 90 })).forEach((v, k) => near(v, [20, 6, 40][k], 1e-9, `rz ${'xyz'[k]}`));
    // the door turned 90° in the plane: the width stays along x; height and depth turn from y, z to z, y
    spans(O.sketchWire({ ...box, ry: 90, a: 90 })).forEach((v, k) =>
      near(v, [40, 6, 20][k], 1e-9, `ry + a ${'xyz'[k]}`),
    );
    // the silhouette from the side turns rigidly with the in-plane angle (its area is kept)
    const side = sh => {
      const H = O.hull2(O.sketchWire(sh).pts.map(p => [p[2], p[1]]));
      return H.reduce((a, p, i) => a + (p[0] * H[(i + 1) % H.length][1] - H[(i + 1) % H.length][0] * p[1]) / 2, 0);
    };
    const tilted = { ...box, ry: 25, rz: 40 };
    near(side({ ...tilted, a: 0 }), side({ ...tilted, a: 63 }), 1e-9, 'side area');
    // turns are about the centre
    nearV(O.sketchWire(tilted).c, [3, 5, 10], 1e-12, 'centre stays');
    nearV(
      O.sketchWire(tilted).pts.reduce((a, p) => O.add(a, p, 1 / 8), [0, 0, 0]),
      [3, 5, 10],
      1e-12,
      'corners about it',
    );
  });

  test('a circle with a depth is a cylinder about x; tilted, its axis turns', () => {
    const c = { type: 'circle', z: 0, y: 2, d: 30, t: 12, x: -4, ry: 30, rz: 20 };
    const w = O.sketchWire(c);
    assert.equal(w.pts.length, 96);
    const M = O.sketchTurn(0, 30, 20);
    const ax = [M[0][0], M[1][0], M[2][0]]; // its own x, the cylinder's axis
    for (const q of w.pts) {
      const v = O.add(q, [-4, 2, 0], -1);
      const along = O.dot(v, ax);
      near(Math.hypot(...O.add(v, ax, -along)), 15, 1e-9, 'radius');
      near(Math.abs(along), 6, 1e-9, 'on an end');
    }
  });

  test('a line with a depth is a panel: its length from end to end, its depth along x', () => {
    const w = O.sketchWire({ type: 'line', z: 0, y: 0, z2: 30, y2: 40, t: 8, x: 1 });
    assert.equal(w.pts.length, 4);
    assert.equal(w.edges.length, 4);
    nearV(w.c, [1, 20, 15], 1e-12, 'its middle');
    for (const [a, b] of w.edges) assert.ok([8, 50].some(L => Math.abs(Math.hypot(...O.add(a, b, -1)) - L) < 1e-9));
    nearV(w.pts[0], [-3, 0, 0], 1e-12, 'start, near side');
    nearV(w.pts[3], [5, 40, 30], 1e-12, 'end, far side');
    // without a depth: the line itself
    const l = O.sketchWire({ type: 'line', z: 0, y: 0, z2: 30, y2: 40, t: 0 });
    assert.equal(l.edges.length, 1);
  });
});
