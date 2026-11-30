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
  // at the primary wavelength: the same spot as Gaussian quadrature over the pupil gives (quadSpot), all rays arriving
  const direct = O.quadSpot(S, 0, a, onImage);
  assert.ok(sp[1][0].quad);
  for (const k of ['cx', 'cy', 'rms', 'rx', 'ry']) near(sp[1][0][k], direct[k], 1e-15, k);
});

test('fields side by side; nowhere to land is null', () => {
  const S = O.build(rows);
  const sp = O.spotsVsLam(S, rows, [0.5, 0.6], [0, 0.2], a, 11, onImage, lam0);
  assert.equal(sp[0].length, 2);
  assert.ok(sp[1][1].cy !== sp[1][0].cy, 'the off-axis field lands elsewhere');
  assert.deepEqual(
    O.spotsVsLam(S, rows, [0.5], [0], a, 11, () => null, lam0),
    [[null]],
  );
});

test('FWHM from the profile: a defocused disk’s 2ρ, its line spread function’s √3 ρ; with diffraction, a sharp spot’s', () => {
  const S = O.build(rows);
  const nd = (h, v) => [v[0] * Math.abs(h.n), v[1] * Math.abs(h.n)];
  const on = r => r[3]?.loc && [...r[3].loc.slice(0, 2), ...nd(r[3], O.toL(S[2], r[3].u))];
  const l = 0.45;
  const nl = O.nAt(n0, V, l, lam0);
  const ρ = (a * Math.abs(bfl(n0) - bfl(nl))) / bfl(nl);
  const [[m], [m0]] = O.spotsVsLam(S, rows, [l, lam0], [0], a, 61, on, lam0, { fwhm: ['r', 'x', 'y'] });
  // a uniform disk: above half its peak all over (2ρ), seen edge on a semicircle, √(1 − x²) half high at √3/2 (to 3%: the
  // kernel's smoothing of its edge, and the lens's spherical aberration)
  near(m.fw.r, 2 * ρ, 0.03 * 2 * ρ, 'round');
  near(m.fw.x, Math.sqrt(3) * ρ, 0.03 * Math.sqrt(3) * ρ, 'x');
  near(m.fw.y, m.fw.x, 1e-4 * m.fw.x, 'y (up to binning)');
  near(m.na.x, (a * (nl - 1)) / R, 1e-3 * ((a * (nl - 1)) / R), 'the beam’s NA: a / f′');
  // diffraction limited (the primary wavelength's focus): the Gaussian of the Airy core's FWHM, 0.5145 λ/NA, and the line
  // spread function's, 0.5008 λ/NA
  const [[d]] = O.spotsVsLam(S, rows, [lam0], [0], a, 61, on, lam0, { fwhm: ['r', 'x'], diff: true });
  const NA = (a * (n0 - 1)) / R;
  near(d.fw.r, (0.5145 * lam0 * 1e-3) / NA, 0.01 * ((0.5145 * lam0 * 1e-3) / NA), 'the Airy core');
  near(d.fw.x, (0.5008 * lam0 * 1e-3) / NA, 0.01 * ((0.5008 * lam0 * 1e-3) / NA), 'across a line');
  assert.ok(m0.fw.r < 0.01 * d.fw.r, `geometrically, nearly a point: ${m0.fw.r}`);
  assert.equal(d.fg.x < 0.01 * d.fw.x, true, 'its geometric width alone');
});

test('the dispersion: a prism walks the image along y; the line spread along it, e', () => {
  // a 10° prism (n 1.5168, V 64.17) before an ideal lens f 100: the image walks f dδ/dλ along the dispersion
  const P = [
    { R: 0, t: 10, ap: a, lam: lam0 },
    surf({ n: n0, abbe: V, t: 5 }),
    surf({ tilt: 10, t: 20 }),
    { ...surf({ t: 100 }), type: 'paraxial', f: 100 },
    surf(),
  ];
  const S = O.build(P);
  const on = r => r[4]?.loc ?? null;
  const [[m]] = O.spotsVsLam(S, P, [0.5], [0], a, 21, on, lam0, { disp: true, fwhm: ['e'] });
  const dn = (O.nAt(n0, V, 0.5 * 1.0001, lam0) - O.nAt(n0, V, 0.5 * 0.9999, lam0)) / (2e-4 * 0.5); // dn/dλ (/µm)
  const n5 = O.nAt(n0, V, 0.5, lam0);
  const sinT = Math.sin((10 * Math.PI) / 180);
  const dδ = Math.abs(sinT * dn) / Math.sqrt(1 - (n5 * sinT) ** 2); // (out of the tilted face: n sin 10° = sin θ′)
  near(Math.hypot(...m.D), 100 * dδ, 1e-3 * 100 * dδ, 'f dδ/dλ');
  near(Math.abs(m.e[1]), 1, 1e-9, 'along y');
  near(m.re, m.ry, 1e-12, 'its RMS along e');
  assert.equal(m.fw.e, O.spotsVsLam(S, P, [0.5], [0], a, 21, on, lam0, { fwhm: ['y'] })[0][0].fw.y);
});
