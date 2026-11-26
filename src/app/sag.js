// sag.js — the Sag tab of a surface's popup, for an aspheric surface (a conic, terms, a toroid), as OpticStudio's Surface
// Sag and CODE V's aspheric departure: the surface's sag, or its departure from a reference (Optics.sagMap), over its clear
// aperture (or, without one, the beam's footprint there): a map, and the cross-sections along x and y through the
// aperture's centre, with the reference's radius (a paraboloid's off-axis distance and tilt too) and the departure's PV,
// RMS and steepest slope. Coordinates are the surface's own, as its footprint's: x, and y about the segment centre; sag is
// along the parent's axis, from the aperture's centre; departures are normal to the reference.
// Settings: p.sg { show: 'dep' | 'sag', ref: 'bfs' | 'edge' | 'para' | 'oap' | 'base' | 'ff' }; new popups take the last used.
const SAG_REFS = [
  ['bfs', 'best-fit sphere', 'The sphere of least RMS departure, free in radius and placement'],
  [
    'edge',
    'sphere through rim',
    'The sphere tangent at the aperture’s centre through its rim (on axis: through vertex and edge)',
  ],
  [
    'para',
    'best-fit paraboloid',
    'The paraboloid of least RMS departure, any radius and pose: an off-axis parabola for a segment',
  ],
  ['oap', 'best-fit off-axis conic', 'The conic of least RMS departure, any radius, conic constant and pose'],
  ['base', 'base conic', 'The surface’s own R and k, without its terms or toroidal sweep: what those add'],
  [
    'ff',
    'freeform alone',
    'The freeform polynomial’s own sag (along the parent’s axis): what it adds to the rest',
  ],
];
/** Whether surface i offers the Sag tab: aspheric (k ≠ 0, terms, a toroid or a freeform), not an ideal lens, a caliball or a segment
 *  placed by its normal angle. */
