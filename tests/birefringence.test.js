// Uniaxial crystals: the extraordinary ray, whose index depends on its wave normal's angle to the crystal axis. A row
// with `no` and `cax` puts the light after it into such a crystal as the e-ray (`n` its principal index nₑ, `no` the
// ordinary index, `cax` the crystal axis in the row's own frame). Checked against closed forms here; tests/xcheck
// checks it against an independent tracer. Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const rd = Math.PI / 180;
const mgf2 = { o: 1.37774, e: 1.38956 }; // (at the d line)
const calcite = { o: 1.6584, e: 1.4864 };

/** A plate `th` thick, `gap` after the pupil, in a beam converging to a focus F mm after the pupil (0: collimated). */
const plate = ({ x = mgf2, cax = [1, 0, 0], th = 10, F = 100, gap = 20, e = true, tilt = 0 } = {}) => [
  { R: F, ap: 5, t: gap },
  surf({ n: e ? x.e : x.o, ...(e && { no: x.o, cax }), t: th, tilt }),
  surf({ t: F - gap - th + 5, tilt }),
  surf(),
];
/** Where a ray at pupil point (px, py) crosses the axis (x = 0 or y = 0) after the plate, along z. */
function cross(rows, px, py) {
  const r = O.trace(rows[0]?.P ? rows : O.build(rows), px, py, 0, 2).at(-1);
  const k = px ? 0 : 1;
  return r.p[2] - (r.p[k] * r.u[2]) / r.u[k];
}
/** The sagittal (x fan) focus minus the tangential (y fan) one, from rays near the axis (rows, or built surfaces). */
const astig = (rows, h = 0.01) => cross(rows, h, 0) - cross(rows, 0, h);

