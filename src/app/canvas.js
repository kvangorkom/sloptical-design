// canvas.js — canvas interaction: drag pans, wheel zooms, hover shows the popup, click pins it
// Dragging an optic moves only that optic (Optics.moveOptic): its parent follows the pointer rigidly, so the distance in and the
// off-axis distance change (the beam lands elsewhere on the parent) and its own focus locks re-solve; nothing upstream
// changes. Shift, or a flat: along the incoming axis only. Alt/Option: tilt it in place about its pivot (Optics.tiltOptic),
// turning like a knob: the tilt follows the pointer's angle around the pivot. One drag = one undo step.
let drag = null;
/** Drag toast suffix: whether surface i's pinned foci are held, and by what. */
const held = i => {
  const L = sys.rows[i + 1].lock;
  return !(L?.f1 || L?.f2) ? '' : fails.has(i + 1 + 'lock') ? ' · foci not held' : '';
};
/** A lock point as stored: [y, z] in the y–z plane (as always), [x, y, z] off it; and back to a world point. */
/** In 3D (the design, or a point off the y–z plane) a lock also turns the optic out of plane: tiltY and clock vary too; a
 *  paraboloid facing a collimated beam (axis along it) only clocks, which turns its off-axis segment about the beam. */
const pose = (rows, w, facing) =>
  Optics.is3D(rows) || (w && pt2(w).length > 2) ? (facing ? ['clock'] : ['tiltY', 'clock']) : [];
const pt2 = w => (Math.abs(w[0]) > 1e-12 * (1 + Math.hypot(...w)) ? [...w] : [w[1], w[2]]);
const P3 = p => (p.length > 2 ? p : [0, ...p]);
/** A focus handle under screen point (mx, my): a focus pinned to a point (its square), or, with Stigmatic on or the optic
 *  selected, a curved mirror's free focus (dragging it pins it there). The most downstream one wins. Returns {ri, n, p} or null. */
function pickFocus(mx, my) {
  let best = null;
  let bd = 8;
  S.forEach((s, i) => {
    const ri = i + 1;
    const L = sys.rows[ri].lock;
    const F = s.mirror && s.c ? Optics.foci(s) : [];
    const selected = hov.pinned && hov.tgt?.i === i;
    [1, 2].forEach(n => {
      const tg = L?.[`f${n}`];
      const on = $('stig').checked || selected;
      const real = !tg && on && F[n - 1] ? Optics.realImage(S, i, F[n - 1]) : null; // a free focus: where its light really converges
      const at = pinAt(tg, ri);
      const p = at ? at.p : tg?.at === 'inf' && on ? (F[n - 1] ?? infHandle(i)) : (real?.p ?? null);
      const space = at ? at.space : real?.space;
      if (!p || (n === 2 && s.k === 0 && tg?.at !== 'pt')) return;
      const [x, y] = X(p);
      const d = Math.hypot(x - mx, y - my);
      if (d <= bd) {
        bd = d;
        best = { ri, n, p, ...(space > i && { space }) };
      }
    });
  });
  return best;
}
/** With Stigmatic on, the vertex (its V diamond) of a selected curved mirror imaging perfectly, under screen point (mx, my):
 *  dragging it reshapes the mirror (Optics.vertexTo; see vertexDrag). Returns the surface index or null. */
function pickVertex(mx, my) {
  if (!$('stig').checked) return null;
  let best = null;
  let bd = 8;
  for (const i of selected()) {
    const s = S[i];
    if (!s?.mirror || !s.c || s.k > 0 || !(stigLocked(i + 1) || Optics.stigmatic(S, i))) continue;
    const [x, y] = X(s.V);
    const d = Math.hypot(x - mx, y - my);
    if (d <= bd) [bd, best] = [d, i];
  }
  return best;
}
/** The vertex of Stigmatic mirror i dragged to world point W, from the rows the drag started with: holding foci, moved
 *  along its incoming beam onto the confocal conic with that vertex (its lock reshapes it, everything after stays);
 *  following, reshaped where it is, its image (or, collimating, its beam out) moved, and everything after carried with
 *  it (stigCarry, from the shape it now has). Returns false where no conic does. */
function vertexDrag(i, W) {
  const R0 = drag.rows0;
  const S0 = drag.S0;
  const res = Optics.vertexTo(S0, i, W, stigMode());
  if (!res) return false;
  if (res.hit) {
    sys.rows = Optics.moveOptic(R0, i, res.hit, { along: true });
    return true;
  }
  const R = structuredClone(R0);
  const L = R[i + 1].lock;
  const n = L.f1?.at === 'in' ? 'f2' : 'f1'; // the image's pin (the lock swaps them for a hyperboloid's far branch)
  const P = S0[i].P;
  if (res.out) {
    const was = L[n].ride ? Optics.fromRide(S0, i, L[n].ride) : Optics.add(P, L[n].u ?? S0[i].uOut);
    const sg = Optics.dot(Optics.add(was, P, -1), S0[i].uOut) < 0 ? -1 : 1; // (its direction, either way along the beam)
    L[n] = { at: 'inf', ride: Optics.toRide(S0, i, Optics.add(P, res.out.map(v => sg * v))) };
  } else L[n] = { at: 'pt', ride: Optics.toRide(S0, i, res.image) };
  Optics.applySolves(R); // (its new shape: what tells stigCarry it was edited)
  sys.rows = R;
  return true;
}
/** A plain plane right after row ri sitting on point F (within tol mm) is that conic's focal plane: its distance out gets a
 *  focus solve, so the plane follows the image wherever it is dragged. */
