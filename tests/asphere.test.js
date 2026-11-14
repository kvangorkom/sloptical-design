// Extended aspheres (row.asph { p: Ap }: A1 r + A2 r² + A3 r³ + … on the conic's sag; an array is the even terms from r⁴): tracing, Zemax and Python I/O, and optimizeAsph.
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const lens = (asph, t = 95) => [
  { t: 0, ap: 12.5 },
  surf({ R: 60, n: 1.5168, abbe: 64.17, t: 8, ...(asph && { asph }) }),
  surf({ R: -400, t }),
  surf(),
];

describe('tracing an asphere', () => {
  test('no terms (or zeros) trace exactly as the conic', () => {
    const a = O.build(lens(null));
    const b = O.build(lens([0, 0]));
    for (const [x, y] of [
      [0, 5],
      [3, -9],
    ])
      assert.deepEqual(O.trace(b, x, y, 1), O.trace(a, x, y, 1));
  });

  test('rays land on the sag, and reflect about its normal (finite differences)', () => {
    const rows = [
      { t: 10, ap: 10 },
      surf({ type: 'mirror', R: -200, k: -1, d: 30, asph: [1e-7, -2e-11], t: -80 }),
      surf(),
    ];
    const S = O.build(rows);
    const s = S[0];
    const z = (x, y) => O.sag(s.c, s.k, x * x + y * y, s.A);
    for (const [px, py] of [
      [0, 0],
      [3, 5],
      [-7, 2],
      [0, -9.5],
    ]) {
      const [h] = O.trace(S, px, py, 0.5);
      const [x, y, zz] = O.toL(s, O.add(h.p, s.V, -1));
      near(z(x, y), zz, 1e-12, 'on the surface');
      const e = 1e-5;
      const N = O.unit([(z(x + e, y) - z(x - e, y)) / (2 * e), (z(x, y + e) - z(x, y - e)) / (2 * e), -1]);
      const D = O.toL(s, O.start(px, py, 0.5, 0).u);
      const R = O.add(D, N, -2 * O.dot(D, N));
      const out = O.toL(s, h.u);
      R.forEach((v, i) => near(v, out[i], 1e-9, 'reflected'));
    }
  });

  test('a sphere with its series terms reversed traces as the paraboloid', () => {
    const R = -500;
    const A = [-1 / (8 * R ** 3), -1 / (16 * R ** 5), -5 / (128 * R ** 7), -7 / (256 * R ** 9)]; // (sphere − paraboloid, to r¹⁰)
    const para = O.build([{ t: 10, ap: 25 }, surf({ type: 'mirror', R, k: -1, t: -250 }), surf()]);
    const asph = O.build([{ t: 10, ap: 25 }, surf({ type: 'mirror', R, asph: A, t: -250 }), surf()]);
    const a = O.trace(para, 0, 25, 0).at(-1).p;
    const b = O.trace(asph, 0, 25, 0).at(-1).p;
    near(Math.hypot(...O.add(a, b, -1)), 0, 1e-9);
  });

  test('foci are the conic’s; a mirror with terms never images perfectly', () => {
    const rows = [{ t: 100, ap: 5 }, surf({ type: 'mirror', R: -200, k: -1, t: -100 }), surf()];
    const S = O.build(rows);
    const Sa = O.build([rows[0], { ...rows[1], asph: [1e-9] }, rows[2]]);
    assert.deepEqual(O.foci(Sa[0]), O.foci(S[0]));
    assert.equal(O.stigmatic(S, 0), true);
    assert.equal(O.stigmatic(Sa, 0), false);
  });
});

