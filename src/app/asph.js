// asph.js — asphere terms per surface (row.asph { p: Ap }: A1 r + A2 r² + A3 r³ + … added to the conic's sag; even powers
// from A4, or with Odd orders every power from A3; terms read from a file, A1 or A2, are shown too) and Optimize, which
// solves the terms (from A3) of the surfaces marked Vary for the smallest spot on the last surface over every field and
// wavelength: its RMS radius, or its RMS spread or FWHM along x, y or the dispersion (a spectrograph's resolving power);
// or for the smallest RMS wavefront error arriving at a surface chosen (the WFE tab's). A toroid (row.Rx, its radius of rotation, as Zemax's Toroidal surface): R, k and the terms are its y–z
// curve's, in y alone, swept about an axis parallel to the surface's y at Rx (0: none, a cylinder); Optimize can vary Rx.
// Optimize can vary a surface's R and k too (Vary R, Vary k): a plain conic making up for what comes before it.
// Freeform (row.ff { type 'xy' | 'zern', norm, at, rot, c }): a polynomial in x and y over the normalisation radius, XY
// monomials or Zernike Standard terms (Noll), added to the rest; row.ffVary lists the terms Optimize solves.
// Foci, locks and Stigmatic act on the conic alone: with Stigmatic on, a mirror that images perfectly takes no terms.
let ak = null; // the open popover: { ri, anchor }
let aHold = true; // Optimize keeps the focal plane (and every surface after a varied one) where it is
let aBy = 'rms'; // what Optimize makes smallest: the spot's 'rms' or 'fwhm', or the WFE 'wfe' (Optics.optimizeAsph's by),
let aAlong = 'r'; // round or along 'x', 'y', 'e' (the dispersion; its along). FWHM is along a direction only; WFE round
let aAt = null; // WFE: the row whose arriving beam is measured (null: the last)
/** The row the WFE is measured at (wfeAt): aAt while it is one, else the last. */
const aAtRi = () => (aAt > 1 && aAt < sys.rows.length ? aAt : sys.rows.length - 1);
// along the dispersion (a spectrograph): per resolution element (units 'R'), the spread across held under aAcross µm
// (0: not held), the detector's tilt varied, and the other configurations met by the same optics (fixedHardware)
let aUnitsR = true;
let aAcross = 20;
let aRetilt = false;
let aCfgs = true;
const aOff = new Set(); // the wavelengths (µm) Optimize leaves out (so one added later is in)
/** The design's wavelengths Optimize uses: those not left out. */
const aLams = () => (sys.lambdas ?? [sys.lambda]).filter(l => !aOff.has(l));
/** The size Optimize makes smallest, in words. */
const aSize = (by, along) =>
  by === 'wfe'
    ? 'RMS WFE'
    : `${by === 'fwhm' ? 'FWHM' : 'RMS'} ${along === 'r' ? 'spot' : `${by === 'fwhm' ? '' : 'spread '}along ${{ x: 'x', y: 'y', e: 'the dispersion' }[along]}`}`;
const AMAX = 18; // (the highest power offered)
let aFF = { order: 4, sym: '' }; // the freeform terms shown (to that order, of that symmetry: 'x' even in x, 'y' in y)
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const sup = n => (n > 1 ? String(n).replace(/\d/g, d => SUP[d]) : '');
/** A freeform term's name: x²y for '2,1', Z5 for Noll 5. */
const ffName = (type, k) => {
  if (type === 'zern') return `Z${k}`;
  const [i, j] = k.split(',').map(Number);
  return (i ? 'x' + sup(i) : '') + (j ? 'y' + sup(j) : '') || '1';
};
/** The freeform terms shown for row r: from the 2nd order to the order shown, of the symmetry shown, and any it has or
 *  varies; in order (by degree, as ffKeys lists them). */
function ffShown(r) {
  const { type, c = {} } = r.ff;
  const has = [...Object.keys(c), ...(r.ffVary ?? [])];
  const top = Math.max(aFF.order, ...has.map(k => Optics.ffOrder(type, k)));
  const all = Optics.ffKeys(type, { order: top, from: 0 });
  const K = new Set([...Optics.ffKeys(type, { order: aFF.order, sym: aFF.sym || null }), ...has]);
  return all.filter(k => K.has(k));
}
/** The freeform terms Vary all takes: those shown from the 2nd order (piston and tilt are the surface's placement). */
const ffAll = r => Optics.ffKeys(r.ff.type, { order: aFF.order, sym: aFF.sym || null });
/** Row r's terms, { p: a } (zeros hold the terms shown). */
const asphT = r => Optics.asphTerms(r.asph);
/** Whether row r is a toroid. */
const isTor = r => typeof r.Rx === 'number';
/** Whether row r has odd orders (any odd power listed, even at zero). */
const asphOdd = r => Object.keys(asphT(r)).some(p => p % 2);
/** The powers shown for row r: from A4 by twos (A3 by ones with odd orders) to its highest, at least to A10 (A8), and any
 *  others it has (A1, A2). */