function stickPlane(ri, F, tol, rows = sys.rows, St = S) {
  const r = rows[ri];
  const nx = rows[ri + 1];
  const q = St[ri];
  if (
    !nx ||
    !q ||
    nx.type === 'mirror' ||
    nx.R ||
    q.nOut !== q.nIn ||
    r.solve?.t ||
    Optics.varies(rows, ri, 't')
  )
    return false;
  if (Math.hypot(...q.P.map((v, k) => v - F[k])) > tol) return false;
  (r.solve ??= {}).t = { type: 'focus' };
  return true;
}
/** The pinned image point a drag on surface i moves instead of the surface: a focal plane (a plain plane whose distance in is
 *  a focus solve) after a conic whose image is pinned to a point. Returns a pickFocus-style handle or null. */
function planeFocus(i) {
  const q = S[i];
  if (!q || !i || q.c || q.mirror || sys.rows[i].solve?.t?.type !== 'focus') return null;
  for (let ri = i; ri >= 1; ri--) {
    const L = sys.rows[ri].lock;
    for (const n of [2, 1]) {
      const at = pinAt(L?.[`f${n}`], ri);
      if (at && (Number.isInteger(at.space) ? at.space : ri - 1) + 1 === i)
        return { ri, n, p: at.p, ...(at.space > ri - 1 && { space: at.space }) };
    } // the image (held, or riding) this plane focuses on (after flats too)
    if (S[ri - 1].c || !S[ri - 1].mirror) break; // (only flats between)
  }
  return null;
}
/** With Stigmatic on, a mirror whose two foci are both pinned to points (not infinity) varies R, k, off-axis and tilt: the
 *  stigmatic pair, solved outright (Optics.conjugateMirror); the off-axis becomes a normal angle. Returns whether it applies. */