describe('odd terms (an extended asphere)', () => {
  test('rays land on the sag, and refract about its normal (finite differences)', () => {
    const rows = [
      { t: 10, ap: 10 },
      surf({ R: 80, k: -0.5, asph: { 1: 2e-4, 3: -4e-6, 4: 1e-7, 5: 3e-9 }, n: 1.6, t: 50 }),
      surf(),
    ];
    const S = O.build(rows);
    const s = S[0];
    const z = (x, y) => O.sag(s.c, s.k, x * x + y * y, s.A);
    for (const [px, py] of [
      [3, 5],
      [-7, 2],
      [0, -9.5],
    ]) {
      const [h] = O.trace(S, px, py, 0.5);
      const [x, y, zz] = O.toL(s, O.add(h.p, s.V, -1));
      near(z(x, y), zz, 1e-12, 'on the surface');
      const e = 1e-6;
      const N = O.unit([(z(x + e, y) - z(x - e, y)) / (2 * e), (z(x, y + e) - z(x, y - e)) / (2 * e), -1]);
      const D = O.toL(s, O.start(px, py, 0.5, 0).u);
      const sin = Math.hypot(...O.cross(D, N)); // Snell: n sin θ kept, in the plane of D and N
      near(1.6 * Math.hypot(...O.cross(O.toL(s, h.u), N)), sin, 1e-8, 'refracted');
    }
  });

  test('an axicon (A1 alone) bends every ray by the same angle, and lets the one on its tip through', () => {
    const rows = [{ t: 10, ap: 10 }, surf({ asph: { 1: 0.05 }, n: 1.5, t: 0 }), surf({ t: 100 }), surf()];
    const S = O.build(rows);
    const dir = y => O.trace(S, 0, y, 0).at(-1).u;
    const a = Math.atan2(dir(2)[1], dir(2)[2]);
    for (const y of [1, 5, 9.5]) near(Math.atan2(dir(y)[1], dir(y)[2]), a, 1e-12, `at ${y}`);
    for (const y of [-1, -9]) near(Math.atan2(dir(y)[1], dir(y)[2]), -a, 1e-12, `at ${y}`);
    assert.ok(a < -0.02, `toward the axis: ${a}`);
    assert.deepEqual(dir(0), [0, 0, 1]);
  });

  test('the first saved form, [A4, A6, …], traces as { 4: A4, 6: A6 }', () => {
    const a = O.build(lens([2e-6, -3e-9]));
    const b = O.build(lens({ 4: 2e-6, 6: -3e-9 }));
    assert.deepEqual(O.trace(b, 0, 9, 1), O.trace(a, 0, 9, 1));
  });
});

describe('asphere I/O', () => {
  test('Zemax: written as EVENASPH and read back, tracing the same', () => {
    const rows = lens([2e-6, -3e-9, 1e-12]);
    const txt = O.zemax(rows, { fields: [0, 1] });
    assert.match(txt, /TYPE EVENASPH/);
    const im = O.fromZemax(txt);
    const r = im.rows.find(q => q.asph);
    [2e-6, -3e-9, 1e-12].forEach((v, i) => near(r.asph[2 * i + 4], v, Math.abs(v) * 1e-12));
    const a = O.trace(O.build(rows), 0, 10, 1).at(-1).p;
    const b = O.trace(O.build(im.rows), 0, 10, 1).at(-1).p;
    near(Math.hypot(...O.add(a, b, -1)), 0, 1e-9);
  });

  test('Zemax: odd terms written as ODDASPHE (PARM i the rⁱ term) and read back; an r² term kept', () => {
    for (const asph of [
      { 1: 1e-3, 2: 1e-4, 3: -2e-5, 4: 2e-6, 7: 1e-11 },
      { 2: 1e-4, 4: 2e-6 },
    ]) {
      const rows = lens(asph);
      const txt = O.zemax(rows, { fields: [0, 1] });
      assert.match(
        txt,
        asph[1] ? /TYPE ODDASPHE[^]*PARM 7 / : /TYPE EVENASPH\r\n(?:.*\r\n){3}  PARM 1 [^]*PARM 2 /,
      );
      const r = O.fromZemax(txt).rows.find(q => q.asph);
      assert.deepEqual(Object.keys(r.asph), Object.keys(asph));
      for (const p in asph) near(r.asph[p], asph[p], Math.abs(asph[p]) * 1e-12, `A${p}`);
    }
    const inches = O.zemax(lens({ 3: 1 }), {})
      .replace(/PARM 3 \S+/, 'PARM 3 1e-5')
      .replace('UNIT MM', 'UNIT IN');
    near(O.fromZemax(inches).rows.find(q => q.asph).asph[3], 1e-5 / 25.4 ** 2, 1e-20, 'the r³ term, in mm');
  });

  test('optiland scripts carry odd terms (odd_asphere, from r); batoid refuses them', () => {
    const rows = lens({ 3: 1e-5, 4: 2e-6 });
    assert.match(
      O.toPython(rows, 'optiland'),
      /ODD = \{0: \[0\.0, 0\.0, 0\.00001, 0\.000002\]\}[^]*odd_asphere/,
    );
    assert.match(O.toPython(rows, 'batoid'), /batoid has no odd asphere/);
  });

  test('batoid and optiland scripts carry the terms from r² on', () => {
    for (const lib of ['batoid', 'optiland'])
      assert.match(O.toPython(lens([2e-6, -3e-9]), lib), /ASPH = \{0: \[0\.0, 0\.000002, -3e-9\]\}/);
  });
});

