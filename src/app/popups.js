// popups.js — popups: footprint / spot / WFE for a surface or for a probe plane anywhere along the beam
// `hov` follows the cursor; clicking pins it. Dragging a pinned popup docks it: it stays open, updates live with every
// edit, and a fresh hover popup takes its place. Any number can be docked; × closes one.
// Footprint: all fields and wavelengths overlaid (surface: segment-centred, with clear aperture; as on Spot, the reference
// wavelength in the fields' colours, another in its own). Spot: one panel per field, centroid-relative,
// with RMS radius and optional Airy disk (one per wavelength, 0.61 λ/NA); pinned, also spot size against wavelength beside it
// (spotLam). WFE: OPD over the entrance pupil after removing
// piston, tilt and the best-fit sphere; a row of panels per wavelength, in its own waves. A pinned popup's chips choose
// which fields (p.off: the ones hidden) and, on Footprint, Spot and WFE, which wavelengths (p.offL) it shows; with
// configurations, which of them (p.cfgs, by id; none chosen: the active one), each traced in its own rows and beam: on
// Footprint and Spot their rays on the same plots, in the active one's frame; on WFE and Fringes a block of plots each,
// side by side.
// A surface's WFE and ROC describe the beam leaving it (arriving, for the last surface). The ROC is signed: + converging.
/** The colour wavelength l is drawn in for field fi, as in the layout: the reference wavelength in the field's colour,
 *  another in its own. */
const lamFc = (l, fi) => (l === sys.lambda ? fc(fi) : lamCol(l));
const heat = t => `hsl(${t < 0 ? 215 : 12} 75% ${100 - 52 * Math.min(1, Math.abs(t))}%)`; // diverging: blue −, white 0, red +
const docks = [];
let zTop = 1;
function makePop() {
  const el = $('popTpl').content.firstElementChild.cloneNode(true);
  const p = { el, c: el.querySelector('canvas'), tgt: null, pinned: false, docked: false, at: [0, 0] };
  p.off = new Set(); // (the fields it hides, by index)
  p.offL = new Set(); // (the wavelengths it hides, µm)
  p.cfgs = null; // (the configurations it shows, by id; null: the active one)
  $('main').append(el);
  el.querySelector('.popF').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.c !== undefined) {
      const C = sys.configs;
      const H = (p.cfgs ??= new Set([C.list[C.active].id]));
      if (!H.delete(b.dataset.c)) H.add(b.dataset.c);
      if (!p.allC.some(x => H.has(x))) H.add(b.dataset.c); // (one stays shown)
      return renderPop(p);
    }
    const f = b.dataset.f !== undefined;
    const [H, v, all] = f
      ? [p.off, +b.dataset.f, sys.fields.map((_, fi) => fi)]
      : [p.offL, +b.dataset.l, p.allL ?? sys.lambdas ?? [sys.lambda]];
    if (!H.delete(v)) H.add(v);
    if (all.every(x => H.has(x))) H.delete(v); // (one stays shown)
    renderPop(p);
  };
  el.querySelector('.popM').onclick = e => {
    const m = e.target.dataset.m;
    if (!m) return;
    p.mode = m;
    if (p.tgt.i !== undefined) {
      sys.rows[p.tgt.i + 1].plot = m;
      update();
    } else {
      pref('optic_beamtab', m);
      renderPop(p);
    }
  }; // beam popups open on the last tab chosen
  el.querySelector('.popX').onclick = () => closePop(p);
  el.querySelector('.popD').onclick = () => {
    // a double pass: the same place on the way back, or on the way out
    const t = p.tgt;
    if (!t || !AXB) return;
    const n = S.length;
    const clamp = (v, l) => Math.max(0, Math.min(l, v));
    if (t.i !== undefined) p.tgt = t.back ? { i: t.i } : { i: t.i, back: true };
    else if (t.back) {
      const jf = n - 1 - t.j;
      p.tgt = { j: jf, s: clamp(segB(t.j) - t.s, seg(jf)) };
    } else {
      const k = n - 1 - t.j;
      p.tgt = { j: k, s: clamp(seg(t.j) - t.s, segB(k)), back: true };
    }
    renderPop(p);
    draw();
  };
  el.querySelector('.popH').onpointerdown = e => {
    // drag a pinned popup's header to dock it
    if (!p.pinned || e.target.closest('button')) return;
    const h = e.currentTarget;
    const x0 = e.clientX - el.offsetLeft;
    const y0 = e.clientY - el.offsetTop;
    h.setPointerCapture(e.pointerId);
    h.classList.add('dragging');
    if (p.docked) el.style.zIndex = ++zTop; // raise to front
    h.onpointermove = m => {
      if (!p.docked) {
        p.docked = true;
        docks.push(p);
        el.classList.add('docked');
        el.style.zIndex = ++zTop;
        hov = makePop();
      }
      p.pos = [m.clientX - x0, m.clientY - y0];
      place(p);
    };
    h.onpointerup = () => {
      h.onpointermove = null;
      h.classList.remove('dragging');
    };
  };
  return p;
}
let hov = makePop();
const pops = () => [hov, ...docks];
function closePop(p) {
  if (p.docked) {
    docks.splice(docks.indexOf(p), 1);
    p.el.remove();
    markRow();
    draw();
  } else {
    p.pinned = false;
    setHov(null);
  }
}
function setHov(t) {
  hov.tgt = t;
  hov.mode = null;
  hov.el.hidden = !t;
  markRow();
  if (t) renderPop(hov);
  redraw();
}
function place(p) {
  const el = p.el;
  const m = $('main');
  const [x, y] = p.pos ?? [p.at[0] + 16, p.at[1] + 16];
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  let left = Math.max(4, Math.min(x, m.clientWidth - w - 4));
  let top = Math.max(4, Math.min(y, m.clientHeight - h - 4));
  // the surface list, when it lies over the view (narrow windows: it slides out over it), stays uncovered where there is
  // room beside it: a popup pinned from its # (or an optic under it) would hide the rows being worked on. Not one moved by hand.
  const b = !p.pos && $('panel').getBoundingClientRect();
  const o = m.getBoundingClientRect();
  if (b && b.width && b.height) {
    const [l, t, r, d] = [b.left - o.left, b.top - o.top, b.right - o.left, b.bottom - o.top];
    if (left < r && left + w > l && top < d && top + h > t) {
      if (document.body.classList.contains('side') && l - w - 8 >= 4) left = l - w - 8;
      else if (!document.body.classList.contains('side') && t - h - 8 >= 4) top = t - h - 8;
    }
  }
  el.style.left = left + 'px';
  el.style.top = top + 'px';
}

/** A pinned or docked surface popup edits its row in place: the table's fields (name, type, R, k, off-axis, tilt, distance
 *  out, n, semi-aperture, foci), with the table's own handlers, value popover (jog, solves, pivot, ∠°) and focus-lock
 *  popover. Rebuilt only when the row or its type changes, so a field keeps focus while the system updates around it. */
