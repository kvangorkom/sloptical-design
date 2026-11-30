// controls.js — the header controls (Examples, Trace: fields, wavelengths, rays, grid; the view buttons), zooming and toasts.
/** Load example `name` into this tab (Examples menu). */
function loadPreset(name) {
  Object.assign(file, {
    name: name.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') + '.json',
    handle: null,
    saved: null,
    path: null,
    diskHash: null,
    vdirty: false,
  });
  idb.del(doc.id);
  setVersions(null); // (another design now: none of the last one's versions)
  load(PRESETS[name]);
  file.base = JSON.stringify(sys);
  update();
  if (side && Optics.is3D(sys.rows)) setCam({ ...View3D.orbit(SIDE, -35, 25), persp: cam.persp }, true); // a 3D example opens in 3D
}
$('exMenu').replaceChildren(
  ...Object.keys(PRESETS).map(k =>
    Object.assign(document.createElement('button'), {
      textContent: k,
      role: 'menuitem',
      onclick: () => loadPreset(k),
    }),
  ),
);

// The header's drop-downs (Examples, Trace, Show): a button opens the panel after it; a click elsewhere or Esc closes it.
const DROPS = ['exBtn', 'traceBtn', 'showBtn'];
const closeDrops = except =>
  DROPS.forEach(id => {
    if (id === except) return;
    $(id).nextElementSibling.hidden = true;
    $(id).setAttribute('aria-expanded', 'false');
  });
for (const id of DROPS)
  $(id).onclick = () => {
    const panel = $(id).nextElementSibling;
    closeDrops(id);
    panel.hidden = !panel.hidden;
    $(id).setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) panel.querySelector('input, button')?.focus();
  };
$('exMenu').addEventListener('click', e => e.target.closest('button') && closeDrops());
onDoc('pointerdown', e => {
  if (!e.target.closest?.('.menu')) closeDrops();
});
onDoc('keydown', e => {
  if (e.key === 'Escape' && DROPS.some(id => !$(id).nextElementSibling.hidden)) {
    const open = DROPS.find(id => !$(id).nextElementSibling.hidden);
    closeDrops();
    $(open).focus();
  }
});
/** The Trace button's label: how many fields, and the wavelength(s). */
function syncTraceBtn() {
  const n = sys.fields.length;
  const L = sys.lambdas ?? [sys.lambda];
  $('traceBtn').textContent =
    `${n} field${n > 1 ? 's' : ''} · ${L.length > 1 ? `${L.length} λ` : `${L[0]} µm`}`;
}
$('fields').oninput = e => {
  const f = Optics.parseFields(e.target.value);
  if (f) {
    const was = three();
    sys.fields = f;
    if (three() !== was) renderTable();
    update();
  }
};
/** Wavelengths as typed: one, or several (µm, comma-separated), the first the reference (the optical axis is its ray; the
 *  layout, WFE and Airy disk are its). null if malformed. */
const parseLams = t => {
  const L = t
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map(Number);
  return L.length && L.every(v => v > 0 && v < 100) ? L : null;
};
/** Whether wavelengths L would move optics: a new reference wavelength in a design with a grating, which diffracts the
 *  axis ray by it, and every optic after it is placed along that ray. */
const refMoves = L => L[0] !== sys.lambda && sys.rows.some(r => r.lines);
function setLams(L) {
  const was = !!sys.lambdas;
  sys.lambda = L[0];
  if (L.length > 1) sys.lambdas = L;
  else delete sys.lambdas;
  if (!!sys.lambdas !== was) renderTable(); // the Abbe column
  update();
}
$('lambda').oninput = e => {
  const L = parseLams(e.target.value);
  if (L && !refMoves(L)) setLams(L); // (a new reference wavelength with a grating waits until the box is left, and asks)
};
$('lambda').onchange = e => {
  const L = parseLams(e.target.value);
  if (!L || !refMoves(L)) return;
  const where = sys.configs
    ? ` in this configuration (${sys.configs.list[sys.configs.active].name}) only`
    : '';
  const ok = confirm(
    `The first wavelength is the reference: the optical axis is its ray, and a grating diffracts it by wavelength.\n\n` +
      `Changing it from ${sys.lambda} to ${L[0]} µm moves every optic after the grating${where}: ` +
      `a design imported from Zemax will no longer be where the file had it.\n\nChange the reference wavelength?`,
  );
  if (ok) setLams(L);
  else showBeam(); // (as it was)
};
$('airy').onchange = e => {
  sys.airy = e.target.checked;
  update();
};
$('fwhm').onchange = e => {
  if (e.target.checked) sys.fwhm = true;
  else delete sys.fwhm;
  update();
};
$('full').onchange = e => {
  sys.full = e.target.checked;
  update();
};
/** Show ▸ Draw from … to: the choices over the shown configuration's surfaces, set to its range (viewSpan). */
function renderSpan() {
  const opt = (v, t) => `<option value="${v}">${t.replace(/[&<]/g, c => `&#${c.charCodeAt(0)};`)}</option>`;
  $('spanFrom').innerHTML =
    opt(-1, 'the pupil (start)') + S.map((_, i) => opt(i, `${i + 1} · ${label(i)}`)).join('');
  $('spanTo').innerHTML = S.map((_, i) =>
    opt(i === S.length - 1 ? -1 : i, `${i + 1} · ${label(i)}${i === S.length - 1 ? ' (last)' : ''}`),
  ).join('');
  const r = viewSpan() ?? [-1, -1];
  $('spanFrom').value = r[0];
  $('spanTo').value = r[1] === S.length - 1 ? -1 : r[1];
}
$('showBtn').addEventListener('click', renderSpan);
$('spanFrom').onchange = $('spanTo').onchange = () => {
  let [a, b] = [+$('spanFrom').value, +$('spanTo').value];
  if (b >= 0 && b < a) $('spanTo').value = b = a; // (the last never before the first)
  const all = a < 0 && b < 0;
  if (sys.configs) {
    const id = sys.configs.list[sys.configs.active].id;
    sys.span = typeof sys.span === 'object' && !Array.isArray(sys.span) ? { ...sys.span } : {};
    if (all) delete sys.span[id];
    else sys.span[id] = [a, b];
    if (!Object.keys(sys.span).length) delete sys.span;
  } else if (all) delete sys.span;
  else sys.span = [a, b];
  view = null; // fitted to what is drawn now
  update();
};
$('aoiT').onchange = e => {
  sys.aoi = e.target.checked;
  update();
};
$('rays').oninput = e => {
  sys.rays = Math.max(1, e.target.value | 0);
  update();
};
$('grid').oninput = e => {
  sys.grid = Math.max(3, e.target.value | 0);
  update();
};
$('fit').onclick = () => {
  view = null;
  draw();
};
$('camM').onclick = e => {
  const c = e.target.closest('button')?.dataset.c;
  if (!c) return;
  c === '3d' ? setCam({ ...View3D.orbit(SIDE, -35, 25), persp: cam.persp }, true) : goView(c);
};
$('camP').onclick = () => setCam({ ...cam, persp: !cam.persp });
const TYPING = 'input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select'; // where keys are typed, not commands
/** View keys (over the view, not while typing): 1 side, 2 top, 3 front (again: the opposite side), 4 3D, 5 perspective,
 *  arrows orbit 15° (Shift 5°), Alt+arrows pan, + / − zoom, F frames the selected optic (or everything), 0 back to the x view, fitted. */
