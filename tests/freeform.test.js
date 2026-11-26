// Freeforms (row.ff: XY monomials or Zernike Standard terms added to the sag, about the segment's centre by default):
// equivalences with closed forms, slopes, the Zernike table, tracing, and optimizeAsph's ff terms, hold, symmetry,
// configurations through fixed hardware.
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const dist = (p, q) => Math.hypot(...O.add(p, q, -1));
/** A deterministic pseudo-random sequence in [−1, 1). */
const rnd = (
  s => () =>
    ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1
)(12345);

/** The independent Zernike Standard term j (Noll) at polar (ρ, θ), from its radial polynomial's sum. */
function zern(j, ρ, θ) {
  const [n, m, kind] = O.nollNM(j);
  const f = k => (k < 2 ? 1 : k * f(k - 1));
  let R = 0;
  for (let s = 0; s <= (n - m) / 2; s++)
    R += (((-1) ** s * f(n - s)) / (f(s) * f((n + m) / 2 - s) * f((n - m) / 2 - s))) * ρ ** (n - 2 * s);
  return m
    ? Math.sqrt(2 * (n + 1)) * R * (kind > 0 ? Math.cos(m * θ) : Math.sin(m * θ))
    : Math.sqrt(n + 1) * R;
}

describe('the freeform polynomial', () => {
  test('Noll’s order: (n, m) and cos for even j, sin for odd', () => {
    const want = [
      [0, 0, 0],
      [1, 1, 1],
      [1, 1, -1],
      [2, 0, 0],
      [2, 2, -1],
      [2, 2, 1],
      [3, 1, -1],
      [3, 1, 1],
      [3, 3, -1],
      [3, 3, 1],
      [4, 0, 0],
      [4, 2, 1],
      [4, 2, -1],
    ];
    want.forEach((w, i) => assert.deepEqual(O.nollNM(i + 1), w, `Z${i + 1}`));
  });

  test('Zernikes as monomials match their direct sums, j ≤ 37, at two normalisation radii', () => {
    for (const Rn of [7, 25])
      for (let j = 1; j <= 37; j++) {
        const F = O.ffBuild({ type: 'zern', norm: Rn, at: [0, 0], c: { [j]: 1 } });
        for (let t = 0; t < 8; t++) {
          const [x, y] = [rnd() * Rn, rnd() * Rn];
          near(
            O.ffEval(F, x, y)[0],
            zern(j, Math.hypot(x, y) / Rn, Math.atan2(y, x)),
            1e-11,
            `Z${j}, Rn ${Rn}`,
          );
        }
      }
    // a few by hand: defocus, astigmatism, coma, spherical
    const z = (j, u, v) => O.ffEval(O.ffBuild({ type: 'zern', norm: 1, at: [0, 0], c: { [j]: 1 } }), u, v)[0];
    near(z(4, 0.3, 0.4), Math.sqrt(3) * (2 * 0.25 - 1), 1e-14);
    near(z(5, 0.3, 0.4), Math.sqrt(6) * 2 * 0.3 * 0.4, 1e-14);
    near(z(8, 0.3, 0.4), Math.sqrt(8) * (3 * 0.25 * 0.5 - 2 * 0.5) * 0.6, 1e-14);
    near(z(11, 0.3, 0.4), Math.sqrt(5) * (6 * 0.0625 - 6 * 0.25 + 1), 1e-14);
  });

  test('slopes match central differences of the sag, every order to 10, turned and moved', () => {
    for (let N = 1; N <= 10; N++) {
      const c = Object.fromEntries(O.ffKeys('xy', { order: N, from: 0 }).map(k => [k, rnd()]));
      const F = O.ffBuild({ type: 'xy', norm: 12, at: [1.5, -2], rot: 23, c });
      for (let t = 0; t < 6; t++) {
        const [x, y] = [rnd() * 12, rnd() * 12];
        const e = 1e-5;
        const [, fx, fy] = O.ffEval(F, x, y);
        const z = (a, b) => O.ffEval(F, a, b)[0];
        const tol = 1e-7 * (1 + Math.abs(fx) + Math.abs(fy));
        near(fx, (z(x + e, y) - z(x - e, y)) / (2 * e), tol, `order ${N}: ∂x`);
        near(fy, (z(x, y + e) - z(x, y - e)) / (2 * e), tol, `order ${N}: ∂y`);
      }
    }
  });

  test('pAffine re-expands exactly: a polynomial moved and turned, evaluated alike', () => {
    const P = O.ffPoly({
      type: 'xy',
      c: Object.fromEntries(O.ffKeys('xy', { order: 6, from: 0 }).map(k => [k, rnd()])),
    });
    const ev = (Q, x, y) => Q.reduce((s, r, i) => s + r.reduce((t, a, j) => t + a * x ** i * y ** j, 0), 0);
    const Q = O.pAffine(P, [0.6, -0.8, 0.3], [0.8, 0.6, -0.2]);
    for (let t = 0; t < 10; t++) {
      const [x, y] = [rnd(), rnd()];
      near(ev(Q, x, y), ev(P, 0.6 * x - 0.8 * y + 0.3, 0.8 * x + 0.6 * y - 0.2), 1e-12);
    }
  });

  test('a turn by rot: the polynomial’s own u axis rot from x', () => {
    const F = O.ffBuild({ type: 'xy', norm: 1, at: [0, 0], rot: 90, c: { '1,0': 1 } }); // u along +y
    near(O.ffEval(F, 0, 0.7)[0], 0.7, 1e-15);
    near(O.ffEval(F, 0.7, 0)[0], 0, 1e-15);
  });

  test('ffKeys: by degree from 2; symmetric sets', () => {
    assert.deepEqual(O.ffKeys('xy', { order: 3 }), ['2,0', '1,1', '0,2', '3,0', '2,1', '1,2', '0,3']);
    assert.deepEqual(O.ffKeys('xy', { order: 3, sym: 'x' }), ['2,0', '0,2', '2,1', '0,3']);
    assert.deepEqual(O.ffKeys('zern', { order: 3, sym: 'x' }), ['4', '6', '7', '9']);
    assert.deepEqual(O.ffKeys('zern', { order: 3, sym: 'y' }), ['4', '6', '8', '10']);
  });
});

