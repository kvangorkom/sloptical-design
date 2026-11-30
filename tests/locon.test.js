// Optics.locOn: a world point placed on a surface as a hit there reports it (loc), so the popups can lay another
// configuration's light on the active one's surface.
// Run: node --test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);

/** Every grid ray's hit on surface si: locOn of its world point is its loc. */
function agrees(rows, si, field = 0.3) {
  const S = O.build(rows);
  let n = 0;
  for (const [x, y] of O.grid(rows[0].ap, 7)) {
    const q = O.trace(S, x, y, field)[si];
    if (!q) continue;
    const l = O.locOn(S[si], q.p);
    near(l[0], q.loc[0], 1e-9, `x (${x}, ${y})`);
    near(l[1], q.loc[1], 1e-9, `y (${x}, ${y})`);
    n++;
  }
  assert.ok(n > 20, `${n} rays`);
}

test('an off-axis paraboloid, a tilted flat after it, in 3D', () => {
  const rows = [
    { t: 50, ap: 10 },
    surf({ type: 'mirror', R: -400, k: -1, d: 60, t: -150 }),
    surf({ type: 'mirror', tilt: 30, tiltY: 10, t: 80 }),
    surf(),
  ];
  agrees(rows, 0, [0.2, 0.3]);
  agrees(rows, 1, [0.2, 0.3]);
  agrees(rows, 2, [0.2, 0.3]);
});

test("a segment placed by angle (oa 'angle') and a lens face", () => {
  agrees(
    [
      { t: 50, ap: 10 },
      surf({ type: 'mirror', R: -400, k: -0.5, d: 15, oa: 'angle', t: -150 }),
      surf({ R: -80, n: 1.5, t: -8 }),
      surf({ t: -100 }),
      surf(),
    ],
    0,
  );
});

test('a point off the surface: its local x, y about the segment centre', () => {
  const S = O.build([{ t: 50, ap: 10 }, surf({ tilt: 20, t: 100 }), surf()]);
  const s = S[0];
  const p = O.add(O.add(s.V, O.toW(s, [2, 3, 0])), s.ez ?? [0, 0, 1], 5); // (5 mm along its normal)
  const l = O.locOn(s, p);
  near(l[0], 2, 1e-12);
  near(l[1], 3, 1e-12);
});