function asphP(r) {
  const T = asphT(r);
  const odd = asphOdd(r);
  const top = Math.max(odd ? 8 : 10, ...Object.keys(T).map(Number));
  const P = new Set(Object.keys(T).map(Number));
  for (let p = odd ? 3 : 4; p <= top; p += odd ? 1 : 2) P.add(p);
  return [...P].sort((a, b) => a - b);
}
/** Why row ri can't take terms (a reason), or ''. */
function asphNo(ri) {
  const r = sys.rows[ri];
  if (r.type === 'paraxial') return 'An ideal lens has no surface shape.';
  if (r.oa === 'angle') return 'Not for a segment placed by its normal angle: give its off-axis as a height.';
  if ($('stig').checked && Optics.stigmatic(S, ri - 1) && !Optics.asphA(r.asph) && !isTor(r) && !r.ff)
    return 'Stigmatic is on and this mirror images perfectly as a pure conic: turn Stigmatic off to add terms.';
  return '';
}
/** The Asph cell's label: T for a toroid, the number of terms in use, FF for a freeform, * when Optimize varies some; or
 *  —. */
const asphCell = r => {
  const n = Object.values(asphT(r)).filter(v => v).length;
  const ff = Optics.hasFF(r) ? (n || isTor(r) ? '+FF' : 'FF') : '';
  const vary = r.asphVary || (isTor(r) && r.RxVary) || r.RVary || r.kVary || (r.ff && r.ffVary?.length);
  const t = `${isTor(r) ? 'T' : ''}${n || ''}${ff}${vary ? '*' : ''}`;
  return t || '—';
};
function showAsph(ri, anchor) {
  hideLock();
  hideJog();
  ak = { ri, anchor };
  const f = sys.rows[ri]?.ff;
  aFF = {
    order: Math.max(4, ...(f ? Object.keys(f.c ?? {}).map(k => Optics.ffOrder(f.type, k)) : [])),
    sym: '',
  };
  hostFor($('asph'), anchor);
  $('asph').hidden = false;
  renderAsph();
  const el = $('asph');
  const sec = el.parentElement;
  const a = anchor.getBoundingClientRect();
  const b = sec.getBoundingClientRect();
  const below = a.bottom + el.offsetHeight + 4 <= b.bottom;
  el.style.top =
    (below ? a.bottom + 2 : Math.max(b.top, a.top - el.offsetHeight - 2)) - b.top + sec.scrollTop + 'px';
  el.style.left = Math.max(0, a.right - el.offsetWidth - b.left + sec.scrollLeft) + 'px';
}
function hideAsph() {
  if (!ak) return;
  ak = null;
  $('asph').hidden = true;
}
function renderAsph(msg = '') {
  const r = sys.rows[ak.ri];
  if (!r) return hideAsph();
  const no = asphNo(ak.ri);
  const P = asphP(r);
  const T = asphT(r);
  const odd = asphOdd(r);
  const tor = isTor(r);
  const base = odd ? 6 : 4; // (the fewest shown)
  const solved = !!sys.rows.at(-2)?.solve?.t;
  const v = tor ? 'y' : 'r'; // (a toroid's terms are its y–z curve's)
  const O = aOthers();
  const cfgs = O.length // (the other configurations, met by the same optics: along the dispersion, or by the WFE)
    ? `<label title="Measure ${O.map(k => escHTML(sys.configs.list[k].name)).join(', ')} too, through this configuration's optics where it puts them (the same hardware, as a Wollaston's two beams meet it)${sys.configs.fixed ? '; surfaces that follow each one’s beam stay on its own' : ''}"><input type="checkbox" data-a="cfgs"${aCfgs ? ' checked' : ''}> with ${O.length === 1 ? escHTML(sys.configs.list[O[0]].name) : `${O.length} configurations`} (same hardware)</label>`
    : '';
  $('asph').innerHTML =
    `<div class="lkH">${tor ? 'Toroid' : 'Asphere terms'} of ${escHTML(label(ak.ri - 1))}<small>${tor ? 'y–z curve' : 'sag'} = conic + ${odd ? `A3 ${v}³ + A4 ${v}⁴ + A5 ${v}⁵` : `A4 ${v}⁴ + A6 ${v}⁶`} + … (mm)${tor ? ', swept about an axis ∥ y at Rx' : ''}</small></div>` +
    `<div class="aT">${P.map(
      p =>
        `<label>A${p}<input class="aV" data-p="${p}" inputmode="decimal" autocomplete="off" value="${T[p] ? fmt(T[p]) : ''}" placeholder="0"${no ? ' disabled' : ''}></label>`,
    ).join('')}</div>` +
    `<div class="aR"><button data-a="more"${P.at(-1) >= AMAX || no ? ' disabled' : ''}>+ term</button><button data-a="less"${P.filter(p => p >= 3).length <= base ? ' disabled' : ''}>− term</button>` +
    `<label title="Odd powers too (A3, A5, …), an extended asphere; off, the even ones from A4"><input type="checkbox" data-a="odd"${odd ? ' checked' : ''}${no || tor ? ' disabled' : ''}> Odd orders</label>` +
    `<label title="Optimize solves this surface's terms"><input type="checkbox" data-a="vary"${r.asphVary ? ' checked' : ''}${no ? ' disabled' : ''}> Vary</label>` +
    (!tor
      ? `<label title="${rOwned(r) ? 'R is solved or held by a focus lock' : 'Optimize solves R too, the conic’s radius (as 1/R: through flat); with a freeform, the second-order term it duplicates is left as it is. With the focal plane kept, off the axis, only with the terms, the freeform or k varied as well (they keep its slope where the axis ray lands)'}"><input type="checkbox" data-a="ryvary"${r.RVary && !rOwned(r) ? ' checked' : ''}${no || rOwned(r) ? ' disabled' : ''}> Vary R</label>`
      : '') +
    `<label title="${!r.R ? 'A flat has no conic constant' : kOwned(r) ? 'k is solved or held by a focus lock' : 'Optimize solves the conic constant too: a plain conic making up for what the optics before it add (a plate in a beam that isn’t collimated). Not with the terms or a freeform varied, which span it. With the focal plane kept, off the axis, only with R varied (solved from k to keep its slope where the axis ray lands)'}"><input type="checkbox" data-a="kvary"${r.kVary && r.R && !kOwned(r) ? ' checked' : ''}${no || !r.R || kOwned(r) ? ' disabled' : ''}> Vary k</label>` +
    `</div>` +
    `<div class="aR"><label title="A toroid, as Zemax's Toroidal surface: R, k and the terms make the y–z curve, swept about an axis parallel to the surface's y, Rx from its vertex"><input type="checkbox" data-a="tor"${tor ? ' checked' : ''}${no ? ' disabled' : ''}> Toroid</label>` +
    (tor
      ? `<label title="Radius of rotation: the curvature across (in x) is 1/Rx; 0 for none, a cylinder along x">Rx<input class="aRx" inputmode="decimal" autocomplete="off" value="${r.Rx ? fmt(r.Rx) : ''}" placeholder="0"${no ? ' disabled' : ''}></label>` +
        `<label title="Optimize solves the radius of rotation"><input type="checkbox" data-a="rxvary"${r.RxVary ? ' checked' : ''}${no ? ' disabled' : ''}> Vary</label>` +
        `<label title="${rOwned(r) ? 'R is solved or held by a focus lock' : 'Optimize solves R too: the y–z curve’s radius, the curvature in y (with the focal plane kept, off the axis, only with the terms varied as well)'}"><input type="checkbox" data-a="ryvary"${r.RVary && !rOwned(r) ? ' checked' : ''}${no || rOwned(r) ? ' disabled' : ''}> Vary R</label>`
      : '') +
    `</div>` +
    ffHTML(r, no) +
    `<div class="aR"><button data-a="opt" title="Solve the terms (and toroids' Rx and R) of every surface marked Vary for the smallest spot on the last surface, each about its own centroid, or the smallest wavefront error at the surface chosen (the size chosen below), over every field and wavelength">Optimize</button>` +
    `<label title="Keep the path of the axis ray, and so every surface after this one and the focal plane where they are: the terms may not tilt a surface where the ray meets it (off its axis, that re-aims what follows)"><input type="checkbox" data-a="hold"${aHold ? ' checked' : ''}> keep the focal plane</label>` +
    `<label title="${solved ? 'The distance into the last surface is solved already' : aHold ? 'The focal plane is kept' : 'Let the distance into the last surface (the focus) vary too'}"><input type="checkbox" id="aFocus"${$('aFocus')?.checked && !solved && !aHold ? ' checked' : ''}${solved || aHold ? ' disabled' : ''}> and refocus</label></div>` +
    `<div class="aR"><label title="What Optimize makes smallest: the spot's RMS (radius, or spread along a direction), or the full width at half maximum of its profile along a direction, as the Spot tab measures it (without diffraction), each field and wavelength its own; or the RMS wavefront error of the beam arriving at a surface, as the WFE tab measures it (the path difference from the best-fit sphere, piston and tilt)">size <select data-a="by">${[
      ['rms', 'RMS'],
      ['fwhm', 'FWHM'],
      ['wfe', 'WFE'],
    ]
      .map(([v, t]) => `<option value="${v}"${aBy === v ? ' selected' : ''}>${t}</option>`)
      .join('')}</select></label>` +
    (aBy === 'wfe'
      ? `<label title="The surface whose arriving beam's wavefront error Optimize makes smallest (default: the last)">at <select data-a="wat">${sys.rows
          .slice(2)
          .map(
            (_, k) =>
              `<option value="${k + 2}"${aAtRi() === k + 2 ? ' selected' : ''}>${escHTML(label(k + 1))}</option>`,
          )
          .join('')}</select></label></div>` + (cfgs ? `<div class="aR">${cfgs}</div>` : '')
      : `<label title="Round (the RMS radius), or along the last surface's x or y, or along the dispersion: where each field and wavelength's chief ray walks as λ changes, for a spectrograph's resolving power">along <select data-a="along">${[
          ['r', 'round'],
          ['x', 'x'],
          ['y', 'y'],
          ['e', 'dispersion'],
        ]
          .map(
            ([v, t]) =>
              `<option value="${v}"${aAlong === v ? ' selected' : ''}${v === 'r' && aBy === 'fwhm' ? ' disabled' : ''}>${t}</option>`,
          )
          .join('')}</select></label></div>` +
        (aAlong === 'e'
          ? `<div class="aR"><label title="Each wavelength's spread over λ dx/dλ: its resolution elements (1/R), so every wavelength counts alike however far the spectrum spreads it"><input type="checkbox" data-a="unitsR"${aUnitsR ? ' checked' : ''}> per resolution element</label>` +
            `<label title="Hold each spot's RMS spread across the dispersion under this (µm; 0 = not held): measured along the dispersion alone, Optimize can narrow a line by smearing it sideways, e.g. into a Wollaston's other spectrum">across ≤ <input class="aV" data-a="across" inputmode="decimal" autocomplete="off" value="${aAcross || ''}" placeholder="0" style="width:4em"> µm</label>` +
            `<label title="Let the last surface's tilt and tiltY vary too: a detector following a tilted focal surface"><input type="checkbox" data-a="retilt"${aRetilt ? ' checked' : ''}> tilt the detector</label>` +
            cfgs +
            `</div>`
          : '')) +
    ((sys.lambdas ?? []).length > 1
      ? `<div class="aR aL" title="The wavelengths Optimize makes the spot smallest at (each about its own centroid); the optics stay placed by the primary one">λ ${sys.lambdas
          .map(
            l =>
              `<label><input type="checkbox" data-a="lam" data-l="${l}"${aOff.has(l) ? '' : ' checked'}><span style="color:${lamCol(l)}">${nf(l)}</span></label>`,
          )
          .join('')} µm</div>`
      : '') +
    `<div class="lkS" role="status">${escHTML(msg || no)}</div>`;
}
/** The popover's Freeform section for row r (no: why it can't have one). */
function ffHTML(r, no) {
  const f = r.ff;
  const dis = no ? ' disabled' : '';
  let h = `<div class="aR"><label title="A freeform: a polynomial in x and y over a normalisation radius (about the segment's centre), XY monomials (Zemax's Extended Polynomial) or Zernike Standard terms (Zernike Standard Sag), added to the rest of the surface's sag along its parent's axis"><input type="checkbox" data-a="ff"${f ? ' checked' : ''}${dis}> Freeform</label>`;
  if (!f) return h + '</div>';
  const at = f.at ? ` · centre ${nf(f.at[0])}, ${nf(f.at[1])}` : '';
  const rot = f.rot ? ` · turned ${nf(f.rot)}°` : '';
  const tan = f.frame === 'tangent';
  h +=
    `<select data-a="fftype" title="XY monomials xⁱyʲ, or Zernike Standard terms (Noll order), in x and y over the normalisation radius: changing it rewrites the same surface in the other's terms"${dis}><option value="xy"${f.type !== 'zern' ? ' selected' : ''}>XY</option><option value="zern"${f.type === 'zern' ? ' selected' : ''}${tan ? ' disabled' : ''}>Zernike</option></select>` +
    `<select data-a="ffframe" title="Where the polynomial lies: in the parent's x–y, added along its axis (Extended Polynomial, Zernike Standard Sag), or in the plane tangent to the parent at the centre, added along its normal (OpticStudio's Off-Axis Conic Freeform; XY only). With terms, the tangent plane's are refitted in the parent's frame (to ~0.1 nm); the other way, set the frame before the terms"${dis}><option value=""${tan ? '' : ' selected'}>parent's x–y</option><option value="tangent"${tan ? ' selected' : ''}${!tan && (f.type === 'zern' || Object.values(f.c ?? {}).some(v => v)) ? ' disabled' : ''}>tangent plane</option></select>` +
    `<label title="Normalisation radius (mm): x and y are divided by it, so a term's coefficient is its sag at that distance">norm<input class="aFn" inputmode="decimal" autocomplete="off" value="${fmt(f.norm)}"${dis}></label>` +
    `<small>${at}${rot}</small></div>` +
    `<div class="aR"><label title="The terms shown, to this order (i + j, or a Zernike's radial order); Vary all takes them">order <select data-a="ford">${[
      2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]
      .map(o => `<option${o === aFF.order ? ' selected' : ''}>${o}</option>`)
      .join('')}</select></label>` +
    `<label title="The terms shown and varied: all, or those even in x (x → −x: a surface mirror-symmetric about the y–z plane, the plane of an off-axis system), or even in y">symmetry <select data-a="fsym">${[
      ['', 'none'],
      ['x', 'even in x'],
      ['y', 'even in y'],
    ]
      .map(([v, t]) => `<option value="${v}"${aFF.sym === v ? ' selected' : ''}>${t}</option>`)
      .join('')}</select></label>` +
    `<button data-a="fall" title="Vary every term shown from the 2nd order (piston and tilt place the surface), or none"${dis}>${ffAll(r).every(k => r.ffVary?.includes(k)) ? 'Vary none' : 'Vary all'}</button>` +
    `<button data-a="fclr" title="Set every term to zero"${dis}>Clear</button></div>` +
    `<div class="aT aF">${ffShown(r)
      .map(
        k =>
          `<label title="${f.type === 'zern' ? `Zernike Standard term ${k} (Noll)` : 'x and y over the normalisation radius'}; tick to vary"><input type="checkbox" data-fv="${k}"${r.ffVary?.includes(k) ? ' checked' : ''}${dis}>${ffName(f.type, k)}<input class="fV" data-fk="${k}" inputmode="decimal" autocomplete="off" value="${f.c?.[k] ? fmt(f.c[k]) : ''}" placeholder="0"${dis}></label>`,
      )
      .join('')}</div>`;
  return h;
}
/** Rewrite row r's freeform in the other kind of terms (exact: the same polynomial), its varied terms those of the
 *  order shown. */
