// asph.js — asphere terms per surface (row.asph { p: Ap }: A1 r + A2 r² + A3 r³ + … added to the conic's sag; even powers
// from A4, or with Odd orders every power from A3; terms read from a file, A1 or A2, are shown too) and Optimize, which
// solves the terms (from A3) of the surfaces marked Vary for the smallest spot on the last surface over every field and
// wavelength: its RMS radius, or its RMS spread or FWHM along x, y or the dispersion (a spectrograph's resolving power). A toroid (row.Rx, its radius of rotation, as Zemax's Toroidal surface): R, k and the terms are its y–z
// curve's, in y alone, swept about an axis parallel to the surface's y at Rx (0: none, a cylinder); Optimize can vary Rx.
// Foci, locks and Stigmatic act on the conic alone: with Stigmatic on, a mirror that images perfectly takes no terms.
let ak = null; // the open popover: { ri, anchor }
let aHold = true; // Optimize keeps the focal plane (and every surface after a varied one) where it is
let aBy = 'rms'; // what Optimize makes smallest: the spot's 'rms' or 'fwhm' (Optics.optimizeAsph's by),
let aAlong = 'r'; // round or along 'x', 'y', 'e' (the dispersion; its along). FWHM is along a direction only
const aOff = new Set(); // the wavelengths (µm) Optimize leaves out (so one added later is in)
/** The design's wavelengths Optimize uses: those not left out. */
const aLams = () => (sys.lambdas ?? [sys.lambda]).filter(l => !aOff.has(l));
/** The size Optimize makes smallest, in words. */
const aSize = (by, along) =>
  `${by === 'fwhm' ? 'FWHM' : 'RMS'} ${along === 'r' ? 'spot' : `${by === 'fwhm' ? '' : 'spread '}along ${{ x: 'x', y: 'y', e: 'the dispersion' }[along]}`}`;