function stigPair(ri) {
  const r = sys.rows[ri];
  const L = r.lock;
  if (!$('stig').checked || r.type !== 'mirror' || !L?.f1 || !L?.f2 || L.f1.at === 'inf' || L.f2.at === 'inf')
    return false;
  const add = ['R', 'k', 'd', 'tilt', ...pose(sys.rows)].filter(k => !L.vary?.includes(k));
  if (add.length) {
    L.vary = [...(L.vary ?? []), ...add];
    add.forEach(k => delete r.solve?.[k]);
    Optics.offAxisAs(sys.rows, ri, 'angle');
  }
  return true;
}
/** Where a focus pinned at infinity (a paraboloid's F2) gets its handle: out along the output beam, partway to the next surface. */
function infHandle(i) {
  const s = S[i];
  const t = sys.rows[i + 1].t;
  const d = t > 0 ? 0.6 * t : Math.abs(1 / (s.c || 1e-3));
  return s.P.map((v, k) => v + d * s.uOut[k]);
}
/** Put row ri's focus n on world point w (a point target), starting the lock's stigmatic defaults when nothing varies yet. */
function setFocus(h, w) {
  const { ri } = h;
  const r = sys.rows[ri];
  const L = (r.lock ??= { vary: [] });
  if (L[`f${h.n}`] && L[`f${h.n}`].at !== 'pt' && L[`f${3 - h.n}`]?.at === 'pt') h.n = 3 - h.n; // the pins swapped (a hyperboloid's far branch): follow the point
  let n = h.n;
  const fresh = !L[`f${n}`] || L[`f${n}`].at === 'inf';
  if (fresh && $('stig').checked && r.type === 'mirror' && !L[`f${3 - n}`]) {
    // Stigmatic: the other focus goes on the incoming focus, or,
    if (Optics.inFocus(S, ri - 1))
      L[`f${3 - n}`] = { at: 'in' }; // in a collimated beam, the mirror becomes a paraboloid facing it
    else {
      h.n = n = 1;
      Object.assign(r, { k: -1, tilt: 0 });
      delete r.tiltY;
      delete r.pivot;
      L.f2 = { at: 'inf' };
      L.vary = ['R', 'd', ...pose(sys.rows, w, true)];
      L.vary.forEach(k => delete r.solve?.[k]);
    }
  }
  // a riding image is held while its square is dragged (flats on the way too), so it stays under the pointer; it rides
  // again from where it is dropped (settleRide)
  const rides =
    !!L[`f${n}`]?.ride || L[`f${n}`]?.rideAfter || (fresh && $('stig').checked && stigMode() === 'follow');
  L[`f${n}`] = {
    at: 'pt',
    p: pt2(w),
    ...(h.space > ri - 1 && { space: h.space }),
    ...(rides && { rideAfter: true }),
  };
  if ($('stig').checked && stigLocked(ri)) {
    if (L.f1?.at !== 'inf' && L.f2?.at !== 'inf') Optics.offAxisAs(sys.rows, ri, 'angle');
    L.vary = Optics.stigVary(sys.rows, ri); // the image held: all its shape varies
    L.vary.forEach(k => delete r.solve?.[k]);
    return;
  }
  if (stigPair(ri)) return;
  if (fresh && !L.vary?.length) {
    const other = L[`f${3 - n}`];
    const keys =
      other?.at === 'inf' && !Optics.inFocus(S, ri - 1)
        ? ['R', 'd', ...pose(sys.rows, null, true)]
        : [...(other?.at === 'inf' ? ['R', 'd', 'tilt'] : ['R', 'k', 'd', 'tilt']), ...pose(sys.rows)];
    if (keys.includes('k')) Optics.offAxisAs(sys.rows, ri, 'angle');
    const keep = Optics.varyPick(sys.rows, ri, keys).keep;
    L.vary = keys.filter(k => keep.includes(k));
    L.vary.forEach(k => delete r.solve?.[k]);
  }
}
let space = false; // Space held: a left-drag orbits
onDoc('keydown', e => {
  if (e.code === 'Space' && !e.target.closest?.('input, textarea, select, button, dialog')) {
    space = true;
    if (ptr) e.preventDefault();
  }
});
onDoc('keyup', e => {
  if (e.code === 'Space') space = false;
});
cv.oncontextmenu = e => e.preventDefault(); // (the right button orbits)
cv.onpointerdown = e => {
  if (e.button === 1 || e.button === 2 || (space && e.button === 0)) {
    // orbit the view about what is in the middle of it
    e.preventDefault();
    cancelAnimationFrame(camAnim);
    centrePivot();
    drag = { x: e.offsetX, y: e.offsetY, moved: false, orbit: true };
    return cv.setPointerCapture(e.pointerId);
  }
  if (VIEWER) {
    drag = { x: e.offsetX, y: e.offsetY, moved: false }; // a read-only page: pan, or click to pin a popup; nothing moves
    return cv.setPointerCapture(e.pointerId);
  }
  const fh = !tool && pickFocus(e.offsetX, e.offsetY);
  const pf =
    !fh &&
    !e.altKey &&
    !e.shiftKey &&
    (() => {
      const t = pick(e.offsetX, e.offsetY);
      return t?.i !== undefined && planeFocus(t.i);
    })(); // a focal plane: moves its image
  const h = fh || pf;
  const w = world(e, h?.p);
  const [, wy, wz] = w; // (3D views: a focus moves in the plane through it facing the viewer)
  if (h) {
    commit();
    drag = {
      x: e.offsetX,
      y: e.offsetY,
      moved: false,
      focus: h,
      plane: !fh,
      grab: w.map((v, k) => v - h.p[k]),
    };
    return cv.setPointerCapture(e.pointerId);
  }
  const vi = !h && !tool ? pickVertex(e.offsetX, e.offsetY) : null;
  if (vi !== null) {
    commit();
    if (!stigLocked(vi + 1)) stigTake(vi + 1, S); // (imaging perfectly but not locked: as a drag of it takes the lock)
    const V = S[vi].V;
    drag = {
      x: e.offsetX,
      y: e.offsetY,
      moved: false,
      vertex: vi,
      rows0: structuredClone(sys.rows),
      S0: Optics.build(sys.rows),
      grab: world(e, V).map((v, k) => v - V[k]),
    };
    return cv.setPointerCapture(e.pointerId);
  }
  if (tool && !side) return toast('Shapes are drawn in the x view (press 1)');
  if (tool) {
    commit(); // start a new shape at the pointer
    sys.shapes.push(
      tool === 'rect'
        ? { type: 'rect', z: wz, y: wy, w: 0, h: 0 }
        : tool === 'circle'
          ? { type: 'circle', z: wz, y: wy, d: 0 }
          : { type: 'line', z: wz, y: wy, z2: wz, y2: wy },
    );
    selectShape(sys.shapes.length - 1);
    drag = { x: e.offsetX, y: e.offsetY, moved: false, shape: shSel, part: 'new', o: [wz, wy] };
    return cv.setPointerCapture(e.pointerId);
  }
  const t = pick(e.offsetX, e.offsetY);
  const sp = t?.i === undefined && pickShape(e.offsetX, e.offsetY); // (any view: see SH.facing)
  if (sp) {
    commit();
    selectShape(sp.k);
    draw(); // select, move or resize a shape
    drag = {
      x: e.offsetX,
      y: e.offsetY,
      moved: false,
      shape: sp.k,
      part: sp.part,
      sh0: structuredClone(sys.shapes[sp.k]),
      w0: world(e, SH.centre(sys.shapes[sp.k])), // (3D views: moved in the plane through it facing the viewer)
    };
    return cv.setPointerCapture(e.pointerId);
  }
  if (t?.i !== undefined) commit(); // a pending edit stays its own undo step
  drag = {
    x: e.offsetX,
    y: e.offsetY,
    moved: false,
    ...(t?.i !== undefined && {
      i: t.i,
      rows0: structuredClone(sys.rows),
      ref: S[t.i].P,
      grab: world(e, S[t.i].P).map((v, k) => v - S[t.i].P[k]),
    }),
  }; // (3D views: it moves in the plane facing the viewer)
  cv.setPointerCapture(e.pointerId);
};
cv.onpointermove = e => {
  ptr = [e.offsetX, e.offsetY];
  if (drag) {
    const dx = e.offsetX - drag.x;
    const dy = e.offsetY - drag.y;
    if (!(drag.moved ||= Math.hypot(dx, dy) > 3)) return;
    if (drag.rows0 && !drag.took && (drag.took = true) && stigTake(drag.i + 1, S))
      drag.rows0 = structuredClone(sys.rows); // (moving now: see stigTake)
    if (drag.orbit) {
      drag.x = e.offsetX;
      drag.y = e.offsetY;
      cv.style.cursor = 'grabbing';
      return orbitBy(-dx * 0.4, dy * 0.4);
    }
    if (drag.shape !== undefined) {
      const p = drag.part === 'body' ? world(e, drag.w0) : SH.onPlane(drag.sh0, e);
      reshape(sys.shapes[drag.shape], drag, p, e.shiftKey);
      setHov(null);
      return update();
    }
    if (drag.vertex !== undefined) {
      const i = drag.vertex;
      const V = drag.S0[i].V;
      const ok = vertexDrag(
        i,
        world(e, V).map((v, k) => v - drag.grab[k]),
      );
      setHov(null);
      cv.style.cursor = 'grabbing';
      if (!ok) return toast(`${label(i)}: no conic images perfectly with its vertex there`);
      update();
      const r = sys.rows[i + 1];
      const bad = fails.has(i + 1 + 'lock');
      return toast(
        `${label(i)}: R ${nf(r.R)}, k ${nf(r.k)} (${stigMode() === 'follow' ? 'its image moved' : 'foci held'})${bad ? ' · can’t hold it there' : ''}`,
      );
    }
    if (drag.focus) {
      const { ri, n } = drag.focus;
      drag.stuck ||= (stickPlane((drag.focus.space ?? ri - 1) + 1, drag.focus.p, 12 / view.s), true); // a plane dropped on the image follows it
      setFocus(
        drag.focus,
        world(e, drag.focus.p).map((v, k) => v - drag.grab[k]),
      );
      setHov(null);
      cv.style.cursor = 'grabbing';
      update();
      const r = sys.rows[ri];
      const bad = fails.has(ri + 'lock');
      return toast(`${label(ri - 1)}: F${n} moved${bad ? ' · can’t hold it there' : ''}`);
    }
    if (drag.i === undefined) {
      view.ox += dx;
      view.oy += dy;
      drag.x = e.offsetX;
      drag.y = e.offsetY;
      return viewMoved();
    }
    const i = drag.i;
    const along = e.shiftKey || !S[i].c || Optics.heldD(sys.rows, i + 1);
    const me = () => sys.rows[i + 1];
    const mode = e.altKey ? 'tilt' : 'move'; // (off-axis held by a lock: along)
    if (drag.mode && drag.mode !== mode)
      Object.assign(drag, {
        rows0: structuredClone(sys.rows),
        grab: world(e, S[i].P).map((v, k) => v - S[i].P[k]),
        ref: S[i].P,
        turn: undefined,
        pivot: undefined,
        switched: true,
      });
    drag.mode = mode; // switching mid-drag carries on from where the optic is
    if (mode === 'tilt') {
      // tilt about the pivot by the pointer's turn around it
      const O = (drag.pivot ??= side ? S[i].pivotAt : S[i].P);
      const [ox, oy] = X(O);
      const ang = (x, y) => (Math.atan2(oy - y, x - ox) * 180) / Math.PI;
      const far = (x, y) => Math.hypot(x - ox, oy - y) >= 12;
      if (!far(e.offsetX, e.offsetY)) return; // too close to the pivot to read an angle
      drag.turn ??= !drag.switched && far(drag.x, drag.y) ? ang(drag.x, drag.y) : ang(e.offsetX, e.offsetY); // from where it was grabbed
      const by = fz * fy * (((ang(e.offsetX, e.offsetY) - drag.turn + 540) % 360) - 180); // a mirrored view turns the other way
      sys.rows = side ? Optics.tiltOptic(drag.rows0, i, by) : Optics.turnOptic(drag.rows0, i, viewDir(), by);
      setHov(null);
      cv.style.cursor = 'grabbing';
      update(); // 3D: about the line of sight
      const pv = me().pivot?.at;
      const about =
        pv === undefined
          ? 'its hit point'
          : pv === 'coc'
            ? 'its centre of curvature'
            : pv
              ? label(pv - 1)
              : 'the pupil centre';
      if (!side) return toast(`${label(i)}: turned ${by >= 0 ? '+' : ''}${nf(by)}°${held(i)}`);
      return toast(
        `${label(i)}: tilt ${nf(me().tilt)}° (${by >= 0 ? '+' : ''}${nf(by)}°) about ${about}${held(i)}`,
      );
    }
    sys.rows = Optics.moveOptic(
      drag.rows0,
      i,
      world(e, drag.ref).map((v, k) => v - drag.grab[k]),
      { along },
    );
    setHov(null);
    cv.style.cursor = 'grabbing';
    update();
    return toast(`${label(i)}: ${nf(sys.rows[i].t)} mm from ${i ? label(i - 1) : 'the pupil'}` + held(i));
  }
  const t = pick(e.offsetX, e.offsetY);
  cv.style.cursor = tool
    ? 'crosshair'
    : pickFocus(e.offsetX, e.offsetY) || pickVertex(e.offsetX, e.offsetY) !== null
      ? 'move'
      : t?.i !== undefined
        ? 'grab'
        : pickShape(e.offsetX, e.offsetY)
          ? 'move'
          : '';
  if (!hov.pinned) {
    hov.at = [e.offsetX, e.offsetY];
    setHov(t);
  }
};
cv.onpointerup = e => {
  if (drag?.orbit) {
    drag = null;
    cv.style.cursor = '';
    return;
  }
  if (drag?.vertex !== undefined && drag.moved) {
    commit();
    drag = null;
    cv.style.cursor = 'move';
    return;
  }
  if (drag?.focus && drag.moved) {
    settleRide(drag.focus.ri);
    commit();
    drag = null;
    cv.style.cursor = 'move';
    return;
  } // (a click on a focus or a focal plane, without a drag, pins its popup like any click)
  if (drag?.shape !== undefined) {
    // finish a shape: one undo step; a click without a drag draws nothing
    const sh = sys.shapes[drag.shape];
    const empty = drag.part === 'new' && !((sh.w && sh.h) || sh.d || (sh.type === 'line' && shGet(sh, 'L')));
    if (empty) {
      sys.shapes.splice(drag.shape, 1);
      selectShape(null);
    } else {
      if (drag.part === 'new') setTool(null);
      update();
      commit();
    }
    drag = null;
    return update();
  }
  if (drag && !drag.moved && shSel !== null) selectShape(null);
  if (drag && !drag.moved) {
    const t = pick(e.offsetX, e.offsetY);
    hov.pinned = !!t && !(hov.pinned && t.i !== undefined && t.i === hov.tgt?.i);
    hov.at = [e.offsetX, e.offsetY];
    setHov(t);
  }
  if (drag?.i !== undefined && drag.moved) {
    commit();
    cv.style.cursor = 'grab';
  }
  drag = null;
};
cv.onpointerleave = () => {
  ptr = null;
  if (!hov.pinned && !drag) setHov(null);
};
cv.onwheel = e => {
  e.preventDefault();
  zoomAt([e.offsetX, e.offsetY], Math.exp(-e.deltaY * 0.0015));
};
cv.ondblclick = () => {
  view = null;
  draw();
};