function ffRetype(r, type) {
  const f = r.ff;
  const P = Optics.ffPoly(f);
  const c = {};
  if (P && type === 'zern') {
    const Z = Optics.zernOf(P);
    const big = Math.max(...Z.map(Math.abs));
    Z.forEach((a, j) => j && Math.abs(a) > 1e-14 * big && (c[j] = a));
  } else if (P) {
    const big = Math.max(...P.flat().map(Math.abs));
    P.forEach((row, i) => row.forEach((a, j) => Math.abs(a) > 1e-14 * big && (c[`${i},${j}`] = a)));
  }
  r.ff = { ...f, type, c };
  if (r.ffVary?.length) r.ffVary = ffAll(r);
}
/** Put row r's freeform in the parent's x–y ('') or the tangent plane ('tangent'). Out of the tangent plane its terms
 *  are refitted in the parent's frame (Optics.ffParent, over the aperture's or the light's reach; the turn folded in; piston and tilt
 *  kept: they are part of what it adds there); into it only
 *  without terms (there is no exact rewrite, and the UI offers none). */
function ffReframe(r, frame) {
  const f = r.ff;
  if ((f.frame ?? '') === frame) return;
  if (frame === 'tangent') return void (r.ff = { ...f, frame, type: 'xy' });
  const s = Optics.ffReach(S, sys.rows[0].ap, sys.fields)[ak.ri - 1];
  const { frame: _, rot: __, ...rest } = f;
  if (!s?.F?.tan || !Object.values(f.c ?? {}).some(v => v)) return void (r.ff = rest);
  const G = Optics.ffParent(s);
  const norm = +G.Rn.toPrecision(3);
  const P = G.P.map((row, i) => row.map((a, j) => a * (norm / G.Rn) ** (i + j)));
  const big = Math.max(...P.flat().map(Math.abs));
  const c = {};
  P.forEach((row, i) => row.forEach((a, j) => Math.abs(a) > 1e-14 * big && (c[`${i},${j}`] = a)));
  r.ff = { ...rest, type: 'xy', norm, at: [G.x0, G.y0], c };
  if (r.ffVary?.length) r.ffVary = ffAll(r);
}
/** Set row r's terms to T ({ p: a }), or drop them when they are all zero and as few as an even asphere shows. */
function setAsph(r, T) {
  const P = Object.keys(T).map(Number);
  if (!Object.values(T).some(v => v) && P.every(p => p % 2 === 0 && p >= 4 && p <= 10)) delete r.asph;
  else r.asph = Object.fromEntries(P.sort((a, b) => a - b).map(p => [p, T[p]]));
}
$('asph').oninput = e => {
  const fk = e.target.dataset.fk;
  if (fk !== undefined || e.target.classList.contains('aFn')) {
    const v = e.target.value.trim() ? +e.target.value : 0;
    const bad = !isFinite(v) || (fk === undefined && !(v > 0));
    e.target.classList.toggle('bad', bad);
    if (bad) return;
    const r = sys.rows[ak.ri];
    const c = { ...r.ff.c };
    if (fk === undefined) r.ff = { ...r.ff, norm: v };
    else {
      if (v) c[fk] = v;
      else delete c[fk];
      r.ff = { ...r.ff, c };
    }
    update();
    ak.anchor.textContent = asphCell(r);
    return;
  }
  if (e.target.classList.contains('aRx')) {
    const v = e.target.value.trim() ? +e.target.value : 0;
    e.target.classList.toggle('bad', !isFinite(v));
    if (!isFinite(v)) return;
    sys.rows[ak.ri].Rx = v;
    return update();
  }
  const p = e.target.dataset.p;
  if (p === undefined) return;
  const v = e.target.value.trim() ? +e.target.value : 0;
  e.target.classList.toggle('bad', !isFinite(v));
  if (!isFinite(v)) return;
  const r = sys.rows[ak.ri];
  setAsph(r, { ...Object.fromEntries(asphP(r).map(q => [q, 0])), ...asphT(r), [p]: v }); // (the terms shown kept)
  update();
  ak.anchor.textContent = asphCell(r);
};
$('asph').onchange = e => {
  const a = e.target.dataset.a;
  const r = sys.rows[ak.ri];
  if (a === 'odd') {
    commit();
    const T = { ...Object.fromEntries(asphP(r).map(q => [q, 0])), ...asphT(r) }; // (the terms shown)
    const top = Math.max(...Object.keys(T));
    if (e.target.checked) for (let p = 3; p <= top; p += 2) T[p] ??= 0;
    else for (const p in T) if (p % 2 && !T[p]) delete T[p]; // (odd terms in use stay, shown)
    setAsph(r, { ...Object.fromEntries(asphP({ asph: T }).map(q => [q, 0])), ...T });
    update();
    ak.anchor.textContent = asphCell(r);
    return renderAsph(
      !e.target.checked && asphOdd(r)
        ? 'Odd terms in use are kept: clear them to go back to even orders.'
        : '',
    );
  }
  if (a === 'tor') {
    commit();
    if (e.target.checked)
      r.Rx = r.R || 0; // (from the curvature it has: with k 0, the same sphere)
    else (delete r.Rx, delete r.RxVary);
    update();
    ak.anchor.textContent = asphCell(r);
    return renderAsph();
  }
  if (e.target.dataset.fv !== undefined) {
    const k = e.target.dataset.fv;
    commit();
    const V = new Set(r.ffVary ?? []);
    if (e.target.checked) V.add(k);
    else V.delete(k);
    if (V.size) r.ffVary = [...V];
    else delete r.ffVary;
    ak.anchor.textContent = asphCell(r);
    return renderAsph();
  }
  if (a === 'ff') {
    commit();
    if (e.target.checked) {
      const A = sagAperture(ak.ri - 1); // (the clear aperture, else the beam's footprint there)
      r.ff = { type: 'xy', norm: A ? +A.ap.toPrecision(3) : 10, c: {} };
    } else (delete r.ff, delete r.ffVary);
    update();
    ak.anchor.textContent = asphCell(r);
    return renderAsph();
  }
  if (a === 'ffframe') {
    commit();
    ffReframe(r, e.target.value);
    update();
    return renderAsph();
  }
  if (a === 'fftype') {
    commit();
    ffRetype(r, e.target.value);
    update();
    return renderAsph();
  }
  if (a === 'ford' || a === 'fsym') {
    if (a === 'ford') aFF.order = +e.target.value;
    else aFF.sym = e.target.value;
    return renderAsph();
  }
  if (a === 'lam') {
    const l = +e.target.dataset.l;
    if (e.target.checked) aOff.delete(l);
    else if (aLams().length > 1) aOff.add(l);
    else return renderAsph('Keep at least one wavelength.');
    return renderAsph();
  }
  if (a === 'hold') {
    aHold = e.target.checked;
    return renderAsph();
  }
  if (a === 'unitsR' || a === 'retilt' || a === 'cfgs') {
    if (a === 'unitsR') aUnitsR = e.target.checked;
    else if (a === 'retilt') aRetilt = e.target.checked;
    else aCfgs = e.target.checked;
    return renderAsph();
  }
  if (a === 'across') {
    const v = parseFloat(e.target.value);
    aAcross = v > 0 ? v : 0;
    return renderAsph();
  }
  if (a === 'wat') {
    aAt = +e.target.value === sys.rows.length - 1 ? null : +e.target.value; // (the last: whichever is last)
    return;
  }
  if (a === 'by' || a === 'along') {
    if (a === 'by') aBy = e.target.value;
    else aAlong = e.target.value;
    if (aBy === 'fwhm' && aAlong === 'r') aAlong = sys.rows.some(q => q.lines) ? 'e' : 'x'; // (FWHM is along a direction)
    return renderAsph();
  }
  if (a === 'rxvary' || a === 'ryvary' || a === 'kvary') {
    const k = { rxvary: 'RxVary', ryvary: 'RVary', kvary: 'kVary' }[a];
    commit();
    if (e.target.checked) r[k] = true;
    else delete r[k];
    ak.anchor.textContent = asphCell(r);
    return;
  }
  if (a !== 'vary') return;
  commit();
  if (e.target.checked) r.asphVary = true;
  else delete r.asphVary;
  update();
  ak.anchor.textContent = asphCell(r);
};
$('asph').onclick = e => {
  const a = e.target.closest('button')?.dataset.a;
  if (!a) return;
  const r = sys.rows[ak.ri];
  if (a === 'more' || a === 'less') {
    commit();
    const P = asphP(r);
    const T = { ...Object.fromEntries(P.map(q => [q, 0])), ...asphT(r) }; // (zeros hold the terms shown)
    const top = P.at(-1);
    if (a === 'more') T[top + (asphOdd(r) ? 1 : 2)] = 0;
    else delete T[top];
    setAsph(r, T);
    update();
    ak.anchor.textContent = asphCell(r);
    return renderAsph();
  }
  if (a === 'fall') {
    commit();
    const K = ffAll(r);
    if (K.every(k => r.ffVary?.includes(k))) {
      const V = (r.ffVary ?? []).filter(k => !K.includes(k));
      if (V.length) r.ffVary = V;
      else delete r.ffVary;
    } else r.ffVary = [...new Set([...(r.ffVary ?? []), ...K])];
    ak.anchor.textContent = asphCell(r);
    return renderAsph();
  }
  if (a === 'fclr') {
    commit();
    r.ff = { ...r.ff, c: {} };
    update();
    ak.anchor.textContent = asphCell(r);
    return renderAsph();
  }
  if (a === 'opt') renderAsph(optimizeAsph());
};
/** Whether row r's R belongs to a solve or a focus lock (then Optimize leaves it). */
const rOwned = r => !!(r.solve?.R || r.lock?.vary?.includes('R'));
/** Whether row r's k belongs to a solve or a focus lock. */
const kOwned = r => !!(r.solve?.k || r.lock?.vary?.includes('k'));
/** Optimize: the terms, freeform terms and toroids' Rx and R of every surface marked Vary (with Stigmatic on, not a
 *  mirror imaging perfectly). Returns a note. */
