// RMS spot sizes by Gaussian quadrature over the pupil (Optics.gaussPupil, quadSpot): exact for polynomial ray errors, where
// a square grid is a few % high and a hexapolar pattern's rim ring ~15%; spotsVsLam and optimizeAsph's RMS merit use it.
// Run: node --test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const mean = (P, f) => P.reduce((s, [x, y, w]) => s + w * f(x, y), 0);

test('gaussPupil: weights summing to 1, the disk’s means of polynomials to degree 4 rings − 2, symmetric about y', () => {
  for (const N of [3, 4, 6]) {
    const P = O.gaussPupil(2, N);
    assert.equal(P.length, 4 * N * N);
    near(mean(P, () => 1), 1, 1e-14, 'weights');
    // over a disk of radius a: mean ρ^2m = a^2m / (m + 1); odd terms 0
    for (let m = 1; 2 * m <= 4 * N - 2; m++)
      near(mean(P, (x, y) => (x * x + y * y) ** m) / 2 ** (2 * m), 1 / (m + 1), 1e-13, `N ${N}, ρ^${2 * m}`);
    near(mean(P, (x, y) => x ** 4 / 16), 1 / 8, 1e-13, 'x⁴');
    near(mean(P, (x, y) => x * x * y ** 3), 0, 1e-12, 'x²y³');
    // (past the degree it no longer is)
    const m = 2 * N;
    assert.ok(Math.abs(mean(P, (x, y) => (x * x + y * y) ** m) / 2 ** (2 * m) - 1 / (m + 1)) > 1e-9, `N ${N} past`);
    for (const [x, y, w] of P) assert.ok(P.some(q => near2(q, [-x, y, w])), 'mirrored in y');
  }
});
const near2 = (q, p) => q.every((v, k) => Math.abs(v - p[k]) < 1e-12);

// an ideal thin lens (f 100) in a collimated beam (a 10), the image plane δ past focus: every ray through the focus, so the
// blur is linear in the pupil, a uniform disk of radius a δ / f, RMS (a δ / f)/√2
const [f, a, δ] = [100, 10, 2];
const lens = (ap = 0) => [{ R: 0, t: 10, ap: a, lam: 0.5 }, surf({ type: 'paraxial', f, t: f + δ, ap }), surf()];
const onImage = r => r[2]?.loc ?? null;

test('quadSpot: a defocused ideal lens’s RMS exactly, where the 21 × 21 grid is high', () => {
  const S = O.build(lens());
  const q = O.quadSpot(S, 0, a, onImage);
  const exact = (a * δ) / f / Math.SQRT2;
  near(q.rms, exact, 1e-14, 'quadrature');
  near(q.rx, exact / Math.SQRT2, 1e-14, 'rx');
  assert.equal(q.n, 144);
  const grid = O.spot(O.bundle(S, a, 21, 0).map(onImage)).rms;
  assert.ok(grid > exact * 1.004, `grid ${grid} vs ${exact}`); // (0.5% for defocus alone; more for higher orders)
  // spotsVsLam: the quadrature's sizes, the grid's count
  const [[sp]] = O.spotsVsLam(S, lens(), [0.5], [0], a, 21, onImage, 0.5);
  assert.ok(sp.quad);
  near(sp.rms, exact, 1e-14, 'spotsVsLam');
  assert.equal(sp.n, O.grid(a, 21).length);
});

test('a ray lost: no quadrature (null), and spotsVsLam measures the grid that gets there', () => {
  const rows = lens(9.5); // (an aperture on the lens trims the pupil's rim)
  const S = O.build(rows);
  assert.equal(O.quadSpot(S, 0, a, onImage), null);
  const [[sp]] = O.spotsVsLam(S, rows, [0.5], [0], a, 21, onImage, 0.5);
  assert.ok(!sp.quad);
  const pts = O.bundle(S, a, 21, 0).map(onImage).filter(Boolean);
  near(sp.rms, O.spot(pts).rms, 1e-15, 'the grid’s');
  assert.equal(sp.n, pts.length);
});

test('optimizeAsph’s RMS merit is the quadrature’s: what it reports is the exact RMS of what it returns', () => {
  const rows = [
    { t: 50, ap: 10, lam: 0.5 },
    surf({ type: 'mirror', R: -400, tilt: 5, t: 200 }),
    surf(),
  ];
  const o = O.optimizeAsph(rows, { vary: [{ ri: 1, n: 3 }], fields: [0], lambda: 0.5, refocus: true });
  const S = O.build(o.rows);
  const q = O.quadSpot(S, 0, 10, r => r.at(-1).loc, 4);
  near(o.after, q.rms, 1e-12 * q.rms, 'its own rays');
  // and the converged RMS (a dense grid) agrees to its own sampling
  const dense = O.spot(O.bundle(S, 10, 301, 0).map(r => r.at(-1).loc)).rms;
  near(o.after, dense, 2e-3 * dense, 'dense grid');
});