const AMAX = 18; // (the highest power offered)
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
  if ($('stig').checked && Optics.stigmatic(S, ri - 1) && !Optics.asphA(r.asph) && !isTor(r))
    return 'Stigmatic is on and this mirror images perfectly as a pure conic: turn Stigmatic off to add terms.';
  return '';
}
/** The Asph cell's label: T for a toroid, the number of terms in use, * when Optimize varies some; or —. */
const asphCell = r => {
  const n = Object.values(asphT(r)).filter(v => v).length;
  const t = `${isTor(r) ? 'T' : ''}${n || ''}${r.asphVary || (isTor(r) && (r.RxVary || r.RVary)) ? '*' : ''}`;
  return t || '—';
};
function showAsph(ri, anchor) {
  hideLock();
  hideJog();
  ak = { ri, anchor };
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
  $('asph').innerHTML =
    `<div class="lkH">${tor ? 'Toroid' : 'Asphere terms'} of ${escHTML(label(ak.ri - 1))}<small>${tor ? 'y–z curve' : 'sag'} = conic + ${odd ? `A3 ${v}³ + A4 ${v}⁴ + A5 ${v}⁵` : `A4 ${v}⁴ + A6 ${v}⁶`} + … (mm)${tor ? ', swept about an axis ∥ y at Rx' : ''}</small></div>` +
    `<div class="aT">${P.map(
      p =>
        `<label>A${p}<input class="aV" data-p="${p}" inputmode="decimal" autocomplete="off" value="${T[p] ? fmt(T[p]) : ''}" placeholder="0"${no ? ' disabled' : ''}></label>`,
    ).join('')}</div>` +
    `<div class="aR"><button data-a="more"${P.at(-1) >= AMAX || no ? ' disabled' : ''}>+ term</button><button data-a="less"${P.filter(p => p >= 3).length <= base ? ' disabled' : ''}>− term</button>` +
    `<label title="Odd powers too (A3, A5, …), an extended asphere; off, the even ones from A4"><input type="checkbox" data-a="odd"${odd ? ' checked' : ''}${no || tor ? ' disabled' : ''}> Odd orders</label>` +
    `<label title="Optimize solves this surface's terms"><input type="checkbox" data-a="vary"${r.asphVary ? ' checked' : ''}${no ? ' disabled' : ''}> Vary</label></div>` +
    `<div class="aR"><label title="A toroid, as Zemax's Toroidal surface: R, k and the terms make the y–z curve, swept about an axis parallel to the surface's y, Rx from its vertex"><input type="checkbox" data-a="tor"${tor ? ' checked' : ''}${no ? ' disabled' : ''}> Toroid</label>` +
    (tor
      ? `<label title="Radius of rotation: the curvature across (in x) is 1/Rx; 0 for none, a cylinder along x">Rx<input class="aRx" inputmode="decimal" autocomplete="off" value="${r.Rx ? fmt(r.Rx) : ''}" placeholder="0"${no ? ' disabled' : ''}></label>` +
        `<label title="Optimize solves the radius of rotation"><input type="checkbox" data-a="rxvary"${r.RxVary ? ' checked' : ''}${no ? ' disabled' : ''}> Vary</label>` +
        `<label title="${rOwned(r) ? 'R is solved or held by a focus lock' : 'Optimize solves R too: the y–z curve’s radius, the curvature in y (with the focal plane kept, off the axis, only with the terms varied as well)'}"><input type="checkbox" data-a="ryvary"${r.RVary && !rOwned(r) ? ' checked' : ''}${no || rOwned(r) ? ' disabled' : ''}> Vary R</label>`
      : '') +
    `</div>` +
    `<div class="aR"><button data-a="opt" title="Solve the terms (and toroids' Rx and R) of every surface marked Vary for the smallest spot on the last surface (the size chosen below), over every field and wavelength, each about its own centroid">Optimize</button>` +
    `<label title="Keep the path of the axis ray, and so every surface after this one and the focal plane where they are: the terms may not tilt a surface where the ray meets it (off its axis, that re-aims what follows)"><input type="checkbox" data-a="hold"${aHold ? ' checked' : ''}> keep the focal plane</label>` +
    `<label title="${solved ? 'The distance into the last surface is solved already' : aHold ? 'The focal plane is kept' : 'Let the distance into the last surface (the focus) vary too'}"><input type="checkbox" id="aFocus"${$('aFocus')?.checked && !solved && !aHold ? ' checked' : ''}${solved || aHold ? ' disabled' : ''}> and refocus</label></div>` +
    `<div class="aR"><label title="What Optimize makes smallest: the RMS (radius, or spread along a direction), or the full width at half maximum of the spot's profile along a direction, as the Spot tab measures it (without diffraction), each field and wavelength its own">size <select data-a="by">${[
      ['rms', 'RMS'],
      ['fwhm', 'FWHM'],
    ]
      .map(([v, t]) => `<option value="${v}"${aBy === v ? ' selected' : ''}>${t}</option>`)
      .join('')}</select></label>` +
    `<label title="Round (the RMS radius), or along the last surface's x or y, or along the dispersion: where each field and wavelength's chief ray walks as λ changes, for a spectrograph's resolving power">along <select data-a="along">${[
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
/** Set row r's terms to T ({ p: a }), or drop them when they are all zero and as few as an even asphere shows. */
function setAsph(r, T) {
  const P = Object.keys(T).map(Number);
  if (!Object.values(T).some(v => v) && P.every(p => p % 2 === 0 && p >= 4 && p <= 10)) delete r.asph;
  else r.asph = Object.fromEntries(P.sort((a, b) => a - b).map(p => [p, T[p]]));
}
$('asph').oninput = e => {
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
    else (delete r.Rx, delete r.RxVary, delete r.RVary);
    update();
    ak.anchor.textContent = asphCell(r);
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
  if (a === 'by' || a === 'along') {
    if (a === 'by') aBy = e.target.value;
    else aAlong = e.target.value;
    if (aBy === 'fwhm' && aAlong === 'r') aAlong = sys.rows.some(q => q.lines) ? 'e' : 'x'; // (FWHM is along a direction)
    return renderAsph();
  }
  if (a === 'rxvary' || a === 'ryvary') {
    const k = a === 'rxvary' ? 'RxVary' : 'RVary';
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
  if (a === 'opt') renderAsph(optimizeAsph());
};
/** Whether row r's R belongs to a solve or a focus lock (then Optimize leaves it). */
const rOwned = r => !!(r.solve?.R || r.lock?.vary?.includes('R'));
/** Optimize: the terms and toroids' Rx and R of every surface marked Vary (with Stigmatic on, not a mirror imaging
 *  perfectly). Returns a note. */
function optimizeAsph() {
  const vary = sys.rows.flatMap((r, ri) => {
    const rx = isTor(r) && !!r.RxVary;
    const ry = isTor(r) && !!r.RVary && !rOwned(r);
    return ri && (r.asphVary || rx || ry) && !asphNo(ri) && !($('stig').checked && Optics.stigmatic(S, ri - 1))
      ? [{ ri, p: r.asphVary ? asphP(r).filter(p => p >= 3) : [], rx, ry }] // (not A1, a cone's tip, nor A2, which the curvature does)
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
      along: aAlong,
    });
  } catch (err) {
    return `Can't optimize: ${err.message}.`;
  }
  commit();
  o.rows.forEach((q, ri) => {
    if (q.asph) sys.rows[ri].asph = q.asph;
    else delete sys.rows[ri].asph;
    if (isTor(q)) Object.assign(sys.rows[ri], { Rx: q.Rx, R: q.R });
  });
  sys.rows.at(-2).t = o.rows.at(-2).t;
  update();
  const ri = ak.ri;
  renderTable(); // (the new distance, and every row's Asph cell)
  ak.anchor = $('tbl').querySelector(`tr[data-i="${ri}"] .asp button`) ?? ak.anchor;
  const L = aLams();
  const nb = sys.fields.length * L.length;
  const lams = L.length < (sys.lambdas ?? [0]).length ? ` (${L.map(nf).join(', ')} µm)` : '';
  return `${aSize(o.by, o.along)} ${nf(o.before * 1e3)} → ${nf(o.after * 1e3)} µm${o.by === 'fwhm' && nb > 1 ? ' (RMS of each one’s)' : ''}, over ${sys.fields.length} field${sys.fields.length > 1 ? 's' : ''} × ${L.length} λ${lams} (varying ${vary.map(v => label(v.ri - 1)).join(', ')}).`;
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