describe('optimizeAsph', () => {
  test('a singlet’s front face solved to a perfect on-axis focus; the rows given are left as they were', () => {
    const rows = lens(null);
    const keep = JSON.stringify(rows);
    const o = O.optimizeAsph(rows, { vary: [{ ri: 1, n: 4 }], fields: [0], lambda: 0.55, refocus: true });
    assert.equal(JSON.stringify(rows), keep);
    assert.ok(o.before > 0.05, `before ${o.before}`);
    assert.ok(o.after < 1e-9, `after ${o.after}`);
    assert.deepEqual(Object.keys(o.rows[1].asph), ['4', '6', '8', '10']);
  });

  test('over fields and wavelengths it lowers the RMS spot (colour remains)', () => {
    const o = O.optimizeAsph(lens(null), {
      vary: [{ ri: 1, n: 4 }],
      fields: [0, 2],
      lambdas: [0.55, 0.486, 0.656],
      lambda: 0.55,
      refocus: true,
    });
    assert.ok(o.after < 0.8 * o.before, `${o.before} → ${o.after}`);
  });

  test('odd powers as well, by power: a singlet focused better than by even terms alone', () => {
    const run = p =>
      O.optimizeAsph(lens(null), { vary: [{ ri: 1, p }], fields: [0, 3], lambda: 0.55, refocus: true });
    const even = run([4, 6]);
    const odd = run([3, 4, 5, 6]);
    assert.deepEqual(Object.keys(odd.rows[1].asph), ['3', '4', '5', '6']);
    assert.ok(odd.after < even.after, `${even.after} → ${odd.after}`);
  });

  test('hold: an off-axis segment’s terms keep the axis ray, so the focal plane stays where it is', () => {
    const rows = [{ t: 100, ap: 10 }, surf({ type: 'mirror', R: -400, d: 60, t: 200 }), surf()];
    const img = R => O.build(R).at(-1).V;
    const opts = { vary: [{ ri: 1, p: [3, 4, 5, 6] }], fields: [0, 0.3] };
    const free = O.optimizeAsph(rows, opts);
    assert.ok(
      Math.hypot(...O.add(img(free.rows), img(rows), -1)) > 0.1,
      'unheld, the terms re-aim the image',
    );
    const held = O.optimizeAsph(rows, { ...opts, hold: true });
    near(Math.hypot(...O.add(img(held.rows), img(rows), -1)), 0, 1e-9, 'the image plane');
    const slope = A => Object.entries(A).reduce((t, [p, a]) => t + p * a * 60 ** (p - 1), 0);
    near(slope(held.rows[1].asph), 0, 1e-15, 'the terms’ slope where the axis ray lands');
    assert.ok(held.after < held.before, `${held.before} → ${held.after}`);
  });

  test('hold, on a toroid: Rx (its power across) brings the focus onto the plane kept', () => {
    const rows = [{ t: 100, ap: 10 }, surf({ type: 'mirror', R: -400, Rx: -400, d: 60, t: 200 }), surf()];
    const opts = { fields: [0, 0.3], hold: true };
    const terms = O.optimizeAsph(rows, { ...opts, vary: [{ ri: 1, p: [3, 4, 5, 6] }] });
    const both = O.optimizeAsph(rows, { ...opts, vary: [{ ri: 1, p: [3, 4, 5, 6], rx: true }] });
    assert.ok(both.after < terms.after / 3, `${terms.after} → ${both.after}`);
    near(
      Math.hypot(...O.add(O.build(both.rows).at(-1).V, O.build(rows).at(-1).V, -1)),
      0,
      1e-9,
      'the image plane',
    );
  });

  test('after a grating each wavelength is its own spot: the spectrum is kept, not squeezed', () => {
    const rows = [
      { t: 50, ap: 10, lam: 0.5 },
      surf({ type: 'mirror', tilt: 10, lines: 600, order: 1, t: 100 }),
      surf({ type: 'mirror', R: -400, tilt: 5, t: 200 }),
      surf(),
    ];
    const opts = {
      vary: [{ ri: 2, n: 3 }],
      fields: [0],
      lambdas: [0.5, 0.45, 0.55],
      lambda: 0.5,
      refocus: true,
    };
    const o = O.optimizeAsph(rows, opts);
    const spread = R => {
      const S = O.build(R);
      const y = l => O.trace(O.atWavelength(S, R, l, 0.5), 0, 0, 0).at(-1).loc[1];
      return y(0.55) - y(0.45);
    };
    near(spread(o.rows), spread(rows), 0.01 * spread(rows), 'spectrum');
    near(o.rows.at(-2).t, 200, 0.1, 'focus');
    assert.ok(o.after <= o.before, `${o.before} → ${o.after}`);
  });
});