function renderEdit(p, ri) {
  let ed = p.el.querySelector('.popP');
  if (ri === null || !sys.rows[ri]) {
    if (ed) {
      if (ed.contains(jt)) hideJog();
      if (ed.contains(lk?.anchor)) hideLock();
      ed.hidden = true;
    }
    return;
  }
  const r = sys.rows[ri];
  const key = `${ri}|${typeOf(r)}|${sys.rows.length}|${three()}|${!!r.dp}`;
  if (!ed) {
    ed = document.createElement('table');
    ed.className = 'popP';
    p.el.querySelector('.popS').before(ed);
    ed.oninput = e => $('tbl').oninput(e);
    ed.onchange = e => $('tbl').onchange(e);
    ed.onkeydown = e => {
      $('tbl').onkeydown(e); // Escape in a field reverts and leaves it; the next one closes the popup
      if (e.key === 'Escape' && e.target.matches('input, select')) {
        e.stopPropagation();
        e.target.blur();
      }
    };
    ed.onclick = e => {
      const b = e.target.closest('[data-act="foci"]');
      if (!b) return;
      const i = +b.closest('tr').dataset.i;
      lk?.anchor === b ? hideLock() : showLock(i, b);
    };
  }
  ed.hidden = false;
  if (ed.dataset.key !== key) {
    if (ed.contains(jt)) hideJog();
    if (ed.contains(lk?.anchor)) hideLock();
    ed.dataset.key = key;
    const esc = v => String(v).replace(/[&"<]/g, c => `&#${c.charCodeAt(0)};`);
    const who = label(ri - 1);
    const num = k0 => {
      const k = colKey(k0, r);
      const [, h, tip] = k === 'f' ? ['f', 'f', FTIP] : cols().find(c => c[0] === k);
      if (noIndex(k, r)) return `<td class="na" title="${esc(tip)}"><label>${h}</label><span>—</span></td>`;
      return (
        `<td title="${esc(tip)}"><label>${h}</label><span class="pin"><input class="num" data-k="${k}" inputmode="decimal" autocomplete="off" value="${show(k, r[k])}" aria-label="${esc(h)} of ${esc(who)}"` +
        `${k === 'ap' ? ' placeholder="auto"' : k === 'apX' ? ' placeholder="round"' : ''}>${k === 'tilt' ? '<span class="piv"></span>' : k === 'd' ? '<span class="piv oa"></span>' : ''}</span></td>`
      );
    };
    ed.innerHTML =
      `<tbody><tr data-i="${ri}">` +
      `<td class="w2 l"><label>Name</label><input class="name" data-k="name" value="${esc(r.name ?? '')}" placeholder="S${ri}" aria-label="Name of ${esc(who)}"></td>` +
      `<td class="l"><label>Type</label><select data-k="type" aria-label="Type of ${esc(who)}">${TYPES.map(t => `<option${t === typeOf(r) ? ' selected' : ''}>${t}</option>`).join('')}</select>${dpBox(r, ri)}</td>` +
      `<td class="foc l"><label>Foci</label><button data-act="foci" aria-haspopup="dialog" aria-label="Foci of ${esc(who)}"></button></td>` +
      cols()
        .map(([k]) => k)
        .map(num)
        .join('') +
      '</tr></tbody>';
  }
  syncCells(ed);
  if (VIEWER) lockInputs(ed); // (a read-only page: the values are shown, not edited)
}

/** Popup p: its header, chips and plots. sub ({ t, mode }, with a configuration traced in place of the active one, inCfg):
 *  only that configuration's plots for its target t, returned as a block { cv, w, h, hits } for p to show. */
function renderPop(p, sub) {
  const t = sub?.t ?? p.tgt;
  const surf = t.i !== undefined;
  const i = t.i;
  const last = i === S.length - 1;
  const F = sys.fields;
  const a = sys.rows[0].ap;
  const q = s => p.el.querySelector(s);
  // A double pass's way back (t.back): its own segments (AXB) and rays (BB), the surfaces met in reverse order: a surface's
  // popup shows the light leaving it on the way back, return segment n−1−i.
  const back = !!(t.back && AXB);
  const nS = S.length;
  const j = back ? (surf ? nS - 1 - i : t.j) : surf ? (last ? i : i + 1) : t.j;
  const sAt = back ? (surf ? 0 : t.s) : surf ? (last ? seg(i) : 0) : t.s; // beam segment and position in it
  const RB = back ? BB : B; // the rays, per field
  const PT = back ? atB : at;
  const UX = k => (back ? AXB : AX)[k].u;
  const on = p.pinned || p.docked; // (pinned, an optic opens on its values to edit)
  let mode =
    sub?.mode ??
    p.mode ??
    (surf
      ? (sys.rows[i + 1].plot ?? (on ? 'edit' : last ? 'spot' : 'footprint'))
      : pref('optic_beamtab') || 'footprint');
  if (!sub && on && !p.mode) p.mode = mode; // pinned or docked: keeps its tab from then on
  if (mode.startsWith('ext:') && !extFor(surf, surf ? i : t.j).some(e => 'ext:' + e.id === mode))
    mode = 'footprint'; // extension removed (or not for this plane)
  const sagOn = surf && !back && sagFor(i); // (the Sag tab: an aspheric surface's own)
  if (mode === 'sag' && !sagOn) mode = 'footprint';
  // (another configuration's rays laid on the active one's plot: in the frame of its surface, sub.on, or on its probe
  // plane, sub.plane)
  const xyOf = q => (sub?.on ? Optics.locOn(sub.on, q.p) : q.loc);
  const [pQ, pU] = sub?.plane ?? [PT(j, sAt), UX(j)];
  const samp = fi =>
    surf
      ? (back ? (BB[fi] ?? []).filter(r => r.length > j).map(r => r[j]) : footprint(i, fi)).map(q => ({
          xy: xyOf(q),
          u: q.u,
          n: q.n,
        }))
      : Optics.toPlane(
          RB[fi].filter(r => r.length > j + 1).map(r => r[j]),
          pQ,
          pU,
        );
  const sampW = (w, fi) =>
    surf
      ? w.B[fi]
          .filter(r => r.length > i + 1)
          .map(r => r[i + 1])
          .map(q => ({ xy: xyOf(q), u: q.u, n: q.n }))
      : Optics.toPlane(
          w.B[fi].filter(r => r.length > j + 1).map(r => r[j]),
          pQ,
          pU,
        );
  // the wavelengths, each with its rays per field (the reference's where it takes the same path); the way back has only
  // the reference's
  const Ls = back ? [sys.lambda] : (sys.lambdas ?? [sys.lambda]);
  const raysAt = l => (l === sys.lambda ? B : (BW.find(w => w.l === l)?.B ?? B));
  const wfe = (fi, l = sys.lambda) => {
    let w;
    if (back) {
      const rs = BB[fi].filter(r => r.length > j + 1);
      w = Optics.wavefrontAt(
        rs.map(r => r[j]),
        AXB[j].p,
        AXB[j].u,
        segB(j),
      );
      if (w) w.pp = rs.map(r => r.pp);
    } else w = Optics.wavefrontIn(S, raysAt(l)[fi], j); // fitted where the beam is widest; radius carried to sAt
    return w && { R: w.R - (sAt - w.s0), opd: w.opd.map(v => v / (l * 1e-3)), pp: w.pp }; // (in waves of l)
  };
  /** The plate scale at this plane for field fi (mm per rad): how far the chief ray walks here as the field angle turns,
   *  in y (ax 1) or x (ax 0). 0 where spots stay lengths: angles not chosen, the way back, or fields given as heights (a
   *  finite object). */
  const plate = (fi, ax = 1) => {
    if (back || sys.rows[0].R || !ANG[opts.uSpot]) return 0;
    const f = F[fi];
    const δ = 1e-5; // rad
    const at = d => {
      const [fx, fy] = Array.isArray(f) ? f : [0, f];
      const g = ax ? (Array.isArray(f) ? [fx, fy + d] : fy + d) : [fx + d, fy]; // (degrees)
      const r = [Optics.start(0, 0, g, S.beam), ...Optics.trace(S, 0, 0, g)];
      if (surf) return r[i + 1]?.loc;
      return r.length > j + 1 ? Optics.toPlane([r[j]], PT(j, sAt), UX(j))[0].xy : undefined;
    };
    const [p0, p1] = [at(0), at((δ * 180) / Math.PI)];
    return p0 && p1 ? Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / δ : 0;
  };
  const w0 = wfe(0);
  const R0 = w0?.R;
  const roc = !w0
    ? '—'
    : Math.abs(R0) > 1e6 * a
      ? '∞ (collimated)'
      : `${R0 > 0 ? '+' : ''}${nf(R0)} mm, ${R0 > 0 ? 'converging' : 'diverging'}`;
  // Configurations (pinned): those chosen that have this surface or stretch of beam (else the active one), each with where
  // it lies in its own rows; the wavelength chips are every wavelength any of them has. The way back: the active one only.
  const C = !sub && sys.configs?.list.length > 1 && !back ? sys.configs : null;
  const rid = C && sys.rows[surf ? i + 1 : t.j].id;
  const has = C ? Optics.configsOf(sys, rid) : [];
  if (!sub) p.allC = has.map(k => C.list[k].id);
  const shown = has.filter(k => on && (p.cfgs ? p.cfgs.has(C.list[k].id) : k === C.active));
  if (C && !shown.length) shown.push(C.active);
  const cfgT = k => {
    const n = layoutFor(k, true).rows.findIndex(r => r.id === rid);
    return surf ? { i: n - 1 } : { j: n, s: t.s };
  };
  const LsU = [
    ...new Set([
      ...Ls,
      ...shown.flatMap(k => (k === C.active ? [] : inCfg(k, () => sys.lambdas ?? [sys.lambda]))),
    ]),
  ];
  if (!sub) p.allL = LsU;
  // the fields shown (a hover popup: all) and wavelengths (another configuration's, if none of its own are: its reference)
  const visOn = F.map((_, fi) => fi).filter(fi => !on || !p.off.has(fi));
  const vis = visOn.length ? visOn : F.map((_, fi) => fi);
  const LsOn = Ls.filter(l => !on || !p.offL.has(l));
  const LsV = LsOn.length ? LsOn : [sys.lambda];
  if (!sub) {
    q('.popT').innerHTML =
      (surf
        ? `${escHTML(label(i))} <small>· ${S[i].ball ? 'caliball' : S[i].type}${back ? ' · on the way back' : ''}`
        : back
          ? `Beam back <small>· ${nf(t.s)} mm after ${escHTML(label(nS - 1 - j))}`
          : `Beam <small>· ${nf(t.s)} mm after ${j ? escHTML(label(j - 1)) : 'the pupil'}`) +
      (on ? '' : ' · click to pin') +
      '</small>';
    q('.popT').title = on && !p.docked ? 'Drag the title to keep this open' : '';
    const fS =
      surf &&
      (S[i].para
        ? S[i].f || Infinity
        : S[i].mirror
          ? -0.5 / S[i].c
          : S[i].nOut / (S[i].c * (S[i].nOut - S[i].nIn))); // surface focal length (mirror −R/2, refract n′R/(n′−n), a paraxial lens its f)
    // The first field's beam on the plane across the axis here (leaving a surface, or arriving at the last): its radius about
    // its centre, and its working f/# = 1/(2 NA), NA = n·sin of the widest ray angle to the beam's mean direction.
    const pl = Optics.toPlane(
      RB[0].filter(r => r.length > j).map(r => r[j]),
      PT(j, sAt),
      UX(j),
    );
    const mx = k => pl.reduce((v, q) => v + q.xy[k], 0) / pl.length;
    const rad = pl.length ? Math.max(...pl.map(q => Math.hypot(q.xy[0] - mx(0), q.xy[1] - mx(1)))) : NaN;
    const NAh =
      pl.length > 1
        ? Optics.na(
            pl.map(q => q.u),
            pl[0].n,
          )
        : NaN;
    const fno = !(NAh >= 0) ? '—' : NAh < 1e-6 ? '∞' : nf(1 / (2 * NAh));
    const items = l => l.map(t => t.replace(/ /g, '\u00a0')).join(' · '); // wraps only between items
    q('.popS').innerText =
      (surf ? items([`AOI ${nf(S[i].aoi)}°`, `f ${isFinite(fS) ? nf(fS) : '∞'}`]) + '\n' : '') +
      items([
        `${surf ? (last ? 'arriving: ' : 'leaving: ') : ''}ROC ${roc}`,
        `radius ${lenText(rad, opts.uLat)}`,
        `f/${fno}`,
        `field ${fl(F[0])}`,
      ]);
    q('.popM').hidden = q('.popX').hidden = !on;
    const values = mode === 'edit'; // the Values tab: the editor (pinned) and the beam here; no plot
    q('.popS').hidden = !values;
    p.c.hidden = values;
    renderEdit(p, surf && on && values ? i + 1 : null);
    syncExtTabs(p, surf && !back, surf ? i : t.j);
    q('.popD').hidden = !AXB; // a double pass: way out or way back
    q('.popD').setAttribute('aria-pressed', back);
    q('.popD').title = back
      ? 'The light on its way back: click for the way out'
      : 'The light on its way out: click for the way back (the double pass)';
    q('.popM')
      .querySelectorAll('button')
      .forEach(b => b.setAttribute('aria-pressed', b.dataset.m === mode));
    q('.popE').hidden = !mode.startsWith('ext:');
    q('.popL').hidden = !(mode === 'spot' && on && !back); // (spot size against wavelength: its settings)
    q('.popG').hidden = mode !== 'sag'; // (the Sag tab's settings)
    q('.popM [data-m="sag"]').hidden = !sagOn;
    const chips = q('.popF');
    const fChips = F.length > 1;
    const lChips = LsU.length > 1 && (mode === 'footprint' || mode === 'spot' || mode === 'wfe');
    const cChips = !!C;
    chips.hidden = !on || values || mode === 'sag' || mode.startsWith('ext:') || !(fChips || lChips || cChips);
    if (!chips.hidden)
      chips.innerHTML =
        (cChips
          ? C.list
              .map(
                (c, k) =>
                  `<button data-c="${escHTML(c.id)}" aria-pressed="${shown.includes(k)}"${has.includes(k) ? ' title="Show or hide this configuration"' : ' disabled title="Not in this configuration"'}><i style="background:${cfgHue(k)}"></i>${cfgLetter(k)} ${escHTML(c.name)}</button>`,
              )
              .join('')
          : '') +
        (fChips
          ? F.map(
              (f, fi) =>
                `<button data-f="${fi}" aria-pressed="${!p.off.has(fi)}" title="Show or hide this field"><i style="background:${fc(fi)}"></i>${escHTML(fl(f))}</button>`,
            ).join('')
          : '') +
        (lChips
          ? LsU.map(
              l =>
                `<button data-l="${l}" aria-pressed="${!p.offL.has(l)}" title="Show or hide this wavelength"><i style="background:${l === sys.lambda && vis.length > 1 ? `conic-gradient(${vis.map(fc).join(', ')})` : lamFc(l, vis[0])}"></i>${Math.round(l * 1000)} nm</button>`,
            ).join('')
          : '');
    if (values) {
      p.el.hidden = false;
      p.el.classList.toggle('pinned', on);
      return place(p);
    }
    if (mode === 'sag') {
      renderSag(p, i);
      p.el.hidden = false;
      p.el.classList.toggle('pinned', on);
      return place(p);
    }
    if (mode.startsWith('ext:') && back) mode = 'wfe'; // (extensions see the way out)
    if (mode.startsWith('ext:')) {
      renderExt(p, mode.slice(4), { surf, i, j: surf ? i : t.j, s: surf ? seg(i) : t.s });
      p.el.hidden = false;
      p.el.classList.toggle('pinned', on);
      return place(p);
    }
  }
  // other wavelengths too: each in its colour
  const multi = (mode === 'spot' || mode === 'footprint') && BW.length && !back;
  // a spot's sizes by Gaussian quadrature over the pupil (Optics.quadSpot: exact) when its rays all get here, else (q null)
  // the drawn grid's
  const qOn = surf
    ? r => r[i + 1] && xyOf(r[i + 1])
    : r => (r.length > j + 1 ? Optics.toPlane([r[j]], pQ, pU)[0].xy : null);
  const qSpot = (fi, Sl) =>
    mode === 'spot' && !back ? Optics.quadSpot(Sl, F[fi], sys.rows[0].ap, qOn) : null;
  // the rays drawn for fields fis: a dataset { fi, l, st, col, q } per field and wavelength
  const dsOf = fis => [
    ...(!multi || LsV.includes(sys.lambda)
      ? fis.map(fi => ({ fi, l: sys.lambda, st: samp(fi), col: fc(fi), q: qSpot(fi, S) }))
      : []),
    ...(multi
      ? BW.filter(w => LsV.includes(w.l)).flatMap(w =>
          fis.map(fi => ({ fi, l: w.l, st: sampW(w, fi), col: lamCol(w.l), q: qSpot(fi, w.S) })),
        )
      : []),
  ];
  const byField = () => ({ F, vis, ds: new Map(vis.map(fi => [fi, dsOf([fi])])) });
  if (sub?.ds) return byField();
  // Footprint and spot: the rays of every configuration shown on the same plot, in the active one's frame (its surface, or
  // its probe plane) and centred together, so where each one's light lands can be compared (a Wollaston's two
  // polarisations on the detector, say); with several, each in its colour and listed by letter. (WFE and fringes: a block
  // each, side by side, below.)
  const frame = surf ? { on: S[i] } : { plane: [pQ, pU] };
  const ov =
    C && (mode === 'spot' || mode === 'footprint') && !(shown.length === 1 && shown[0] === C.active)
      ? shown.map(k => ({
          k,
          ...(k === C.active
            ? byField()
            : inCfg(k, () => renderPop(p, { t: cfgT(k), mode, ds: true, ...frame }))),
        }))
      : null;
  const tint = ov?.length > 1;
  const visO = ov ? [...new Set(ov.flatMap(o => o.vis))].sort((x, y) => x - y) : vis; // (fields, by index)
  const dsAt = fis =>
    ov
      ? ov.flatMap(o =>
          fis.flatMap(fi =>
            (o.ds.get(fi) ?? []).map(d => ({ ...d, k: o.k, col: tint ? cfgHue(o.k) : d.col })),
          ),
        )
      : dsOf(fis);
  const fLab = fi =>
    ov ? [...new Set(ov.filter(o => o.ds.has(fi)).map(o => fl(o.F[fi])))].join(' / ') : fl(F[fi]);
  const list = mode === 'spot' && (multi || !!ov); // (a spot's sizes listed a line each)
  const P = 128;
  const wL = mode === 'wfe' && Ls.length > 1; // WFE: a row of panels per wavelength
  const H =
    P +
    (list
      ? 12 * ((ov ? Math.max(...visO.map(fi => dsAt([fi]).length)) : LsV.length) + 1 + (sys.airy ? 1 : 0)) // (a line per wavelength, and the Airy radii)
      : wL
        ? 24
        : mode === 'wfe' || mode === 'fringe' || (mode === 'spot' && sys.airy) || (surf && !S[i].ap)
          ? 12
          : 0) +
    (mode === 'spot' && opts.spotXY && !list ? 12 : 0); // (x × y: the size on a line of its own)
  const rowsN = wL ? LsV.length : 1;
  const r = devicePixelRatio;
  const pc = document.createElement('canvas'); // (this configuration's block; the popup's canvas shows each one shown)
  const pctx = pc.getContext('2d');
  const panels = mode === 'footprint' ? [visO] : visO.map(fi => [fi]);
  const nc = panels.length;
  pc.width = P * nc * r;
  pc.height = H * rowsN * r;
  pctx.setTransform(r, 0, 0, r, 0, 0);
  pctx.clearRect(0, 0, P * nc, H * rowsN);
  pctx.font = '10px ' + tok('--mono');
  const cells = panels.flatMap((fis, k) => Array.from({ length: rowsN }, (_, li) => [fis, k, li])); // (column k, row li)
  const hits = []; // per panel, its hover readout: { x, y (its corner), at(x, y) }, x, y from the panel's centre (px, y up)
  cells.forEach(([fis, k, li]) => {
    const ox = k * P + P / 2;
    const oy = li * H + P / 2 - 6;
    const hit = at => hits.push({ x: k * P, y: li * H, at });
    const pupil = (x, y, sc) =>
      `pupil ${xyText(x / sc, y / sc, { u: { lat: opts.uLat }, R: a, px: 1 / sc })}`;
    const txt = (t, line, col = tok('--mute')) => {
      pctx.fillStyle = col;
      pctx.fillText(t, k * P + 4, li * H + P - 4 + 12 * line);
    };
    const fi = fis[0];
    const circle = (rad, sc, dash, at = [0, 0]) => {
      pctx.beginPath();
      pctx.setLineDash(dash);
      pctx.arc(ox + at[0] * sc, oy - at[1] * sc, rad * sc, 0, 7);
      pctx.stroke();
      pctx.setLineDash([]);
    };
    if (mode === 'fringe') {
      const fr = fringes(fi, back, j, sAt);
      if (!fr) return txt(`${fl(F[fi])}  no rays`, 0);
      const img = pctx.createImageData(fr.N, fr.N);
      fr.I.forEach((v, n) => {
        const g = v < 0 ? 0 : Math.round(30 + 215 * v);
        img.data.set(v === -1 ? [0, 0, 0, 0] : v === -2 ? [200, 200, 200, 90] : [g, g, g, 255], n * 4);
      });
      const side2 = P - 32;
      const off = document.createElement('canvas');
      off.width = off.height = fr.N;
      off.getContext('2d').putImageData(img, 0, 0);
      pctx.imageSmoothingEnabled = true;
      pctx.drawImage(off, ox - side2 / 2, oy - side2 / 2, side2, side2);
      hit((x, y) => Math.max(Math.abs(x), Math.abs(y)) <= side2 / 2 && pupil(x, y, side2 / 2 / a));
      if (fr.dense) {
        pctx.fillStyle = tok('--mute');
        pctx.textAlign = 'center';
        pctx.fillText('too many fringes', ox, oy - 6);
        pctx.fillText('to draw', ox, oy + 6);
        pctx.textAlign = 'left';
      }
      txt(`${fl(F[fi])}  PV ${waveText(fr.pv, sys.lambda, opts.uSurf)}`, 0);
      return txt(`RMS ${waveText(fr.rms, sys.lambda, opts.uSurf)}`, 1);
    }
    if (mode === 'wfe') {
      const l = wL ? LsV[li] : sys.lambda;
      const w = fi || l !== sys.lambda ? wfe(fi, l) : w0;
      const sc = (P / 2 - 16) / a;
      const head = wL ? `${fl(F[fi])}  ${Math.round(l * 1000)} nm` : fl(F[fi]);
      if (!w) return txt(`${head}  no rays`, 0);
      const m = Math.max(1e-3, ...w.opd.map(Math.abs));
      const cell = ((2 * a) / (sys.grid - 1)) * sc + 0.6;
      const mean = w.opd.reduce((s, v) => s + v, 0) / w.opd.length;
      w.pp.forEach((pp, n) => {
        pctx.fillStyle = heat(w.opd[n] / m);
        pctx.fillRect(ox + pp[0] * sc - cell / 2, oy - pp[1] * sc - cell / 2, cell, cell);
      });
      hit((x, y) => {
        // the pupil point, and the wavefront error of the sample drawn there
        if (Math.hypot(x, y) > 1.1 * a * sc) return;
        const n = w.pp.findIndex(
          pp => Math.max(Math.abs(pp[0] * sc - x), Math.abs(pp[1] * sc - y)) <= cell / 2,
        );
        return pupil(x, y, sc) + (n < 0 ? '' : `  W ${waveText(w.opd[n], l, opts.uSurf)}`);
      });
      const pv = `PV ${waveText(Math.max(...w.opd) - Math.min(...w.opd), l, opts.uSurf)}`;
      const rms = `RMS ${waveText(Math.sqrt(w.opd.reduce((s, v) => s + (v - mean) ** 2, 0) / w.opd.length), l, opts.uSurf)}`;
      if (!wL) return (txt(`${head}  ${pv}`, 0), txt(rms, 1));
      txt(head, 0, lamFc(l, fi));
      txt(pv, 1);
      return txt(rms, 2);
    }
    const ds = dsAt(fis);
    const all = ds.flatMap(d => d.st.map(q => q.xy));
    const spot = mode === 'spot';
    const apR = surf && !spot ? S[i].ap : 0;
    const c =
      (spot || !apR) && all.length
        ? Optics.spot(all)
        : { cx: (apR && S[i].apAt?.[0]) || 0, cy: (apR && S[i].apAt?.[1]) || 0, rms: 0 }; // centre: aperture, else beam
    // the Airy disk at each wavelength (of each configuration), 0.61 λ/NA, its NA from that wavelength's rays, on that
    // wavelength's own spot
    const airy = !(spot && sys.airy)
      ? []
      : (ov ? ds : LsV.map(l => ({ ...(ds.find(d => d.l === l) ?? ds[0]), l }))).flatMap(({ l, st, col }) => {
          const NA =
            st.length > 1 &&
            Optics.na(
              st.map(q => q.u),
              st[0].n,
            );
          const m = Optics.spot(st.map(q => q.xy));
          return NA ? [{ l, col, r: (0.61e-3 * l) / NA, at: [m.cx - c.cx, m.cy - c.cy] }] : [];
        });
    const A = Math.max(0, ...airy.map(z => z.r));
    const apX = (apR && S[i].apX) || 0; // (a rectangular aperture's half-width in x)
    const R = 1.1 * Math.max(A, apR, apX, ...all.map(p => Math.hypot(p[0] - c.cx, p[1] - c.cy))) || 1;
    const sc = (P / 2 - 16) / R;
    pctx.strokeStyle = tok('--line');
    pctx.lineWidth = 1;
    pctx.beginPath();
    pctx.moveTo(ox - P / 2 + 6, oy);
    pctx.lineTo(ox + P / 2 - 6, oy);
    pctx.moveTo(ox, oy - P / 2 + 8);
    pctx.lineTo(ox, oy + P / 2 - 8);
    pctx.stroke();
    if (apR) {
      pctx.strokeStyle = tok('--mute');
      if (apX) pctx.strokeRect(ox - apX * sc, oy - apR * sc, 2 * apX * sc, 2 * apR * sc);
      else circle(apR, sc, []);
    }
    airy.forEach(z => {
      pctx.strokeStyle = airy.length < 2 ? tok('--ink') : tint ? z.col : lamFc(z.l, fi);
      circle(z.r, sc, [3, 3], z.at);
    });
    ds.forEach(d => {
      pctx.fillStyle = d.col;
      d.st.forEach(({ xy: p }) =>
        pctx.fillRect(ox + (p[0] - c.cx) * sc - 1, oy - (p[1] - c.cy) * sc - 1, 2, 2),
      );
    });
    // a spot's size: its RMS radius, or (File ▸ Options) the FWHM of a round Gaussian spot with that RMS radius
    const U = { lat: opts.uLat, spot: opts.uSpot };
    const ps = spot ? plate(fi) : 0; // (mm per rad here: spot sizes as angles, if chosen)
    const xy = spot && opts.spotXY; // (sizes in x and y apart)
    let psX = xy && ps ? plate(fi, 0) : 0;
    const size = d => {
      if (!d.st.length) return 'no rays';
      const m = d.q ?? Optics.spot(d.st.map(q => q.xy));
      return xy ? spotSizeXY(m.rx, m.ry, sys.fwhm, U, [psX, ps]) : spotSize(m.rms, sys.fwhm, U, ps);
    };
    hit((x, y) =>
      spot
        ? xyText(x / sc, y / sc, {
            u: U,
            R: R / 1.1,
            px: 1 / sc,
            k: ps ? [(psX ||= plate(fi, 0)), ps] : [], // (from the spot's centre: angles through the plate scales, if chosen)
            d: 'Δ',
          })
        : xyText(c.cx + x / sc, c.cy + y / sc, { u: U, R: R / 1.1, px: 1 / sc }),
    );
    const what = `${sys.fwhm ? 'FWHM' : 'RMS'}${xy ? ' x×y' : list ? ' radius' : ''}`;
    if (list) {
      // this field's spot at each wavelength (of each configuration), in its colour
      txt(`${fLab(fis[0])}  ${what}`, 0);
      ds.forEach((d, n) => {
        pctx.fillStyle = d.col;
        pctx.fillText(
          `${tint ? cfgLetter(d.k) + ' ' : ''}${Math.round(d.l * 1000)} nm${xy ? ' ' : '  '}${size(d)}`,
          k * P + 4,
          P - 4 + 12 * (n + 1),
        );
      });
    } else if (xy) {
      txt(`${fLab(fis[0])}  ${what}`, 0);
      txt(size(ds[0]), 1);
    } else
      txt(spot ? `${fLab(fis[0])}  ${what} ${size(ds[0])}` : `half-width ${lenText(R / 1.1, opts.uLat)}`, 0);
    const ar = airy.map(z => z.r);
    const airyR =
      ar.length > 1
        ? `${spotSize(Math.min(...ar), false, U, ps).replace(/[^\d.]+$/, '')}–${spotSize(Math.max(...ar), false, U, ps)}` // (the range: one unit, to fit)
        : ar.length && spotSize(ar[0], false, U, ps);
    if (airyR)
      txt(`Airy${ar.length > 1 ? '' : ' r'} ${airyR}`, list ? ds.length + 1 : xy ? 2 : 1); // (a range: to fit)
    else if (surf && !spot && !apR && Math.hypot(c.cx, c.cy) > 1e-3 * a)
      txt(`off-centre ${lenText(c.cy, opts.uLat)}`, 1);
  });
  const blk = { cv: pc, w: P * nc, h: H * rowsN, hits, k: C?.active };
  if (sub) return blk;
  // WFE and fringes: a block per configuration shown, side by side (a wavelength's row runs across them), each headed by its
  // letter and name when there are several
  const bs =
    C && !ov
      ? shown.map(k => (k === C.active ? blk : { ...inCfg(k, () => renderPop(p, { t: cfgT(k), mode })), k }))
      : [blk];
  const top = bs.length > 1 ? 16 : 0;
  const gap = bs.length > 1 ? 8 : 0;
  const WS = bs.reduce((v, b) => v + b.w, 0) + gap * (bs.length - 1); // (the spots; the plot against wavelength beside them)
  const HS = top + Math.max(...bs.map(b => b.h));
  const lp =
    mode === 'spot' && on && !back
      ? spotLam(p, { surf, i, j, sAt, frame, C, shown, cfgT, LsU, vis, plateOf: plate })
      : null;
  const [PX, PW] = lp ? [WS + 12, 300] : [WS, 0]; // (its left edge and width)
  const W = PX + PW;
  const HT = Math.max(HS, lp ? 180 : 0);
  const g = p.c.getContext('2d');
  p.c.width = W * r;
  p.c.height = HT * r;
  p.c.style.width = W + 'px';
  p.c.style.height = HT + 'px';
  g.setTransform(r, 0, 0, r, 0, 0);
  g.clearRect(0, 0, W, HT);
  g.font = '10px ' + tok('--mono');
  const hitsAll = [];
  bs.reduce((x, b) => {
    if (top) {
      g.fillStyle = cfgHue(b.k);
      g.fillText(`${cfgLetter(b.k)} · ${C.list[b.k].name}`, x + 4, 11, b.w - 8);
    }
    if (b.w && b.h) g.drawImage(b.cv, x, top, b.w, b.h);
    hitsAll.push(...b.hits.map(h => ({ ...h, x: h.x + x, y: h.y + top })));
    return x + b.w + gap;
  }, 0);
  let lpAt = null;
  if (lp) {
    g.save();
    g.translate(PX, 0);
    lpAt = plotSpec(g, lp, PW - 8, HT); // (room for the last tick's label)
    g.restore();
  }
  plotHover(p.c, (x, y) => {
    if (x >= PX) return lpAt?.(x - PX, y);
    const h = hitsAll.find(h => x >= h.x && x < h.x + P && y >= h.y && y < h.y + P - 14);
    return h?.at(x - h.x - P / 2, h.y + P / 2 - 6 - y);
  });
  p.el.hidden = false;
  p.el.classList.toggle('pinned', on);
  place(p);
}

/** Spot size against wavelength (the Spot tab of a pinned popup, beside the spots): each field's spot traced at n
 *  wavelengths from lo to hi through the same optics (Optics.spotsVsLam; blank: the design's range, ±5% about a lone
 *  wavelength), measured (m) by its RMS (as the tab measures it: or the FWHM of a Gaussian with that RMS, File ▸ Options)
 *  or by its FWHM, from its own profile (with diffraction, optionally): its radius (a FWHM: the round spot's), its spread
 *  in x, in y, or both (y dashed), or along the dispersion (where the chief ray walks with wavelength, each its own: the
 *  line width a spectrograph's resolution is made of; the Resolving power extension takes the same). Fields as the field chips show them, and each configuration the configuration chips show, traced in its
 *  own rows and placed in the active one's frame (its surface, or the probe plane), in its hue when there are several.
 *  In the tab's units: lengths, or angles through the plate scale here (plateOf(fi, axis), mm per rad).
 *  Settings: p.sl ({ lo, hi, n, size, m, diff }; new popups take the last used). The pupil grid is coarsened so a plot traces
 *  ~30 000 rays at most, and each configuration's result is kept with its layout. After an edit the last plot stays up
 *  (marked as updating) and is traced again once edits pause (150 ms), so a drag isn't slowed by it. Returns the plot
 *  (plotSpec's). */
const SL_SIZES = ['radius', 'x', 'y', 'x & y', 'dispersion'];
const slCache = new WeakMap(); // a layout's surfaces → Map(what was asked → spots)
function spotLam(p, { surf, i, j, sAt, frame, C, shown, cfgT, LsU, vis, plateOf }) {
  const box = p.el.querySelector('.popL');
  let saved = {};
  try {
    saved = JSON.parse(pref('optic_spotlam') || '{}');
  } catch {}
  const st = (p.sl ??= { lo: '', hi: '', n: 21, size: 'radius', m: 'RMS', diff: true, ...saved });
  st.m ??= 'RMS'; // (settings saved before these were added)
  st.diff ??= true;
  if (box.dataset.k !== 'sl') {
    box.dataset.k = 'sl';
    box.innerHTML =
      `<label title="The shortest wavelength (µm); blank: the design's">λ from <input data-s="lo" inputmode="decimal" placeholder="auto"></label>` +
      `<label title="The longest wavelength (µm); blank: the design's">to <input data-s="hi" inputmode="decimal" placeholder="auto"> µm</label>` +
      `<label title="How many wavelengths, evenly spaced">samples <input data-s="n" inputmode="numeric"></label>` +
      `<label title="RMS: the spot's RMS (or the FWHM of a Gaussian with it, File ▸ Options). FWHM: the full width at half maximum of its own profile (the radius: the round spot's, the diameter of the area above half its peak)">by <select data-s="m"><option>RMS</option><option>FWHM</option></select></label>` +
      `<label title="Its radius, or its spread across x, y, or along the dispersion (the direction the image walks with wavelength)">size <select data-s="size">${SL_SIZES.map(o => `<option>${o}</option>`).join('')}</select></label>` +
      `<label class="slDiff" title="The FWHM with diffraction: each profile convolved with the diffraction-limited one for the beam's NA along it (as a Gaussian of 0.5008 λ/NA across a line, 0.5145 λ/NA for the round spot)"><input type="checkbox" data-s="diff"> diffraction</label>`;
    box.onchange = e => {
      const k = e.target.dataset.s;
      if (!k) return;
      const v = e.target.value.trim();
      if (k === 'diff') p.sl.diff = e.target.checked;
      else if (k === 'size' || k === 'm') p.sl[k] = v;
      else if (k === 'n') p.sl.n = Math.max(2, Math.min(201, Math.round(+v) || 21));
      else p.sl[k] = v && +v > 0 ? +v : '';
      pref('optic_spotlam', JSON.stringify(p.sl));
      p.slNow = true; // (a setting changed: traced at once)
      try {
        renderPop(p);
      } finally {
        p.slNow = false;
      }
    };
  }
  box.querySelectorAll('[data-s]').forEach(el => {
    if (el.type === 'checkbox') el.checked = !!st[el.dataset.s];
    else if (document.activeElement !== el) el.value = st[el.dataset.s];
  });
  const FW = st.m === 'FWHM';
  box.querySelector('.slDiff').hidden = !FW;
  // the wavelengths
  let [lo, hi] = [st.lo || Math.min(...LsU), st.hi || Math.max(...LsU)];
  if (!st.lo && !st.hi && hi - lo < 1e-9 * hi) [lo, hi] = [0.95 * lo, 1.05 * hi];
  if (hi < lo) [lo, hi] = [hi, lo];
  const n = st.n;
  const lams = Array.from({ length: n }, (_, k) => lo + ((hi - lo) * k) / (n - 1));
  // each configuration shown (or the active one alone): its fields (those shown) and their spots
  const ks = C ? shown : [null];
  const nF = ks.length * vis.length;
  const ng = Math.max(7, Math.min(sys.grid, Math.floor(Math.sqrt((30000 * 4) / Math.PI / (n * nF)))));
  const sOn = surf && S[i];
  const [pQ, pU] = frame.plane ?? [];
  // what to measure (Optics.spotsVsLam's options): the dispersion for its own direction; FWHMs from the profile
  const want = { x: ['x'], y: ['y'], 'x & y': ['x', 'y'], dispersion: ['e'] }[st.size] ?? ['r'];
  const opt = { disp: st.size === 'dispersion', ...(FW && { fwhm: want, diff: st.diff }) };
  // each ray's point (and its optical direction cosines there, for diffraction): on the surface, in its own x, y
  const nd = (q, d) => [d[0] * Math.abs(q.n), d[1] * Math.abs(q.n)];
  const run = (k, tg) => {
    const fis = vis.filter(fi => fi < sys.fields.length);
    const fields = fis.map(fi => sys.fields[fi]);
    const own = k === null || k === C.active;
    const at = surf
      ? r => {
          const h = r[tg.i + 1];
          const xy = own ? h?.loc : h && Optics.locOn(sOn, h.p);
          return xy ? [xy[0], xy[1], ...nd(h, Optics.toL(sOn, h.u))] : null;
        }
      : r => {
          if (!(r.length > tg.j + 1)) return null;
          const [q] = Optics.toPlane([r[tg.j]], pQ, pU);
          return [...q.xy, ...nd(q, Optics.acrossAxes(q.u, pU))];
        };
    const key = JSON.stringify([lams, fields, ng, surf ? tg.i : [tg.j, pQ, pU], own, sys.lambda, opt]);
    if (!slCache.has(S)) slCache.set(S, new Map());
    const memo = slCache.get(S);
    if (!memo.has(key)) {
      if (!trace) return null;
      if (memo.size > 20) memo.clear();
      memo.set(key, Optics.spotsVsLam(S, sys.rows, lams, fields, sys.rows[0].ap, ng, at, sys.lambda, opt));
    }
    return { k, fis, fields, spots: memo.get(key) };
  };
  const tk = JSON.stringify(p.tgt);
  if (p.slTk !== tk) [p.slTk, p.slLast] = [tk, null]; // (another place: nothing of the last one's to show)
  const trace = p.slNow || !p.slLast; // (traced now: asked to, or nothing to show meanwhile)
  const out = ks.map(k =>
    k === null || k === C.active ? run(k, surf ? { i } : { j, s: sAt }) : inCfg(k, () => run(k, cfgT(k))),
  );
  if (out.includes(null)) {
    clearTimeout(p.slT);
    p.slT = setTimeout(() => {
      p.slNow = true;
      try {
        if (p.tgt && !p.el.hidden) renderPop(p);
      } finally {
        p.slNow = false;
      }
    }, 150);
    return { ...p.slLast, notes: ['updating…'] };
  }
  // the sizes: the FWHMs measured; else as the tab gives them, RMS, or the FWHM of a Gaussian with that RMS
  const fw = !FW && sys.fwhm;
  const gR = fw ? 2 * Math.sqrt(Math.LN2) : 1;
  const gXY = fw ? 2 * Math.sqrt(2 * Math.LN2) : 1;
  const of = (w, rms, g) => m => (FW ? m.fw?.[w] : rms(m) == null ? null : g * rms(m));
  // (along the dispersion: its plate scale, x's or y's, whichever it runs nearer)
  const pe = Math.abs(out.flatMap(o => o.spots.flat()).find(m => m?.e)?.e[0] ?? 0) > Math.SQRT1_2 ? 0 : 1;
  const parts = // [axis named, size, dash, the plate scale's axis (0: x, 1: y; a radius takes y's, as the tab's)]
    st.size === 'x & y'
      ? [
          ['x', of('x', m => m.rx, gXY), null, 0],
          ['y', of('y', m => m.ry, gXY), [4, 3], 1],
        ]
      : st.size === 'x' || st.size === 'y'
        ? [[st.size, of(st.size, m => m[st.size === 'x' ? 'rx' : 'ry'], gXY), null, st.size === 'x' ? 0 : 1]]
        : st.size === 'dispersion'
          ? [['', of('e', m => m.re, gXY), null, pe]]
          : [['', of('r', m => m.rms, gR), null, 1]];
  const tint = ks.length > 1;
  const series = out.flatMap(({ k, fis, fields, spots }) =>
    fis.flatMap((fi, n) =>
      parts.map(([ax, v, dash, pa]) => ({
        x: lams,
        y: spots.map(row => (row[n] && v(row[n])) ?? null),
        ps: plateOf(fi, pa), // (mm per rad: as an angle, if chosen)
        color: tint ? cfgHue(k) : fc(fi),
        dash,
        label: `${tint ? cfgLetter(k) + ' ' : ''}${fl(fields[n])}${ax ? ' ' + ax : ''}`,
      })),
    ),
  );
  // in the tab's units (File ▸ Options ▸ Units): angles through each field's plate scale here, if chosen and there is one
  // (the active configuration's, as the tab's), else lengths
  const ang = ANG[opts.uSpot] && series.every(s => s.ps > 0) && opts.uSpot;
  const top = Math.max(0, ...series.flatMap(s => s.y.filter(Number.isFinite)));
  const [f, u] = ang
    ? [ANG[ang][0], { deg: '°', arcmin: 'arcmin', arcsec: 'arcsec', rad: 'rad' }[ang]]
    : ({ mm: [1, 'mm'], um: [1e3, 'µm'], m: [1e-3, 'm'] }[opts.uLat] ??
      (top < 0.1 ? [1e3, 'µm'] : [1, 'mm']));
  for (const s of series) {
    s.y = s.y.map(v => (Number.isFinite(v) ? (v * f) / (ang ? s.ps : 1) : null));
    delete s.ps;
  }
  // (short: the axis is ~20 characters high; the settings above it say the rest)
  const what = `${FW || fw ? 'FWHM' : 'RMS'}${st.size === 'radius' ? (FW || fw ? '' : ' radius') : st.size === 'dispersion' ? ', dispersion' : ' ' + st.size}`;
  const flat = st.size === 'dispersion' && out.some(o => o.spots.flat().some(m => m && !m.e));
  return (p.slLast = {
    series,
    xlabel: 'λ (µm)',
    ylabel: `${what} (${u})`,
    ylim: [0, null],
    vlines: LsU.filter(l => l >= lo && l <= hi).map(l => ({ x: l })), // (the design's wavelengths)
    notes: [
      ...(flat ? ['gaps: no dispersion here (the image doesn’t walk with wavelength)'] : []),
      ...(!flat && series.some(s => s.y.some(v => v === null))
        ? ['gaps: no rays get here at those wavelengths']
        : []),
    ],
  });
}

/** Run fn with configuration k traced in place of the active one: its rows and layout (layoutFor), and its own fields
 *  and wavelengths. */
function inCfg(k, fn) {
  const L = layoutFor(k, true);
  const keep = [sys.fields, sys.lambda, sys.lambdas];
  beamIn(L.rows[0]);
  try {
    return withLayout(L, fn);
  } finally {
    [sys.fields, sys.lambda] = keep;
    if (keep[2]) sys.lambdas = keep[2];
    else delete sys.lambdas;
  }
}

/** An interferogram (the Fringes tab) for field fi on a fine pupil grid (N × N): intensity ½(1 + cos 2πW/λ) per cell, −1
 *  where no ray. On the way out, W is the wavefront's departure from its best-fit sphere at segment j (as the WFE tab), so
 *  a perfect beam shows no fringes. On the way back of a double pass (back), W is how the returning light's path differs
 *  from what would send it straight back along the light going out at the same plane (the outgoing wavefront's own tilt
 *  and curvature, fitted there): at the pupil, where the light went out as a perfect wave, exactly what an interferometer
 *  sees, tilt and focus included, so a decentred or defocused caliball shows its fringes. */
const fringeCache = new Map();
function fringes(fi, back, j, sAt) {
  const N = 49;
  const key = `${JSON.stringify([sys.rows, sys.fields[fi], sys.lambda, sys.rows[0].ap])}|${back}|${j}|${back ? nf(sAt) : ''}`;
  if (fringeCache.has(key)) return fringeCache.get(key);
  if (fringeCache.size > 64) fringeCache.clear();
  const a = sys.rows[0].ap;
  const f = sys.fields[fi];
  const lam = sys.lambda * 1e-3;
  const cells = [];
  for (let iy = 0; iy < N; iy++)
    for (let ix = 0; ix < N; ix++) {
      const x = a * ((2 * ix) / (N - 1) - 1);
      const y = a * (1 - (2 * iy) / (N - 1));
      if (x * x + y * y <= a * a * (1 + 1e-9)) cells.push({ n: iy * N + ix, x, y });
    }
  let W = null; // per cell: path difference (mm)
  if (!back) {
    const rays = cells.map(c => [Optics.start(c.x, c.y, f, S.beam), ...Optics.trace(S, c.x, c.y, f)]);
    const ok = rays.map((r, n) => (r.length > j + 1 ? n : -1)).filter(n => n >= 0);
    const L = j ? S[j - 1].P : [0, 0, 0];
    const u = j ? S[j - 1].uOut : [0, 0, 1];
    const w = Optics.wavefrontAt(
      ok.map(n => rays[n][j]),
      L,
      u,
      Optics.dot(Optics.add(S[j].P, L, -1), u),
    );
    if (!w) return null;
    W = new Map(ok.map((n, k) => [n, w.opd[k]]));
  } else {
    const n = S.length;
    const jf = n - 1 - j; // the same stretch of beam on the way out
    const Q = atB(j, sAt);
    const u = AXB[j].u;
    const out = [];
    const ret = [];
    cells.forEach((c, k) => {
      const r = [Optics.start(c.x, c.y, f, S.beam), ...Optics.traceDP(S, c.x, c.y, f)];
      if (r.length > jf + 1) out.push(r[jf]); // (going out: at the start of that stretch)
      if (r.length > n + j + 1) ret.push([k, r[n + j]]); // (coming back: at the start of return segment j)
    });
    if (out.length < 5 || ret.length < 5) return null;
    const po = Optics.toPlane(out, Q, u);
    const c = Optics.lstsq(po.map(q => [[1, q.xy[0], q.xy[1], q.xy[0] ** 2 + q.xy[1] ** 2], q.L]));
    const pr = Optics.toPlane(
      ret.map(([, q]) => q),
      Q,
      u,
    );
    const D = pr.map(
      q => q.L + c[0] + c[1] * q.xy[0] + c[2] * q.xy[1] + c[3] * (q.xy[0] ** 2 + q.xy[1] ** 2),
    );
    const m = D.reduce((s, v) => s + v, 0) / D.length;
    W = new Map(ret.map(([k], i) => [k, D[i] - m]));
  }
  const I = new Float64Array(N * N).fill(-1);
  const vals = [...W.values()].map(v => v / lam);
  cells.forEach((c, k) => W.has(k) && (I[c.n] = 0.5 * (1 + Math.cos((2 * Math.PI * W.get(k)) / lam))));
  // more than about a fringe per two cells can't be drawn (it would alias into false fringes)
  const at = new Map(cells.map((c, k) => [c.n, k]));
  let dense = false;
  for (const [n, k] of at) {
    const r = at.get(n + 1);
    const d = at.get(n + N);
    if (
      W.has(k) &&
      ((r !== undefined && n % N < N - 1 && W.has(r) && Math.abs(W.get(r) - W.get(k)) > 0.45 * lam) ||
        (d !== undefined && W.has(d) && Math.abs(W.get(d) - W.get(k)) > 0.45 * lam))
    ) {
      dense = true;
      break;
    }
  }
  if (dense) I.fill(-2);
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  const res = {
    N,
    I,
    pv: Math.max(...vals) - Math.min(...vals),
    rms: Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length),
    ref: back ? 'vs the way out' : '',
    dense,
  };
  fringeCache.set(key, res);
  return res;
}

const markRow = () => {
  const h = new Set(pops().map(p => p.tgt?.i));
  [...($('tbl').tBodies[0]?.rows ?? [])].forEach((tr, k) => tr.classList.toggle('hot', h.has(k - 1)));
};

/** Half-width of the drawn beam (all fields) across the probe plane s along segment j. */
const probeHW = (j, s) =>
  Math.max(
    0,
    ...Optics.toPlane(
      T.flat()
        .filter(r => r.length > j + 1)
        .map(r => r[j]),
      at(j, s),
      AX[j].u,
    ).map(q => Math.abs(q.xy[1])),
  );

/** probeHW for the way back (return segment k). */
const probeHWB = (k, s) =>
  Math.max(
    0,
    ...Optics.toPlane(
      TB.flat()
        .filter(r => r.length > k)
        .map(r => r[k]),
      atB(k, s),
      AXB[k].u,
    ).map(q => Math.abs(q.xy[1])),
  );

/** What is under the cursor: an optic ({i}), else a probe plane on the beam ({j, s}), else null. Optics are preferred so
 *  they are easy to grab: one wins within GRAB px of its profile, anywhere inside its mirror blank, inside a lens body within
 *  2·GRAB px of a face (the nearer one), and at any point on the beam within 2·GRAB px of where the beam meets it. Farther
 *  along (a thick lens's middle included), the beam probes. */
const GRAB = 3;
function pick(mx, my) {
  const near = ([ax, ay], [bx, by]) => {
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((mx - ax) * dx + (my - ay) * dy) / (dx * dx + dy * dy || 1)));
    return [Math.hypot(mx - ax - t * dx, my - ay - t * dy), t];
  };
  const dist = P => P.reduce((m, p, j) => (j ? Math.min(m, near(P[j - 1], p)[0]) : m), Infinity);
  const inside = P =>
    P.reduce((c, [x, y], j) => {
      const [u, v] = P[(j || P.length) - 1];
      return y > my !== v > my && mx < ((u - x) * (my - y)) / (v - y) + x ? !c : c;
    }, false);
  const d3 = look3();
  const D = drawRange(viewSpan()); // (Show ▸ Surfaces: only what is drawn)
  const prof = S.map(s => (d3 ? (s.sl ?? slice3(s)) : s.prof).map(X));
  const ds = prof.map((P, i) => (D.inR(i) ? dist(P) : Infinity)); // (3D: the section drawn)
  let best = null;
  let bd = GRAB;
  ds.forEach((d, i) => {
    if (d < bd) {
      bd = d;
      best = { i };
    }
  });
  if (best) return best;
  for (const [i, s] of S.entries()) {
    // inside a mirror blank (3D: its rim) or a lens body
    if (!D.inR(i)) continue;
    if (
      s.mirror &&
      inside(d3 ? View3D.hull(rim3(s).map(X)) : Optics.blank(s, s.y0, s.y1, (s.y1 - s.y0) / 6).map(X))
    )
      return { i };
    if (
      !s.mirror &&
      s.nOut > 1 &&
      S[i + 1] &&
      Math.min(ds[i], ds[i + 1]) < 2 * GRAB &&
      inside([...prof[i], ...prof[i + 1].toReversed()])
    )
      return { i: ds[i] <= ds[i + 1] ? i : i + 1 };
  }
  bd = Infinity;
  S.forEach((_, j) => {
    if (!D.segIn(j)) return;
    const l = seg(j);
    const [d, t] = near(X(at(j, 0)), X(at(j, l)));
    if (d < bd) {
      bd = d;
      best = { j, s: t * l };
    }
  });
  if (AXB && D.all) {
    // a double pass: the way back, where it runs clear of the way out (where they overlap, the popup's ⇄ switches)
    let bb = null;
    let bdB = Infinity;
    AXB.forEach((_, k) => {
      const l = segB(k);
      const [d, t] = near(X(atB(k, 0)), X(atB(k, l)));
      if (d < bdB) [bdB, bb] = [d, { j: k, s: t * l, back: true }];
    });
    if (bb && bdB + 2 < bd && bdB <= probeHWB(bb.j, bb.s) * view.s + 6) return bb;
  }
  if (!best || bd > probeHW(best.j, best.s) * view.s + 6) return null; // within the beam's half-width (+6 px) of the axis
  const k = side ? view.s : Math.hypot(...X(at(best.j, 1)).map((v, n) => v - X(at(best.j, 0))[n])); // px per mm along the axis as drawn
  const px = best.s * k;
  const rest = (seg(best.j) - best.s) * k; // on the beam, close to the optic at either end: that optic
  if (rest < 2 * GRAB && rest <= px && D.inR(best.j)) return { i: best.j };
  if (best.j && px < 2 * GRAB && D.inR(best.j - 1)) return { i: best.j - 1 };
  return best;
}
