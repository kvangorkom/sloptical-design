// optimizeAsph by 'wfe': the RMS wavefront error of the beam arriving at a surface (the WFE tab's measure) as the merit;
// closed forms, perfect conics reached by terms, a surface before the last, configurations, hold, and R varied with a
// freeform on a round surface.
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const dist = (p, q) => Math.hypot(...O.add(p, q, -1));
/** A sphere mirror (R −200, f 100) in a collimated beam of radius a, and the plane at t past it. */
const sphere = (o = {}, t = 100, a = 10) => [
  { t: 50, ap: a },
  surf({ type: 'mirror', R: -200, t, ...o }),
  surf({}),
];
/** The WFE as optimizeAsph measures it, nothing varied. */
const wfe = (rows, o = {}) =>
  O.optimizeAsph(rows, { vary: [{ ri: 1, p: [4] }], by: 'wfe', iters: 0, ...o }).before;
/** An off-axis segment of a sphere (d 60 on its parent) with an XY freeform, focusing a collimated beam. */
const oap = (o = {}) => [
  { t: 100, ap: 10 },
  surf({ type: 'mirror', R: -400, d: 60, t: 200, ff: { type: 'xy', norm: 10, c: {} }, ...o }),
  surf({}),
];

describe('optimizeAsph by the wavefront error', () => {
  test('a sphere in a collimated beam: W040/√180 (balanced primary spherical), wherever the plane after it', () => {
    const W040 = 10 ** 4 / (4 * 200 ** 3); // (mm: twice the sphere's departure from the paraboloid, a⁴/8R³)
    for (const t of [100, 60, 140])
      near(wfe(sphere({}, t)), W040 / Math.sqrt(180) / 0.55e-3, 2e-3 * 0.0424, `t ${t}`);
    assert.ok(wfe(sphere({ k: -1 })) < 1e-8, 'the paraboloid: none');
  });

  test('as the WFE tab measures it: the RMS of wavefrontIn’s OPD over a dense pupil grid', () => {
    const rows = sphere({}, 100, 15);
    const S = O.build(rows);
    for (const f of [0, 0.5]) {
      const w = O.wavefrontIn(S, O.bundle(S, 15, 41, f), 1);
      const m = w.opd.reduce((s, v) => s + v, 0) / w.opd.length;
      const rms = Math.sqrt(w.opd.reduce((s, v) => s + (v - m) ** 2, 0) / w.opd.length) / 0.55e-3;
      near(wfe(rows, { fields: [f] }), rms, 0.01 * rms, `field ${f}°`);
    }
  });

  test('terms A4–A10 on the sphere converge to the paraboloid’s: −1/8R³, −1/16R⁵', () => {
    const o = O.optimizeAsph(sphere(), { vary: [{ ri: 1, n: 4 }], by: 'wfe' });
    assert.equal(o.units, 'waves');
    assert.equal(o.wfeAt, 2);
    assert.ok(o.after < 1e-7, `${o.before} → ${o.after} waves`);
    near(o.rows[1].asph[4], -1 / (8 * (-200) ** 3), 1e-5 / (8 * 200 ** 3), 'A4');
    near(o.rows[1].asph[6], -1 / (16 * (-200) ** 5), 0.01 / (16 * 200 ** 5), 'A6');
    near(wfe(o.rows), o.after, 1e-12, 'as it says');
  });

  test('at a surface before the last: a fold flat between adds nothing; a surface nothing varied comes before is refused', () => {
    const rows = [
      { t: 50, ap: 10 },
      surf({ type: 'mirror', R: -200, t: 40 }),
      surf({ type: 'mirror', tilt: 30, t: 60 }),
      surf({}),
    ];
    near(wfe(rows, { wfeAt: 2 }), wfe(rows), 1e-4 * wfe(rows), 'at the flat, as at the focus');
    const o = O.optimizeAsph(rows, { vary: [{ ri: 1, n: 3 }], by: 'wfe', wfeAt: 2 });
    assert.ok(o.after < 1e-5 * o.before, `${o.before} → ${o.after}`);
    assert.throws(
      () => wfe(rows, { vary: [{ ri: 2, p: [4] }], wfeAt: 2 }),
      /nothing varied comes before surface 2/,
    );
    assert.throws(() => wfe(rows, { wfeAt: 4 }), /no surface 4/);
    assert.throws(() => wfe(rows, { along: 'x' }), /round/);
    // rays need only get to the surface measured: an aperture past it stops none of them
    rows[3].ap = 0.01;
    assert.equal(O.optimizeAsph(rows, { vary: [{ ri: 1, n: 3 }], by: 'wfe', wfeAt: 2, iters: 2 }).lost, 0);
  });

  test('over configurations: the RMS over both, each through the same terms; weights by wavelength', () => {
    const rows = sphere();
    const both = wfe(rows, { configs: [{ rows: sphere(), fields: [0.2] }] });
    const [a, b] = [wfe(rows), wfe(rows, { fields: [0.2] })];
    near(both, Math.sqrt((a * a + b * b) / 2), 1e-12, 'the RMS of the two');
    const o = O.optimizeAsph(rows, {
      vary: [{ ri: 1, n: 4 }],
      by: 'wfe',
      configs: [{ rows: sphere(), fields: [0.2] }],
    });
    assert.equal(o.configs.length, 1);
    assert.equal(o.nb, 2);
    assert.ok(o.after < o.before / 2, `${o.before} → ${o.after}`);
    near(
      wfe(rows, { lambdas: [0.5, 0.6], weights: [1, 0] }),
      wfe(rows, { lambda: 0.5 }) / Math.sqrt(2),
      1e-12,
      'weights',
    );
  });

  test('off axis, hold: an XY freeform on a sphere’s segment makes it the off-axis paraboloid, the focal plane kept', () => {
    const rows = oap();
    assert.ok(wfe(oap({ k: -1 })) < 1e-7, 'the off-axis paraboloid: none');
    const S0 = O.build(rows);
    const o = O.optimizeAsph(rows, {
      vary: [{ ri: 1, ff: O.ffKeys('xy', { order: 4 }) }],
      by: 'wfe',
      hold: true,
    });
    const S1 = O.build(o.rows);
    assert.ok(o.after < 1e-4 * o.before, `${o.before} → ${o.after}`);
    near(dist(S0[1].P, S1[1].P), 0, 1e-9, 'the focal plane');
    near(dist(S0[0].uOut, S1[0].uOut), 0, 1e-12, 'the axis ray out');
    // with lost rays as a penalty (an aperture at the surface measured, inside the spot: those it stops at the start are
    // left out)
    const ap = oap();
    ap[2].ap = 0.12;
    const pen = O.optimizeAsph(ap, {
      vary: [{ ri: 1, ff: ['2,0', '0,2'] }],
      by: 'wfe',
      hold: true,
      lost: 'penalty',
    });
    assert.ok(pen.before < wfe(oap(), { hold: true }), 'fewer rays at the start');
    assert.ok(pen.after < pen.before / 5, `${pen.before} → ${pen.after}`);
    assert.equal(pen.lost, 0);
  });
});

