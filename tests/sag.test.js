// Surface sag and aspheric departure (Optics.sagMap, analysis.js): the Sag tab's map, cross-sections and reference fits,
// against closed forms and the fits' own guarantees. Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
/** The built surface of one row (a mirror unless said), after a collimated pupil. */
const one = o => O.build([{ R: 0, ap: 10, t: 100 }, surf({ type: 'mirror', ...o }), surf({})])[0];
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const finite = G => G.flat().filter(Number.isFinite);

describe('surface sag and departure', () => {
  test('a sphere: its own best-fit sphere, nothing departs; the sag is the sphere’s from the centre', () => {
    const s = one({ R: -300, ap: 20 });
    const m = O.sagMap(s, { ap: 20, ref: 'bfs' });
    near(m.fit.R, -300, 1e-6, 'R');
    assert.ok(m.pv < 1e-9 && m.rms < 1e-10, `departure ${m.pv}`);
    const { t, sag } = m.cuts.y;
    t.forEach((y, k) => near(sag[k], -(300 - Math.sqrt(300 * 300 - y * y)), 1e-12, `sag at ${y}`));
    near(m.sagPV, 300 - Math.sqrt(300 * 300 - 400), 1e-12, 'sag PV');
  });

  test('on axis, the sphere through the rim: through the vertex and the edge (CODE V’s), so 0 at both', () => {
    const R = 200;
    const a = 25;
    const s = one({ R, k: -1, ap: a });
    const m = O.sagMap(s, { ap: a, ref: 'edge' });
    const h = (a * a) / (2 * R); // the paraboloid's sag at the edge
    near(1 / m.fit.R, (2 * h) / (a * a + h * h), 1e-12, 'curvature through vertex and edge');
    for (const cut of [m.cuts.x, m.cuts.y]) {
      near(cut.dep[0], 0, 1e-12, 'edge');
      near(cut.dep.at(-1), 0, 1e-12, 'other edge');
      near(cut.dep[64], 0, 1e-15, 'vertex');
    }
    // between them the paraboloid lies ahead of that sphere (its r⁴ term steepens it toward the edge)
    assert.ok(
      m.cuts.y.dep.slice(1, 64).every(v => v > 0),
      'one-signed between vertex and edge',
    );
  });

  test('the best fits are best: the best-fit sphere beats the sphere through the rim, a paraboloid beats its base', () => {
    for (const o of [
      { R: -400, k: -1, d: 50, ap: 12, asph: { 4: 2e-9 } }, // an aspherized off-axis parabola
      { R: 250, k: -1.2, ap: 30, asph: { 4: -3e-9, 6: 1e-13 } }, // on axis
    ]) {
      const s = one(o);
      const at = ref => O.sagMap(s, { ap: o.ap, ref });
      assert.ok(at('bfs').rms <= at('edge').rms + 1e-12, 'sphere');
      if (o.k === -1) assert.ok(at('para').rms <= at('base').rms + 1e-12, 'paraboloid');
      assert.ok(
        at('para').rms <= at('bfs').rms + 1e-12,
        'a near-paraboloid: closer to a paraboloid than a sphere',
      );
    }
  });

  test('an off-axis parabola is its own best-fit paraboloid: its radius, off-axis distance and axis come back', () => {
    const s = one({ R: -400, k: -1, d: 50, ap: 12 });
    const m = O.sagMap(s, { ap: 12, ref: 'para' });
    near(m.fit.R, -400, 1e-6, 'R');
    near(m.fit.oad, 50, 1e-6, 'off-axis distance');
    near(m.fit.tilt, 0, 1e-6, 'axis');
    assert.ok(m.pv < 1e-9, `departure ${m.pv}`);
    // its best-fit sphere: between its sagittal and tangential radii there, R(1 + h²/R²)^½ and ^3/2
    const B = O.sagMap(s, { ap: 12, ref: 'bfs' });
    const q = 1 + (50 / 400) ** 2;
    assert.ok(-B.fit.R > 400 * Math.sqrt(q) && -B.fit.R < 400 * q ** 1.5, `BFS R ${B.fit.R}`);
    // and the departure from it is mostly astigmatism: the cuts along x and y bow opposite ways
    const mid = c => c.dep[64] - (c.dep[0] + c.dep.at(-1)) / 2;
    assert.ok(mid(B.cuts.x) * mid(B.cuts.y) < 0, 'saddle');
  });

  test('an off-axis patch of a sphere: its best-fit paraboloid sits on it, its axis along the sphere’s normal there', () => {
    const s = one({ R: -300, d: 60, ap: 15 });
    const m = O.sagMap(s, { ap: 15, ref: 'para' });
    near(m.fit.oad, 0, 0.5, 'centred on the patch');
    near(m.fit.tilt, (Math.asin(60 / 300) * 180) / Math.PI, 0.05, 'axis along the normal');
    near(m.fit.R, -300, 1, 'R');
    assert.ok(m.rms < 0.05e-3, `RMS ${m.rms}`);
  });

  test('from the base conic, the departure is the terms, normal to the conic', () => {
    const A4 = 1e-8;
    const R = 300;
    const s = one({ R, k: -0.5, ap: 20, asph: { 4: A4 } });
    const m = O.sagMap(s, { ap: 20, ref: 'base' });
    const { t, dep } = m.cuts.y;
    t.forEach((r, n) => {
      const sl = 2 * O.dsag(1 / R, -0.5, r * r) * Math.abs(r); // the conic's slope
      near(dep[n], (A4 * r ** 4) / Math.sqrt(1 + sl * sl), 1e-12, `at ${r}`);
    });
    near(m.fit.R, R, 0, 'R');
  });

  test('a toroid: from its base conic, the sweep; its best-fit sphere between its two radii', () => {
    const s = one({ R: -500, Rx: -520, ap: 15 });
    const B = O.sagMap(s, { ap: 15, ref: 'bfs' });
    assert.ok(-B.fit.R > 500 && -B.fit.R < 520, `BFS R ${B.fit.R}`);
    const m = O.sagMap(s, { ap: 15, ref: 'base' });
    m.cuts.y.dep.forEach(v => near(v, 0, 1e-12, 'along y: the y–z curve is the base'));
    const x = m.cuts.x.t.at(-1);
    near(
      m.cuts.x.dep.at(-1),
      -(x * x) / 2 / 520 + (x * x) / 2 / 500,
      2e-6,
      'along x: the difference in curvature',
    );
  });

  test('an off-axis ellipsoid: its best-fit off-axis conic (oap) is itself, k too; a paraboloid can’t be', () => {
    const s = one({ R: -400, k: -0.5, d: 60, ap: 15 });
    const m = O.sagMap(s, { ap: 15, ref: 'oap' });
    near(m.fit.R, -400, 1e-6, 'R');
    near(m.fit.k, -0.5, 1e-6, 'k');
    near(m.fit.oad, 60, 1e-4, 'off-axis distance');
    assert.ok(m.pv < 1e-10, `departure ${m.pv}`);
    assert.ok(O.sagMap(s, { ap: 15, ref: 'para' }).pv > 1e-5, 'a paraboloid leaves some');
  });

  test('a freeform: “ff” maps its own sag; the best-fit off-axis conic takes some of it (the part like a conic)', () => {
    const ff = { type: 'xy', norm: 15, c: { '2,1': 0.002, '0,3': -0.001 } };
    const s = one({ R: -400, k: -1, d: 60, ap: 15, ff });
    const own = O.sagMap(s, { ap: 15, ref: 'ff' });
    const { t, dep } = own.cuts.y;
    t.forEach((y, k) => near(dep[k], -0.001 * (y / 15) ** 3, 1e-12, `its sag at ${y}`));
    near(own.pv, 0.002, 1e-12, 'PV: ±0.001 at the rim along y');
    const oap = O.sagMap(s, { ap: 15, ref: 'oap' });
    assert.ok(oap.pv < own.pv && oap.pv > 1e-4, `oap ${oap.pv}`);
  });

  test('the grid: inside the aperture only (round or rectangular), about its centre; null where it can’t apply', () => {
    const s = one({ R: -400, k: -1, d: 50, ap: 12 });
    const m = O.sagMap(s, { ap: 6, apX: 10, ref: 'bfs', n: 21 });
    assert.equal(m.u.at(-1), 10);
    assert.equal(m.v.at(-1), 6);
    assert.equal(finite(m.dep).length, 21 * 21, 'a rectangle fills its grid');
    const c = O.sagMap(s, { ap: 12, ref: 'bfs', n: 21 });
    assert.ok(finite(c.dep).length < 21 * 21 * 0.8, 'a circle leaves the corners');
    near(c.sag[10][10], 0, 0, 'sag from the centre');
    // an aperture placed off the segment centre samples there
    const off = O.sagMap(s, { ap: 4, at: [0, 5], ref: 'bfs', n: 21 });
    near(off.sag[20][10], O.sagXY(s, 0, 59) - O.sagXY(s, 0, 55), 1e-12, 'about its own centre');
    assert.equal(O.sagMap(s, { ap: 0 }), null);
    assert.equal(
      O.sagMap(one({ R: 100, d: 30, oa: 'angle', ap: 5 }), { ap: 5 }),
      null,
      'a segment by its normal angle',
    );
  });
});