// ── Quick insert: A adds a plane, M a mirror, where the cursor is on the optical axis (or past the last surface, along
// its output). The gap there is split, so everything downstream stays put along the axis, and the new row's R cell takes
// the focus, ready to type and Tab through. With Stigmatic on, a new mirror is a flat; give it an R and Stigmatic locks it
// to image perfectly (the incoming focus onto its image then, held or riding as Stigmatic's mode says), the ellipsoid,
// hyperboloid or paraboloid that does so (Optics.conjugateMirror); dragging its square then places the image.
let ptr = null; // last pointer position over the view
/** The axis segment under screen point (mx, my): {j, s} = s along segment j (j = S.length: past the last surface), or null. */
function axisAt(mx, my) {
  let best = null;
  let bd = Infinity;
  for (let j = 0; j <= S.length; j++) {
    const A = AX[j];
    const L = j < S.length ? seg(j) : Infinity;
    const [ax, ay] = X(A.p);
    const q = side ? null : X(A.p.map((v, k) => v + A.u[k]));
    const sc = side ? view.s : Math.hypot(q[0] - ax, q[1] - ay) || 1e-9; // px per mm along it as drawn
    const dx = side ? A.u[2] : (q[0] - ax) / sc;
    const dy = side ? -A.u[1] : (q[1] - ay) / sc; // the axis on screen, unit direction
    const t = Math.max(0, Math.min(L * sc, (mx - ax) * dx + (my - ay) * dy));
    const d = Math.hypot(mx - ax - t * dx, my - ay - t * dy);
    if (d < bd) {
      bd = d;
      best = { j, s: t / sc };
    }
  }
  const hw = best && best.j < S.length ? probeHW(best.j, best.s) * view.s : 0;
  return best && bd <= Math.max(10, hw + 6) ? best : null;
}
/** A new mirror's radius and conic for segment j at s: see the section note. With Stigmatic on it starts flat (a fold),
 *  and imaging perfectly is taken up once it has a radius (guard: Stigmatic locks it then); otherwise a mirror focusing
 *  the beam a little way on. */