onDoc('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.target.closest?.(TYPING + ', dialog, .pop, #fileMenu, #lock, #jog, #watch'))
    return; // (a toolbar checkbox or button keeps them)
  const d = e.code.match(/^(?:Digit|Numpad)(\d)$/)?.[1];
  const k = e.key;
  const step = e.shiftKey ? 5 : 15;
  const act =
    d === '1'
      ? () => goView('side')
      : d === '2'
        ? () => goView('top')
        : d === '3'
          ? () => goView('front')
          : d === '4'
            ? () => $('camM').querySelector('[data-c="3d"]').click()
            : d === '5'
              ? () => $('camP').click()
              : d === '0'
                ? () => setCam(SIDE, true)
                : k === 'f' || k === 'F'
                  ? frameSel
                  : /^Arrow/.test(k) && e.altKey
                    ? () => {
                        view.ox += { ArrowLeft: 40, ArrowRight: -40 }[k] ?? 0;
                        view.oy += { ArrowUp: 40, ArrowDown: -40 }[k] ?? 0;
                        viewMoved();
                      }
                    : /^Arrow/.test(k)
                      ? () =>
                          orbitBy(
                            { ArrowLeft: step, ArrowRight: -step }[k] ?? 0,
                            { ArrowUp: -step, ArrowDown: step }[k] ?? 0,
                          )
                      : k === '+' || k === '=' || k === '-'
                        ? () => zoomAt([cv.clientWidth / 2, cv.clientHeight / 2], k === '-' ? 1 / 1.25 : 1.25)
                        : null;
  if (!act || (e.altKey && !/^Arrow/.test(k))) return;
  e.preventDefault();
  if (/^Arrow/.test(k) && !e.altKey) centrePivot();
  act();
  draw();
});
/** Zoom by f about screen point [x, y]. */
function zoomAt([x, y], f) {
  view.ox = x - (x - view.ox) * f;
  view.oy = y - (y - view.oy) * f;
  view.s *= f;
  viewMoved();
}
/** F: fit the view to the selected optics (pinned popups, the row being edited), or to everything when none is selected;
 *  the pivot goes to its middle, so orbiting turns about it. */
function frameSel() {
  const sel = [...selected()].filter(i => S[i]);
  if (!sel.length) {
    view = null;
    return;
  }
  const P = sel.flatMap(i => [...S[i].prof, ...rim3(S[i]), S[i].P]);
  const o = view;
  fit(P, 0.35);
  if (o) {
    const n = view;
    view = o;
    cancelAnimationFrame(camAnim);
    const t0 = performance.now();
    const a = { ...o }; // glide there
    const go = now => {
      const t = Math.min(1, (now - t0) / 200);
      const e = t * t * (3 - 2 * t);
      for (const k of ['s', 'ox', 'oy']) view[k] = a[k] + (n[k] - a[k]) * e;
      view.c = n.c;
      view.D = n.D;
      viewMoved();
      if (t < 1) camAnim = requestAnimationFrame(go);
    };
    camAnim = requestAnimationFrame(go);
  }
}
$('viewM').onclick = e => {
  const v = e.target.dataset.v;
  if (v) {
    sys.view = v;
    update();
  }
};
$('focus').onclick = () => {
  // one-off: on-axis minimum-RMS focus for the last gap
  const i = S.length - 2;
  const r = sys.rows[i + 1];
  if (i < 0) return;
  const t = Optics.bestFocus(S, i, footprint(i, 0));
  if (!isFinite(t)) return;
  r.t = fmt(t);
  delete r.solve?.t;
  renderTable();
  update();
};
let noteAt = 0; // a refusal note stays up over the drag's own messages
const toast = (msg, note) => {
  if (!note && Date.now() - noteAt < 1500) return;
  if (note) noteAt = Date.now();
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(t.timer);
  t.timer = setTimeout(() => (t.hidden = true), 3000);
};
$('json').oninput = e => {
  try {
    load(JSON.parse(e.target.value), true);
  } catch {}
};