describe('tracing a freeform', () => {
  const end = (rows, x, y, f = 0.5) => O.trace(O.build(rows), x, y, f).at(-1);

  test('an XY set equal to an even asphere about the vertex traces as the asphere (off axis, tilted)', () => {
    const [A4, A6, Rn] = [2e-7, -3e-11, 20];
    const base = { type: 'mirror', R: -300, k: -0.5, d: 25, tilt: 6, t: -120 };
    const c = {
      '4,0': A4 * Rn ** 4,
      '2,2': 2 * A4 * Rn ** 4,
      '0,4': A4 * Rn ** 4,
      '6,0': A6 * Rn ** 6,
      '4,2': 3 * A6 * Rn ** 6,
      '2,4': 3 * A6 * Rn ** 6,
      '0,6': A6 * Rn ** 6,
    };
    const a = [{ t: 10, ap: 10 }, surf({ ...base, asph: { 4: A4, 6: A6 } }), surf()];
    const b = [{ t: 10, ap: 10 }, surf({ ...base, ff: { type: 'xy', norm: Rn, at: [0, 0], c } }), surf()];
    // the same about the segment's centre (the default), re-expanded there
    const P = O.pAffine(O.ffPoly({ type: 'xy', c }), [1, 0, 0], [0, 1, 25 / Rn]);
    const cc = {};
    P.forEach((r, i) => r.forEach((v, j) => v && (cc[`${i},${j}`] = v)));
    const d = [{ t: 10, ap: 10 }, surf({ ...base, ff: { type: 'xy', norm: Rn, c: cc } }), surf()];
    for (const [x, y] of [
      [0, 0],
      [3, 4],
      [-7, 2],
      [6, -7],
    ]) {
      const p = end(a, x, y);
      near(dist(p.p, end(b, x, y).p), 0, 1e-11, `(${x}, ${y}) about the vertex`);
      near(dist(p.p, end(d, x, y).p), 0, 1e-10, `(${x}, ${y}) about the centre`);
      near(dist(p.u, end(d, x, y).u), 0, 1e-12, `(${x}, ${y}) its direction`);
    }
  });

  test('c20 = c02 = Rn²/2R on a flat: the paraboloid, exactly; c20 alone: a parabolic cylinder, a line focus at R/2', () => {
    const [R, Rn] = [-200, 15];
    const a = (0.5 * (Rn * Rn)) / R;
    const para = [{ t: 0, ap: 8 }, surf({ type: 'mirror', R, k: -1, t: R / 2 }), surf()];
    const ff = [
      { t: 0, ap: 8 },
      surf({ type: 'mirror', t: R / 2, ff: { type: 'xy', norm: Rn, c: { '2,0': a, '0,2': a } } }),
      surf(),
    ];
    for (const [x, y] of [
      [3, 4],
      [-7, 2],
      [0, -8],
    ])
      near(dist(end(para, x, y, 0.3).p, end(ff, x, y, 0.3).p), 0, 1e-12, `(${x}, ${y})`);
    const cyl = [
      { t: 0, ap: 8 },
      surf({ type: 'mirror', t: -R / 2, ff: { type: 'xy', norm: Rn, c: { '2,0': a } } }),
      surf(),
    ];
    for (const [x, y] of [
      [5, 0],
      [-7, 3],
      [2, -6],
    ]) {
      const q = end(cyl, x, y, 0);
      near(q.p[0], 0, 1e-12, `(${x}, ${y}) on the line`);
      near(q.p[1], y, 1e-12, `(${x}, ${y}) y kept`);
    }
  });

  test('rays land on the sag and reflect about its normal (finite differences), in 3D', () => {
    const ff = {
      type: 'xy',
      norm: 10,
      c: { '2,0': 0.02, '1,1': -0.015, '0,2': 0.01, '2,1': 0.004, '0,3': -0.003, '1,3': 0.002 },
    };
    const rows = [
      { t: 10, ap: 8 },
      surf({ type: 'mirror', R: -250, d: 20, tilt: 8, tiltY: 5, clock: 10, t: -100, ff }),
      surf(),
    ];
    const S = O.build(rows);
    const s = S[0];
    const z = (x, y) => O.sagXY(s, x, y);
    for (const [px, py] of [
      [0, 0],
      [3, 5],
      [-7, 2],
      [5, -6],
    ]) {
      const [h] = O.trace(S, px, py, 0.5);
      const [x, y, zz] = O.toL(s, O.add(h.p, s.V, -1));
      near(z(x, y), zz, 1e-12, 'on the surface');
      const e = 1e-5;
      const N = O.unit([(z(x + e, y) - z(x - e, y)) / (2 * e), (z(x, y + e) - z(x, y - e)) / (2 * e), -1]);
      const D = O.toL(s, O.start(px, py, 0.5, 0).u);
      const Rf = O.add(D, N, -2 * O.dot(D, N));
      const out = O.toL(s, h.u);
      Rf.forEach((v, i) => near(v, out[i], 1e-9, 'reflected'));
    }
  });

  test('the axis ray lands on the segment’s centre whatever the freeform’s piston: the surface moves, not the beam', () => {
    const rows = c00 => [
      { t: 10, ap: 8 },
      surf({
        type: 'mirror',
        R: -250,
        d: 20,
        tilt: 8,
        t: -100,
        ff: { type: 'xy', norm: 10, c: { '0,0': c00, '2,1': 0.01 } },
      }),
      surf(),
    ];
    const [a, b] = [0, 0.3].map(c => O.build(rows(c)));
    near(dist(a[0].P, b[0].P), 0, 1e-12, 'the same landing point');
    near(dist(a[0].uOut, b[0].uOut), 0, 1e-15, 'the same turn');
    near(dist(a[0].V, b[0].V), 0.3, 1e-12, 'the vertex moved by the piston');
  });

  test('Fermat: the path from a point source to a point on the reflected ray is stationary across the freeform', () => {
    const ff = {
      type: 'xy',
      norm: 10,
      c: { '2,0': 0.03, '1,1': 0.02, '0,3': -0.01, '3,1': 0.004, '0,4': 0.005 },
    };
    const rows = [
      { t: 50, ap: 6, R: -80 },
      surf({ type: 'mirror', R: -300, d: 15, tilt: 10, tiltY: -4, t: -150, ff }),
      surf(),
    ];
    const S = O.build(rows);
    const s = S[0];
    for (const [px, py] of [
      [2, 3],
      [-4, 1],
    ]) {
      const r0 = O.start(px, py, [0.5, 1], -80);
      const src0 = O.add(r0.p, r0.u, -100); // (any point on the incoming ray stands in for the source, B for the image)
      const [h] = O.trace(S, px, py, [0.5, 1]);
      const B = O.add(h.p, h.u, 200);
      const [x, y] = O.toL(s, O.add(h.p, s.V, -1));
      const L = (a, b) => {
        const q = O.add(s.V, O.toW(s, [a, b, O.sagXY(s, a, b)]));
        return dist(q, src0) + dist(q, B);
      };
      const e = 1e-4;
      const gx = (L(x + e, y) - L(x - e, y)) / (2 * e);
      const gy = (L(x, y + e) - L(x, y - e)) / (2 * e);
      near(Math.hypot(gx, gy), 0, 1e-7, `(${px}, ${py})`);
    }
  });

  test('steep terms still meet: rays land on the sag; a line that never meets the freeform is lost and counted', () => {
    const ff = { type: 'xy', norm: 5, c: { '2,0': 0.8, '0,2': -0.6, '3,0': 0.5, '1,2': -0.4 } };
    const rows = [{ t: 10, ap: 4 }, surf({ type: 'mirror', t: 50, ff }), surf({ t: 0 })];
    const S = O.build(rows);
    for (const [x, y] of [
      [3, 1],
      [-2, -3],
      [1, 3.5],
    ]) {
      const [h] = O.trace(S, x, y, 0);
      const L = O.toL(S[0], O.add(h.p, S[0].V, -1));
      near(O.sagXY(S[0], L[0], L[1]), L[2], 1e-10, `(${x}, ${y})`);
    }
    // a deep bowl a (u² + v²) on a flat: a line rising slowly toward it from below its bottom passes under it, though
    // it meets the flat base far out
    const bowl = O.build([
      { t: 0, ap: 0 },
      surf({ type: 'mirror', t: 0, ff: { type: 'xy', norm: 10, c: { '2,0': 1, '0,2': 1 } } }),
    ])[0];
    bowl.unmet = 0;
    const r = O.hit(bowl, {
      p: O.add(bowl.V, O.toW(bowl, [-1000, 0, -2])),
      u: O.toW(bowl, O.unit([1, 0, 0.001])),
      n: 1,
    });
    assert.equal(r, null);
    assert.equal(bowl.unmet, 1, 'counted');
  });

  test('legacy rows without ff are unchanged bit for bit', () => {
    const rows = [
      { t: 10, ap: 8 },
      surf({ type: 'mirror', R: -250, k: -0.3, d: 20, tilt: 8, t: -100, asph: { 4: 1e-7 } }),
      surf(),
    ];
    const a = O.trace(O.build(rows), 3, 4, 0.5).at(-1).p;
    const b = O.trace(
      O.build([rows[0], { ...rows[1], ff: { type: 'xy', norm: 10, c: { '2,0': 0 } } }, rows[2]]),
      3,
      4,
      0.5,
    ).at(-1).p;
    assert.deepEqual(a, b, 'an all-zero freeform is none');
    assert.equal(O.build(rows)[0].F, null);
  });
});

