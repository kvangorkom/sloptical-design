// Toroids (row.Rx, as Zemax's Toroidal surface: R, k and asph in y make the y–z curve, swept about an axis parallel to
// the surface's y at Rx; 0: a cylinder): tracing, Zemax and Python I/O, and optimizeAsph's rx and ry.
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const deg = Math.PI / 180;

describe('tracing a toroid', () => {
  test('Rx = R (k 0) is the sphere', () => {
    const a = O.build([{ t: 10, ap: 10 }, surf({ type: 'mirror', R: -200, tilt: 5, t: -100 }), surf()]);
    const b = O.build([
      { t: 10, ap: 10 },
      surf({ type: 'mirror', R: -200, Rx: -200, tilt: 5, t: -100 }),
      surf(),
    ]);
    for (const [x, y] of [
      [3, 4],
      [-7, 2],
      [0, 0],
    ]) {
      const [p, q] = [a, b].map(S => O.trace(S, x, y, 0.5).at(-1).p);
      near(Math.hypot(...O.add(p, q, -1)), 0, 1e-10, `(${x}, ${y})`);
    }
  });

  test('rays land on the sag, and reflect about its normal (finite differences)', () => {
    for (const Rx of [-150, 0, 300]) {
      const rows = [
        { t: 10, ap: 10 },
        surf({ type: 'mirror', R: -200, k: -0.6, Rx, asph: { 4: 1e-7, 6: -2e-11 }, d: 15, tilt: 4, t: -80 }),
        surf(),
      ];
      const S = O.build(rows);
      const s = S[0];
      const z = (x, y) => O.sagXY(s, x, y);
      for (const [px, py] of [
        [0, 0],
        [3, 5],
        [-7, 2],
        [6, -7],
      ]) {
        const [h] = O.trace(S, px, py, 0.5);
        const [x, y, zz] = O.toL(s, O.add(h.p, s.V, -1));
        near(z(x, y), zz, 1e-12, `Rx ${Rx}: on the surface`);
        const e = 1e-5;
        const N = O.unit([(z(x + e, y) - z(x - e, y)) / (2 * e), (z(x, y + e) - z(x, y - e)) / (2 * e), -1]);
        const D = O.toL(s, O.start(px, py, 0.5, 0).u);
        const R = O.add(D, N, -2 * O.dot(D, N));
        const out = O.toL(s, h.u);
        R.forEach((v, i) => near(v, out[i], 1e-9, `Rx ${Rx}: reflected`));
      }
    }
  });

  test('the sag is Zemax’s: R − √((R − zy)² − x²) about the axis at Rx, zy the y–z curve’s', () => {
    const s = O.build([
      { t: 10, ap: 10 },
      surf({ R: 80, k: -0.4, Rx: -120, asph: { 2: 1e-4, 4: 3e-7 } }),
      surf(),
    ])[0];
    const zy = y => (y * y) / 80 / (1 + Math.sqrt(1 - 0.6 * (y / 80) ** 2)) + 1e-4 * y ** 2 + 3e-7 * y ** 4;
    for (const [x, y] of [
      [5, 3],
      [-9, -6],
      [0, 8],
    ])
      near(O.sagXY(s, x, y), -120 + Math.sqrt((-120 - zy(y)) ** 2 - x * x), 1e-12, `(${x}, ${y})`);
  });

  test('a cylinder (Rx 0) focuses only in y', () => {
    const S = O.build([{ t: 10, ap: 10 }, surf({ type: 'mirror', R: -400, Rx: 0, t: 200 }), surf()]);
    const end = (x, y) => O.trace(S, x, y, 0).at(-1).p;
    near(end(8, 0)[0], 8, 1e-12, 'x unchanged');
    near(end(0, 2)[1], 0, 1e-4, 'y at the line focus');
  });

  test('a toroid never images perfectly (Stigmatic leaves it alone)', () => {
    const S = O.build([
      { t: 100, ap: 5 },
      surf({ type: 'mirror', R: -200, k: -1, Rx: -200, t: -100 }),
      surf(),
    ]);
    assert.equal(O.stigmatic(S, 0), false);
  });
});

describe('toroid I/O', () => {
  const rows = [
    { t: 100, ap: 10 },
    surf({ type: 'mirror', R: -200, k: -0.5, Rx: -180, asph: { 2: 1e-5, 4: 1e-8 }, d: 20, tilt: 3, t: -100 }),
    surf({ type: 'mirror', tilt: 20, t: 80 }),
    surf(),
  ];

  test('Zemax: written as TOROIDAL (PARM 1 the radius of rotation, 2 … the y², y⁴, … terms) and read back', () => {
    const txt = O.zemax(rows, { fields: [0, 1] });
    assert.match(
      txt,
      /TYPE TOROIDAL\r\n(?:.*\r\n){3}  PARM 1 -1\.8\d*e\+2\r\n  PARM 2 1\.0\d*e-5\r\n  PARM 3 1\.0\d*e-8/,
    );
    const im = O.fromZemax(txt);
    assert.deepEqual(im.warnings, []);
    const r = im.rows.find(q => 'Rx' in q);
    near(r.Rx, -180, 1e-9);
    const [a, b] = [rows, im.rows].map(R => O.trace(O.build(R), 2, 3, 0.7).at(-1).p);
    near(Math.hypot(...O.add(a, b, -1)), 0, 1e-9);
  });

  test('Zemax: in inches, and a radius of rotation of 0 is none (a cylinder)', () => {
    const txt = O.zemax(rows, {})
      .replace('UNIT MM', 'UNIT IN')
      .replace(/(TYPE TOROIDAL[^]*?PARM 1 )\S+/, '$10')
      .replace(/(TYPE TOROIDAL[^]*?PARM 3 )\S+/, '$11e-6');
    const r = O.fromZemax(txt).rows.find(q => 'Rx' in q);
    assert.equal(r.Rx, 0);
    near(r.asph[4], 1e-6 / 25.4 ** 3, 1e-20, 'the y⁴ term, in mm');
  });

  test('optiland scripts carry it (toroidal); batoid refuses it', () => {
    assert.match(
      O.toPython(rows, 'optiland'),
      /TORUS = \{0: \(-180, \[0\.00001, 1e-8\]\)\}[^]*surface_type="toroidal"/,
    );
    assert.match(O.toPython(rows, 'batoid'), /batoid has no toroid/);
  });
});