describe('birefringent crystals: the extraordinary ray', () => {
  test('a plate with its axis across the beam is astigmatic: t (nₒ² − nₑ²)/(nₑ nₒ²) between the foci', () => {
    for (const x of [mgf2, calcite]) {
      const th = 10;
      const want = (th * (x.o ** 2 - x.e ** 2)) / (x.e * x.o ** 2);
      near(astig(plate({ x, th })), want, 1e-6 * th, `axis along x, ${x.o}`);
      near(astig(plate({ x, th, cax: [0, 1, 0] })), -want, 1e-6 * th, 'along y: the other way');
    }
  });

  test('each fan focuses as the closed forms say: nₑ across the axis, nₒ²/nₑ along it', () => {
    const th = 10;
    const F = 100;
    const x = calcite;
    const y = cross(plate({ x, th, F }), 0, 0.01) - F;
    const s = cross(plate({ x, th, F }), 0.01, 0) - F;
    near(y, th * (1 - 1 / x.e), 1e-6, 'the fan whose wave normals stay ⊥ the axis: an nₑ plate');
    near(s, th * (1 - x.e / x.o ** 2), 1e-6, 'the fan in the plane of the axis');
  });

  test('no astigmatism for the ordinary ray, or with the axis along the beam', () => {
    near(astig(plate({ e: false })), 0, 1e-9, 'o-ray');
    near(astig(plate({ cax: [0, 0, 1] })), 0, 1e-9, 'axis along the beam');
  });

  test('nₒ = nₑ is an ordinary glass, to round-off', () => {
    const iso = { o: 1.5, e: 1.5 };
    const a = O.trace(O.build(plate({ x: iso })), 1, 2, 0);
    const b = O.trace(O.build(plate({ x: iso, e: false })), 1, 2, 0);
    a.forEach((r, i) => {
      r.p.forEach((v, k) => near(v, b[i].p[k], 1e-12));
      near(r.L, b[i].L, 1e-12, 'path');
    });
  });

  test('walk-off: at normal incidence the ray leaves the wave normal by tan ρ = (nₑ² − nₒ²) sin θ cos θ / (nₒ² sin² θ + nₑ² cos² θ)', () => {
    const th = 10;
    const x = calcite;
    for (const deg of [20, 45, 70]) {
      const θ = deg * rd;
      const rows = plate({ x, th, F: 0, cax: [0, Math.sin(θ), Math.cos(θ)] });
      // the axis ray walks off too, and the exit face, placed along it, faces it: turned back parallel to the entrance,
      // th away along z
      const u = O.build(rows)[0].uOut;
      rows[2].tilt = -Math.atan2(u[1], u[2]) / rd;
      rows[1].t = th / u[2];
      const S = O.build(rows);
      near(S[1].ez[2], 1, 1e-14, 'parallel faces');
      const r = O.trace(S, 0, 1, 0);
      const tanρ =
        ((x.e ** 2 - x.o ** 2) * Math.sin(θ) * Math.cos(θ)) /
        (x.o ** 2 * Math.sin(θ) ** 2 + x.e ** 2 * Math.cos(θ) ** 2);
      near(r[0].u[1] / r[0].u[2], tanρ, 1e-12, `${deg}°: inside`);
      near(r[1].p[1] - 1, th * tanρ, 1e-9, 'the shift across the plate');
      near(r[1].u[1], 0, 1e-12, 'and out parallel to the beam');
      near(
        r[1].L - r[0].L,
        (x.o * x.e * th) / Math.sqrt(x.o ** 2 * Math.sin(θ) ** 2 + x.e ** 2 * Math.cos(θ) ** 2),
        1e-9,
        'phase path: n(θ) t',
      );
    }
  });

  test('a collimated beam through a tilted crystal plate leaves with a flat wavefront', () => {
    const rows = plate({ x: calcite, F: 0, tilt: 25, cax: [0.3, 0.6, 0.74] });
    const S = O.build(rows);
    const R = O.grid(4, 7).map(([x, y]) => O.trace(S, x, y, 0.5).at(-1));
    const u = R[0].u;
    const w = R.map(r => r.L - O.dot(r.p, u)); // (to a plane ⊥ the beam out)
    R.forEach(r => near(O.dot(r.u, u), 1, 1e-14, 'parallel'));
    w.forEach(v => near(v, w[0], 1e-9, 'flat'));
  });

  test('other wavelengths move both indices', () => {
    const rows = plate();
    rows[0].lam = 0.55;
    Object.assign(rows[1], { abbe: 106, abbeO: 106.2 });
    const S = O.build(rows);
    const Sl = O.atWavelength(S, rows, 0.4, 0.55);
    assert.ok(Sl[0].n > S[0].n && Sl[0].no > S[0].no);
    assert.ok(Math.abs(astig(Sl) - astig(S)) > 1e-6, 'its astigmatism changes');
  });

  test('a double pass comes back through the crystal along its own way', () => {
    const rows = [
      { R: 0, ap: 5, t: 10 },
      surf({ n: calcite.e, no: calcite.o, cax: [0, 0.6, 0.8], t: 10 }),
      surf({ t: 10 }),
      surf({ type: 'mirror', t: 0, dp: true }),
    ];
    const S = O.build(rows);
    assert.ok(S.dp);
    const r = O.traceDP(S, 0, 1, 0);
    near(r.at(-1).p[1], 1, 1e-9, 'back where it started (walk-off undone)');
    near(r.at(-1).u[1], 0, 1e-12);
  });
});

