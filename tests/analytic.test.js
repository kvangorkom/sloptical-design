// Aberrations against closed forms: thin pencils along oblique chief rays (Coddington's equations: plates, prisms,
// spherical surfaces and mirrors, toroids), exact real rays (a plate's and a sphere's spherical aberration, prism
// deviation and anamorphic magnification, Cartesian surfaces, aspheres, toroidal fans), third-order coma, and
// uniaxial crystals (exact fans in verging beams, walk-off against field in collimated beams, a double pass by reflection,
// Wollaston and Rochon prisms), each over wavelength (Sellmeier terms through atWavelength) and field.
// References: Welford, Aberrations of Optical Systems (Coddington); Smith, Modern Optical Engineering; Schroeder,
// Astronomical Optics (coma); Born & Wolf §15 (uniaxial crystals); Dodge 1984 (MgF2). Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const rd = Math.PI / 180;
const LD = O.LINES.d;
const LAMS = [0.35, LD, 1.0, 1.6]; // µm
const BK7 = O.SELL['N-BK7'];
const SF11 = O.SELL['N-SF11'];
/** MgF2, Dodge (1984): Sellmeier terms [B, C (µm²)] of nₒ and nₑ. */
const dodge = c => c.map((v, i) => (i % 2 ? v * v : v));
const MGF2 = {
  o: dodge([0.48755108, 0.04338408, 0.39875031, 0.09461442, 2.3120353, 23.793604]),
  e: dodge([0.41344023, 0.03684262, 0.50497499, 0.09076162, 2.4904862, 23.771995]),
};
const nOf = (c, l) => O.sellN(c, l);

/** A direction's angle from z in the y–z plane (positive toward +y). */
const ang = v => Math.atan2(v[1], v[2]);
/** Refraction in the y–z plane: a ray at angle a meets a surface whose normal is at angle b, n1 → n2: its new angle. */
const snell = (a, b, n1, n2) => b + Math.asin((n1 * Math.sin(a - b)) / n2);
/** Turn row j (its tilt is from the ray arriving at it) until its normal is at angle a from row i's (y–z plane); with
 *  th, the distance after row i is set so the two faces, if parallel, are th apart along their normal. */
function face(rows, i, j, a = 0, th) {
  for (let k = 0; k < 8; k++) {
    const S = O.build(rows);
    rows[j].tilt += (ang(S[i - 1].ez) + a - ang(S[j - 1].ez)) / rd;
    if (th) rows[i].t = th / Math.abs(O.dot(S[i - 1].uOut, S[i - 1].ez));
  }
  const S = O.build(rows);
  near(ang(S[j - 1].ez) - ang(S[i - 1].ez), a, 1e-13, 'the faces as asked');
  return S;
}
/** Where the ray from pupil point (dx, dy) meets the chief ray of field f after surface m, along the chief ray from where
 *  it leaves surface m. */
function meet(S, f, dx, dy, m) {
  const c0 = O.trace(S, 0, 0, f, m).at(-1);
  const r = O.trace(S, dx, dy, f, m).at(-1);
  const c = O.cross(c0.u, r.u);
  return O.dot(O.cross(O.add(r.p, c0.p, -1), r.u), c) / O.dot(c, c);
}
/** The thin pencil about the chief ray of field f after surface m: its focus in y (the y–z plane) and in x, along the
 *  chief ray (the limit of vanishing pupil offsets: ±e averaged, then Richardson from e and 2e). */
function pencil(S, f = 0, m = S.length, e = 1e-4) {
  const at = (x, y) => (meet(S, f, x, y, m) + meet(S, f, -x, -y, m)) / 2;
  const lim = (x, y) => (4 * at(x, y) - at(2 * x, 2 * y)) / 3;
  return { y: lim(0, e), x: lim(e, 0) };
}
/** Where a ray from pupil point (px, py) crosses the axis (x = 0 or y = 0) after surface m, along z. */
function cross(S, px, py, f = 0, m = S.length) {
  const r = O.trace(S, px, py, f, m).at(-1);
  const k = px ? 0 : 1;
  return r.p[2] - (r.p[k] * r.u[2]) / r.u[k];
}
/** Coddington's equations through a surface between indices n1 → n2 met at incidence i (rad): a thin pencil's sagittal
 *  (s) and tangential (t) foci, distances along the ray (positive: after the surface), R the surface's radius (0: plane;
 *  positive: its centre after it). */