function newMirror(j, s) {
  const a = sys.rows[0].ap;
  const c = j ? Optics.curv(S, j - 1, a * 1e-4) : S.beam ? 1 / S.beam : 0;
  const far = !(Math.abs(1 / c) < 1e6 * a);
  const f = far ? Math.max(Math.abs(s), 10 * a) : s - 1 / c; // distance back to the focus
  if ($('stig').checked)
    return { R: 0, k: 0, why: 'a flat: give it an R to curve it (it then images perfectly)' };
  return { R: -2 * f, k: 0, why: '' };
}
/** Stigmatic on: every curved mirror without focus locks gets them, keeping its image where it is now and making it perfect.
 *  F1 goes on the incoming focus and F2 on a point at the current image (or at infinity when the output is collimated),
 *  varying R, k, off-axis (as a normal angle) and tilt; in a collimated beam it becomes a paraboloid facing the beam, its
 *  focus on a point at the current image, varying R and off-axis. Returns how many it locked. */
function stigmatize() {
  let n = 0;
  S.forEach((_, i) => {
    if (stigLock(i + 1, S)) n++;
  });
  return n;
}
/** Stigmatic's mode: 'hold' (images stay where they are in the room; mirrors reshape) or 'follow' (mirrors keep their
 *  shape and re-aim; images move with them). */
const stigMode = () => $('stigMode').value;
/** Whether row ri's lock is Stigmatic's own: a focus on the beam arriving (its focus, the source for the first optic, or,
 *  collimated, the beam itself). */