describe('optimizeAsph with freeform terms', () => {
  /** A sphere mirror turned by tilt (and tiltY) in a collimated beam, focusing on a plane square to the beam. */
  const tilted = (o = {}) => [
    { t: 100, ap: 10 },
    surf({ type: 'mirror', R: -400, tilt: 20, t: -200, ff: { type: 'xy', norm: 10, c: {} }, ...o }),
    surf({ tilt: 0 }),
  ];
  const spot = rows => O.optimizeAsph(rows, { vary: [{ ri: 1, ff: [] }], fields: [0], iters: 0 }).before;

  test('a sphere tilted 20° imaging a point at infinity: XY terms to order 4 shrink its spot 100×', () => {
    const rows = tilted();
    const o = O.optimizeAsph(rows, {
      vary: [{ ri: 1, ff: O.ffKeys('xy', { order: 4 }) }],
      fields: [0],
      refocus: true,
    });
    assert.ok(o.after < o.before / 100, `${o.before} → ${o.after}`);
    near(spot(o.rows), o.after, 1e-9 + 1e-6 * o.after, 'as it says');
    assert.equal(o.lost, 0);
    assert.ok(!('0,0' in o.rows[1].ff.c) && !('1,0' in o.rows[1].ff.c), 'no piston or tilt varied');
  });

  test('the same in Zernikes', () => {
    const rows = tilted({ ff: { type: 'zern', norm: 10, c: {} } });
    const o = O.optimizeAsph(rows, {
      vary: [{ ri: 1, ff: O.ffKeys('zern', { order: 4 }) }],
      fields: [0],
      refocus: true,
    });
    assert.ok(o.after < o.before / 100, `${o.before} → ${o.after}`);
  });

  test('compound tilt (tilt and tiltY): only cross terms correct it; terms even in u alone can’t', () => {
    const rows = tilted({ tiltY: 15 });
    const go = sym =>
      O.optimizeAsph(rows, {
        vary: [{ ri: 1, ff: O.ffKeys('xy', { order: 4, sym }) }],
        fields: [0],
        refocus: true,
      });
    const [even, all] = [go('x'), go(null)];
    assert.ok(all.after < all.before / 100, `all terms: ${all.before} → ${all.after}`);
    assert.ok(even.after > 10 * all.after, `even in u: ${even.after}, all: ${all.after}`);
    // in the plane (tilt alone) the even terms are enough
    const planar = O.optimizeAsph(tilted(), {
      vary: [{ ri: 1, ff: O.ffKeys('xy', { order: 4, sym: 'x' }) }],
      fields: [0],
      refocus: true,
    });
    assert.ok(planar.after < planar.before / 100, `planar, even: ${planar.after}`);
  });

  test('hold: the axis ray’s path and the focal plane stay put, with the freeform off its centre', () => {
    const rows = tilted({ d: 30, ff: { type: 'xy', norm: 10, at: [0, 22], c: {} } });
    const S0 = O.build(rows);
    const o = O.optimizeAsph(rows, {
      vary: [{ ri: 1, ff: O.ffKeys('xy', { order: 3, from: 0 }) }],
      fields: [0],
      hold: true,
    });
    const S1 = O.build(o.rows);
    near(dist(S0[1].P, S1[1].P), 0, 1e-9, 'the focal plane');
    near(dist(S0[0].uOut, S1[0].uOut), 0, 1e-12, 'the axis ray out');
    near(dist(S0[0].V, S1[0].V), 0, 1e-9, 'the parent');
    assert.ok(o.after < o.before / 3, `${o.before} → ${o.after}`);
  });

  test('hold with R varied and no terms: the freeform’s tilt takes up the conic’s change of slope (either side)', () => {
    for (const d of [30, -30]) {
      const rows = tilted({ d, ff: { type: 'xy', norm: 10, c: {} } });
      const S0 = O.build(rows);
      const o = O.optimizeAsph(rows, {
        vary: [{ ri: 1, ff: O.ffKeys('xy', { order: 3 }), ry: true }],
        fields: [0],
        hold: true,
      });
      const S1 = O.build(o.rows);
      assert.notEqual(o.rows[1].R, rows[1].R, 'R moved');
      near(dist(S0[1].P, S1[1].P), 0, 1e-9, `the focal plane (d ${d})`);
      near(dist(S0[0].uOut, S1[0].uOut), 0, 1e-12, 'the axis ray out');
    }
  });

  test('terms that duplicate others on the surface aren’t varied: the asphere’s under a freeform, a quadratic per R or Rx', () => {
    const rows = tilted({ d: 30, Rx: -380, asph: { 4: 1e-9 } });
    const all = O.ffKeys('xy', { order: 4 });
    const o = O.optimizeAsph(rows, {
      vary: [{ ri: 1, p: [4, 6], ff: all, rx: true, ry: true }],
      fields: [0],
      iters: 3,
    });
    assert.deepEqual(o.fixed.length, 1);
    assert.deepEqual(o.fixed[0].asph, [4, 6], 'the asphere terms: the polynomial spans them');
    assert.deepEqual([...o.fixed[0].ff].sort(), ['0,2', '2,0'], 'y² for R, x² for Rx (1,1 stays)');
    assert.deepEqual(O.asphTerms(o.rows[1].asph), { 4: 1e-9 }, 'left as it was');
    for (const k of ['0,2', '2,0']) assert.ok(!o.rows[1].ff.c[k], k);
    assert.notEqual(o.rows[1].Rx, rows[1].Rx, 'Rx varied');
    // turned a quarter turn, the freeform's u runs along the parent's y: R's quadratic is its u²
    const turned = tilted({ d: 30, Rx: -380, ff: { type: 'xy', norm: 10, rot: 90, c: {} } });
    const t = O.optimizeAsph(turned, { vary: [{ ri: 1, ff: all, ry: true }], fields: [0], iters: 0 });
    assert.deepEqual(t.fixed, [{ ri: 1, ff: ['2,0'] }]);
    // in Zernikes, y² is mostly astigmatism (Noll 6, ρ² cos 2θ), not the xy term (5)
    const z = tilted({ d: 30, Rx: -380, ff: { type: 'zern', norm: 10, c: {} } });
    const zk = O.ffKeys('zern', { order: 4 });
    const zo = O.optimizeAsph(z, { vary: [{ ri: 1, ff: zk, ry: true }], fields: [0], iters: 0 });
    assert.deepEqual(zo.fixed.map(f => f.ff.map(String)), [['6']]);
    // nothing duplicated: nothing left out
    const plain = O.optimizeAsph(tilted({ Rx: -380 }), { vary: [{ ri: 1, p: [4], rx: true }], fields: [0], iters: 0 });
    assert.deepEqual(plain.fixed, []);
  });

  test('d varied within bounds', () => {
    const rows = tilted({ R: -400, k: -1, d: 40, tilt: 0 });
    const o = O.optimizeAsph(rows, {
      vary: [{ ri: 1, d: true, lim: { d: [35, 60] } }],
      fields: [0],
      refocus: true,
    });
    assert.ok(o.rows[1].d >= 35 && o.rows[1].d <= 60, `d ${o.rows[1].d}`);
    assert.throws(() => O.optimizeAsph(rows, { vary: [{ ri: 1, d: true }], hold: true }), /can’t vary/);
  });

  test('lost rays: refused by default; with the penalty a step may lose them, and says how many', () => {
    const rows = tilted({ ap: 0 });
    rows[2].ap = 0.02; // (a detector aperture at the spot's edge)
    const S = O.build(rows);
    const ref = O.optimizeAsph(rows, { vary: [{ ri: 1, ff: ['2,0', '0,2'] }], fields: [0] });
    const pen = O.optimizeAsph(rows, { vary: [{ ri: 1, ff: ['2,0', '0,2'] }], fields: [0], lost: 'penalty' });
    assert.equal(ref.lost, 0);
    assert.ok(Number.isInteger(pen.lost));
    assert.ok(pen.after <= ref.before + 1e-12);
    assert.ok(S.length === 2);
  });

  test('configurations through fixed hardware: the other beam meets the same optics, placed where this one’s are', () => {
    // two configurations: a wedge before the mirror whose index differs between them (a beam split two ways, as a
    // Wollaston's polarisations are); the wedge, the mirror and the detector are the same hardware
    const cfg = n => [
      { t: 20, ap: 6 },
      surf({ id: 1, t: 5, n, tilt: 10, tiltY: 2 }),
      surf({ id: 2, t: 80, tilt: -25, tiltY: -2 }),
      surf({ id: 3, type: 'mirror', R: -400, d: 25, tilt: 12, t: -190, ff: { type: 'xy', norm: 8, c: {} } }),
      surf({ id: 4 }),
    ];
    const [A, B] = [cfg(1.5), cfg(1.7)];
    const vary = [{ ri: 3, ff: O.ffKeys('xy', { order: 3 }) }];
    const o = O.optimizeAsph(A, { vary, fields: [0], configs: [{ rows: B }], fixedHardware: true });
    const [SA, SB] = [O.build(o.rows), O.build(o.configs[0])];
    // the mirror is where it is in A: a point of its surface in A lies on B's too
    for (const [x, y] of [
      [0, 25],
      [5, 20],
      [-4, 31],
    ]) {
      const w = O.add(SA[2].V, O.toW(SA[2], [x, y, O.sagXY(SA[2], x, y)]));
      const q = O.toL(SB[2], O.add(w, SB[2].V, -1));
      near(O.sagXY(SB[2], q[0], q[1]), q[2], 1e-9, `(${x}, ${y}) on both`);
    }
    for (const i of [0, 1, 2]) near(dist(SA[i].V, SB[i].V), 0, 1e-9, `surface ${i + 1} where it is in A`);
    near(O.dot(O.add(SB[3].P, SA[3].V, -1), SA[3].ez), 0, 1e-9, 'on the same detector plane');
    near(Math.abs(O.dot(SA[3].ez, SB[3].ez)), 1, 1e-12, 'the detector turned alike');
    assert.ok(dist(SA[2].P, SB[2].P) > 0.1, 'B’s light meets the mirror elsewhere');
    assert.ok(o.after < o.before, `${o.before} → ${o.after}`);
    assert.ok(Array.isArray(o.configs) && o.configs.length === 1);
  });
});