describe('birefringent crystals from Zemax', () => {
  const zmx = (head, surfs) =>
    [...head, ...surfs.flatMap((s, i) => [`SURF ${i}`, ...s.map(l => '  ' + l)])].join('\r\n');
  // a Wollaston prism (as in tests/grating.test.js): MgF2 wedges, axes crossed (y, then x) and across the beam; ordinary
  // then extraordinary in configuration 1, the other way round in 2
  const wollaston = zmx(
    [
      'ENPD 4',
      'FTYP 0 0 1 1',
      'YFLN 0',
      'WAVM 1 0.5875618 1',
      'PWAV 1',
      'MNUM 2 1',
      'MOFF 0 1 "o then e" 0 0 0 1 1 0 0.0 "" 0',
      'MOFF 0 2 "e then o" 0 0 0 1 1 0 0.0 "" 0',
      'PRAM 2 1 0.0E+00 0 1 0 1 1 1 0 0 "" 0',
      'PRAM 2 2 1.0E+00 0 1 0 1 1 1 0 0 "" 0',
      'PRAM 5 1 1.0E+00 0 1 0 1 1 1 0 0 "" 0',
      'PRAM 5 2 0.0E+00 0 1 0 1 1 1 0 0 "" 0',
    ],
    [
      ['DISZ INFINITY'],
      ['STOP', 'DISZ 10'],
      ['COMM W1', 'TYPE BIRE__IN', 'PARM 3 1', 'GLAS MGF2_LI 0 0 1.5 40', 'DISZ 5'],
      ['TYPE COORDBRK', 'PARM 3 35', 'DISZ 0'],
      ['COMM W1 out', 'TYPE BIRE_OUT', 'GLAS MGF2_LI 0 0 1.5 40', 'DISZ 0'],
      ['COMM W2', 'TYPE BIRE__IN', 'PARM 1 1', 'PARM 2 1', 'GLAS MGF2_LI 0 0 1.5 40', 'DISZ 0'],
      ['TYPE COORDBRK', 'PARM 3 -35', 'DISZ 5'],
      ['COMM W2 out', 'TYPE BIRE_OUT', 'DISZ 100'],
      ['COMM Image'],
    ],
  );
  const im = O.fromZemax(wollaston);
  const rows = (k, F = 0) => {
    const R = O.configRows({ configs: im.configs }, k).map((r, i) => (i ? surf(r) : { ...r, R: F }));
    return R;
  };
  /** Where the ray from pupil point (px, py) meets the chief ray after surface n (along it, from where it leaves). */
  function focus(S, px, py, n = S.length - 1) {
    const c0 = O.trace(S, 0, 0, 0, n).at(-1);
    const r = O.trace(S, px, py, 0, n).at(-1);
    const c = O.cross(c0.u, r.u);
    return O.dot(O.cross(O.add(r.p, c0.p, -1), r.u), c) / O.dot(c, c);
  }
  const astigOf = S => focus(S, 0.01, 0) - focus(S, 0, 0.01);

  test('the rows of the extraordinary ray carry the ordinary index and the crystal axis, in their own frame', () => {
    assert.ok(
      !im.warnings.some(w => /crystal|BIRE/.test(w) && !/not in this tool/.test(w)),
      im.warnings.join('; '),
    );
    const at = (k, name) => rows(k).find(r => r.name === name);
    assert.equal(at(0, 'W1').cax, undefined, 'ordinary: an isotropic glass');
    near(at(0, 'W2').no, mgf2.o, 2e-5);
    near(Math.abs(at(0, 'W2').cax[0]), 1, 1e-12, 'W2: along x');
    near(Math.abs(at(1, 'W1').cax[1]), 1, 1e-12, 'W1: along y');
    assert.equal(at(1, 'W2').cax, undefined);
  });

  test('both indices disperse by the crystal’s Sellmeier terms', () => {
    const R = rows(0);
    const i = R.findIndex(r => r.name === 'W2');
    const w2 = R[i];
    near(O.sellN(w2.sellO, O.LINES.d), mgf2.o, 2e-5, 'the ordinary terms');
    near(O.sellN(w2.sell, O.LINES.d), mgf2.e, 2e-5, 'the extraordinary terms');
    near(O.sellN(R[i - 1].sell, O.LINES.d), mgf2.o, 2e-5, 'W1, ordinary: nₒ’s');
    const S = O.build(R);
    const Sl = O.atWavelength(S, R, 0.25, O.LINES.d);
    near(Sl[i - 1].xOut.no, O.sellN(w2.sellO, 0.25), 1e-12, 'nₒ at 0.25 µm');
    near(Sl[i - 1].xOut.ne, O.sellN(w2.sell, 0.25), 1e-12, 'nₑ at 0.25 µm');
    assert.ok(Sl[i - 1].xOut.no - Sl[i - 1].xOut.ne < 0, 'MgF2 is positive: nₑ > nₒ');
  });

  test('in a converging beam the crystal adds astigmatism to each polarisation, the two the opposite way', () => {
    // the tilted face between the wedges is astigmatic in a converging beam whatever the crystal (as an isotropic jump
    // in index, as these were imported before); the extraordinary ray adds its own, as a 5 mm plate would
    const want = (5 * (mgf2.o ** 2 - mgf2.e ** 2)) / (mgf2.e * mgf2.o ** 2);
    const iso = k => rows(k, 60).map(({ no, cax, abbeO, ...r }) => r);
    const [a0, a1] = [0, 1].map(k => astigOf(O.build(rows(k, 60))) - astigOf(O.build(iso(k))));
    near(a0, want, 0.02 * Math.abs(want), 'o then e: W2 (axis x)');
    near(a1, -want, 0.02 * Math.abs(want), 'e then o: W1 (axis y)');
  });
});