function stigLocked(ri, St = S) {
  const L = sys.rows[ri]?.lock;
  return (
    !!L &&
    [L.f1, L.f2].some(
      t =>
        t?.at === 'in' || (t?.at === 'src' && ri === 1) || (t?.at === 'inf' && !Optics.inFocus(St, ri - 1)),
    )
  );
}
/** Where pin tg of row ri's lock is in the room, with the space it is in, for its handle: a held point as it is, a riding
 *  image where its light really converges (seen through flats on the way). Null for a pin that isn't a point. */
function pinAt(tg, ri, St = S) {
  if (tg?.at !== 'pt') return null;
  if (!tg.ride) return { p: P3(tg.p), space: tg.space };
  const Q = Optics.lockPoint(St, tg, ri - 1);
  return Q && Optics.realImage(St, ri - 1, Q);
}
/** Lock row ri (a curved mirror without locks) to image perfectly, from the built system St: one focus on the incoming
 *  focus (in a collimated beam, a paraboloid facing it), the other on its image (for a collimated output, its direction),
 *  and its shape (R, k, off-axis, tilt) solved from those. Holding foci, the image is held in the room, where the light
 *  really converges (seen through flats on the way, which are then held in the room too). Following, the image rides with
 *  the mirror: it keeps its place relative to where the beam hits it, so moving or turning the mirror carries it along. A
 *  plain plane at the image becomes its focal plane (a focus solve on its distance in). Both foci are the beam's in the
 *  mirror's own fold plane (Optics.inFocus), so with an astigmatic beam in, its image is where that line focus goes. What
 *  cleared terms left on it is dropped (Optics.bare): its R may then vary without an Rx left behind making it a toroid.
 *  Returns whether it was locked. */
function stigLock(ri, St, rows = sys.rows, mode = stigMode()) {
  const i = ri - 1;
  const r = rows[ri];
  if (r.type !== 'mirror' || !r.R || r.ball || r.lock?.f1 || r.lock?.f2 || !St[i]) return false; // (a caliball stays a sphere)
  const fin = Optics.inFocus(St, i, i);
  const img = Optics.inFocus(St, i + 1, i);
  if (!fin && !img) return false; // collimated in and out: nothing to image
  Optics.bare(r, true);
  const hold = mode !== 'follow';
  const real = img && Optics.realImage(St, i, img);
  const image = () =>
    hold
      ? { at: 'pt', p: pt2(real.p), ...(real.space > i && { space: real.space }) }
      : { at: 'pt', ride: Optics.toRide(St, i, img) };
  if (fin && img) Optics.offAxisAs(rows, ri, 'angle'); // (a paraboloid keeps its off-axis distance)
  if (!fin) {
    Object.assign(r, { k: -1, tilt: 0 });
    delete r.tiltY;
    delete r.pivot;
    r.lock = { f1: image(), f2: { at: 'inf' } };
  } else {
    if (!img) r.k = -1;
    const out = hold
      ? { u: [...St[i].uOut] }
      : {
          ride: Optics.toRide(
            St,
            i,
            St[i].P.map((v, k) => v + St[i].uOut[k]),
          ),
        };
    r.lock = { f1: { at: 'in' }, f2: img ? image() : { at: 'inf', ...out } };
  }
  r.lock.vary = Optics.stigVary(rows, ri);
  r.lock.vary.forEach(k => delete r.solve?.[k]); // one owner per value
  if (img) stickPlane(real.space + 1, real.p, 1e-6 * Math.max(1, Math.hypot(...real.p)), rows, St); // a plane already at the image is its focal plane
  return true;
}
/** A riding image whose square was dragged (held meanwhile) rides again, from where it was dropped. */
function settleRide(ri) {
  const L = sys.rows[ri]?.lock;
  let n = 0;
  for (const k of ['f1', 'f2'])
    if (L?.[k]?.rideAfter) {
      const Q = Optics.lockPoint(S, L[k], ri - 1); // (in the mirror's own space, seen through the held flats)
      if (Q) L[k] = { at: 'pt', ride: Optics.toRide(S, ri - 1, Q) };
      n++;
    }
  if (n) update();
}
/** Stigmatic's mode changed: its locks are made again in the new mode, each mirror keeping the image it has now. Mirrors
 *  it hadn't locked (the TMA's, say, whose aberrations cancel between them rather than each imaging perfectly) are left be. */
function restigmatize(only = () => true) {
  const own = sys.rows.flatMap((r, ri) => (ri && stigLocked(ri) && only(ri) ? [ri] : []));
  own.forEach(ri => delete sys.rows[ri].lock);
  return own.filter(ri => stigLock(ri, S)).length;
}
/** Once a design goes 3D (an edit turns or moves something out of the y–z plane), Stigmatic's locks vary the 3D pose too
 *  (tilt y, clock), as they would have if made in 3D, so their mirrors can keep imaging perfectly out of the plane. Not a
 *  lock whose values were chosen by hand (lock.picked). Returns whether any changed. */