describe('placeRow keeps a freeform where it is', () => {
  test('in 3D, the beam landing off its y: the clock turns and the freeform turns back with it', () => {
    const rows = [
      { t: 20, ap: 6 },
      surf({ type: 'mirror', t: 60, tilt: 20, tiltY: 0 }),
      surf({
        type: 'mirror',
        R: -300,
        d: 20,
        tilt: 8,
        tiltY: 3,
        t: -100,
        ff: { type: 'xy', norm: 8, c: { '2,1': 0.01, '1,1': 0.02, '0,3': -0.005 } },
      }),
      surf(),
    ];
    const S = O.build(rows);
    const pose = O.poseOf(S[1]);
    const pts = [
      [0, 20],
      [4, 17],
      [-5, 24],
    ].map(([x, y]) => O.add(S[1].V, O.toW(S[1], [x, y, O.sagXY(S[1], x, y)])));
    const r2 = structuredClone(rows);
    r2[1].tiltY = 2; // (the fold turned: the beam lands elsewhere, off the mirror's y)
    assert.ok(O.placeRow(r2, 2, pose));
    const T = O.build(r2);
    for (const w of pts) {
      const q = O.toL(T[1], O.add(w, T[1].V, -1));
      near(O.sagXY(T[1], q[0], q[1]), q[2], 1e-9, 'its points still on it');
    }
    assert.ok(r2[2].ff.at && r2[2].ff.rot, 'a centre and turn of its own');
  });

  test('a toroid (with a freeform on it) turns about its sweep axis instead: the same surface, not slid along its x', () => {
    const ff = { type: 'xy', norm: 8, c: { '2,1': 0.004, '1,1': 0.003 } };
    const mk = f => [
      { t: 20, ap: 6 },
      surf({ type: 'mirror', t: 60, tilt: 20 }),
      surf({
        type: 'mirror',
        R: -300,
        Rx: -360,
        k: -0.3,
        d: 20,
        tilt: 8,
        tiltY: 3,
        t: -100,
        ...(f && { ff }),
      }),
      surf(),
    ];
    for (const [f, tol] of [
      [false, 1e-11],
      [true, 2e-6], // (the freeform to first order in the turn, here 0.017 rad: 1 µm, ∝ the turn)
    ]) {
      const rows = mk(f);
      const S = O.build(rows);
      const pose = O.poseOf(S[1]);
      const pts = [
        [0, 20],
        [5, 16],
        [-6, 25],
      ].map(([x, y]) => O.add(S[1].V, O.toW(S[1], [x, y, O.sagXY(S[1], x, y)])));
      const r2 = structuredClone(rows);
      r2[1].tiltY = 2;
      assert.ok(O.placeRow(r2, 2, pose));
      const T = O.build(r2);
      for (const w of pts) {
        const q = O.toL(T[1], O.add(w, T[1].V, -1));
        near(O.sagXY(T[1], q[0], q[1]), q[2], tol, `its points still on it${f ? ' (freeform)' : ''}`);
      }
    }
  });
});

