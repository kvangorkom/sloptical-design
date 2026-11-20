// Spot size against wavelength (Optics.spotsVsLam, the Spot tab's plot): a singlet's colour at its focus for the primary
// wavelength, against the thin-pencil closed form. Run: node --test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const lam0 = O.LINES.d;
const [n0, V, R, t, a] = [1.5168, 64.17, 51.68, 3, 1]; // N-BK7-like plano-convex, f = R/(n − 1) = 100, f/50
const bfl = n => R / (n - 1) - t / n; // (curved side first: the back focal distance)
const rows = [
  { R: 0, t: 10, ap: a, lam: lam0 },
  surf({ R, n: n0, abbe: V, t }),
  surf({ t: bfl(n0) }),
  surf(),
];
const onImage = r => r[3]?.loc ?? null;

test('a singlet: sharp at the primary wavelength, blurred by its colour elsewhere, a disk of radius a Δ / f′', () => {
  const S = O.build(rows);
  const lams = [O.LINES.F, lam0, O.LINES.C, 0.45, 0.7];
  const sp = O.spotsVsLam(S, rows, lams, [0], a, 31, onImage, lam0);
  assert.equal(sp.length, lams.length);
  lams.forEach((l, k) => {
    const m = sp[k][0];
    const nl = O.nAt(n0, V, l, lam0);
    const ρ = (a * Math.abs(bfl(n0) - bfl(nl))) / bfl(nl); // (the marginal ray's slope, a / f′, times the defocus)
    if (l === lam0) return assert.ok(m.rms < 1e-4, `sharp at λ0: ${m.rms}`); // (spherical aberration alone, at f/50)
    // a uniform disk: RMS radius ρ/√2 (to 1–3.5%: the grid's sampling of it, and the lens's own spherical aberration,
    // which narrows the blur on one side of focus and widens it on the other)
    near(m.rms, ρ / Math.SQRT2, 0.04 * (ρ / Math.SQRT2), `λ ${l}`);
    near(m.rx, m.ry, 1e-12, 'round');
    assert.equal(m.n, O.grid(a, 31).length);
  });
  // at the primary wavelength: the same spot as the bundle traced as it is
  const direct = O.spot(O.bundle(S, a, 31, 0).map(onImage));
  for (const k of ['cx', 'cy', 'rms', 'rx', 'ry']) near(sp[1][0][k], direct[k], 1e-15, k);
});

test('fields side by side; nowhere to land is null', () => {
  const S = O.build(rows);
  const sp = O.spotsVsLam(S, rows, [0.5, 0.6], [0, 0.2], a, 11, onImage, lam0);
  assert.equal(sp[0].length, 2);
  assert.ok(sp[1][1].cy !== sp[1][0].cy, 'the off-axis field lands elsewhere');
  assert.deepEqual(O.spotsVsLam(S, rows, [0.5], [0], a, 11, () => null, lam0), [[null]]);
});
