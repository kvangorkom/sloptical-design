// units.js — the units readouts are given in (File ▸ Options ▸ Units): lateral lengths (spot sizes, footprints, beam
// radii), wavefront errors (in waves of their own wavelength, or a length), and spot sizes, which can instead be angles
// through the plate scale where the spot is. The design itself is always in mm. Each takes the unit chosen; in the app,
// opts.uLat, opts.uSurf and opts.uSpot (options.js).
(function (G) {
  const num = v =>
    typeof nf === 'function' // (the app's, state.js; a const, so not on G)
      ? nf(v)
      : v !== v
        ? '—'
        : Math.abs(v) >= 1e5 || (v && Math.abs(v) < 1e-3)
          ? v.toExponential(2)
          : +v.toPrecision(4);
  const LEN = { mm: [1, ' mm'], um: [1e3, ' µm'], m: [1e-3, ' m'] };
  const ANG = {
    deg: [180 / Math.PI, '°'],
    arcmin: [10800 / Math.PI, '′'],
    arcsec: [648000 / Math.PI, '″'],
    rad: [1, ' rad'],
  };
  /** A lateral length v (mm) in unit u: mm, um, m, or auto (µm below 0.1 mm, else mm). */
  function lenText(v, u = 'auto') {
    if (!isFinite(v)) return v === Infinity || v === -Infinity ? '∞' : '—';
    const [f, s] = LEN[u] ?? LEN[Math.abs(v) < 0.1 ? 'um' : 'mm'];
    return num(v * f) + s;
  }
  /** An angle v (rad) in unit u: deg, arcmin, arcsec or rad. */
  const angText = (v, u) => num(v * ANG[u][0]) + ANG[u][1];
  /** A wavefront error v (waves of lam µm) in unit u: waves, or a length (mm, um, m). */
  const waveText = (v, lam, u = 'waves') => (LEN[u] ? lenText(v * lam * 1e-3, u) : `${num(v)} λ`);
  /** A spot's size as the diagrams report it: its RMS radius r (mm), or (fwhm) the full width at half maximum of a round
   *  Gaussian spot with that RMS radius, 2 √(ln 2) r. As a length (u.lat), or, with u.spot an angle unit and k the plate
   *  scale there (mm per rad), as an angle. */
  function spotSize(r, fwhm, u = {}, k) {
    const v = fwhm ? 2 * Math.sqrt(Math.LN2) * r : r;
    return ANG[u.spot] && k ? angText(v / k, u.spot) : lenText(v, u.lat);
  }
  /** A spot's size in x and y apart, "a×b unit": its RMS spreads sx, sy (mm), or (fwhm) the FWHM of a Gaussian with each,
   *  2 √(2 ln 2) σ (a round spot gives what spotSize does: rms² = sx² + sy²). As lengths in one unit (u.lat; auto: by the
   *  larger), or as angles through the plate scales k = [kx, ky] (mm per rad). To three figures, to fit. */
  function spotSizeXY(sx, sy, fwhm, u = {}, k = []) {
    const g = fwhm ? 2 * Math.sqrt(2 * Math.LN2) : 1;
    const ang = ANG[u.spot] && k[0] && k[1];
    const [f, s] = ang ? ANG[u.spot] : (LEN[u.lat] ?? LEN[Math.max(sx, sy) * g < 0.1 ? 'um' : 'mm']);
    const n3 = v =>
      Math.abs(v) >= 1e5 || (v && Math.abs(v) < 1e-3) ? v.toExponential(1) : +v.toPrecision(3);
    const [a, b] = [sx, sy].map((v, i) => n3((g * v * f) / (ang ? k[i] : 1)));
    return `${a}×${b}${s}`;
  }
  /** A point (x, y) on a plot (mm) as its hover readout, "x a  y b unit": lengths in u.lat (auto: by the plot's
   *  half-width R, so the unit holds still across it), or, with u.spot an angle unit and plate scales k = [kx, ky] (mm per
   *  rad), angles. To the plot's resolution, px (mm per pixel); d prefixes each (Δ: from a centroid). */
  function xyText(x, y, { u = {}, R = Math.max(Math.abs(x), Math.abs(y)), px = 0, k = [], d = '' } = {}) {
    const ang = ANG[u.spot] && k[0] && k[1];
    const [f, s] = ang ? ANG[u.spot] : (LEN[u.lat] ?? LEN[R < 0.1 ? 'um' : 'mm']);
    const t = (v, i) => {
      const g = f / (ang ? k[i] : 1);
      const n = px > 0 ? Math.max(0, Math.min(8, -Math.floor(Math.log10(px * g)))) : -1; // (decimals: to the pixel)
      return n < 0 ? num(v * g) : (v * g).toFixed(n).replace(/^-(?=[0.]*$)/, ''); // (no −0)
    };
    return `${d}x ${t(x, 0)}  ${d}y ${t(y, 1)}${s}`;
  }
  /** The hover readout on a plot (canvas c): at(x, y), from the cursor in c's CSS pixels, gives the text there, or nothing
   *  off the plot; it shows by the cursor until the cursor leaves. Set again whenever the plot is redrawn: a readout
   *  showing is redone with it (a live edit, the units changed), also on a canvas drawn afresh under a still cursor. */
  const tip = { el: null, c: null, x: 0, y: 0 };
  function tipAt(c, x, y) {
    tip.el ??= Object.assign(document.body.appendChild(document.createElement('div')), {
      className: 'plotTip',
    });
    Object.assign(tip, { c, x, y });
    const r = c?.isConnected && c.getBoundingClientRect();
    const s = r?.width ? c.hoverAt?.(x - r.left, y - r.top) : null;
    tip.el.hidden = !s;
    if (!s) return;
    tip.el.textContent = s;
    tip.el.style.left = Math.max(4, Math.min(x + 12, innerWidth - tip.el.offsetWidth - 4)) + 'px';
    tip.el.style.top =
      (y + 18 + tip.el.offsetHeight > innerHeight ? y - tip.el.offsetHeight - 6 : y + 18) + 'px';
  }
  function plotHover(c, at) {
    c.hoverAt = at;
    if (!c.dataset.hover) {
      c.dataset.hover = 1;
      c.addEventListener('pointermove', e => tipAt(c, e.clientX, e.clientY));
      c.addEventListener('pointerleave', () => tipAt(null));
    }
    if (tip.c === c || (tip.c && !tip.c.isConnected && document.elementFromPoint(tip.x, tip.y) === c))
      tipAt(c, tip.x, tip.y);
  }
  const api = { lenText, angText, waveText, spotSize, spotSizeXY, xyText, plotHover, ANG };
  if (typeof module === 'object') module.exports = api;
  else Object.assign(G, api);
})(globalThis);
