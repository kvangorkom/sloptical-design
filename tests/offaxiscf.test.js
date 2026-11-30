// Freeforms in the tangent frame (row.ff.frame 'tangent', conic.js ffTan/tanAt) and OpticStudio's Off-Axis Conic
// Freeform (OFFAXISCF): the polynomial lies in the plane tangent to the parent at (0, Y0) and adds along its normal.
// Import, composite members (an Irregular surface added to the next one), export, export into the original.
// Files in ref/ (untracked) are skipped when absent. Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const O = require('../src/engine');

const ref = f => path.join(__dirname, '..', 'ref', f);
const read = f => O.decodeText(new Uint8Array(fs.readFileSync(ref(f))));
const dist = (a, b) => Math.hypot(...O.add(a, b, -1));

/** OpticStudio's OFFAXISCF sag (its help's formula, with C = 1/q, the branch through the origin) plus its terms. */
function oacf(R, k, Y0, Rn, A) {
  const p = R * R - k * Y0 * Y0;
  const q = (k + 1) * p - k * Y0 * Y0;
  const T = [];
  for (let n = 1; T.length < A.length; n++) for (let j = n; j >= 0; j--) T.push([j, n - j]);
  return (x, y) =>
    -(p ** 1.5) / q +
    ((k * Y0 * Math.sqrt(p - Y0 * Y0)) / q) * y +
    (1 / q) *
      Math.sqrt(
        p ** 3 - 2 * k * p * Y0 * Math.sqrt(p * (p - Y0 * Y0)) * y - (k + 1) * p * p * y * y - p * q * x * x,
      ) +
    A.reduce((s, a, i) => s + a * (x / Rn) ** T[i][0] * (y / Rn) ** T[i][1], 0);
}
/** OFFAXISCF terms (A1,0, A0,1, A2,0, …) as a row's ff.c. */
const terms = A => {
  const c = {};
  for (let n = 1, t = 0; t < A.length; n++) for (let j = n; j >= 0 && t < A.length; j--, t++) A[t] && (c[`${j},${n - j}`] = A[t]);
  return c;
};
// 5xAfocal_Freeform.zmx's M2 (a hyperboloid's segment 13° off its axis)
const M2 = {
  R: 1 / -2.198162670798838e-2,
  k: -3.1795089843109521,
  Y0: 11.004,
  A: [
    0, 1.655862939008, 10.08697144062, 0, 6.859152023484, 0, -10.65199688796, 0, -8.406333658478, -5.041192064635, 0,
    6.650079509609, 0, 8.118182466015,
  ],
};
const m2 = () => {
  const s = { c: 1 / M2.R, k: M2.k, A: null, tor: false, cx: 0 };
  s.F = O.ffBuild({ type: 'xy', frame: 'tangent', norm: 100, at: [0, M2.Y0], c: terms(M2.A) }, 0, s);
  return s;
};