/** The other configurations that meet the varied optics and end on the same last surface: Optimize can measure them
 *  through this configuration's hardware (row ids shared). */
function aOthers() {
  const C = sys.configs;
  if (!C || C.list.length < 2) return [];
  const ids = sys.rows
    .slice(1)
    .filter(r => r.asphVary || r.RxVary || r.RVary || r.kVary || r.ffVary?.length)
    .map(r => r.id);
  const end = sys.rows.at(-1).id;
  if (!ids.length || end === undefined) return [];
  const at = sys.rows[aAtRi()].id; // (and, by the WFE, the surface it is measured at)
  if (aBy === 'wfe') {
    if (at === undefined) return [];
    ids.push(at);
  }
  return C.list.flatMap((c, k) => {
    if (k === C.active) return [];
    const rs = Optics.configRows(sys, k);
    return rs.at(-1)?.id === end && ids.every(id => rs.some(q => q.id === id)) ? [k] : [];
  });
}
/** With fixed hardware, configuration k's rows that aren't the active one's hardware (each placed by another
 *  configuration, or following its own beam: a detector refocused for each): the optimizer leaves them on k's own beam. */
function aOwn(k) {
  const C = sys.configs;
  if (!C.fixed) return [];
  const by = j => Optics.placedBy(sys, j);
  const [mine, theirs] = [by(C.active), by(k)];
  const lost = new Set([...Optics.unplaced(sys, k), ...Optics.unplaced(sys, C.active)]);
  return Optics.configRows(sys, k)
    .slice(1)
    .filter(r => lost.has(r.id) || (theirs.get(r.id) ?? k) !== (mine.get(r.id) ?? C.active))
    .map(r => r.id);
}
function optimizeAsph() {
  const vary = sys.rows.flatMap((r, ri) => {
    const rx = isTor(r) && !!r.RxVary;
    const ry = !!r.RVary && !rOwned(r);
    const k = !!r.kVary && !!r.R && !kOwned(r);
    const ff = r.ff && r.ffVary?.length ? r.ffVary : null;
    return ri &&
      (r.asphVary || rx || ry || k || ff) &&
      !asphNo(ri) &&
      !($('stig').checked && Optics.stigmatic(S, ri - 1))
      ? [{ ri, p: r.asphVary ? asphP(r).filter(p => p >= 3) : [], rx, ry, k, ...(ff && { ff }) }] // (not A1, a cone's tip, nor A2, which the curvature does)
      : [];
  });
  if (!vary.length) return 'Mark a surface Vary first.';
  let o;
  try {
    o = Optics.optimizeAsph(sys.rows, {
      vary,
      fields: sys.fields,
      lambdas: aLams(),
      lambda: sys.lambda,
      refocus: !aHold && !!$('aFocus')?.checked,
      hold: aHold,
      by: aBy,
      along: aBy === 'wfe' ? 'r' : aAlong,
      ...(aBy === 'wfe'
        ? {
            wfeAt: aAtRi(),
            ...(aCfgs && aOthers().length
              ? {
                  configs: aOthers().map(k => ({ rows: Optics.solvedConfig(sys, k), own: aOwn(k) })),
                  fixedHardware: true,
                }
              : {}),
          }
        : {}),
      ...(aAlong === 'e' && aBy !== 'wfe'
        ? {
            units: aUnitsR ? 'R' : 'mm',
            across: aAcross ? { w: 1, t: aAcross * 1e-3 } : 0,
            retilt: aRetilt,
            ...(aCfgs && aOthers().length
              ? {
                  configs: aOthers().map(k => ({ rows: Optics.solvedConfig(sys, k), own: aOwn(k) })),
                  fixedHardware: true,
                }
              : {}),
          }
        : {}),
    });
  } catch (err) {
    return `Can't optimize: ${err.message}.`;
  }
  commit();
  o.rows.forEach((q, ri) => {
    if (q.asph) sys.rows[ri].asph = q.asph;
    else delete sys.rows[ri].asph;
    if (isTor(q)) Object.assign(sys.rows[ri], { Rx: q.Rx, R: q.R });
    else if (q.R !== sys.rows[ri].R) sys.rows[ri].R = q.R; // (Vary R)
    if (q.k !== sys.rows[ri].k) sys.rows[ri].k = q.k;
    if (q.ff)
      sys.rows[ri].ff = { ...q.ff, c: Object.fromEntries(Object.entries(q.ff.c).filter(([, v]) => v)) }; // (held piston and tilt at 0: not shown)
  });
  sys.rows.at(-2).t = o.rows.at(-2).t;
  if (aAlong === 'e' && aBy !== 'wfe' && aRetilt)
    Object.assign(sys.rows.at(-1), { tilt: o.rows.at(-1).tilt, tiltY: o.rows.at(-1).tiltY });
  good = null; // (Stigmatic: the optimizer's result as it is, where it measured it; not an edit to carry the focal plane on)
  update();
  const ri = ak.ri;
  renderTable(); // (the new distance, and every row's Asph cell)
  ak.anchor = $('tbl').querySelector(`tr[data-i="${ri}"] .asp button`) ?? ak.anchor;
  const L = aLams();
  const nb = sys.fields.length * L.length;
  const lams = L.length < (sys.lambdas ?? [0]).length ? ` (${L.map(nf).join(', ')} µm)` : '';
  const kept = aFixed(o.fixed);
  const cf = o.configs.length ? `, ${o.configs.length + 1} configurations` : '';
  if (o.units === 'waves')
    return `RMS WFE at ${label(o.wfeAt - 1)} ${nf(o.before)} → ${nf(o.after)} waves${o.nb > 1 ? ` (the RMS over ${o.nb} beams${cf})` : ''}, over ${sys.fields.length} field${sys.fields.length > 1 ? 's' : ''} × ${L.length} λ${lams} (varying ${vary.map(v => label(v.ri - 1)).join(', ')}).${kept}`;
  if (o.units === 'R')
    return `${aSize(o.by, o.along)} per resolution element: R ≈ ${nf(1 / o.before)} → ${nf(1 / o.after)} (the RMS of 1/R over ${o.nb} spots${o.configs.length ? `, ${o.configs.length + 1} configurations` : ''}), varying ${vary.map(v => label(v.ri - 1)).join(', ')}.${kept}`;
  return `${aSize(o.by, o.along)} ${nf(o.before * 1e3)} → ${nf(o.after * 1e3)} µm${o.by === 'fwhm' && nb > 1 ? ' (RMS of each one’s)' : ''}, over ${sys.fields.length} field${sys.fields.length > 1 ? 's' : ''} × ${L.length} λ${lams} (varying ${vary.map(v => label(v.ri - 1)).join(', ')}).${kept}`;
}
/** The terms the optimizer left as they were, each duplicating another varied on its surface (optimizeAsph's `fixed`). */
function aFixed(fixed = []) {
  const ls = fixed.map(({ ri, asph, ff, k }) => {
    const zern = sys.rows[ri].ff?.type === 'zern';
    const parts = [
      ...(asph?.length ? [`its asphere terms (${asph.map(p => 'A' + p).join(', ')}: the freeform spans them)`] : []),
      ...(ff?.length
        ? [
            `its freeform’s ${ff.map(k => (zern ? 'Z' + k : k)).join(' and ')} (${ff.length > 1 ? 'R and Rx make them' : isTor(sys.rows[ri]) && sys.rows[ri].RxVary && !sys.rows[ri].RVary ? 'Rx makes it' : 'R makes it'})`,
          ]
        : []),
      ...(k ? [`its k (${sys.rows[ri].ffVary?.length ? 'the freeform spans' : 'the terms span'} it)`] : []),
    ];
    return `${label(ri - 1)}: ${parts.join('; ')}`;
  });
  return ls.length ? ` Not varied, as they duplicate others: ${ls.join('. ')}.` : '';
}
onDoc('pointerdown', e => {
  if (!e.target.closest('#asph, #tbl .asp')) hideAsph();
});
onDoc('keydown', e => {
  if (e.key === 'Escape' && ak) {
    const b = ak.anchor;
    hideAsph();
    b.focus();
  }
});
