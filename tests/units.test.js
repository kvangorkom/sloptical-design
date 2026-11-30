// The readouts' units (src/app/units.js, File ▸ Options ▸ Units). Run: node --test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { lenText, waveText, spotSize, spotSizeXY, xyText } = require('../src/app/units.js');
const O = require('../src/engine');

test('lateral lengths: auto (µm below 0.1 mm), mm, µm, m', () => {
  assert.equal(lenText(0.0123), '12.3 µm');
  assert.equal(lenText(0.25), '0.25 mm');
  assert.equal(lenText(0.0123, 'mm'), '0.0123 mm');
  assert.equal(lenText(2.5, 'um'), '2500 µm');
  assert.equal(lenText(2500, 'm'), '2.5 m');
  assert.equal(lenText(Infinity), '∞');
});

test('wavefront errors: in waves of their wavelength, or as a length', () => {
  assert.equal(waveText(0.25, 0.6), '0.25 λ');
  assert.equal(waveText(0.25, 0.6, 'um'), '0.15 µm');
  assert.equal(waveText(0.25, 0.6, 'mm'), '1.50e-4 mm');
});

test('spot sizes: lengths, or angles through the plate scale', () => {
  // f = 1000 mm: 1 mm per mrad; an RMS radius of 4.848 µm is 1″
  const r = (1000 * Math.PI) / 648000;
  assert.equal(spotSize(r, false, { spot: 'arcsec' }, 1000), '1″');
  assert.equal(spotSize(r, false, { spot: 'lat' }, 1000), '4.848 µm');
  assert.equal(spotSize(0.001, false, { spot: 'rad' }, 1000), '1.00e-6 rad');
  assert.equal(
    spotSize(r, false, { spot: 'arcsec' }),
    '4.848 µm',
    'no plate scale (a finite object): a length',
  );
  assert.equal(spotSize(0.01, true, { lat: 'um' }), '16.65 µm', 'FWHM: 2 √(ln 2) × the RMS radius');
});

test('spot sizes in x and y apart: RMS spreads, or each one’s Gaussian FWHM; a round spot agrees with the radius', () => {
  const pts = [
    [1, 0],
    [-1, 0],
    [0, 3],
    [0, -3],
  ].map(([x, y]) => [x * 1e-3, y * 1e-3]);
  const m = O.spot(pts);
  assert.ok(Math.abs(m.rx - 1e-3 / Math.SQRT2) < 1e-15 && Math.abs(m.ry - 3e-3 / Math.SQRT2) < 1e-15);
  assert.ok(Math.abs(Math.hypot(m.rx, m.ry) - m.rms) < 1e-15);
  assert.equal(spotSizeXY(0.01, 0.02, false), '10×20 µm');
  assert.equal(spotSizeXY(0.01, 0.2, false), '0.01×0.2 mm', 'one unit for both, by the larger');
  const s = 0.01 / Math.SQRT2; // a round spot of RMS radius 10 µm
  assert.equal(spotSizeXY(s, s, true), '16.7×16.7 µm');
  assert.equal(spotSize(0.01, true), '16.65 µm');
  // as angles: each through its own plate scale (an anamorphic image)
  const r = (1000 * Math.PI) / 648000; // 1″ at 1000 mm per rad
  assert.equal(spotSizeXY(r, r, false, { spot: 'arcsec' }, [1000, 2000]), '1×0.5″');
  assert.equal(
    spotSizeXY(r, r, false, { spot: 'arcsec' }, [0, 0]),
    '4.85×4.85 µm',
    'no plate scale: lengths',
  );
});

test('hover readouts: a plot point in the units chosen, to the pixel', () => {
  // auto: by the plot's half-width (a 50 µm spot reads in µm across it), decimals to a pixel's size
  assert.equal(xyText(0.0123, -0.004, { R: 0.05, px: 0.0005 }), 'x 12.3  y -4.0 µm');
  assert.equal(xyText(1.234, -0.0001, { R: 5, px: 0.04 }), 'x 1.23  y 0.00 mm'); // (no −0)
  assert.equal(xyText(1.234, 2, { u: { lat: 'um' }, R: 5, px: 0.04 }), 'x 1234  y 2000 µm');
  // angles through the plate scales (f = 1000 mm: 4.848 µm is 1″), from the centroid
  const r = (1000 * Math.PI) / 648000;
  assert.equal(xyText(r, -2 * r, { u: { spot: 'arcsec' }, k: [1000, 1000], d: 'Δ' }), 'Δx 1  Δy -2″');
  assert.equal(xyText(r, 0, { u: { spot: 'arcsec', lat: 'mm' } }), 'x 0.004848  y 0 mm'); // (no plate scale: lengths)
});