describe('the tangent frame', () => {
  test('sag and slopes are OpticStudio’s OFFAXISCF, placed in the tangent frame at Y0', () => {
    const s = m2();
    const f = oacf(M2.R, M2.k, M2.Y0, 100, M2.A);
    const { T, n, ex, ey } = s.F.tan;
    assert.ok(Math.abs(ex[0] - 1) < 1e-15, 'on the y axis: its a axis is the parent’s x');
    for (const [a, b] of [
      [0, 0],
      [3, 1],
      [-2, 4],
      [5, -5],
      [-6, -2],
    ]) {
      const w = f(a, b);
      const P = [0, 1, 2].map(i => T[i] + a * ex[i] + b * ey[i] + w * n[i]);
      assert.ok(Math.abs(O.sagXY(s, P[0], P[1]) - P[2]) < 1e-13, `on the surface at (${a}, ${b})`);
      const h = 1e-5;
      const g = O.slopeXY(s, P[0], P[1]);
      const fd = [
        (O.sagXY(s, P[0] + h, P[1]) - O.sagXY(s, P[0] - h, P[1])) / (2 * h),
        (O.sagXY(s, P[0], P[1] + h) - O.sagXY(s, P[0], P[1] - h)) / (2 * h),
      ];
      assert.ok(Math.abs(g[0] - fd[0]) < 1e-9 && Math.abs(g[1] - fd[1]) < 1e-9, 'slopes');
    }
    // what it adds is the surface less its base
    const [dz] = O.ffAt(s, 1, 12);
    assert.ok(Math.abs(dz - (O.sagXY(s, 1, 12) - O.sagXY(s.F.base, 1, 12))) < 1e-15);
  });

  test('a turn of the parent about its axis: the same surface with its centre and turn carried (ffRot, ffU)', () => {
    const base = { c: 1 / -60, k: -0.6, A: null, tor: false, cx: 0 };
    const ff = { type: 'xy', frame: 'tangent', norm: 20, at: [2, 9], rot: 17, c: { '0,2': 0.3, '2,1': -0.2, '1,3': 0.4 } };
    const s = { ...base, F: O.ffBuild(ff, 0, base) };
    const a = 0.7;
    const [co, si] = [Math.cos(a), Math.sin(a)];
    const V = ([x, y, z]) => [x * co + y * si, -x * si + y * co, z]; // (old coordinates → the turned frame's)
    const n = O.ffTan(base, ...ff.at).n;
    const rot = O.ffRot(V(O.ffU(n, [1, 0, 0], ff.rot)), V(n), [1, 0, 0]);
    const ff2 = { ...ff, at: V([...ff.at, 0]).slice(0, 2), rot };
    const s2 = { ...base, F: O.ffBuild(ff2, 0, base) };
    for (const [x, y] of [
      [2, 9],
      [4, 6],
      [-1, 12],
    ]) {
      const [X, Y] = V([x, y, 0]);
      assert.ok(Math.abs(O.sagXY(s2, X, Y) - O.sagXY(s, x, y)) < 1e-12, `the same point (${x}, ${y})`);
    }
  });

  test('refitted in the parent’s frame (ffParent): two orders past its own, ~0.1 nm on M2', () => {
    const s = { ...m2(), ap: 7, d: M2.Y0 };
    const f = O.ffParent(s, { radius: 7 });
    assert.ok(f.pv < 1e-6, `PV ${f.pv}`);
    // the refit traces as the original does
    const g = { ...s, F: f };
    for (const [x, y] of [
      [0, 11],
      [3, 14],
      [-4, 8],
    ])
      assert.ok(Math.abs(O.sagXY(g, x, y) - O.sagXY(s, x, y)) < 2e-6);
  });
});

/** A small .zmx: a collimated beam, a parent-placing break, then `mid` (lines of surfaces), the image `back` behind. */
function zmx(mid) {
  const S = [
    ['TYPE STANDARD', 'CURV 0', 'DISZ INFINITY'],
    ['STOP', 'TYPE STANDARD', 'CURV 0', 'DISZ 60'],
    ...mid,
    ['TYPE STANDARD', 'CURV 0', 'DISZ 0'],
  ];
  return [
    'VERS 190513 80 123457',
    'MODE SEQ',
    'UNIT MM X W X CM MR CPMM',
    'ENPD 16',
    'FTYP 0 0 2 1 0 0 0',
    'XFLN 0 0',
    'YFLN 0 0.5',
    'WAVM 1 0.55 1',
    'PWAV 1',
    ...S.flatMap((l, i) => [`SURF ${i}`, ...l.map(x => '  ' + x)]),
  ].join('\n');
}
const xdat = (Y0, Rn, A) => [
  `XDAT 1 ${Y0}`,
  `XDAT 2 ${A.length}`,
  `XDAT 3 ${Rn}`,
  ...A.map((a, i) => `XDAT ${i + 4} ${a}`),
];
// an off-axis paraboloid (R −200, Y0 40) as a standard surface on its parent, and as OFFAXISCF in its tangent frame
const R = -200;
const Y0 = 40;
const sl = Y0 / R; // (its slope at Y0)
const θ = (Math.atan(sl) * 180) / Math.PI;
const oapStd = () =>
  zmx([
    ['TYPE COORDBRK', 'PARM 2 -40', 'DISZ 0'],
    ['TYPE STANDARD', `CURV ${1 / R}`, 'CONI -1', 'GLAS MIRROR 0 0 1.5 40 0 0 0 0 0 0', 'DISZ -100'],
  ]);
