// asph.js — even-asphere terms per surface (row.asph: A4, A6, … added to the conic's sag) and Optimize, which solves the
// terms of the surfaces marked Vary for the smallest RMS spot on the last surface over every field and wavelength.
// Foci, locks and Stigmatic act on the conic alone: with Stigmatic on, a mirror that images perfectly takes no terms.
let ak = null; // the open popover: { ri, anchor }
const ATERMS = 8; // A4 … A18
/** The terms shown for row r (at least A4 … A10). */
const asphN = r => Math.max(4, r.asph?.length ?? 0);
/** Why row ri can't take terms (a reason), or ''. */
function asphNo(ri) {
  const r = sys.rows[ri];
  if (r.type === 'paraxial') return 'An ideal lens has no surface shape.';
  if (r.oa === 'angle') return 'Not for a segment placed by its normal angle: give its off-axis as a height.';
  if ($('stig').checked && Optics.stigmatic(S, ri - 1) && !r.asph?.some(v => v))
    return 'Stigmatic is on and this mirror images perfectly as a pure conic: turn Stigmatic off to add terms.';
  return '';
}
/** The Asph cell's label: the number of terms in use, or —. */
const asphCell = r => {
  const n = r.asph?.filter(v => v).length;
  return n ? `${n}${r.asphVary ? '*' : ''}` : r.asphVary ? '*' : '—';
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
  const n = asphN(r);
  const solved = !!sys.rows.at(-2)?.solve?.t;
  $('asph').innerHTML =
    `<div class="lkH">Asphere terms of ${escHTML(label(ak.ri - 1))}<small>sag = conic + A4 r⁴ + A6 r⁶ + … (mm)</small></div>` +
    `<div class="aT">${Array.from(
      { length: n },
      (_, i) =>
        `<label>A${2 * i + 4}<input class="aV" data-i="${i}" inputmode="decimal" autocomplete="off" value="${r.asph?.[i] ? fmt(r.asph[i]) : ''}" placeholder="0"${no ? ' disabled' : ''}></label>`,
    ).join('')}</div>` +
    `<div class="aR"><button data-a="more"${n >= ATERMS || no ? ' disabled' : ''}>+ term</button><button data-a="less"${n <= 4 ? ' disabled' : ''}>− term</button>` +
    `<label title="Optimize solves this surface's terms"><input type="checkbox" data-a="vary"${r.asphVary ? ' checked' : ''}${no ? ' disabled' : ''}> Vary</label></div>` +
    `<div class="aR"><button data-a="opt" title="Solve the terms of every surface marked Vary for the smallest RMS spot on the last surface, over every field and wavelength">Optimize</button>` +
    `<label title="${solved ? 'The distance into the last surface is solved already' : 'Let the distance into the last surface (the focus) vary too'}"><input type="checkbox" id="aFocus"${$('aFocus')?.checked && !solved ? ' checked' : ''}${solved ? ' disabled' : ''}> and refocus</label></div>` +
    `<div class="lkS" role="status">${escHTML(msg || no)}</div>`;
}
$('asph').oninput = e => {
  const i = e.target.dataset.i;
  if (i === undefined) return;
  const v = e.target.value.trim() ? +e.target.value : 0;
  e.target.classList.toggle('bad', !isFinite(v));
  if (!isFinite(v)) return;
  const r = sys.rows[ak.ri];
  const A = (r.asph ??= []);
  while (A.length <= i) A.push(0);
  A[i] = v;
  if (A.length <= 4 && !A.some(x => x)) delete r.asph;
  update();
  ak.anchor.textContent = asphCell(r);
};
$('asph').onchange = e => {
  if (e.target.dataset.a !== 'vary') return;
  commit();
  const r = sys.rows[ak.ri];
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
    const n = asphN(r) + (a === 'more' ? 1 : -1);
    r.asph = Array.from({ length: n }, (_, i) => r.asph?.[i] ?? 0); // (zeros hold the terms shown)
    if (n === 4 && !r.asph.some(x => x)) delete r.asph;
    update();
    ak.anchor.textContent = asphCell(r);
    return renderAsph();
  }
  if (a === 'opt') renderAsph(optimizeAsph());
};
/** Optimize: the terms of every surface marked Vary (with Stigmatic on, not a mirror imaging perfectly). Returns a note. */
function optimizeAsph() {
  const vary = sys.rows.flatMap((r, ri) =>
    ri && r.asphVary && !asphNo(ri) && !($('stig').checked && Optics.stigmatic(S, ri - 1))
      ? [{ ri, n: asphN(r) }]
      : [],
  );
  if (!vary.length) return 'Mark a surface Vary first.';
  let o;
  try {
    o = Optics.optimizeAsph(sys.rows, {
      vary,
      fields: sys.fields,
      lambdas: sys.lambdas,
      lambda: sys.lambda,
      refocus: !!$('aFocus')?.checked,
    });
  } catch (err) {
    return `Can't optimize: ${err.message}.`;
  }
  commit();
  o.rows.forEach((q, ri) => {
    if (q.asph) sys.rows[ri].asph = q.asph;
    else delete sys.rows[ri].asph;
  });
  sys.rows.at(-2).t = o.rows.at(-2).t;
  update();
  const ri = ak.ri;
  renderTable(); // (the new distance, and every row's Asph cell)
  ak.anchor = $('tbl').querySelector(`tr[data-i="${ri}"] .asp button`) ?? ak.anchor;
  return `RMS spot ${nf(o.before * 1e3)} → ${nf(o.after * 1e3)} µm, over ${sys.fields.length} field${sys.fields.length > 1 ? 's' : ''} × ${(sys.lambdas ?? [0]).length} λ (varying ${vary.map(v => label(v.ri - 1)).join(', ')}).`;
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