describe('freeform I/O', () => {
  const xy = {
    type: 'xy',
    norm: 9,
    c: { '2,0': 0.01, '1,1': -0.008, '0,2': 0.006, '2,1': 0.003, '0,3': -0.002, '3,1': 0.001, '0,4': 0.0007 },
  };
  const zern = {
    type: 'zern',
    norm: 9,
    rot: 17,
    at: [1, 23],
    c: { 4: 0.004, 5: -0.003, 7: 0.002, 8: 0.0015, 9: -0.001, 12: 0.0005, 13: 0.0004 },
  };
  /** An off-axis freeform mirror after a fold (so it is written in a flipped frame), then another, in 3D or not. */
  // (in the plane: terms even in x, so the axis ray stays in it, and no centre off it)
  const even = ff => ({
    ...ff,
    at: ff.at && [0, ff.at[1]],
    rot: undefined,
    c: Object.fromEntries(
      Object.entries(ff.c).filter(([k]) => O.ffKeys(ff.type, { order: 10, from: 0, sym: 'x' }).includes(k)),
    ),
  });
  const design = (f, three, ff = three ? f : even(f)) => [
    { t: 100, ap: 8 },
    surf({ type: 'mirror', tilt: 20, t: 80, ...(three && { tiltY: 7 }) }),
    surf({
      type: 'mirror',
      R: -300,
      k: -0.4,
      asph: { 4: 2e-8 },
      d: 22,
      tilt: 6,
      t: -120,
      ff,
      ...(three && { tiltY: -3, clock: 12 }),
    }),
    surf({ type: 'mirror', tilt: -15, t: 60, ff: { ...ff, at: undefined, rot: undefined } }),
    surf(),
  ];
  const rays = [
    [0, 0, 0.5],
    [3, -4, 0.5],
    [-5, 2, [0.3, -0.4]],
    [6, 5, 0],
  ];
  for (const [ff, name, type] of [
    [xy, 'XY', 'XPOLYNOM'],
    [zern, 'Zernike', 'SZERNSAG'],
  ])
    for (const three of [false, true])
      test(`${name}${three ? ' in 3D' : ''}: written as ${type} and read back, the same rays to 1e-10`, () => {
        const rows = design(ff, three);
        const txt = O.zemax(rows, { fields: three ? [0, 0.5, [0.3, -0.4]] : [0, 0.5] });
        assert.equal(txt.match(new RegExp(`TYPE ${type}`, 'g'))?.length, 2);
        const im = O.fromZemax(txt, { plane: three ? '3d' : 'yz' });
        assert.deepEqual(im.warnings, []);
        assert.equal(im.rows.filter(r => r.ff?.type === ff.type).length, 2);
        const [A, B] = [rows, im.rows].map(R => O.build(R));
        for (const [x, y, f] of rays.filter(r => three || !Array.isArray(r[2]))) {
          const [a, b] = [A, B].map(S => O.trace(S, x, y, f).at(-1));
          near(dist(a.p, b.p), 0, 1e-10, `(${x}, ${y}) field ${f}`);
          near(dist(a.u, b.u), 0, 1e-12, `(${x}, ${y}) field ${f}: direction`);
        }
        assert.equal(O.ffNote(rows), '');
      });

  test('ffNote: a toroid’s sweep and odd terms aren’t written with a freeform', () => {
    const rows = design(xy, false);
    rows[2].Rx = -250;
    rows[3].asph = { 3: 1e-6 };
    assert.match(O.ffNote(rows), /toroid.*odd asphere/);
  });

  test('legacy files without freeforms export as before', () => {
    const rows = design(null, true);
    for (const r of rows) delete r.ff;
    assert.ok(!/XPOLYNOM|SZERNSAG|XDAT/.test(O.zemax(rows, {})));
  });
});