function codd({ s, t }, n1, n2, i, R = 0) {
  const r = Math.asin((n1 * Math.sin(i)) / n2);
  const P = R ? (n2 * Math.cos(r) - n1 * Math.cos(i)) / R : 0;
  return { s: n2 / (n1 / s + P), t: (n2 * Math.cos(r) ** 2) / ((n1 * Math.cos(i) ** 2) / t + P), r };
}
const go = (p, L) => ({ s: p.s - L, t: p.t - L });
/** Rows built at the d line with Sellmeier terms, and the surfaces at wavelength l. */
const at = (rows, l) => O.atWavelength(O.build(rows), rows, l, LD);

describe('thin pencils along an oblique chief ray (Coddington)', () => {
  test('a tilted plate in a converging beam: each focus by Coddington, astigmatism t sin²θ (n² − 1)/(n² − sin²θ)^3/2', () => {
    const th = 10;
    const F = 100;
    const gap = 20;
    for (const deg of [0, 15, 30, 45, 60]) {
      const rows = [
        { R: F, ap: 5, t: gap },
        surf({ n: nOf(BK7, LD), sell: BK7, tilt: deg }),
        surf({ t: 50 }),
        surf(),
      ];
      face(rows, 1, 2, 0, th);
      for (const l of LAMS) {
        const n = nOf(BK7, l);
        const θ = deg * rd;
        const S = at(rows, l);
        const p = pencil(S, 0, 2);
        const a = codd({ s: F - gap, t: F - gap }, 1, n, θ);
        const b = codd(go(a, th / Math.cos(a.r)), n, 1, a.r);
        const msg = `${deg}°, ${l} µm`;
        near(p.x, b.s, 1e-9, `${msg}: sagittal`);
        near(p.y, b.t, 1e-7, `${msg}: tangential`);
        const want = (th * Math.sin(θ) ** 2 * (n * n - 1)) / (n * n - Math.sin(θ) ** 2) ** 1.5;
        near(p.y - p.x, want, 1e-7, `${msg}: astigmatism`);
      }
    }
  });

  test('a prism in a converging beam, at minimum deviation and away from it: Coddington through both faces', () => {
    const F = 150;
    const gap = 20;
    const L = 12; // (the distance inside, along the axis ray)
    for (const [A, i1] of [
      [30, 10],
      [30, 27.5], // (minimum deviation at the d line)
      [45, 30],
      [45, 60],
    ]) {
      const rows = [
        { R: F, ap: 5, t: gap },
        surf({ n: nOf(SF11, LD), sell: SF11, tilt: i1, t: L }),
        surf({ t: 60 }),
        surf(),
      ];
      face(rows, 1, 2, -A * rd);
      for (const l of LAMS) {
        const n = nOf(SF11, l);
        const S = at(rows, l);
        const b1 = ang(S[0].ez);
        const b2 = ang(S[1].ez);
        const a1 = snell(0, b1, 1, n);
        const a2 = snell(a1, b2, n, 1);
        const inside = O.trace(S, 0, 0, 0, 2); // (at another wavelength the chief ray inside isn't the axis ray)
        near(ang(inside[1].u), a2, 1e-12, `${A}°/${i1}°, ${l} µm: the exit angle`);
        const Li = Math.hypot(...O.add(inside[1].p, inside[0].p, -1));
        const c1 = codd({ s: F - gap, t: F - gap }, 1, n, -b1);
        const c2 = codd(go(c1, Li), n, 1, a1 - b2);
        const p = pencil(S, 0, 2);
        near(p.x, c2.s, 1e-9, `${A}°/${i1}°, ${l} µm: sagittal`);
        near(p.y, c2.t, 1e-6, `${A}°/${i1}°, ${l} µm: tangential`);
      }
    }
  });

  test('a spherical surface, stop at it, collimated: s′ = n′R/(n′cos θ′ − cos θ), t′ = s′cos²θ′, for every field', () => {
    const R = 60;
    const rows = [{ R: 0, ap: 4, t: 0 }, surf({ R, n: nOf(BK7, LD), sell: BK7, t: 200 }), surf()];
    for (const l of LAMS) {
      const n = nOf(BK7, l);
      const S = at(rows, l);
      for (const deg of [0, 5, 10, 20, 30]) {
        const c = codd({ s: Infinity, t: Infinity }, 1, n, deg * rd, R);
        const p = pencil(S, deg, 1);
        near(p.x, c.s, 1e-8, `${deg}°, ${l} µm: sagittal`);
        near(p.y, c.t, 1e-7, `${deg}°, ${l} µm: tangential`);
        const q = pencil(S, [deg, 0], 1); // (a field in x: x is now the tangential direction)
        near(q.y, c.s, 1e-8, `[${deg}, 0]: sagittal`);
        near(q.x, c.t, 1e-7, `[${deg}, 0]: tangential`);
      }
    }
  });

  test('mirrors at the stop, collimated: t′ = R cos θ/2, s′ = Rₓ/(2 cos θ) — a sphere, a paraboloid, a toroid', () => {
    const R = 400;
    for (const [k, Rx] of [
      [0, 0],
      [-1, 0],
      [0, -R * Math.cos(12 * rd) ** 2],
      [-0.5, -1.3 * R],
    ]) {
      const S = O.build([
        { R: 0, ap: 4, t: 0 },
        surf({ type: 'mirror', R: -R, k, ...(Rx && { Rx }), t: 150 }),
        surf(),
      ]);
      const ρx = Rx ? -Rx : R;
      for (const deg of [0, 4, 12, 20]) {
        const θ = deg * rd;
        const p = pencil(S, deg, 1);
        const msg = `k ${k}, Rx ${Rx.toFixed(1)}, ${deg}°`;
        near(p.y, (R * Math.cos(θ)) / 2, 1e-7, `${msg}: tangential`);
        near(p.x, ρx / (2 * Math.cos(θ)), 1e-8, `${msg}: sagittal`);
        const q = pencil(S, [deg, 0], 1);
        near(q.x, (ρx * Math.cos(θ)) / 2, 1e-7, `${msg}, field in x: tangential (Rₓ)`);
        near(q.y, R / (2 * Math.cos(θ)), 1e-8, `${msg}, field in x: sagittal (R)`);
      }
      if (Rx === -R * Math.cos(12 * rd) ** 2) {
        const p = pencil(S, 12, 1);
        near(p.x - p.y, 0, 1e-7, 'Rₓ = R cos²θ: no astigmatism at θ');
      }
    }
  });
});