describe('optimizeAsph: a toroid’s radius of rotation', () => {
  test('a tilted spherical mirror made toroidal loses its astigmatism: Rx → R cos²θ', () => {
    const [R, th] = [-400, 15];
    const rows = [{ t: 100, ap: 5 }, surf({ type: 'mirror', R, Rx: R, tilt: th, t: 195 }), surf()]; // (f/20: little coma)
    const keep = JSON.stringify(rows);
    const o = O.optimizeAsph(rows, { vary: [{ ri: 1, rx: true }], fields: [0], refocus: true });
    assert.equal(JSON.stringify(rows), keep);
    near(o.rows[1].Rx, R * Math.cos(th * deg) ** 2, 0.02, 'Rx');
    assert.ok(o.after < o.before / 10, `${o.before} → ${o.after}`);
    assert.equal(o.rows[1].R, R, 'the y–z curve kept');
  });

  test('with the y–z curve’s terms as well it does better still', () => {
    const rows = [{ t: 100, ap: 15 }, surf({ type: 'mirror', R: -400, Rx: -400, tilt: 15, t: 195 }), surf()];
    const opt = vary => O.optimizeAsph(rows, { vary, fields: [0, 0.3], refocus: true });
    const rx = opt([{ ri: 1, rx: true }]);
    const both = opt([{ ri: 1, rx: true, p: [4, 6] }]);
    assert.ok(both.after < rx.after, `${rx.after} → ${both.after}`);
  });

  test('both radii: a tilted mirror focuses on a fixed plane in x and y, R → 2L / cos θ, Rx → 2L cos θ', () => {
    const [L, th] = [195, 15];
    const rows = [{ t: 100, ap: 5 }, surf({ type: 'mirror', R: -400, Rx: -400, tilt: th, t: L }), surf()]; // (f/20: little coma)
    const both = O.optimizeAsph(rows, { vary: [{ ri: 1, rx: true, ry: true }], fields: [0] });
    near(both.rows[1].R, (-2 * L) / Math.cos(th * deg), 0.05, 'R');
    near(both.rows[1].Rx, -2 * L * Math.cos(th * deg), 0.05, 'Rx');
    const rx = O.optimizeAsph(rows, { vary: [{ ri: 1, rx: true }], fields: [0] });
    assert.ok(both.after < rx.after / 3, `Rx alone ${rx.after}, both ${both.after}`);
  });

  test('R off the axis with the focal plane kept: its terms keep the slope where the axis ray lands; alone it can’t vary', () => {
    const rows = [
      { t: 100, ap: 8 },
      surf({ type: 'mirror', R: -400, k: -1, Rx: -390, d: 60, t: 190 }),
      surf(),
    ];
    const S0 = O.build(rows);
    const o = O.optimizeAsph(rows, { vary: [{ ri: 1, rx: true, ry: true, p: [4, 6] }], fields: [0, 0.2], hold: true });
    assert.notEqual(o.rows[1].R, -400, 'R varied');
    const S = O.build(o.rows);
    near(Math.hypot(...O.add(S[0].uOut, S0[0].uOut, -1)), 0, 1e-9, 'the axis ray leaves as before');
    near(Math.hypot(...O.add(S[1].P, S0[1].P, -1)), 0, 1e-6, 'the focal plane stays');
    assert.ok(o.after < o.before, `${o.before} → ${o.after}`);
    assert.throws(
      () => O.optimizeAsph(rows, { vary: [{ ri: 1, ry: true }], fields: [0], hold: true }),
      /holds the radius/,
    );
    for (const own of [{ solve: { R: { type: 'focus' } } }, { lock: { f1: { at: 'in' }, vary: ['R'] } }])
      assert.throws(
        () => O.optimizeAsph([rows[0], { ...rows[1], ...own }, rows[2]], { vary: [{ ri: 1, ry: true }] }),
        /solved or locked/,
      );
  });

  test('rx is only for a toroid', () => {
    const rows = [{ t: 100, ap: 15 }, surf({ type: 'mirror', R: -400, tilt: 15, t: 195 }), surf()];
    assert.throws(() => O.optimizeAsph(rows, { vary: [{ ri: 1, rx: true }] }), /not a toroid/);
  });
});