describe('freeforms re-described and reversed', () => {
  const rows = three => [
    { t: 100, ap: 8 },
    surf({ type: 'mirror', tilt: 20, t: 80, ...(three && { tiltY: 7 }) }),
    surf({
      type: 'mirror',
      R: -300,
      d: 22,
      tilt: 6,
      t: -120,
      // (in the plane: symmetric about it, so the light stays in it)
      ff: three
        ? { type: 'zern', norm: 9, rot: 30, at: [1, 20], c: { 4: 0.004, 5: -0.003, 7: 0.002, 8: 0.0015 } }
        : { type: 'zern', norm: 9, at: [0, 20], c: { 4: 0.004, 6: -0.003, 7: 0.002 } },
      ...(three && { tiltY: -3, clock: 12 }),
    }),
    surf({
      type: 'mirror',
      tilt: -15,
      t: 60,
      ff: { type: 'xy', norm: 9, c: { '2,0': 0.01, ...(three && { '1,2': 0.003 }), '0,3': 0.002 } },
    }),
    surf(),
  ];
  for (const three of [false, true])
    test(`placeRows keeps them: the same rays${three ? ' (3D)' : ''}`, () => {
      const R = rows(three);
      const S = O.build(R);
      const P = O.placeRows(
        S.map(s => [s]),
        { ap: 8, D3: three },
      );
      assert.equal(P.rows.filter(r => r.ff).length, 2);
      const T = O.build([{ ...P.rows[0], t: 100 }, ...P.rows.slice(1)]);
      for (const [x, y] of [
        [0, 0],
        [3, -4],
        [-5, 2],
      ]) {
        const [a, b] = [S, T].map(Q => O.trace(Q, x, y, 0.3).at(-1));
        near(dist(a.p, b.p), 0, 1e-9, `(${x}, ${y})`);
      }
    });

  test('reverseSystem: the reversed design keeps its freeforms', () => {
    const rv = O.reverseSystem({ rows: rows(true), fields: [0] });
    assert.equal(rv.rows.filter(r => r.ff).length, 2);
  });
});