describe('real rays, exact', () => {
  test('a plate in a converging beam: a ray at U crosses the axis t (1 − tan U′/tan U) further on (spherical aberration)', () => {
    const th = 10;
    const F = 100;
    const rows = [
      { R: F, ap: 80, t: 20 },
      surf({ n: nOf(BK7, LD), sell: BK7, t: th }),
      surf({ t: 50 }),
      surf(),
    ];
    for (const l of LAMS) {
      const n = nOf(BK7, l);
      const S = at(rows, l);
      for (const h of [0.01, 10, 30, 57.7]) {
        const U = Math.atan(h / F);
        const Up = Math.asin(Math.sin(U) / n);
        const want = F + th * (1 - Math.tan(Up) / Math.tan(U));
        near(cross(S, 0, h, 0, 2), want, 1e-9, `${l} µm, U ${(U / rd).toFixed(1)}°`);
        near(cross(S, h, 0, 0, 2), want, 1e-9, 'and in x');
      }
    }
  });

  test('a spherical surface, collimated: a ray at height h crosses the axis at R (1 + sin I′/sin(I − I′)) from the vertex', () => {
    const R = 50;
    const rows = [{ R: 0, ap: 40, t: 10 }, surf({ R, n: nOf(SF11, LD), sell: SF11, t: 200 }), surf()];
    for (const l of LAMS) {
      const n = nOf(SF11, l);
      const S = at(rows, l);
      const z0 = S[0].V[2];
      for (const h of [0.01, 10, 25, 40]) {
        const I = Math.asin(h / R);
        const Ip = Math.asin(Math.sin(I) / n);
        near(cross(S, 0, h, 0, 1) - z0, R * (1 + Math.sin(Ip) / Math.sin(I - Ip)), 1e-9, `${l} µm, h ${h}`);
      }
    }
  });

  test('Cartesian surfaces: an ellipsoid (k = −1/n²) into glass and a hyperboloid (k = −n²) out of it focus perfectly — at their wavelength only', () => {
    const R = 40;
    const n0 = nOf(BK7, LD);
    const ell = [{ R: 0, ap: 30, t: 10 }, surf({ R, k: -1 / n0 ** 2, n: n0, sell: BK7, t: 0 }), surf()];
    ell[1].t = (n0 * R) / (n0 - 1);
    const hyp = [
      { R: 0, ap: 30, t: 10 },
      surf({ n: n0, sell: BK7, t: 8 }),
      surf({ R: -R, k: -(n0 ** 2), t: R / (n0 - 1) }),
      surf(),
    ];
    for (const [rows, m, name] of [
      [ell, 1, 'ellipsoid'],
      [hyp, 2, 'hyperboloid'],
    ]) {
      const S = O.build(rows);
      const f = S[m].V[2];
      for (const h of [0.01, 10, 20, 30]) near(cross(S, 0, h, 0, m), f, 1e-9, `${name}, h ${h}`);
      const Sb = at(rows, 0.4);
      assert.ok(Math.abs(cross(Sb, 0, 30, 0, m) - cross(Sb, 0, 0.01, 0, m)) > 1e-2, `${name}: not at 0.4 µm`);
    }
  });

  test('a prism, collimated: δ = i₁ + i₂ − A over incidence and wavelength; the beam’s width × cos r₁ cos i₂/(cos i₁ cos r₂)', () => {
    for (const [A, i1] of [
      [30, 5],
      [30, 27.5],
      [45, 30],
      [45, 70], // (SF11's high index: a 60° prism turns the blue back by total internal reflection)
    ]) {
      const rows = [
        { R: 0, ap: 2, t: 10 },
        surf({ n: nOf(SF11, LD), sell: SF11, tilt: i1, t: 10 }),
        surf({ t: 50 }),
        surf(),
      ];
      face(rows, 1, 2, -A * rd);
      for (const l of LAMS) {
        const n = nOf(SF11, l);
        const S = at(rows, l);
        const r1 = Math.asin(Math.sin(i1 * rd) / n);
        const r2 = A * rd - r1;
        const i2 = Math.asin(n * Math.sin(r2));
        const out = O.trace(S, 0, 0, 0, 2).at(-1);
        near(ang(out.u), i1 * rd + i2 - A * rd, 1e-12, `${A}°/${i1}°, ${l} µm: deviation`);
        const h = 0.5;
        const [a, b] = [h, -h].map(y => O.trace(S, 0, y, 0, 2).at(-1).p);
        const w = Math.hypot(...O.cross(O.add(a, b, -1), out.u));
        const M = (Math.cos(r1) * Math.cos(i2)) / (Math.cos(i1 * rd) * Math.cos(r2));
        near(w / (2 * h), M, 1e-10, `${A}°/${i1}°, ${l} µm: anamorphic magnification`);
      }
    }
  });

  test('coma at the stop (third order): tangential 3θf/(16N²), sagittal a third of it, the same for a sphere and a paraboloid', () => {
    const f = 1000;
    const N = 10;
    for (const k of [0, -1]) {
      const S = O.build([
        { R: 0, ap: f / N / 2, t: 0 },
        surf({ type: 'mirror', R: -2 * f, k, t: f }),
        surf(),
      ]);
      for (const deg of [0.1, 0.3]) {
        const θ = deg * rd;
        const y = (px, py) => O.trace(S, px, py, deg).at(-1).p[1];
        const a = f / N / 2;
        const c0 = y(0, 0);
        const tco = (y(0, a) + y(0, -a)) / 2 - c0;
        const sco = (y(a, 0) + y(-a, 0)) / 2 - c0;
        const want = (3 * θ * f) / (16 * N * N);
        near(Math.abs(tco), want, 0.01 * want, `k ${k}, ${deg}°: tangential`);
        near(Math.abs(sco), want / 3, 0.01 * want, `k ${k}, ${deg}°: sagittal`);
        assert.equal(Math.sign(tco), Math.sign(sco), 'both the same way');
      }
    }
  });

  test('an asphere: a collimated ray lands on the sag at its height and leaves by Snell about the sag’s normal', () => {
    const c = 1 / 60;
    const k = -0.6;
    const A = { 3: 2e-6, 4: 1e-6, 6: -3e-10 };
    const sag = r =>
      (c * r * r) / (1 + Math.sqrt(1 - (1 + k) * c * c * r * r)) +
      2e-6 * r ** 3 +
      1e-6 * r ** 4 -
      3e-10 * r ** 6;
    const slope = r =>
      (c * r) / Math.sqrt(1 - (1 + k) * c * c * r * r) + 6e-6 * r ** 2 + 4e-6 * r ** 3 - 18e-10 * r ** 5;
    for (const type of ['refract', 'mirror']) {
      const rows = [
        { R: 0, ap: 25, t: 10 },
        surf({
          type,
          R: 60,
          k,
          asph: A,
          n: type === 'mirror' ? 1 : nOf(BK7, LD),
          ...(type !== 'mirror' && { sell: BK7 }),
          t: 50,
        }),
        surf(),
      ];
      for (const l of [0.4, LD, 1.2]) {
        const n = type === 'mirror' ? 1 : nOf(BK7, l);
        const S = at(rows, l);
        const z0 = S[0].V[2];
        for (const h of [3, 12, 24]) {
          const r = O.trace(S, 0, h, 0, 1)[0];
          near(r.p[1], h, 1e-12, `${type}, h ${h}: the height`);
          near(r.p[2] - z0, sag(h), 1e-12, `${type}, h ${h}: on the sag`);
          const m = slope(h);
          const N = [0, -m / Math.hypot(1, m), 1 / Math.hypot(1, m)];
          const u = [0, 0, 1];
          const cos = O.dot(N, u);
          const out =
            type === 'mirror'
              ? O.add(u, N, -2 * cos)
              : O.add(O.add([0, 0, 0], u, 1 / n), N, Math.sqrt(1 - (1 - cos * cos) / n ** 2) - cos / n);
          near(r.u[1], out[1], 1e-12, `${type}, h ${h}, ${l} µm: direction`);
          near(r.u[2], out[2], 1e-12);
        }
      }
    }
  });

  test('a toroidal surface: each meridional fan focuses as a sphere of its own radius, R in y and Rₓ in x (exactly)', () => {
    const [R, Rx] = [50, 80];
    const rows = [{ R: 0, ap: 30, t: 10 }, surf({ R, Rx, n: nOf(BK7, LD), sell: BK7, t: 300 }), surf()];
    for (const l of [0.4, LD, 1.2]) {
      const n = nOf(BK7, l);
      const S = at(rows, l);
      const z0 = S[0].V[2];
      const want = (ρ, h) => {
        const I = Math.asin(h / ρ);
        const Ip = Math.asin(Math.sin(I) / n);
        return ρ * (1 + Math.sin(Ip) / Math.sin(I - Ip));
      };
      for (const h of [0.01, 10, 25]) {
        near(cross(S, 0, h, 0, 1) - z0, want(R, h), 1e-9, `${l} µm, h ${h}: y`);
        near(cross(S, h, 0, 0, 1) - z0, want(Rx, h), 1e-9, `${l} µm, h ${h}: x`);
      }
    }
  });

  test('a right-angle prism folding a converging beam (the reflection inside the glass) is a plate as thick as the path', () => {
    const F = 100;
    const [a, b] = [7, 9];
    const rows = [
      { R: F, ap: 60, t: 20 },
      surf({ n: nOf(BK7, LD), sell: BK7, t: a }),
      surf({ type: 'mirror', tilt: 45, t: b }),
      surf({ t: 40 }),
      surf(),
    ];
    for (const l of LAMS) {
      const n = nOf(BK7, l);
      const S = at(rows, l);
      for (const h of [0.01, 15, 35]) {
        const U = Math.atan(h / F);
        const Up = Math.asin(Math.sin(U) / n);
        const want = F - 20 - (a + b) * (Math.tan(Up) / Math.tan(U)); // (from the exit face, along the axis out)
        for (const [px, py] of [
          [0, h],
          [h, 0],
        ])
          near(meet(S, 0, px, py, 3), want, 1e-9, `${l} µm, h ${h}, ${px ? 'x' : 'y'}`);
      }
    }
  });

  test('an asphere, oblique: a ray of any field lands on the sag (solved here by bisection) and leaves by Snell', () => {
    const c = 1 / 60;
    const k = -0.6;
    const sag = r =>
      (c * r * r) / (1 + Math.sqrt(1 - (1 + k) * c * c * r * r)) + 2e-6 * r ** 3 + 1e-6 * r ** 4;
    const slope = r => (c * r) / Math.sqrt(1 - (1 + k) * c * c * r * r) + 6e-6 * r ** 2 + 4e-6 * r ** 3;
    const rows = [
      { R: 0, ap: 20, t: 10 },
      surf({ R: 60, k, asph: { 3: 2e-6, 4: 1e-6 }, n: nOf(BK7, LD), sell: BK7, t: 50 }),
      surf(),
    ];
    for (const l of [0.4, 1.2]) {
      const n = nOf(BK7, l);
      const S = at(rows, l);
      const z0 = S[0].V[2];
      for (const f of [5, -12, [3, 4], [-8, 0]]) {
        const [tx, ty] = Array.isArray(f) ? f.map(v => Math.tan(v * rd)) : [0, Math.tan(f * rd)];
        const u = O.unit([tx, ty, 1]);
        for (const [px, py] of [
          [0, 0],
          [0, 15],
          [-10, 10],
          [18, -4],
        ]) {
          const tr = O.trace(S, px, py, f, 1);
          const r = tr[0];
          // the ray's line, back from where the tool has it to the pupil plane z = 0 ⊥ the field (any point on it will do)
          const p0 = O.add(r.p, u, -(r.p[2] - z0 + 5) / u[2]);
          const g = τ => {
            const q = O.add(p0, u, τ);
            return q[2] - z0 - sag(Math.hypot(q[0], q[1]));
          };
          let [lo, hi] = [0, 30 / u[2]];
          for (let it = 0; it < 200; it++) {
            const m = (lo + hi) / 2;
            if (Math.sign(g(m)) === Math.sign(g(lo))) lo = m;
            else hi = m;
          }
          const q = O.add(p0, u, lo);
          const msg = `field ${JSON.stringify(f)}, (${px}, ${py}), ${l} µm`;
          for (let i = 0; i < 3; i++) near(r.p[i], q[i], 1e-10, `${msg}: hit`);
          const ρ = Math.hypot(q[0], q[1]);
          const m = slope(ρ);
          const N = O.unit([(-m * q[0]) / ρ, (-m * q[1]) / ρ, 1]);
          const cos = O.dot(N, u);
          const out = O.add(O.add([0, 0, 0], u, 1 / n), N, Math.sqrt(1 - (1 - cos * cos) / n ** 2) - cos / n);
          for (let i = 0; i < 3; i++) near(r.u[i], out[i], 1e-12, `${msg}: direction`);
        }
      }
    }
  });
});