const oapOACF = (A = [], member = null) =>
  zmx([
    ['TYPE COORDBRK', 'PARM 2 0', `DISZ ${(Y0 * Y0) / (2 * R)}`],
    ['TYPE COORDBRK', `PARM 3 ${θ}`, 'DISZ 0'],
    ...(member ? [member] : []),
    ['TYPE OFFAXISCF', `CURV ${1 / R}`, 'CONI -1', ...xdat(Y0, 50, A), 'GLAS MIRROR 0 0 1.5 40 0 0 0 0 0 0', 'DISZ -100'],
  ]);
/** The rays of a file's import where they leave its mirror: [point, direction] by ray. */
function mirrorRays(text) {
  const im = O.fromZemax(text, { plane: '3d' });
  const S = O.build(im.rows);
  const j = im.rows.findIndex(r => r.type === 'mirror');
  const out = [];
  for (const f of im.fields)
    for (const [x, y] of [
      [0, 0],
      [0, 6],
      [6, 0],
      [-4, -4],
    ]) {
      const T = O.trace(S, x, y, f);
      out.push([T[j - 1].p, T[j - 1].u]);
    }
  return { im, out };
}

describe('OFFAXISCF import', () => {
  test('the conic alone in its tangent frame is the off-axis paraboloid the standard surface is', () => {
    const a = mirrorRays(oapStd());
    const b = mirrorRays(oapOACF());
    assert.deepEqual(
      b.im.warnings.filter(w => /OFFAXISCF/.test(w)),
      [],
      'read as what it is',
    );
    const r = b.im.rows.find(q => q.type === 'mirror');
    assert.equal(r.ff.frame, 'tangent');
    a.out.forEach(([p, u], i) => {
      assert.ok(dist(p, b.out[i][0]) < 1e-9, `ray ${i} meets it alike`);
      assert.ok(dist(u, b.out[i][1]) < 1e-12, `and leaves alike`);
    });
  });

  test('a composite member (an Irregular surface, the 11th HIDE flag) adds its terms to the next surface', () => {
    // Zs ρ⁴ + Za ρy² + Zc ρ² ρy over its semi-diameter 10: in OFFAXISCF's terms over Rn 50: 5⁴ Zs (x⁴ + 2x²y² + y⁴), …
    const [Zs, Za, Zc] = [2e-4, -3e-4, 1e-4];
    const member = [
      'TYPE IRREGULA',
      'HIDE 0 0 0 0 0 0 0 0 0 0 1 0 0',
      'CURV 0',
      `PARM 5 ${Zs}`,
      `PARM 6 ${Za}`,
      `PARM 7 ${Zc}`,
      'DIAM 10 1 0 0 1 ""',
      'DISZ 0',
    ];
    const A = [0, 0.01, 0.2, 0, -0.1];
    const sum = [...A, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const at = (i, j) => {
      let t = 0;
      for (let n = 1; n < i + j; n++) t += n + 1;
      return t + (i + j - i);
    };
    sum[at(0, 2)] += Za * 5 ** 2;
    sum[at(2, 1)] += Zc * 5 ** 3;
    sum[at(0, 3)] += Zc * 5 ** 3;
    sum[at(4, 0)] += Zs * 5 ** 4;
    sum[at(2, 2)] += 2 * Zs * 5 ** 4;
    sum[at(0, 4)] += Zs * 5 ** 4;
    const a = mirrorRays(oapOACF(A, member));
    const b = mirrorRays(oapOACF(sum));
    assert.deepEqual(a.im.warnings, [], 'nothing left out');
    a.out.forEach(([p, u], i) => {
      assert.ok(dist(p, b.out[i][0]) < 1e-12 && dist(u, b.out[i][1]) < 1e-12, `ray ${i}`);
    });
    // and its terms are what the Irregular surface adds there: the rays differ without it
    const c = mirrorRays(oapOACF(A));
    assert.ok(Math.max(...c.out.map(([, u], i) => dist(u, a.out[i][1]))) > 1e-6);
  });

  test('exported again as OFFAXISCF, in the frame’s sign; the file imported again traces alike', () => {
    for (const plane of ['yz', '3d']) {
      const a = O.fromZemax(oapOACF([0, 0.01, 0.2, 0, -0.1, 0.03, 0.02]), { plane });
      const text = O.zemax(a.rows, { fields: a.fields, lambda: a.lambda });
      assert.ok(/TYPE OFFAXISCF/.test(text), plane);
      const b = O.fromZemax(text, { plane });
      const [SA, SB] = [a.rows, b.rows].map(r => O.build(r));
      for (const f of a.fields)
        for (const [x, y] of [
          [0, 5],
          [5, -3],
        ])
          assert.ok(dist(O.trace(SA, x, y, f).at(-1).p, O.trace(SB, x, y, f).at(-1).p) < 1e-10, plane);
    }
  });

  test('its centre off the parent’s y axis (turned with the clock, as fixed hardware places it): still an OFFAXISCF, clocked', () => {
    const a = O.fromZemax(oapOACF([0, 0.01, 0.2, 0, -0.1, 0.03, 0.02]), { plane: '3d' });
    const r = a.rows.find(q => q.ff);
    r.ff = { ...r.ff, at: [3, r.ff.at?.[1] ?? r.d], rot: 11 };
    const text = O.zemax(a.rows, { fields: a.fields, lambda: a.lambda });
    assert.ok(/TYPE OFFAXISCF/.test(text) && !/XPOLYNOM/.test(text));
    const b = O.fromZemax(text, { plane: '3d' });
    const [SA, SB] = [a.rows, b.rows].map(q => O.build(q));
    for (const f of a.fields)
      for (const [x, y] of [
        [0, 5],
        [5, -3],
        [-4, 0],
      ])
        assert.ok(dist(O.trace(SA, x, y, f).at(-1).p, O.trace(SB, x, y, f).at(-1).p) < 1e-9, `(${x}, ${y})`);
  });

  test('on an asphere (no OFFAXISCF for it): refitted as an Extended Polynomial, with a note', () => {
    const a = O.fromZemax(oapOACF([0, 0, 0.2, 0, -0.1]), { plane: 'yz' });
    const rows = structuredClone(a.rows);
    const m = rows.find(r => r.type === 'mirror');
    m.asph = { 4: 1e-9 };
    m.ap = 10;
    const text = O.zemax(rows, { fields: a.fields, lambda: a.lambda });
    assert.ok(/TYPE XPOLYNOM/.test(text) && !/OFFAXISCF/.test(text));
    assert.match(O.ffNote(rows), /refitted in its parent's frame/);
    const b = O.fromZemax(text, { plane: 'yz' });
    const [SA, SB] = [rows, b.rows].map(r => O.build(r));
    assert.ok(dist(O.trace(SA, 0, 6, 0).at(-1).p, O.trace(SB, 0, 6, 0).at(-1).p) < 1e-6);
  });

  test('without an aperture the refit spans the light (ffReach), not the normalisation radius', () => {
    const a = O.fromZemax(oapOACF([0, 0, 0.2, 0, -0.1]), { plane: 'yz' });
    const S = O.ffReach(O.build(a.rows), a.rows[0].ap, a.fields);
    const s = S.find(q => q.F?.tan);
    assert.ok(!(s.ap > 0) && s.reach > 8 && s.reach < 9, `reach ${s.reach}`); // (the 8 mm pupil, a little stretched)
    assert.equal(O.ffParent(s).Rn, s.reach);
  });

  test('written into the original: unchanged the same text; new terms traced as designed', () => {
    const src = oapOACF([0, 0.01, 0.2, 0, -0.1]);
    const im = O.fromZemax(src, { plane: '3d' });
    assert.equal(O.zemaxEdit(src, im, { plane: '3d' }).text, src);
    const rows = structuredClone(im.rows);
    const m = rows.find(r => r.type === 'mirror');
    m.ff.c['2,0'] *= 1.1;
    m.ff.c['1,2'] = 0.02;
    const ed = O.zemaxEdit(src, { ...im, rows }, { plane: '3d' });
    assert.deepEqual(ed.warnings, []);
    assert.ok(ed.dev < 1e-9, `dev ${ed.dev}`);
    assert.match(ed.text, /TYPE OFFAXISCF/);
  });
});

describe('OpticStudio’s own files (ref/, skipped when absent)', () => {
  const has = f => fs.existsSync(ref(f));

  test('5xAfocal_Freeform: its ray (Hy 0, Py 1) as OpticStudio traced it; M2 a composite', { skip: !has('5xAfocal_Freeform.zmx') }, () => {
    const r = O.fromZemax(read('5xAfocal_Freeform.zmx'), { frames: true, plane: 'auto' });
    assert.deepEqual(r.warnings, []);
    assert.ok(r.composite[7], 'surface 6 (IRREGULA) added to M2');
    const { E, X, Y, Z } = r.place;
    const toF = p => [0, 1, 2].map(i => E[i] + X[i] * p[0] + Y[i] * p[1] + Z[i] * p[2]);
    const p0 = [0, 12.5, 0].map((v, i) => v - E[i]);
    const S = O.build(r.rows);
    const T = O.trace(S, O.dot(p0, X), O.dot(p0, Y), 0);
    // OpticStudio 2025 R2's Single Ray Trace, local coordinates (its M2 meeting itself is ~5e-7 off its own sag)
    for (const [zi, L] of [
      [7, [0, 2.9905249377, -1.7519694083e-2]],
      [13, [0, -4.0899771424, -4.0211526548e-2]],
      [17, [0, -2.9821534549, 0]],
    ]) {
      const F = r.frames[zi];
      const W = [0, 1, 2].map(i => F.O[i] + F.X[i] * L[0] + F.Y[i] * L[1] + F.Z[i] * L[2]);
      const j = r.rows.findIndex(q => q.id === 'z' + zi);
      assert.ok(dist(toF(T[j - 1].p), W) < 2e-6, `surface ${zi}`);
    }
    // its image's automatic semi-diameter: four rim rays over the fields
    const sd = Math.max(
      ...r.fields.flatMap(f =>
        [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].map(([x, y]) => {
          const q = [12.5 * x, 12.5 * y, 0].map((v, i) => v - E[i]);
          const t = O.trace(S, O.dot(q, X), O.dot(q, Y), f).at(-1);
          const F = r.frames[17];
          const d = O.add(toF(t.p), F.O, -1);
          return Math.hypot(O.dot(d, F.X), O.dot(d, F.Y));
        }),
      ),
    );
    assert.ok(Math.abs(sd - 3.244201512251975) < 1e-7, `image semi-diameter ${sd}`);
  });

  test('5xAfocal_Freeform into the original: unchanged the same; M2 and M3 reshaped traced as designed', { skip: !has('5xAfocal_Freeform.zmx') }, () => {
    const src = read('5xAfocal_Freeform.zmx');
    const r = O.fromZemax(src, { plane: 'auto' });
    assert.equal(O.zemaxEdit(src, r, { plane: 'auto' }).text, src);
    const rows = structuredClone(r.rows);
    for (const q of rows.filter(q => q.ff?.frame === 'tangent')) {
      q.R *= 1.003;
      q.ff.c['0,2'] *= 1.01;
    }
    const ed = O.zemaxEdit(src, { ...r, rows }, { plane: 'auto' });
    assert.deepEqual(ed.warnings, []);
    assert.ok(ed.dev < 1e-9, `dev ${ed.dev}`);
    // the composite's Irregular surface is still its own: M2's terms written less what it adds
    const back = O.fromZemax(ed.text, { frames: true, plane: 'auto' });
    assert.ok(back.composite[7]);
    const m2r = back.rows.find(q => q.name === 'M2');
    const want = rows.find(q => q.name === 'M2');
    for (const k of Object.keys(want.ff.c)) assert.ok(Math.abs(m2r.ff.c[k] - want.ff.c[k]) < 1e-9, k);
  });

  test('OAPtoOffAxisConic_v05: OAP1’s automatic semi-diameter', { skip: !has('OAPtoOffAxisConic_v05.zmx') }, () => {
    const r = O.fromZemax(read('OAPtoOffAxisConic_v05.zmx'), { frames: true, plane: 'auto' });
    const j = r.rows.findIndex(q => q.name === 'OAP1');
    const F = r.frames[r.rows[j].id.slice(1)];
    const { E, X, Y, Z } = r.place;
    const toF = p => [0, 1, 2].map(i => E[i] + X[i] * p[0] + Y[i] * p[1] + Z[i] * p[2]);
    const S = O.build(r.rows);
    let m = 0;
    for (let a = 0; a < 360; a += 2) {
      const q = [55 * Math.cos((a * Math.PI) / 180), 55 * Math.sin((a * Math.PI) / 180), 0].map((v, i) => v - E[i]);
      const d = O.add(toF(O.trace(S, O.dot(q, X), O.dot(q, Y), 0)[j - 1].p), F.O, -1);
      m = Math.max(m, Math.hypot(O.dot(d, F.X), O.dot(d, F.Y)));
    }
    assert.ok(Math.abs(m - 57.087112234383831) < 1e-8, `${m}`);
  });
});