describe('freeforms for Python', () => {
  const rows = ff => [
    { t: 100, ap: 8 },
    surf({ type: 'mirror', R: -300, d: 22, tilt: 6, t: -120, asph: { 4: 1e-8 }, ff }),
    surf(),
  ];
  const sym = { type: 'zern', norm: 9, c: { 4: 0.004, 6: -0.002, 7: 0.001, 11: 3e-4 } };

  test('zernOf: monomials back to Noll coefficients, exactly', () => {
    const a = [
      0, 0.3, -0.2, 0.1, 0.05, -0.04, 0.03, 0.02, -0.01, 0.007, 0.004, -0.003, 0.002, 0.001, -5e-4, 2e-4,
    ];
    const P = a.reduce((P, v, j) => (j ? O.pAdd(P, O.zernXY(j), v) : P), O.pZero(0));
    O.zernOf(P).forEach((v, j) => near(v, a[j] ?? 0, 1e-13, `Z${j}`));
  });

  test('optiland: a polynomial surface whose terms about the vertex are the freeform’s with its even terms', () => {
    const txt = O.toPython(rows(sym), 'optiland');
    assert.match(txt, /surface_type="polynomial", coefficients=FREEFORM\[i - 2\]/);
    assert.ok(!/ASPH = /.test(txt), 'its asphere terms folded in');
    const C = JSON.parse(/FREEFORM = \{0: (.*)\}\n/.exec(txt)[1]);
    const s = O.build(rows(sym))[0];
    for (const [x, y] of [
      [1, 20],
      [-3, 26],
      [4, 15],
    ]) {
      const poly = C.reduce((t, r, i) => t + r.reduce((u, c, j) => u + c * x ** i * y ** j, 0), 0);
      near(poly, O.sagXY(s, x, y) - O.sag(s.c, s.k, x * x + y * y), 1e-12, `(${x}, ${y})`);
    }
  });

  test('batoid: Zernikes about the vertex, added to the conic and its terms', () => {
    const txt = O.toPython(rows({ ...sym, rot: 20, c: { ...sym.c, 5: 1e-3 } }), 'batoid');
    assert.match(
      txt,
      /batoid\.Sum\(\[surf, batoid\.Zernike\(ZERNIKE\[i\]\[1\], R_outer=ZERNIKE\[i\]\[0\]\)\]\)/,
    );
    const [, Rout, list] = /ZERNIKE = \{0: \((\S+), \[(.*)\]\)\}/.exec(txt);
    const a = JSON.parse(`[${list}]`);
    const s = O.build(rows({ ...sym, rot: 20, c: { ...sym.c, 5: 1e-3 } }))[0];
    const F = O.ffBuild({
      type: 'zern',
      norm: +Rout,
      at: [0, 0],
      c: Object.fromEntries(a.map((v, j) => [j, v]).slice(1)),
    });
    for (const [x, y] of [
      [1, 20],
      [-3, 26],
    ])
      near(O.ffEval(F, x, y)[0], O.ffEval(s.F, x, y)[0], 1e-12, `(${x}, ${y})`);
  });

  test('refused: optiland with terms odd in x (out of its plane); a freeform on a toroid', () => {
    assert.throws(() => O.toPython(rows({ ...sym, c: { 5: 1e-3 } }), 'optiland'), /odd in x/);
    const r = rows(sym);
    r[1].Rx = -250;
    assert.throws(() => O.toPython(r, 'batoid'), /toroid/);
  });
});