function stig3D(rows = sys.rows) {
  if (!$('stig').checked || !Optics.is3D(rows)) return false;
  let n = 0;
  let St = null; // (these rows' own surfaces: the drawn layout's can be another design's, just loaded, with fewer)
  rows.forEach((r, ri) => {
    const L = r.lock;
    if (!ri || !L || L.picked || !stigLocked(ri, (St ??= Optics.build(rows)))) return;
    const add = Optics.stigVary(rows, ri).filter(
      k => (k === 'tiltY' || k === 'clock') && !L.vary?.includes(k),
    );
    if (!add.length) return;
    L.vary = [...(L.vary ?? []), ...add];
    add.forEach(k => delete r.solve?.[k]); // one owner per value
    n++;
  });
  return n > 0;
}
/** Which mode Stigmatic's lock on row ri was made in: 'follow' (its image rides), 'hold' (held), or null (no image pinned). */
function lockMode(ri) {
  const pins = [sys.rows[ri]?.lock?.f1, sys.rows[ri]?.lock?.f2];
  if (pins.some(t => t?.ride || t?.rideAfter)) return 'follow';
  if (pins.some(t => (t?.at === 'pt' && t.p) || (t?.at === 'inf' && t.u))) return 'hold';
  return null;
}
/** A design just opened keeps the locks it was saved with; with Stigmatic on, those made in the other mode are made again in
 *  this one (each mirror keeping the image it has), so what moving an optic does matches the mode shown. Returns how many. */
function matchStigMode() {
  if (!$('stig').checked) return 0;
  const m = stigMode();
  return restigmatize(ri => (lockMode(ri) ?? m) !== m);
}
/** With Stigmatic on, the row an edit changed (its own values, or the distance in that places it), against the state it
 *  started from: the drag's start, or the last accepted state. Null when there is none, or optics were added or removed. */
function edited() {
  if (!$('stig').checked) return null;
  const R = sys.rows;
  const ref = drag?.rows0 ?? (good && JSON.parse(good.json).rows);
  if (!ref || ref.length !== R.length) return null;
  const own = r => JSON.stringify({ ...r, t: 0, name: 0, lock: 0, solve: 0, room: 0 });
  for (let ri = 1; ri < R.length; ri++)
    if (R[ri - 1].t !== ref[ri - 1].t || own(R[ri]) !== own(ref[ri])) return { e: ri, ref };
  return null;
}
/** With Stigmatic on, a curved mirror imaging perfectly but not locked (a design opened as it was saved), as an edit
 *  moves or turns it, first takes Stigmatic's lock, made where it is in St (rows: where it goes): so it holds its image,
 *  or carries it, as the mode says, rather than leaving it behind. Mirrors that don't image perfectly alone (a TMA's)
 *  stay as they are. Returns whether it locked one. */
function stigTake(ri, St, rows = sys.rows) {
  const r = rows[ri];
  if (!$('stig').checked || r?.type !== 'mirror' || !r.R || r.lock?.f1 || r.lock?.f2) return false;
  return !!Optics.stigmatic(St, ri - 1) && stigLock(ri, St, rows);
}
/** A typed edit to such a mirror (a drag takes the lock as it starts): locked as it was, the values typed kept. */
function stigEdited() {
  const ed = !drag?.rows0 && edited();
  if (!ed || ed.ref[ed.e].lock) return;
  const r = sys.rows[ed.e];
  const typed = Optics.VARY.filter(k => r[k] !== ed.ref[ed.e][k]);
  if (stigTake(ed.e, Optics.build(ed.ref))) typed.forEach(k => Optics.unvary(sys.rows, ed.e, k));
}
/** With Stigmatic on, where an edit leaves the optics after the one it changed. Holding foci, they stay where they are in
 *  the room: an image held stays where they look for it, so they see the same light (and where it can't be, the light
 *  moves on them, as it would on a bench). Following, they keep their place relative to its image and the beam into it:
 *  moved with the image (the image riding with a mirror, or wherever a flat or a lens now puts it; collimated, the
 *  point where the beam leaves) and turned as the beam turned, so the rest of the system carries on as it was. A lens
 *  or prism (the surfaces up to where the light is back in the medium it came from) moves as one piece with its first
 *  surface. Riding images after it are held where that puts them for the solve, and ride again after. Returns a solve
 *  in place of applySolves (its fails), or null when there is nothing to place (no edit found: see edited(), or the last
 *  surface edited). */
