// optimizeAsph for spectrographs: the spread across the dispersion held (across), residuals per resolution element
// (units 'R'), wavelength weights, and the detector's tilt varied (retilt).
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const L = [0.2, 0.25, 0.3];
/** A collimated beam on a 1200 l/mm grating at 45°, an off-axis paraboloid camera (f ≈ 85 mm) with an XY freeform, a detector. */
const spectro = (dt = 0) => [
  { R: 0, t: 50, ap: 6, lam: 0.25, fields: [0], lams: L },
  surf({ type: 'mirror', tilt: -45, lines: 1200, order: -1, t: 100 }),
  surf({ type: 'mirror', R: -160, k: -1, d: 30, t: 85, ff: { type: 'xy', norm: 12, c: {} } }),
  surf({ tilt: dt }),
];
/** Each wavelength's chief-ray dispersion direction on the detector, and the rays' RMS spread across it (mm): the worst. */
function across(rows) {
  const S = O.build(rows);
  let worst = 0;
  for (const l of L) {
    const Sl = O.atWavelength(S, rows, l, 0.25);
    const a = O.trace(Sl, 0, 0, 0).at(-1).loc;
    const b = O.trace(O.atWavelength(S, rows, l + 1e-4, 0.25), 0, 0, 0).at(-1).loc;
    const e = [b[0] - a[0], b[1] - a[1]];
    const n = Math.hypot(...e);
    const v = [];
    for (let i = -4; i <= 4; i++)
      for (let j = -4; j <= 4; j++)
        if (i * i + j * j <= 16) {
          const h = O.trace(Sl, i * 1.4, j * 1.4, 0).at(-1);
          if (h?.loc) v.push((-(h.loc[0] - a[0]) * e[1] + (h.loc[1] - a[1]) * e[0]) / n);
        }
    const m = v.reduce((s, x) => s + x, 0) / v.length;
    worst = Math.max(worst, Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length));
  }
  return worst;
}
const go = (o = {}, dt = 0) =>
  O.optimizeAsph(spectro(dt), {
    vary: [{ ri: 2, ff: O.ffKeys('xy', { order: 4 }) }],
    fields: [0],
    lambdas: L,
    lambda: 0.25,
    hold: true,
    along: 'e',
    by: 'fwhm',
    ...o,
  });

describe('optimizeAsph for spectrographs', () => {
  test('FWHM along the dispersion alone smears the line across it; across holds it', () => {
    const plain = go();
    const held = go({ across: { w: 1, t: 0.002 } });
    assert.ok(across(plain.rows) > 0.2, `without: ${across(plain.rows)} mm across`);
    assert.ok(across(held.rows) < 0.05, `with across: ${across(held.rows)} mm across`);
    assert.ok(held.after < held.before / 10, `and the line still narrows: ${held.before} → ${held.after}`);
  });

  test("units 'R': the residuals are FWHM / (λ dx/dλ), i.e. 1/R", () => {
    const mm = go({ iters: 0 });
    const R = go({ iters: 0, units: 'R' });
    // f ≈ 85 mm after 1200 l/mm: dx/dλ ≈ 85 × 1.2/cos β ≈ 90–130 mm/µm, so FWHM / (1/R) = λ dx/dλ ≈ 20–35 mm
    const ratio = mm.before / R.before;
    assert.ok(ratio > 18 && ratio < 35, `FWHM(mm) / (1/R) = ${ratio}`);
    assert.throws(() => go({ units: 'R', along: 'x', by: 'rms' }), /dispersion only/);
  });

  test('weights: a heavier wavelength comes out narrower', () => {
    const fw = (rows, l) => {
      const o = O.optimizeAsph(rows, { vary: [{ ri: 2, ff: [] }], fields: [0], lambdas: [l], lambda: 0.25, along: 'e', by: 'fwhm', iters: 0 });
      return o.before;
    };
    const even = go({ across: 0.5, iters: 15 });
    const heavy = go({ across: 0.5, iters: 15, weights: [10, 1, 1] });
    assert.ok(fw(heavy.rows, 0.2) < fw(even.rows, 0.2), `${fw(heavy.rows, 0.2)} vs ${fw(even.rows, 0.2)}`);
  });

  test('retilt: the detector turns to the focal surface', () => {
    const fixed = go({}, 8);
    const free = go({ retilt: true }, 8);
    assert.ok(free.after < 0.95 * fixed.after, `${fixed.after} → ${free.after}`);
    assert.notEqual(free.rows[3].tilt, 8);
    assert.equal(fixed.rows[3].tilt, 8);
  });
});