describe('R varied with a freeform on a round surface', () => {
  test('hold: R moves, its quadratic (x² + y²: XY drops one of x², y²; Zernike drops defocus) is left out, the focal plane kept', () => {
    const rows = oap();
    const S0 = O.build(rows);
    const o = O.optimizeAsph(rows, {
      vary: [{ ri: 1, ff: O.ffKeys('xy', { order: 4 }), ry: true }],
      by: 'wfe',
      hold: true,
    });
    assert.equal(o.fixed.length, 1);
    assert.equal(o.fixed[0].ff.length, 1);
    assert.ok(['2,0', '0,2'].includes(o.fixed[0].ff[0]), o.fixed[0].ff[0]);
    assert.notEqual(o.rows[1].R, rows[1].R, 'R moved');
    near(dist(S0[1].P, O.build(o.rows)[1].P), 0, 1e-9, 'the focal plane');
    assert.ok(o.after < 1e-4 * o.before, `${o.before} → ${o.after}`);
    // in Zernikes, a round surface's R is defocus (Noll 4), not astigmatism (6), which a toroid's R in y would be
    const z = oap({ ff: { type: 'zern', norm: 10, c: {} } });
    const zo = O.optimizeAsph(z, {
      vary: [{ ri: 1, ff: O.ffKeys('zern', { order: 4 }), ry: true }],
      iters: 0,
    });
    assert.deepEqual(
      zo.fixed.map(f => f.ff.map(String)),
      [['4']],
    );
  });
});