describe('uniaxial crystals (MgF2, Dodge’s terms)', () => {
  const crystalRow = (cax, o) => ({
    n: nOf(MGF2.e, LD),
    sell: MGF2.e,
    no: nOf(MGF2.o, LD),
    sellO: MGF2.o,
    cax,
    ...o,
  });
  /** The e-ray's slope inside for a wave entering at sin U from air: axis across (x) in the fan of the axis, or along z. */
  const slopeX = (s, no, ne) => (ne * s) / (no * Math.sqrt(no * no - s * s));
  const slopeZ = (s, no, ne) => (no * s) / (ne * Math.sqrt(ne * ne - s * s));
  const slopeIso = (s, n) => s / Math.sqrt(n * n - s * s);

  test('a plate in a converging beam, exactly: axis across it (each fan its own) and along it (round, nₒ²/nₑ-like)', () => {
    const th = 8;
    const F = 100;
    for (const cax of [
      [1, 0, 0],
      [0, 0, 1],
    ]) {
      const rows = [{ R: F, ap: 80, t: 20 }, surf(crystalRow(cax, { t: th })), surf({ t: 50 }), surf()];
      for (const l of LAMS) {
        const [no, ne] = [nOf(MGF2.o, l), nOf(MGF2.e, l)];
        const S = at(rows, l);
        for (const h of [0.01, 20, 45]) {
          const U = Math.atan(h / F);
          const s = Math.sin(U);
          const [mx, my] = cax[0]
            ? [slopeX(s, no, ne), slopeIso(s, ne)]
            : [slopeZ(s, no, ne), slopeZ(s, no, ne)];
          const msg = `axis ${cax}, ${l} µm, U ${(U / rd).toFixed(1)}°`;
          near(cross(S, h, 0, 0, 2), F + th * (1 - mx / Math.tan(U)), 1e-9, `${msg}: x fan`);
          near(cross(S, 0, h, 0, 2), F + th * (1 - my / Math.tan(U)), 1e-9, `${msg}: y fan`);
        }
      }
    }
  });

  test('collimated, against field: the e- and o-rays walk across a plate as the index ellipsoid says, and leave parallel', () => {
    const th = 5;
    for (const [cax, field, slope] of [
      [[0, 0, 1], d => [d, 0], slopeZ], // c-cut: the same in any plane
      [[0, 0, 1], d => d, slopeZ],
      [[1, 0, 0], d => [d, 0], slopeX], // a-cut, the field in the plane of the axis
      [[1, 0, 0], d => d, (s, no, ne) => slopeIso(s, ne)], // and across it: nₑ alone
    ]) {
      const e = [{ R: 0, ap: 2, t: 10 }, surf(crystalRow(cax, { t: th })), surf({ t: 10 }), surf()];
      const o = [
        { R: 0, ap: 2, t: 10 },
        surf({ n: nOf(MGF2.o, LD), sell: MGF2.o, t: th }),
        surf({ t: 10 }),
        surf(),
      ];
      for (const l of LAMS) {
        const [no, ne] = [nOf(MGF2.o, l), nOf(MGF2.e, l)];
        const [Se, So] = [at(e, l), at(o, l)];
        for (const deg of [0.5, 10, 25, 40]) {
          const f = field(deg);
          const k = Array.isArray(f) ? 0 : 1;
          const s = Math.sin(deg * rd);
          const msg = `axis ${cax}, field ${JSON.stringify(f)}, ${l} µm`;
          const [re, ro] = [O.trace(Se, 0, 0, f, 2), O.trace(So, 0, 0, f, 2)];
          near((re[1].p[k] - re[0].p[k]) / th, slope(s, no, ne), 1e-12, `${msg}: e`);
          near((ro[1].p[k] - ro[0].p[k]) / th, slopeIso(s, no), 1e-12, `${msg}: o`);
          near(re[1].u[k], s, 1e-12, `${msg}: out parallel`);
        }
      }
    }
  });

  test('reflection: a crystal plate with a mirror behind it, in a converging beam, shifts each fan’s focus twice over', () => {
    const th = 6;
    const F = 100;
    const gap = 20;
    const fold = (row, back) => [
      { R: F, ap: 60, t: gap },
      surf({ ...row, t: th }),
      surf({ type: 'mirror', t: th }),
      surf({ t: 40, ...back }),
      surf(),
    ];
    const air = O.build(fold({}, {}));
    for (const cax of [
      [1, 0, 0],
      [0, 0, 1],
    ]) {
      const rows = fold(crystalRow(cax), {});
      for (const l of [0.2, LD, 1.6]) {
        const [no, ne] = [nOf(MGF2.o, l), nOf(MGF2.e, l)];
        const S = at(rows, l);
        for (const h of [0.01, 15, 35]) {
          const U = Math.atan(h / F);
          const s = Math.sin(U);
          const [mx, my] = cax[0]
            ? [slopeX(s, no, ne), slopeIso(s, ne)]
            : [slopeZ(s, no, ne), slopeZ(s, no, ne)];
          const msg = `axis ${cax}, ${l} µm, h ${h}`;
          // the light runs −z after the mirror: each pass moves its crossing on by t (1 − m/tan U), toward −z
          near(
            cross(S, h, 0, 0, 3),
            cross(air, h, 0, 0, 3) - 2 * th * (1 - mx / Math.tan(U)),
            1e-9,
            `${msg}: x`,
          );
          near(
            cross(S, 0, h, 0, 3),
            cross(air, 0, h, 0, 3) - 2 * th * (1 - my / Math.tan(U)),
            1e-9,
            `${msg}: y`,
          );
        }
      }
    }
  });

  /** A two-wedge polariser (collimated, faces ⊥ z, the cemented face turned A about x): rows for one polarisation, each
   *  wedge an isotropic index ('o' or 'e' across its axis) or a crystal row (an e-ray with its axis). */
  function wedges(w1, w2, A, F = 0) {
    const rows = [
      { R: F, ap: 2, t: 10 },
      surf({ ...w1, t: 6 }),
      surf({ ...w2, tilt: A, t: 6 }),
      surf({ t: 50 }),
      surf(),
    ];
    face(rows, 1, 3, 0);
    return rows;
  }
  const iso = c => ({ n: nOf(c, LD), sell: c });

  test('Wollaston: each polarisation leaves by Snell at the indices it sees, over wavelength and (in the cut of the axes) field', () => {
    const A = 20;
    const P = wedges(iso(MGF2.o), crystalRow([1, 0, 0]), A); // o in the first (axis y), e in the second (axis x)
    const Q = wedges(crystalRow([0, 1, 0]), iso(MGF2.o), A); // the other way round
    for (const l of [0.2, 0.3, LD, 1.0, 2.0]) {
      const [no, ne] = [nOf(MGF2.o, l), nOf(MGF2.e, l)];
      const out = (rows, f) => ang(O.trace(at(rows, l), 0, 0, f, 3).at(-1).u);
      const b = ang(O.build(P)[1].ez);
      near(Math.abs(b), A * rd, 1e-13);
      const chain = (n1, n2, a0) => snell(snell(snell(a0, 0, 1, n1), b, n1, n2), 0, n2, 1);
      near(out(P, 0), chain(no, ne, 0), 1e-12, `${l} µm: P`);
      near(out(Q, 0), chain(ne, no, 0), 1e-12, `${l} µm: Q`);
      assert.ok(out(P, 0) * out(Q, 0) < 0, 'split either side');
      // a field in the y–z plane keeps P's wave normals ⊥ both axes (nₒ in the first wedge, nₑ in the second): Snell still
      for (const deg of [-3, 2, 5]) near(out(P, deg), chain(no, ne, deg * rd), 1e-12, `${l} µm, ${deg}°: P`);
    }
  });

  test('Rochon: the axis along the beam in the first wedge — the o-ray goes straight on, the e-ray turns by Snell (nₒ → nₑ)', () => {
    const A = 25;
    const straight = wedges(crystalRow([0, 0, 1]), iso(MGF2.o), A);
    const turned = wedges(crystalRow([0, 0, 1]), crystalRow([1, 0, 0]), A);
    for (const l of [0.2, LD, 2.0]) {
      const [no, ne] = [nOf(MGF2.o, l), nOf(MGF2.e, l)];
      const b = ang(O.build(turned)[1].ez);
      near(O.trace(at(straight, l), 0, 0, 0, 3).at(-1).u[1], 0, 1e-14, `${l} µm: undeviated`);
      const want = snell(snell(0, b, no, ne), 0, ne, 1);
      near(ang(O.trace(at(turned, l), 0, 0, 0, 3).at(-1).u), want, 1e-12, `${l} µm: deviated`);
    }
  });
  test('in a converging beam, the pencils whose wave normals stay ⊥ the axis focus by Coddington at nₑ: a tilted a-cut plate, a Wollaston', () => {
    const F = 120;
    // an a-cut plate (axis x) tilted about x: the y–z pencil sees nₑ alone, the o-ray nₒ in both
    const th = 6;
    for (const deg of [10, 30, 50]) {
      const e = [{ R: F, ap: 5, t: 20 }, surf(crystalRow([1, 0, 0], { tilt: deg })), surf({ t: 40 }), surf()];
      const o = [{ R: F, ap: 5, t: 20 }, surf({ ...iso(MGF2.o), tilt: deg }), surf({ t: 40 }), surf()];
      face(e, 1, 2, 0, th);
      face(o, 1, 2, 0, th);
      for (const l of [0.2, LD, 1.6]) {
        const [no, ne] = [nOf(MGF2.o, l), nOf(MGF2.e, l)];
        const pe = pencil(at(e, l), 0, 2);
        const po = pencil(at(o, l), 0, 2);
        const chain = n => {
          const a = codd({ s: F - 20, t: F - 20 }, 1, n, deg * rd);
          return codd(go(a, th / Math.cos(a.r)), n, 1, a.r);
        };
        near(pe.y, chain(ne).t, 1e-7, `${deg}°, ${l} µm: e, tangential`);
        near(po.y, chain(no).t, 1e-7, `${deg}°, ${l} µm: o, tangential`);
        near(po.x, chain(no).s, 1e-9, `${deg}°, ${l} µm: o, sagittal`);
      }
    }
    // a Wollaston: P (o, then e about x) in y–z, Q (e about y, then o) in x–z
    const A = 20;
    const P = wedges(iso(MGF2.o), crystalRow([1, 0, 0]), A, F);
    const Q = wedges(crystalRow([0, 1, 0]), iso(MGF2.o), A, F);
    for (const l of [0.2, LD, 1.6]) {
      const [no, ne] = [nOf(MGF2.o, l), nOf(MGF2.e, l)];
      for (const [rows, n1, n2, k] of [
        [P, no, ne, 'y'],
        [Q, ne, no, 'x'],
      ]) {
        const S = at(rows, l);
        const b = ang(S[1].ez);
        const c = O.trace(S, 0, 0, 0, 3);
        const L = i => Math.hypot(...O.add(c[i].p, c[i - 1].p, -1));
        const a1 = codd({ s: F - 10, t: F - 10 }, 1, n1, 0);
        const a2 = codd(go(a1, L(1)), n1, n2, -b);
        const a3 = codd(go(a2, L(2)), n2, 1, ang(c[1].u));
        const p = pencil(S, 0, 3);
        if (k === 'y') near(p.y, a3.t, 1e-6, `${l} µm: P, tangential`);
        else near(p.x, a3.s, 1e-9, `${l} µm: Q, sagittal`);
      }
    }
  });
});