function stigCarry() {
  const ed = edited();
  if (!ed || ed.e === sys.rows.length - 1) return null;
  const { e, ref } = ed;
  const R = sys.rows;
  const { add, dot, cross, turn, unit, poseOf, fromRide, toRide, inFocus, applySolves } = Optics;
  return () => {
    const Sr = Optics.build(ref);
    const Sn = Optics.build(R); // (as edited: a plane given an index starts a plate, which moves as one piece too)
    const back = (S, j) => S[j - 1].nOut === S[e - 1].nIn;
    let j = e; // the last surface of the element edited
    while (j < R.length - 1 && !(back(Sr, j) && back(Sn, j))) j++;
    let T = p => p; // where a point in the room goes (holding: nowhere)
    let Tu = v => v; // and a direction
    let Te = p => p; // a surface of the element itself
    let Teu = v => v;
    if (stigMode() === 'follow') {
      applySolves(R); // the edited optic as its own solves leave it (the rest still on the beam, for now)
      const S1 = Optics.build(R);
      const [a, b] = [Sr, S1].map(S => poseOf(S[e - 1]));
      Teu = v => b.F.reduce((w, f, k) => add(w, f, dot(v, a.F[k])), [0, 0, 0]);
      Te = p => add(b.V, Teu(add(p, a.V, -1)));
      const k = cross(Sr[j - 1].uOut, S1[j - 1].uOut);
      const ang = Math.atan2(Math.hypot(...k), dot(Sr[j - 1].uOut, S1[j - 1].uOut));
      if (ang > 1e-15) Tu = v => turn(v, unit(k), ang);
      const pin = j === e && [R[e].lock?.f1, R[e].lock?.f2].find(t => t?.at === 'pt' && t.ride);
      const pin0 = pin && [ref[e].lock?.f1, ref[e].lock?.f2].find(t => t?.at === 'pt' && t.ride);
      const img = S => {
        const r = Optics.trace(S, 0, S.ap / 2, 0, j)[j - 1]; // (a beam converging under 0.1 mrad: collimated)
        return r && Math.acos(Math.min(1, dot(r.u, S[j - 1].uOut))) > 1e-4 ? inFocus(S, j) : null;
      };
      let [o0, o1] = pin0
        ? [fromRide(Sr, e - 1, pin0.ride), fromRide(S1, e - 1, pin.ride)]
        : [img(Sr), img(S1)];
      if (!o0 || !o1) [o0, o1] = [Sr[j - 1].P, S1[j - 1].P]; // (collimated out: from where it leaves)
      T = p => add(o1, Tu(add(p, o0, -1)));
    }
    const place = new Map();
    for (let ri = e + 1; ri < R.length; ri++) {
      const P = poseOf(Sr[ri - 1]);
      const [f, fu] = ri <= j ? [Te, Teu] : [T, Tu];
      place.set(ri, { ...P, V: f(P.V), F: P.F.map(fu) });
    }
    const rides = [];
    for (let ri = e + 1; ri < R.length; ri++)
      for (const f of ['f1', 'f2']) {
        const tg = R[ri].lock?.[f];
        const tg0 = ref[ri].lock?.[f];
        if (!tg?.ride || !tg0?.ride || tg.at !== tg0.at) continue;
        const Q = fromRide(Sr, ri - 1, tg0.ride);
        R[ri].lock[f] =
          tg.at === 'inf' ? { at: 'inf', u: unit(Tu(add(Q, Sr[ri - 1].P, -1))) } : { at: 'pt', p: T(Q) };
        rides.push([ri, f]);
      }
    const out = applySolves(R, { place });
    const S2 = Optics.build(R);
    for (const [ri, f] of rides) {
      const tg = R[ri].lock?.[f];
      if (tg)
        R[ri].lock[f] = {
          at: tg.at,
          ride: toRide(S2, ri - 1, tg.at === 'inf' ? add(S2[ri - 1].P, tg.u) : tg.p),
        };
    }
    return out;
  };
}
function insertAt(mx, my, kind) {
  const hit = axisAt(mx, my);
  if (!hit) return toast('Point at the optical axis (the beam) to add an optic there');
  commit();
  hideLock();
  const { j, s } = hit;
  const R = sys.rows;
  const rest = j < S.length ? R[j].t - s : 0;
  const row = { ...DEF, t: rest, n: j ? S[j - 1].nOut : 1 };
  let why = '';
  if (kind === 'mirror') {
    const m = newMirror(j, s);
    why = m.why;
    delete m.why;
    Object.assign(row, { type: 'mirror' }, m);
  }
  R[j].t = s;
  if (R[j].solve) delete R[j].solve.t;
  Optics.unvary(R, j, 't'); // the gap it lands in is split; a solve on it would move it
  reindex(j, 1);
  R.splice(j + 1, 0, row);
  renderTable();
  update();
  editCell($('tbl').querySelector(`tr[data-i="${j + 1}"] input[data-k="R"]`));
  toast(
    `Added ${kind === 'mirror' ? 'a mirror' : 'a plane'} after ${j ? label(j - 1) : 'the pupil'}${why ? ` · ${why}` : ''}`,
  );
}
/** B: a caliball on the beam under the cursor, centred on that stretch's focus. When only plain planes (an image plane, say)
 *  follow, it takes their place as the last surface and makes the system a double pass; otherwise it goes in where pointed. */
function insertBall(mx, my) {
  const hit = axisAt(mx, my);
  if (!hit) return toast('Point at the beam where it focuses to put a caliball there');
  const { j, s } = hit;
  const R = sys.rows;
  const plain = r => r.type === 'refract' && !r.R && (r.n ?? 1) === (S[j - 1]?.nOut ?? 1);
  if (j < S.length && R.slice(j + 1).every(plain)) {
    commit();
    hideLock();
    R.splice(j + 1);
    R[j].t = s;
    if (R[j].solve) delete R[j].solve.t;
    R.push({ ...DEF, name: 'Caliball', n: j ? S[j - 1].nOut : 1 });
    setType(R.at(-1), 'caliball');
    renderTable();
    update();
    return toast(
      fails.has(j + 't')
        ? 'Added a caliball, but this beam has no focus to centre it on'
        : 'Added a caliball on the focus: a double pass now (⇄ in a popup shows the way back)',
    );
  }
  insertAt(mx, my, 'plane');
  const r = R[j + 1];
  r.name = 'Caliball';
  setType(r, 'caliball');
  renderTable();
  update();
  toast('Added a caliball (optics follow it, so it isn’t a double pass: put it last for that)');
}
onDoc('keydown', e => {
  const k = e.key.toLowerCase();
  if (
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.repeat ||
    !ptr ||
    !(k === 'a' || k === 'm' || k === 'b') ||
    e.target.closest?.('input, textarea, select, dialog')
  )
    return;
  e.preventDefault();
  if (k === 'b') return insertBall(...ptr);
  insertAt(...ptr, k === 'm' ? 'mirror' : 'plane');
});