const sagFor = i => {
  const s = S[i];
  return !!s && !s.para && !s.seg && !s.ball && !!(s.k || s.A || s.tor || s.F);
};
/** The region sampled on surface i: its clear aperture, else the beam's footprint (every field), round about its centre. */
function sagAperture(i) {
  const s = S[i];
  if (s.ap > 0) return { ap: s.ap, apX: s.apX > 0 ? s.apX : 0, at: [...(s.apAt ?? [0, 0])], beam: false };
  const P = sys.fields.flatMap((_, fi) => footprint(i, fi).map(q => q.loc));
  if (!P.length) return null;
  const mid = k => (Math.min(...P.map(p => p[k])) + Math.max(...P.map(p => p[k]))) / 2;
  const at = [mid(0), mid(1)];
  const ap = Math.max(...P.map(p => Math.hypot(p[0] - at[0], p[1] - at[1])));
  return ap > 0 ? { ap, apX: 0, at, beam: true } : null;
}
function renderSag(p, i) {
  const box = p.el.querySelector('.popG');
  let saved = {};
  try {
    saved = JSON.parse(pref('optic_sag') || '{}');
  } catch {}
  const st = (p.sg ??= { show: 'dep', ref: 'bfs', ...saved });
  const s = S[i];
  const own = !!(s.A || s.tor || s.F); // (the base conic is a reference only when there's more to the surface)
  const ffs = !!s.F;
  if ((st.ref === 'base' && !own) || (st.ref === 'ff' && !ffs)) st.ref = 'bfs';
  if (box.dataset.k !== `sag${own}${ffs}`) {
    box.dataset.k = `sag${own}${ffs}`;
    box.innerHTML =
      `<label title="The surface's sag (along its parent's axis, from the aperture's centre), or its departure from a reference (normal to it)">show <select data-g="show"><option value="dep">departure</option><option value="sag">sag</option></select></label>` +
      `<label class="sgRef" title="What the departure is taken from">from <select data-g="ref">${SAG_REFS.filter(
        ([v]) => (own || v !== 'base') && (ffs || v !== 'ff'),
      )
        .map(([v, t, tip]) => `<option value="${v}" title="${tip}">${t}</option>`)
        .join('')}</select></label>`;
    box.onchange = e => {
      const k = e.target.dataset.g;
      if (!k) return;
      p.sg[k] = e.target.value;
      pref('optic_sag', JSON.stringify(p.sg));
      renderPop(p);
    };
  }
  box.querySelectorAll('[data-g]').forEach(el => (el.value = st[el.dataset.g]));
  box.querySelector('.sgRef').hidden = st.show !== 'dep';
  const A = sagAperture(i);
  // (kept while nothing it depends on changes; a fit takes ~0.2 s, so during a drag the last map stays up, marked, and is
  // fitted again once it ends)
  const key = JSON.stringify([s.c, s.k, s.A, s.cx, s.tor, s.F, s.d, A, st.ref]);
  const fits = st.show === 'dep' && (st.ref === 'bfs' || st.ref === 'para' || st.ref === 'oap');
  clearTimeout(p.sgT);
  const stale = p.sgM && p.sgM.key !== key && fits && drag && p.sgM.ref === st.ref;
  if (stale) p.sgT = setTimeout(() => p.el.isConnected && renderPop(p), 150);
  else if (p.sgM?.key !== key) p.sgM = { key, ref: st.ref, m: A && Optics.sagMap(s, { ...A, ref: st.ref }) };
  const m = p.sgM.m;
  const r = devicePixelRatio;
  const MS = 176; // the map's side
  const PW = 300; // the cross-sections' plot
  const W = MS + 12 + PW;
  const notes = [];
  const dep = st.show === 'dep';
  const Z = m && (dep ? m.dep : m.sag);
  const f = m?.fit ?? {};
  if (m) {
    if (stale) notes.push('(updating…)');
    notes.push(
      `${A.beam ? 'beam footprint' : 'aperture'} ${A.apX ? `${nf(2 * A.apX)} × ${nf(2 * A.ap)}` : `Ø ${nf(2 * A.ap)}`} mm${A.at[0] || A.at[1] ? ` at ${nf(A.at[0])}, ${nf(A.at[1])}` : ''} · sag PV ${lenText(m.sagPV)}`,
    );
    if (dep)
      notes.push(
        st.ref === 'ff'
          ? 'the freeform polynomial alone, along the parent’s axis'
          : `${SAG_REFS.find(([v]) => v === st.ref)[1]} R ${isFinite(f.R) ? nf(f.R) : '∞'}${f.k !== undefined ? ` k ${nf(f.k)}` : ''}${f.oad !== undefined ? ` · off-axis ${nf(f.oad)} mm, tilt ${nf(f.tilt)}°` : ''}${f.centre && Math.hypot(...f.centre) > 1e-6 ? ` · centre ${lenText(Math.hypot(...f.centre))} off the normal` : ''}`,
        `departure PV ${lenText(m.pv)} · RMS ${lenText(m.rms)} · max slope ${nf(m.slope * 1e3)} µm/mm`,
      );
  }
  // the cross-sections, in µm for a departure (or a shallow sag), else mm
  const um = dep || (m && m.sagPV < 0.1);
  const k = um ? 1e3 : 1;
  const spec = m && {
    series: ['x', 'y'].map((a, n) => ({
      x: m.cuts[a].t,
      y: m.cuts[a][dep ? 'dep' : 'sag'].map(v => v * k),
      label: `along ${a}`,
      color: tok('--accent'),
      dash: n ? [5, 3] : undefined,
    })),
    xlabel: 'from centre (mm)',
    ylabel: `${dep ? 'departure' : 'sag'} (${um ? 'µm' : 'mm'})`,
    notes,
  };
  const H = 236;
  const g = p.c.getContext('2d');
  p.c.width = W * r;
  p.c.height = H * r;
  p.c.style.width = W + 'px';
  p.c.style.height = H + 'px';
  g.setTransform(r, 0, 0, r, 0, 0);
  g.clearRect(0, 0, W, H);
  g.font = '10px ' + tok('--mono');
  if (!m) {
    g.fillStyle = tok('--mute');
    g.fillText('No aperture, and no rays meet it.', 6, 16);
    plotHover(p.c, () => '');
    return;
  }
  // the map: each grid cell in the diverging scale (blue −, red +), the aperture's outline, the x and y axes
  const n = m.u.length;
  const hx = m.u.at(-1);
  const hy = m.v.at(-1);
  const sc = (MS - 16) / (2 * Math.max(hx, hy));
  const [ox, oy] = [MS / 2, MS / 2];
  const big = Math.max(1e-15, ...Z.flat().filter(Number.isFinite).map(Math.abs));
  const cw = (2 * hx * sc) / (n - 1) + 0.6;
  const ch = (2 * hy * sc) / (n - 1) + 0.6;
  Z.forEach((row, j) =>
    row.forEach((v, i2) => {
      if (!Number.isFinite(v)) return;
      g.fillStyle = heat(v / big);
      g.fillRect(ox + m.u[i2] * sc - cw / 2, oy - m.v[j] * sc - ch / 2, cw, ch);
    }),
  );
  g.strokeStyle = tok('--mute');
  g.lineWidth = 1;
  if (A.apX) g.strokeRect(ox - hx * sc, oy - hy * sc, 2 * hx * sc, 2 * hy * sc);
  else {
    g.beginPath();
    g.arc(ox, oy, hx * sc, 0, 7);
    g.stroke();
  }
  g.strokeStyle = tok('--line');
  g.beginPath();
  g.moveTo(ox - hx * sc - 4, oy);
  g.lineTo(ox + hx * sc + 4, oy);
  g.moveTo(ox, oy - hy * sc - 4);
  g.lineTo(ox, oy + hy * sc + 4);
  g.stroke();
  g.fillStyle = tok('--mute');
  g.fillText('x', ox + hx * sc + 2, oy - 3);
  g.fillText('y', ox + 3, oy - hy * sc - 2);
  g.fillText(`±${lenText(big)}`, 4, MS + 4);
  // the colour scale under it
  for (let x = 0; x < MS - 70; x++) {
    g.fillStyle = heat((2 * x) / (MS - 71) - 1);
    g.fillRect(66 + x, MS - 5, 1, 10);
  }
  g.save();
  g.translate(MS + 12, 0);
  const lp = plotSpec(g, spec, PW, H);
  g.restore();
  plotHover(p.c, (x, y) => {
    if (x >= MS + 12) return lp?.(x - MS - 12, y);
    const u = (x - ox) / sc;
    const v = (oy - y) / sc;
    const i2 = Math.round(((u + hx) / (2 * hx)) * (n - 1));
    const j = Math.round(((v + hy) / (2 * hy)) * (n - 1));
    const z = Z[j]?.[i2];
    return (
      Number.isFinite(z) &&
      `x ${nf(u + A.at[0])}  y ${nf(v + A.at[1])} mm  ${dep ? 'departure' : 'sag'} ${lenText(z)}`
    );
  });
}