describe('a plain conic’s R and k: making up for a plate in the diverging beam before it', () => {
  const [n, tp] = [1.5, 10];
  const sh = tp * (1 - 1 / n); // (how far the plate moves the source, paraxially)
  /** A point source 100 before the pupil (ap 12), a plate (or none) at the pupil, and an ellipsoid whose foci are 300
   *  (on the source, as the plate moves it) and 150 from its vertex, the image plane on the second. */
  const onAxis = (plate = true) => {
    const e = 150 / 450;
    return [
      { R: -100, t: 0, ap: 12 },
      surf({ t: tp, n: plate ? n : 1 }),
      surf({ t: 300 - 100 - tp + (plate ? sh : 0) }),
      surf({ type: 'mirror', R: -200, k: -e * e, t: 150 }),
      surf({}),
    ];
  };
  /** The same ellipsoid's segment at d 40, turned so its far focus is on the source (moved by the plate). */
  const offAxis = (plate = true) => {
    const rows = [
      { R: -100, t: 0, ap: 8 },
      surf({ t: tp, n: plate ? n : 1 }),
      surf({ t: 200 }),
      surf({ type: 'mirror', R: -200, k: -1 / 9, d: 40, t: 150 }),
      surf({}),
    ];
    const far = () => {
      const s = O.build(rows)[2];
      return O.foci(s).reduce((a, b) => (dist(a, s.P) > dist(b, s.P) ? a : b));
    };
    O.secant(
      t => {
        rows[3].tilt = t;
        return far()[1];
      },
      0,
      1,
    );
    rows[2].t += -100 + (plate ? sh : 0) - far()[2];
    return rows;
  };

  test('on axis: k makes up for the plate’s spherical aberration, as third order says; R and k for the spot', () => {
    assert.ok(wfe(onAxis(false), { vary: [{ ri: 3, p: [4] }] }) < 1e-7, 'without the plate: none');
    const rows = onAxis();
    // (k alone: the WFE doesn't see focus, so with R too, the two trade spherical along a line)
    const o = O.optimizeAsph(rows, { vary: [{ ri: 3, k: true }], by: 'wfe' });
    assert.ok(o.after < o.before / 100, `${o.before} → ${o.after} waves`);
    // the plate's W040 = t(n² − 1)u⁴/8n³ undone by the mirror's 2 Δsag = Δk c³h⁴/4 (u 0.12, h = 300 u, c = 1/200)
    const u = 0.12;
    const dk = (tp * (n * n - 1) * u ** 4) / (8 * n ** 3) / ((300 * u) ** 4 / (4 * 200 ** 3));
    near(o.rows[3].k - rows[3].k, dk, 0.1 * dk, 'Δk');
    const spot = O.optimizeAsph(rows, { vary: [{ ri: 3, ry: true, k: true }] });
    assert.ok(spot.after < spot.before / 100, `spot ${spot.before} → ${spot.after} mm`);
    near(spot.rows[3].k, o.rows[3].k, 0.05 * dk, 'the same k');
  });

  test('off axis, hold: R is solved from k, so the axis ray keeps its path; k alone can’t undo the plate there', () => {
    assert.ok(wfe(offAxis(false), { vary: [{ ri: 3, p: [4] }] }) < 1e-7, 'without the plate: none');
    const rows = offAxis();
    const S0 = O.build(rows);
    const o = O.optimizeAsph(rows, {
      vary: [{ ri: 3, ry: true, k: true, lim: { k: [-0.2, 0] } }],
      by: 'wfe',
      hold: true,
    });
    const S1 = O.build(o.rows);
    near(dist(S0[3].P, S1[3].P), 0, 1e-9, 'the image plane');
    near(dist(S0[2].uOut, S1[2].uOut), 0, 1e-12, 'the axis ray out');
    const slope = r => 40 / r.R / Math.sqrt(1 - (1 + r.k) * (40 / r.R) ** 2);
    near(slope(o.rows[3]), slope(rows[3]), 1e-12, 'the conic’s slope where the axis ray lands');
    // over a segment, Δk adds mostly astigmatism and coma about its centre: the plate's spherical needs terms
    assert.ok(o.after > 0.9 * o.before && o.after <= o.before, `${o.before} → ${o.after}`);
    assert.throws(
      () => wfe(rows, { vary: [{ ri: 3, k: true }], hold: true }),
      /unless its radius varies too/,
    );
  });

  test('k with the terms (or a freeform) is theirs: left as it is; a flat’s or a locked one’s refused', () => {
    const rows = onAxis();
    const o = O.optimizeAsph(rows, { vary: [{ ri: 3, k: true, n: 3 }], by: 'wfe' });
    assert.deepEqual(o.fixed, [{ ri: 3, k: true }]);
    assert.equal(o.rows[3].k, rows[3].k);
    assert.throws(() => wfe(rows, { vary: [{ ri: 2, k: true }] }), /conic constant of surface 2 can’t vary/);
    const locked = onAxis();
    locked[3].lock = { vary: ['R', 'k'] };
    assert.throws(() => wfe(locked, { vary: [{ ri: 3, k: true }] }), /can’t vary/);
  });
});
