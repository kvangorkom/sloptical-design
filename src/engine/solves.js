// solves.js — Solves and focus locks: values solved so a beam focuses or collimates, and conic foci pinned to points.

(function engineSolves(Optics) {
  if (typeof module !== 'object') (Optics.SOURCES ??= []).push(String(engineSolves)); // (extensions' worker rebuilds the engine from these)
  ('use strict');
  const {
    asphTerms,
    asphA,
    asphRow,
    add,
    cross,
    dot,
    euler,
    unit,
    toL,
    angleAt,
    foci,
    build,
    is3D,
    angle,
    curv,
    inFocus,
    lstsq,
    secant,
    trace,
    atWavelength,
    bandwidth,
    fwhmKDE,
    ffBuild,
    sagXY,
    ffEval,
    ffOrder,
  } = Optics;

  /** A freeform's own [sag, ∂, ∂] where the axis ray lands on a segment centred at d (on the y axis): in the parent's
   *  frame its value there; in the tangent frame (see conic.js ffTan) its value and slopes in its own a, b at the base
   *  point under it (what hold keeps: the same polynomial there, on the same base). */
  function ffHere(F, d) {
    if (!F.tan) return ffEval(F, 0, d);
    const { T, ex, ey } = F.tan;
    const D = [-T[0], d - T[1], sagXY(F.base, 0, d) - T[2]];
    return ffEval(F, F.x0 + Optics.dot(D, ex), F.y0 + Optics.dot(D, ey));
  }

  /** Solves offered for rows[ri][k]: 'focus' (the beam converges on the next surface) and 'collim' (collimated output).
   *  On a distance they act on the next optic's output; on R, k, d, tilt or n (a paraxial lens's f), on this optic's own output. */
  function solvesFor(rows, ri, k) {
    if (!ri) return []; // the pupil
    const more = ri < rows.length - 1; // a surface follows
    if (k === 't') return more ? ['focus', 'collim', ...(rows[ri + 1].R ? ['centre'] : [])] : []; // (centre: the next optic's centre of curvature on the focus, as a caliball sits)
    const para = rows[ri].type === 'paraxial'; // (an ideal lens: its focal length, not R or k)
    const optic =
      ['R', 'k', 'd', 'tilt', 'tiltY', 'clock', 'n', 'f'].includes(k) &&
      !(k === 'n' && rows[ri].type === 'mirror') &&
      (para ? !['R', 'k'].includes(k) : k !== 'f');
    if (!optic) return [];
    return more ? ['focus', 'collim'] : ['collim'];
  }

  /** Apply every row's solves ({key: {type}}) and focus locks in row order, mutating rows. Each is a secant root find on the meridional
   *  paraxial curvature of the on-axis beam; R is solved as curvature so it can pass through flat. Returns the set of
   *  `${ri}${key}` with no solution (value left unchanged). Solves run one after another, so several can fight. */
  function applySolves(rows, { place } = {}) {
    unloop(rows);
    rooms(rows);
    const a = rows[0].ap;
    const h = a * 1e-4;
    // Passes repeat until nothing changes, so each solve and lock sees the others' final values (e.g. a lock that moves R or
    // tilt re-runs the focus solve on the distance out). Solves that genuinely fight stop after 8 passes.
    let fails;
    let before;
    // a placed row's freeform as given: its centre and turn are in the pose's frame, which placeRow turns into the row's
    // own; given again on every pass (turned twice, it would turn on with each pass)
    const ff0 = new Map();
    for (let pass = 0; pass < 8 && before !== (before = JSON.stringify(rows)); pass++) {
      fails = new Set();
      rows.forEach((r, ri) => {
        if (r.room && !placeFlat(rows, ri)) fails.add(ri + 'room'); // a flat held in the room: placed on the beam as it now runs
        if (place?.has(ri)) {
          if (!ff0.has(ri)) ff0.set(ri, r.ff && structuredClone(r.ff));
          else if (r.ff) r.ff = structuredClone(ff0.get(ri));
          placeRow(rows, ri, place.get(ri)); // (and an optic held by the edit: see poseOf)
        }
        for (const [k, sv] of Object.entries(r.solve ?? {})) {
          if (!solvesFor(rows, ri, k).includes(sv.type)) {
            delete r.solve[k];
            continue;
          }
          const i = ri - 1;
          const v0 = r[k] ?? 0;
          const inv = k === 'R' || k === 'f'; // (solved as curvature or power, so it can pass through flat or no power)
          const x0 = inv ? v0 && 1 / v0 : v0;
          const set = x => (r[k] = inv ? x && 1 / x : x);
          const g = S =>
            sv.type === 'centre'
              ? centreOff(S, ri) / a
              : sv.type === 'focus'
                ? 1 - r.t * curv(S, i, h)
                : a * curv(S, k === 't' ? i + 1 : i, h);
          let x = secant(x => (set(x), g(build(rows))), x0, Math.abs(x0) * 1e-3 || (inv ? 1e-6 : 1e-3));
          if (!inv && Math.abs(x - x0) > 1e6 * Math.max(1, a)) x = NaN; // "focus at infinity" and the like: no usable solution
          if (isFinite(x) && x !== x0) set(x);
          else r[k] = v0; // unchanged when already solved: stable undo snapshots
          if (!isFinite(x)) fails.add(ri + k);
        }
        if (r.lock && (r.lock.f1 || r.lock.f2)) {
          r.lock.vary = (r.lock.vary ?? []).filter(
            k => VARY.includes(k) && !(k === 'tin' ? rows[ri - 1].solve?.t : r.solve?.[k]),
          );
          if (!holdFoci(rows, ri)) fails.add(ri + 'lock');
        }
      });
    }
    if (before !== JSON.stringify(rows)) fails.add('fight'); // still changing after 8 passes: solves or locks fighting
    return fails;
  }

  // ── Images held in the room. A curved mirror that images perfectly has two real choices: where it sits on the beam,
  // and where it images (a point, or a direction when the output is collimated). Its shape (R, k, off-axis, tilt) follows
  // from those. An image is either held (a lock pins that focus to a point: the mirror reshapes to keep it) or free (only
  // the focus on the incoming beam is pinned and the shape is kept: the mirror re-aims, and the image goes where it goes).
  // A held point is kept where the light really converges, after any flats on the way ({at: 'pt', p, space: j}: in the
  // space after surface j); those flats are then held in the room too (row.room), so the beam's hit point slides across
  // them as the mirror re-aims, and the mirror's target is simply the point seen in them.

  /** Pins to a row downstream go round in a loop (where that row is depends on this one), leaving the shape free to drift
   *  (unless the lock varies the distance out, which brings that row to the focus instead):
   *  each becomes a point held where it is now, and a plain plane there gets a focus solve on its distance in, so it stays
   *  on the image. Mutates rows. */
  function unloop(rows) {
    let S = null;
    rows.forEach((r, ri) => {
      for (const k of ['f1', 'f2']) {
        const t = r.lock?.[k];
        if (!t || !Number.isInteger(t.at) || t.at <= ri || !rows[t.at] || r.lock.vary?.includes('t'))
          continue; // (varying its distance out brings the row to the focus: no loop)
        S ??= build(rows);
        const Q = lockPoint(S, t);
        if (!Q) {
          delete r.lock[k];
          continue;
        }
        const flat2 = Math.abs(Q[0]) <= 1e-12 * (1 + Math.hypot(...Q));
        r.lock[k] = { at: 'pt', p: flat2 ? [Q[1], Q[2]] : Q, space: t.at - 2 };
        const pr = rows[t.at - 1];
        const tr = rows[t.at];
        if (!t.f && tr.type !== 'mirror' && !tr.R && !pr.solve?.t && !varies(rows, t.at - 1, 't'))
          (pr.solve ??= {}).t = { type: 'focus' };
      }
    });
  }

  /** The flats each held point is seen through are held in the room (row.room: a plane {p, n} and the distance in and tilt
   *  it last gave); others aren't. A held flat whose distance in or tilt was edited is held where the edit put it. */
  function rooms(rows) {
    const want = new Set();
    rows.forEach((r, ri) => {
      for (const k of ['f1', 'f2']) {
        const t = r.lock?.[k];
        if (t?.at === 'pt' && Number.isInteger(t.space))
          for (let rj = ri + 1; rj <= t.space + 1 && rj < rows.length; rj++)
            if (rows[rj].type === 'mirror' && !rows[rj].R) want.add(rj);
      }
    });
    let S = null;
    rows.forEach((r, ri) => {
      if (!want.has(ri)) return void delete r.room;
      const A = r.room;
      if (A && rows[ri - 1].t === A.t && (r.tilt ?? 0) === A.tilt && (r.tiltY ?? 0) === A.tiltY) return;
      S ??= build(rows);
      const q = S[ri - 1];
      delete r.pivot;
      if (rows[ri - 1].solve) delete rows[ri - 1].solve.t;
      unvary(rows, ri - 1, 't');
      unvary(rows, ri, 'tilt');
      r.room = { p: [...q.P], n: [...q.ez], t: rows[ri - 1].t, tilt: r.tilt ?? 0, tiltY: r.tiltY ?? 0 };
    });
  }

  /** Place held flat rows[ri] on the beam as it now arrives: its distance in where the beam meets its room plane, and its
   *  tilt so its normal is the room plane's. False if the beam can't reach the plane. */
  function placeFlat(rows, ri) {
    const r = rows[ri];
    const A = r.room;
    let S = build(rows);
    const u = ri > 1 ? S[ri - 2].uOut : [0, 0, 1];
    const O = ri > 1 ? S[ri - 2].P : [0, 0, 0];
    const un = dot(u, A.n);
    const t = Math.abs(un) > 1e-9 ? dot(add(A.p, O, -1), A.n) / un : NaN;
    if (!(t > 0)) return false;
    rows[ri - 1].t = t;
    S = build(rows);
    const q = S[ri - 1];
    const n = dot(A.n, q.ez) < 0 ? A.n.map(v => -v) : A.n;
    if (is3D(rows)) {
      const e = add(q.ey, n, -dot(q.ey, n));
      const m = Math.hypot(...e);
      const ey = m > 1e-12 ? e.map(v => v / m) : unit(cross(n, q.exIn));
      const F = [cross(ey, n), ey, n];
      const [tl, ty, cl] = euler(
        [q.exIn, q.eyIn, q.uIn].map(f => F.map(g => dot(f, g))),
        [r.tilt ?? 0, r.tiltY || 0, r.clock || 0],
      );
      r.tilt = tl;
      if (ty || r.tiltY) r.tiltY = ty;
      if (cl || r.clock) r.clock = cl;
    } else {
      const cur = r.tilt ?? 0;
      r.tilt = cur + ((((angle(n) - angle(u) - cur) % 360) + 540) % 360) - 180;
    }
    Object.assign(A, { t: rows[ri - 1].t, tilt: r.tilt ?? 0, tiltY: r.tiltY ?? 0 });
    return true;
  }

  /** The values a perfectly imaging mirror's lock varies so its pins fix them exactly (no direction left free to drift).
   *  Image held (a point, or a direction for a collimated output): R, k, off-axis and tilt (3D: tilt y, clock), all its
   *  shape; in a collimated beam a paraboloid facing it (k −1, tilt 0 kept), R and off-axis. Image free: its pose only, so
   *  it re-aims to keep the incoming focus and keeps its shape; in a collimated beam just its tilt (it may slide across). */
  function stigVary(rows, ri) {
    const L = rows[ri].lock ?? {};
    const three = is3D(rows);
    const collIn = !inFocus(build(rows), ri - 1);
    const held = [L.f1, L.f2].some(t => t && (t.at === 'pt' || (t.at === 'inf' && (t.u || t.ride))));
    if (held)
      return collIn
        ? ['R', 'd', ...(three ? ['clock'] : [])]
        : ['R', 'k', 'd', 'tilt', ...(three ? ['tiltY', 'clock'] : [])];
    return collIn ? ['tilt', ...(three ? ['tiltY'] : [])] : ['d', 'tilt', ...(three ? ['tiltY'] : [])];
  }

  /** A riding image ({at: 'pt' | 'inf', ride: [a, b, c]}): it keeps its place relative to the mirror, a·(the beam's
   *  incoming direction) + b·(its y) + c·(its x) from where the beam hits it (for 'inf', that direction). So it moves with
   *  the mirror wherever the beam takes it, and a drag or turn of the mirror carries it along (moveOptic, turnOptic). */
  const rideFrame = s => [s.uIn, s.eyIn, s.exIn];
  function fromRide(S, i, r) {
    const s = S[i];
    const [u, y, x] = rideFrame(s);
    return add(add(add(s.P, u, r[0]), y, r[1]), x, r[2] ?? 0);
  }
  /** World point Q (in mirror i's own space) as riding offsets. */
  function toRide(S, i, Q) {
    const s = S[i];
    const q = add(Q, s.P, -1);
    const [u, y, x] = rideFrame(s);
    const r = [dot(q, u), dot(q, y), dot(q, x)];
    return Math.abs(r[2]) > 1e-12 * (1 + Math.hypot(...r)) ? r : [r[0], r[1]];
  }

  /** Where the image F of curved mirror i (a point in its own space) really is: seen in the flats the light meets before it
   *  converges there. Returns {p, space} (space: the surface after which it lies; i when no flat comes first, or the image
   *  is virtual). */
  function realImage(S, i, F) {
    const s = S[i];
    let Q = F;
    let space = i;
    const L = Math.hypot(...add(F, s.P, -1));
    if (dot(add(F, s.P, -1), s.uOut) > 0)
      for (let j = i + 1, run = 0; j < S.length; j++) {
        const m = S[j];
        run += Math.hypot(...add(m.P, S[j - 1].P, -1));
        if (!(m.mirror && !m.c) || run >= L) break;
        Q = unfold(S, Q, [m]);
        space = j;
      }
    return { p: Q, space };
  }

  // Focus locks: row.lock = { f1, f2, vary }. f1/f2 pin that focus of the row's parent conic (see foci) to a target point:
  // {at: 'src'} the beam's source focus, {at: 0} the pupil centre, {at: ri} row ri's axis hit point, {at: ri, f: 1|2} a focus
  // of row ri, {at: 'in'} the focus of the beam arriving at this surface (wherever upstream puts it: the stigmatic conjugate;
  // paraxial, in its own fold plane: see inFocus),
  // {at: 'pt', p: [y, z]} a free point in the layout (in this surface's own space: dragged in the view), or {at: 'inf'}
  // infinity (F2 only: a paraboloid, k = −1, one equation). vary lists the row's values that may change to hold them: R (solved as curvature), k, d, tilt, t (the
  // distance out) and tin (the distance in, i.e. the previous row's t). Each pinned focus is two equations (y and z).
  /** How far (mm, along the beam) surface ri's centre of curvature sits past the focus of the beam arriving at it: 0 for a
   *  caliball (a sphere on the focus, which sends the light straight back). NaN when that beam is collimated. */
  function centreOff(S, ri) {
    const s = S[ri];
    const F = inFocus(S, ri);
    if (!s?.c || !F) return NaN;
    const u = ri ? S[ri - 1].uOut : [0, 0, 1];
    return dot(add(add(s.V, s.ez, 1 / s.c), F, -1), u);
  }

  /** Stigmatic curved mirror i (0-based: one of its foci on the incoming focus, or a paraboloid facing a collimated beam)
   *  reshaped by moving its vertex to world point W, so it still images perfectly. mode 'hold': both foci stay; the vertex
   *  slides along the axis through them (W's move along it) and the conic is the confocal one with that vertex, met where
   *  the incoming axis ray now meets it → { hit, V } (the optic moved along its incoming axis to hit: its lock does the
   *  rest). 'follow': the mirror stays where the beam hits it (P) and keeps its incoming focus; the vertex goes to W and
   *  the conic is the one with that focus and vertex through P, whose image moves → { image, V } (its other focus, in
   *  its own space) or, for a paraboloid collimating, which stays one (only its axis turns: W sets it), { out, V } (the
   *  direction out, along the beam). A paraboloid facing a collimated beam keeps its axis along it, its focus the image. Null where there
   *  is no such conic (the vertex past a focus, or on the wrong side of P). */
  function vertexTo(S, i, W, mode) {
    const s = S[i];
    if (!s?.mirror || !s.c || s.k > 0) return null;
    const len = v => Math.hypot(...v);
    const P = s.P;
    const u = s.uIn;
    const Fin = inFocus(S, i, i);
    // a paraboloid by its beams (collimated in or out), not by k: a lock leaves k a hair off −1, F2 then 10¹³ mm away
    const para = !Fin || !inFocus(S, i + 1, i);
    const [G1, G2x] = foci(s);
    const G2 = para ? null : G2x;
    const tol = 1e-12 * (1 + len(P));
    if (mode === 'hold') {
      const V = add(s.V, s.ez, dot(add(W, s.V, -1), s.ez));
      let g;
      if (!G2) {
        const a = unit(add(G1, s.V, -1)); // (from the vertex to the focus)
        const f = dot(add(G1, V, -1), a);
        if (!(f > tol)) return null;
        g = X => len(add(X, G1, -1)) - dot(add(X, G1, -1), a) - 2 * f; // (as far from the focus as from the directrix)
      } else {
        const hyp = s.k < -1;
        const D = len(add(G2, G1, -1));
        const w = dot(add(V, G1, -1), D > tol ? unit(add(G2, G1, -1)) : unit(add(s.V, G1, -1)));
        // the vertex stays on its side: an ellipsoid's beyond G1 (a sphere's: away from its centre), a hyperboloid's
        // between its foci, nearer G1
        if (hyp ? !(w > tol && w < D / 2 - tol) : D > tol ? !(w < -tol) : !(w > tol)) return null;
        const σ = hyp ? -1 : 1;
        const K = len(add(V, G1, -1)) + σ * len(add(V, G2, -1));
        g = X => len(add(X, G1, -1)) + σ * len(add(X, G2, -1)) - K;
      }
      let λ = 0;
      for (let it = 0; it < 60; it++) {
        const X = add(P, u, λ);
        const r = g(X);
        if (Math.abs(r) < tol) return { hit: X, V };
        const h = 1e-7 * (1 + Math.abs(λ) + 1 / Math.abs(s.c));
        const dg = (g(add(P, u, λ + h)) - r) / h;
        if (!dg || !isFinite(dg)) return null;
        λ -= r / dg;
      }
      return null;
    }
    if (!Fin) {
      // a paraboloid facing a collimated beam: its axis along the beam, through W; its focus (the image) on the side it
      // has it now (back up the beam, concave; beyond, convex)
      const a = u.map(v => v * (dot(add(G1, s.V, -1), u) > 0 ? 1 : -1));
      const q = add(P, W, -1);
      const z = dot(q, a);
      const f = (dot(q, q) - z * z) / (4 * z);
      return z > tol && f > tol ? { image: add(W, a, f), V: W } : null;
    }
    const q = len(add(W, Fin, -1));
    const rP = len(add(P, Fin, -1));
    if (!(q > tol && rP > tol)) return null;
    const a = unit(add(W, Fin, -1)); // the axis, from the incoming focus to the vertex
    const c = dot(add(P, Fin, -1), a) / rP;
    if (!G2) {
      // a paraboloid collimating, kept one: r = 2f/(1 + cos θ) about its focus
      const f = (rP * (1 + c)) / 2;
      const sg = dot(add(s.V, Fin, -1), s.uOut) > 0 ? 1 : -1; // (out along its axis as now: from a real focus or a virtual one)
      return f > tol ? { out: a.map(v => sg * v), V: add(Fin, a, f) } : null;
    }
    // r = ℓ/(1 + e cos θ) about the incoming focus: the vertex nearer it (θ = 0 toward W), or the far one (the vertex is
    // the other focus's), as the mirror has it now
    const near = len(add(Fin, G1, -1)) <= len(add(Fin, G2, -1));
    const e = near ? (q - rP) / (rP * c - q) : (q - rP) / (q - rP * c);
    if (!(e >= 0) || Math.abs(1 - e) < 1e-9) return null;
    const μ = near ? (-2 * q * e) / (1 - e) : (2 * q * e) / (1 + e);
    return { image: add(Fin, a, μ), V: W };
  }

  // ── Optics held in the room. With Stigmatic on, an edit to one optic leaves the others where they are in the room
  // (holding foci) or carries them with it (foci following), rather than letting them slide along a re-aimed axis ray:
  // applySolves(rows, { place }) puts each row in `place` back at its pose, on the beam as it now arrives.

  /** Surface s's pose in the room: its parent's vertex and frame [x, y, z] (a planar surface's x is the world's), where
   *  on the parent the beam met it (d and zM, local: picks the same crossing when it is placed again), and its R and k. */
  const poseOf = s => ({
    V: [...s.V],
    F: [s.ex ?? cross(s.ey, s.ez), s.ey, s.ez],
    d: s.d,
    zM: s.zM,
    side: s.side,
    R: s.R,
    k: s.k,
  });

  /** Put row ri at `pose` (poseOf) in the room, on the beam as it now arrives: its frame by its tilts (and clock), its
   *  vertex by the distance in (where the axis ray now meets the parent) and the off-axis value (where on the parent that
   *  is: in 3D a turn of the clock brings a round surface's landing point back onto its y, and a curved toroid's a turn about
   *  its sweep axis, which maps it onto itself (a freeform on it is carried along, to first order in the turn: a
   *  polynomial turned isn't one in the new frame); a grating, a cylinder or a rectangular aperture keeps its clock, and its vertex may slide along its x). A distance in owned by a solve or
   *  another row's lock, or a flat held in the room (row.room), is left alone; its own lock's values are set, and its
   *  lock then has the last word (from the pose: where it already holds, nothing changes). False if the axis ray misses
   *  the parent. Mutates rows. */
  function placeRow(rows, ri, pose) {
    const r = rows[ri];
    const prev = rows[ri - 1];
    if (r.room || prev.solve?.t || prev.lock?.vary?.includes('t')) return true;
    const set = (o, k, v) => isFinite(v) && (o[k] = v); // (the same beam in gives the same values: passes settle)
    if (r.lock) for (const k of ['R', 'k']) if (pose[k] !== undefined) r[k] = pose[k]; // (its lock starts from the shape it had)
    const S = build(rows);
    const q = S[ri - 1];
    const O = ri > 1 ? S[ri - 2].P : [0, 0, 0];
    const u = q.uIn;
    const [ex, ey, ez] = pose.F;
    const probe = { ...q, V: pose.V, ex, ey, ez, d: pose.d, zM: pose.zM, side: pose.side, ap: 0, apX: 0 };
    Object.assign(probe, { mirror: true, gk: 0, para: false }); // (only where the ray meets it)
    const h = Optics.hit(probe, { p: O, u, n: q.nIn });
    if (!h) return false;
    let L = toL(probe, add(h.p, pose.V, -1));
    let F = pose.F;
    // (turning about its own axis changes nothing but the clock. A curved one with a rectangular aperture turns too, the
    // aperture's sides with it (its centre is put back by whoever places it): else the segment would be re-centred under
    // the beam, the parent moved. A flat one slides in its plane instead, its sides kept)
    const round = !q.tor && !r.lines && (!(r.apX > 0) || !!(q.c || q.A || q.F));
    const three = is3D(rows) || Math.abs(ex[0] - 1) > 1e-12;
    // a freeform stays where it is on the parent: its centre (by default the segment's, which is about to move) is pinned
    // in the pose's frame, then turned with the frame below (it then has a centre and turn of its own)
    const ff = r.ff && q.F && { ...r.ff, at: r.ff.at ?? [0, pose.d] };
    // a tangent-frame one turns with its plane: its u axis carried (V: the turn of vectors), its new turn read off it
    const tanTurn = V => {
      if (ff?.frame !== 'tangent' || !q.F.base) return;
      const n = Optics.ffTan(q.F.base, ...ff.at).n;
      const nn = V(n);
      ff.rot = Optics.ffRot(V(Optics.ffU(n, [1, 0, 0], ff.rot || 0)), nn, [1, 0, 0]);
    };
    if (three && round && Math.abs(L[0]) > 1e-12 * (1 + Math.abs(L[1]))) {
      const sg = Math.sign(pose.d) || 1;
      const a = Math.atan2(-L[0], L[1]) + (sg < 0 ? Math.PI : 0);
      const [co, si] = [Math.cos(a), Math.sin(a)];
      if (ff) {
        if (ff.frame === 'tangent') tanTurn(([x, y, z]) => [x * co + y * si, -x * si + y * co, z]);
        else ff.rot = (ff.rot || 0) - (a * 180) / Math.PI;
        const [x0, y0] = ff.at;
        ff.at = [x0 * co + y0 * si, -x0 * si + y0 * co];
      }
      F = [
        add(
          ex.map(v => v * co),
          ey,
          si,
        ),
        add(
          ex.map(v => -v * si),
          ey,
          co,
        ),
        ez,
      ];
      L = [0, -L[0] * si + L[1] * co, L[2]];
    } else if (three && q.tor && q.cx && !r.lines && Math.abs(L[0]) > 1e-12 * (1 + Math.abs(L[1]))) {
      // turned by θ about the sweep axis (∥ y, through (0, ·, Rx)): the landing point's x comes to 0
      const Rx = 1 / q.cx;
      const sg = Math.sign(Rx);
      const θ = Math.atan2(sg * L[0], sg * (Rx - L[2]));
      const [co, si] = [Math.cos(θ), Math.sin(θ)];
      const to = ([x, y, z]) => {
        const [dx, dz] = [x - Rx * si, z - Rx * (1 - co)]; // (from the turned vertex)
        return [co * dx + si * dz, y, -si * dx + co * dz];
      };
      if (ff) {
        tanTurn(([x, y, z]) => [co * x + si * z, y, -si * x + co * z]);
        const [x0, y0] = ff.at;
        ff.at = to([x0, y0, sagXY({ ...q, F: null }, x0, y0)]).slice(0, 2);
      }
      F = [
        add(
          ex.map(v => v * co),
          ez,
          si,
        ),
        ey,
        add(
          ex.map(v => -v * si),
          ez,
          co,
        ),
      ];
      L = to(L);
    }
    if (!r.solve?.tilt && !r.solve?.tiltY && !r.solve?.clock) {
      if (three) {
        const [tl, ty, cl] = euler(
          [q.exIn, q.eyIn, q.uIn].map(f => F.map(g => dot(f, g))),
          [r.tilt ?? 0, r.tiltY || 0, r.clock || 0],
        );
        const snap = v => (Math.abs(v) < 1e-12 ? 0 : v);
        set(r, 'tilt', tl);
        if (snap(ty) || r.tiltY) set(r, 'tiltY', snap(ty));
        if (snap(cl) || r.clock) set(r, 'clock', snap(cl));
      } else {
        const cur = r.tilt ?? 0;
        set(r, 'tilt', cur + ((((angle(ez) - angle(u) - cur) % 360) + 540) % 360) - 180);
      }
      if (r.pivot) r.pivot.ref = r.tilt; // (posed where it is: a later tilt still swings about the pivot)
    }
    if (!r.solve?.d) set(r, 'd', r.oa === 'angle' ? angleAt(q.c, r.k, L[1], L[2]) : L[1]);
    if (ff) {
      // (back to the default centre and no turn when that is what it comes to)
      const ε = 1e-12 * (1 + Math.abs(r.d));
      if (Math.abs(ff.at[0]) < ε && Math.abs(ff.at[1] - r.d) < ε) delete ff.at;
      if (ff.rot !== undefined) ff.rot = ((((ff.rot + 180) % 360) + 360) % 360) - 180;
      if (Math.abs(ff.rot ?? 0) < 1e-12) delete ff.rot;
      r.ff = ff;
    }
    set(prev, 't', dot(add(h.p, O, -1), u));
    return true;
  }

  const VARY = ['R', 'k', 'd', 'tilt', 't', 'tin', 'tiltY', 'clock'];

  const vget = (rows, ri, k) =>
    k === 'tin' ? rows[ri - 1].t : k === 'R' ? rows[ri].R && 1 / rows[ri].R : (rows[ri][k] ?? 0);

  const vset = (rows, ri, k, x) => {
    if (k === 'tin') rows[ri - 1].t = x;
    else rows[ri][k] = k === 'R' ? x && 1 / x : x;
  };

  /** Whether rows[ri][k] is held by a focus lock (a distance counts when the next row varies it as its distance in). */
  const varies = (rows, ri, k) =>
    !!rows[ri]?.lock?.vary?.includes(k) || (k === 't' && !!rows[ri + 1]?.lock?.vary?.includes('tin'));

  /** Stop rows[ri][k] from varying for any lock. */
  const unvary = (rows, ri, k) => {
    const L = rows[ri]?.lock;
    const N = rows[ri + 1]?.lock;
    if (L?.vary) L.vary = L.vary.filter(v => v !== k);
    if (k === 't' && N?.vary) N.vary = N.vary.filter(v => v !== 'tin');
  };

  /** A lock target as a world point (null if it doesn't exist, e.g. a paraboloid's F2 or a source when collimated).
   *  Seen from surface i (0-based; the surface whose focus is pinned), the target is where it appears in that surface's
   *  space: folded by every flat mirror between them. A fold flat between a focus and an OAP makes the OAP see the focus's
   *  mirror image, so that is where its F1 must go to collimate the beam. Without i, the target's own position. */
  function lockPoint(S, tg, i) {
    if (!tg || tg.at === 'inf') return null;
    let Q;
    let j; // the point, and the surface whose space it is in (−1: object space)
    if (tg.at === 'pt' && tg.ride) return i === undefined ? null : fromRide(S, i, tg.ride); // riding with the mirror
    if (tg.at === 'pt') {
      Q = tg.p.length === 3 ? [...tg.p] : [0, tg.p[0], tg.p[1]];
      if (!Number.isInteger(tg.space) || i === undefined || tg.space <= i) return Q; // in the surface's own space
      return unfold(S, Q, S.slice(i + 1, tg.space + 1).reverse());
    } // a point held where the light really converges: after the flats between, so it's seen through them
    if (tg.at === 'in') {
      if (i === undefined) return null;
      return inFocus(S, i, i); // (in its own fold plane: see inFocus)
    }
    if (tg.at === 'src') {
      if (!S.beam) return null;
      Q = [0, 0, S.beam];
      j = -1;
    } else if (tg.at === 0) {
      Q = [0, 0, 0];
      j = -1;
    } else {
      const s = S[tg.at - 1];
      if (!s) return null;
      Q = tg.f ? (foci(s)[tg.f - 1] ?? null) : s.P;
      j = tg.at - 1;
      if (!Q) return null;
    }
    if (i === undefined || j === i) return Q;
    const between = j < i ? S.slice(j + 1, i) : S.slice(i + 1, j).reverse(); // in the order light (or its reverse) meets them
    return unfold(S, Q, between);
  }
  /** Point Q reflected in each flat mirror of `flats` in turn (a flat held in the room by its room plane). */
  function unfold(S, Q, flats) {
    for (const m of flats)
      if (m.mirror && !m.c) {
        const [V, n] = m.room ? [m.room.p, m.room.n] : [m.V, m.ez];
        Q = add(Q, n, -2 * dot(add(Q, V, -1), n));
      }
    return Q;
  }

  /** Residuals (mm) of row ri's locks: focus − target (as seen from the surface), y and z, for each pinned focus. NaN where either is missing.
   *  F2 at infinity is one residual, (k + 1) scaled by the radius. */
  function lockRes(rows, ri) {
    const S = build(rows);
    const F = foci(S[ri - 1]);
    const L = rows[ri].lock;
    const r = [];
    const three = is3D(rows); // (3D: the x residual too)
    for (const n of [1, 2]) {
      if (!L[`f${n}`]) continue;
      if (L[`f${n}`].at === 'inf') {
        // a paraboloid (k = −1) whose axis lies along the collimated beam: the one arriving (then it is the object at
        // infinity), or a direction held for the beam leaving (u, in the surface's own space). A paraboloid at an angle to
        // a collimated beam doesn't image it to a point, so the axis is part of the condition, not just k.
        const s = S[ri - 1];
        const sc = s.c ? 1 / Math.abs(s.c) : NaN;
        r.push(s.c ? (s.k + 1) * sc : NaN);
        const tg = L[`f${n}`];
        const u = tg.ride
          ? add(fromRide(S, ri - 1, tg.ride), s.P, -1)
          : (tg.u ?? (inFocus(S, ri - 1) ? null : ri > 1 ? S[ri - 2].uOut : [0, 0, 1]));
        if (u) {
          const x = cross(s.ez, u.length === 3 ? u : [0, ...u]);
          r.push(...(three ? x : [x[0]]).map(v => v * sc));
        }
        continue;
      }
      const Q = lockPoint(S, L[`f${n}`], ri - 1);
      const f = F[n - 1];
      r.push(
        ...(Q && f
          ? three
            ? [f[0] - Q[0], f[1] - Q[1], f[2] - Q[2]]
            : [f[1] - Q[1], f[2] - Q[2]]
          : three
            ? [NaN, NaN, NaN]
            : [NaN, NaN]),
      );
    }
    return r;
  }

  /** Jacobian columns of lockRes by central differences, one per key, each per unit of the value (R: of curvature). */
  function lockJac(rows, ri, keys) {
    return keys.map(k => {
      const x = vget(rows, ri, k);
      const h =
        k === 'R'
          ? 1e-7 * Math.max(Math.abs(x), 1e-6)
          : k === 'k'
            ? 1e-7 * Math.max(1, Math.abs(x))
            : 1e-6 * Math.max(1, Math.abs(x));
      vset(rows, ri, k, x + h);
      const a = lockRes(rows, ri);
      vset(rows, ri, k, x - h);
      const b = lockRes(rows, ri);
      vset(rows, ri, k, x);
      return a.map((v, i) => (v - b[i]) / (2 * h));
    });
  }

  /** Hold row ri's pinned foci by varying lock.vary: Levenberg–Marquardt on lockRes. With more values than the pins need,
   *  the damping keeps each step small in every direction, so the values change as little as possible (from where they are). Leaves the values alone when the locks
   *  already hold (stable undo snapshots). On failure (no exact solution with these values) restores them and returns false. */
  function holdFoci(rows, ri) {
    const keys = rows[ri].lock.vary;
    const norm = r => Math.hypot(...r);
    let r = lockRes(rows, ri);
    let f = norm(r);
    const size = Math.max(1, ...build(rows).flatMap(s => s.P.map(Math.abs)));
    const tol = 1e-11 * size;
    const ok = () => f < 1e-8 * size;
    if (!keys.length || f < tol) return ok();
    const before = structuredClone(rows[ri]);
    const undo = () => {
      for (const k of Object.keys(rows[ri])) if (!(k in before)) delete rows[ri][k];
      Object.assign(rows[ri], before);
    };
    if (conjugateMirror(rows, ri)) {
      r = lockRes(rows, ri);
      f = norm(r);
      if (f < tol) return true;
    } // both foci on points: solved outright
    const x0 = keys.map(k => vget(rows, ri, k));
    const set = x => keys.forEach((k, i) => vset(rows, ri, k, x[i]));
    let x = x0;
    let λ = 1e-3;
    for (let it = 0; it < 80 && f > tol; it++) {
      const J = lockJac(rows, ri, keys);
      const A = J.map(a => J.map(b => dot2(a, b)));
      let better = false;
      for (let tr = 0; tr < 14 && !better; tr++, λ *= 8) {
        // damped normal equations as least squares over augmented rows
        const eq = [
          ...r.map((v, i) => [J.map(c => c[i]), -v]),
          ...keys.map((_, j) => [keys.map((_, m) => (m === j ? Math.sqrt(λ * (A[j][j] || 1e-12)) : 0)), 0]),
        ];
        const xn = lstsq(eq).map((d, j) => x[j] + d);
        set(xn);
        const rn = lockRes(rows, ri);
        const fn = norm(rn);
        if (fn < f) {
          [x, r, f, better] = [xn, rn, fn, true];
          λ = Math.max(λ / 64, 1e-9);
        } // (a floor: with more values than needed, the smallest step)
      }
      if (!better) break;
    }
    if (ok()) {
      set(x);
      return true;
    }
    undo();
    return false;
  }

  /** A mirror with both foci pinned to points, varying R, k, off-axis and tilt (the stigmatic pair), solved outright: the conic
   *  with those foci through the axis hit point P (which none of these move) is an ellipse when the beam really diverges from
   *  F1 and converges to F2, or neither, and a hyperbola when one of them is virtual (2a = r1 + r2, or |r1 − r2|). Whether the
   *  image is real is kept from the current layout (the outgoing beam heading for F2), so a drag stays on one branch; when P
   *  lies on the hyperbola's branch about F2, the two pins swap (F1 is the focus nearer the vertex). The off-axis becomes a
   *  normal angle (oa 'angle'), so the segment can sit anywhere on an ellipse. From degenerate starts (a sphere, F1 = F2) this
   *  is what least squares can't do: the parent axis has to turn to wherever F2 goes. Returns false (nothing changed) when it
   *  doesn't apply (a pivot, a refracting surface, a point at infinity or on P, asphere terms or a toroid's Rx, which a
   *  segment placed by angle would ignore: see offAxisAs). */
  function conjugateMirror(rows, ri) {
    const r = rows[ri];
    const L = r.lock;
    const vary = L?.vary ?? [];
    const three = is3D(rows); // 3D: the pose takes tiltY and clock too
    if (
      r.type !== 'mirror' ||
      r.pivot ||
      !Optics.bare(r) ||
      !L.f1 ||
      !L.f2 ||
      !['R', 'k', 'd', 'tilt', ...(three ? ['tiltY', 'clock'] : [])].every(k => vary.includes(k))
    )
      return false;
    const S = build(rows);
    const s = S[ri - 1];
    const P = s.P;
    const u = ri > 1 ? S[ri - 2].uOut : [0, 0, 1];
    const A = lockPoint(S, L.f1, ri - 1);
    const B = lockPoint(S, L.f2, ri - 1);
    if (!A || !B || ![...A, ...B, ...P].every(isFinite)) return false;
    const r1 = Math.hypot(...add(P, A, -1));
    const r2 = Math.hypot(...add(P, B, -1));
    const size = Math.max(1, r1, r2);
    if (r1 < 1e-9 * size || r2 < 1e-9 * size) return false;
    const real1 = dot(add(P, A, -1), u) > 0;
    const real2 = dot(s.uOut, add(B, P, -1)) > 0 || Math.hypot(...add(A, B, -1)) < 1e-9 * size;
    const ell = real1 === real2;
    const a = ell ? (r1 + r2) / 2 : Math.abs(r1 - r2) / 2;
    let [F1, F2] = [A, B];
    if (!ell && r1 > r2) {
      [F1, F2] = [B, A];
      [L.f1, L.f2] = [L.f2, L.f1];
    } // P is on the branch about F2: it becomes the nearer focus
    const D = add(F2, F1, -1);
    const c = Math.hypot(...D) / 2;
    const C = add(F1, D, 0.5);
    const e = c / a;
    if (!(a > 0) || Math.abs(e - 1) < 1e-9) return false;
    const eh = c ? D.map(v => v / (2 * c)) : u.map(v => -v); // F1 → F2 (a sphere: its axis along the incoming beam, reversed)
    const V = add(C, eh, -a);
    const R = ell ? a * (1 - e * e) : a * (e * e - 1);
    const ez0 = ell ? eh : eh.map(v => -v);
    if (three) {
      // the frame: z the parent axis, y toward P; of the 4 ways to write it, the nearest
      const Fin = [s.exIn, s.eyIn, s.uIn];
      const prev = [r.tilt, r.tiltY || 0, r.clock || 0];
      const q = add(P, V, -1);
      const k = -e * e;
      const best = [
        [R, ez0],
        [-R, ez0.map(v => -v)],
      ]
        .flatMap(([Rr, ez]) => {
          const w = add(q, ez, -dot(q, ez));
          const m = Math.hypot(...w);
          const ey0 = m > 1e-12 * size ? w.map(v => v / m) : unit(add(s.ey, ez, -dot(s.ey, ez)));
          return [1, -1].map(sg => {
            const ey = ey0.map(v => sg * v);
            const F = [cross(ey, ez), ey, ez];
            const ang = euler(
              Fin.map(f => F.map(g => dot(f, g))),
              prev,
            );
            return {
              Rr,
              ang,
              th: angleAt(1 / Rr, k, dot(q, ey), dot(q, ez)),
              cost: ang.reduce((t, x, i) => t + Math.abs(x - prev[i]), 0),
            };
          });
        })
        .filter(o => isFinite(o.th))
        .sort((a, b) => a.cost - b.cost)[0];
      if (!best) return false;
      const [tilt, tiltY, clock] = best.ang;
      const z = v => (Math.abs(v) < 1e-12 ? 0 : v);
      Object.assign(r, { R: best.Rr, k, tilt, tiltY: z(tiltY), clock: z(clock), d: best.th, oa: 'angle' });
      return true;
    }
    const cur = r.tilt;
    const opts = [
      [R, ez0],
      [-R, ez0.map(v => -v)],
    ].map(([Rr, ez]) => {
      // two ways to write it: keep the tilt nearer the current
      const tilt = cur + ((((angle(ez) - angle(u) - cur) % 360) + 540) % 360) - 180;
      return { Rr, ez, tilt, V };
    });
    const o = Math.abs(opts[0].tilt - cur) <= Math.abs(opts[1].tilt - cur) ? opts[0] : opts[1];
    const ey = [0, o.ez[2], -o.ez[1]];
    const q = add(P, o.V, -1);
    const k = -e * e;
    const th = angleAt(1 / o.Rr, k, dot(q, ey), dot(q, o.ez));
    if (!isFinite(th)) return false;
    Object.assign(r, { R: o.Rr, k, tilt: o.tilt, d: th, oa: 'angle' });
    return true;
  }

  const dot2 = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);

  /** Which of row ri's values may vary together to hold its locks: every one that can move a pinned focus at all (keep);
   *  zero lists those that can't. Values that move the foci the same way as others already listed (Gram–Schmidt on the
   *  normalised Jacobian columns, in the priority order `keys`, newest first) are still kept but also listed in spare: with
   *  more values than the pins need (R, k and off-axis with one focus pinned, say), holdFoci makes the smallest change that
   *  holds them, so they all follow a drag together. With no focus pinned, everything is kept. Returns {keep, zero, spare}. */
  function varyPick(rows, ri, keys) {
    const R = structuredClone(rows);
    const L = R[ri].lock;
    if (!L?.f1 && !L?.f2) return { keep: keys, zero: [], spare: [] };
    const basis = [];
    const keep = [];
    const zero = [];
    const spare = [];
    lockJac(R, ri, keys).forEach((c, j) => {
      const scale =
        keys[j] === 'R' ? 1e-2 * Math.max(Math.abs(vget(R, ri, 'R')), 1e-4) : keys[j] === 'k' ? 0.1 : 1; // a typical change
      let v = c.map(x => (isFinite(x) ? x * scale : 0));
      let m = Math.hypot(...v);
      if (m < 1e-7) return zero.push(keys[j]);
      v = v.map(x => x / m);
      for (const b of basis) {
        const d = dot2(v, b);
        v = v.map((x, i) => x - d * b[i]);
      }
      if ((m = Math.hypot(...v)) > 1e-4) basis.push(v.map(x => x / m));
      else spare.push(keys[j]);
      keep.push(keys[j]);
    });
    return { keep, zero, spare };
  }

  /** Asphere terms, freeform terms, a toroid's radius of rotation (and, with refocus, the distance into the last surface)
   *  that minimise the spot on the last surface over every field and wavelength, each about its own centroid (so a
   *  spectrum or lateral colour is kept). Damped least squares (Levenberg–Marquardt) on hexapolar pupil rays. The spot's
   *  size: `by` 'rms' (the default) or 'fwhm', `along` 'r' (round: the RMS radius, the default), 'x' or 'y' (the last
   *  surface's), or 'e', the dispersion (each bundle's: where its chief ray walks as λ changes, from λ ± 10⁻⁴ λ, held as it
   *  is at the start; an error where it hardly walks). RMS along a direction: of the rays' spread along it; FWHM (along x, y
   *  or e only): each bundle's line spread function's, as the Spot tab measures it (spotsVsLam's fw, without diffraction)
   *  but smooth (fwhmKDE), the merit Σ FWHM², its bandwidth held through each step's derivatives.
   *  vary: [{ ri, p, ff, rx, ry, k, d, lim }]: row ri's terms of powers p (e.g. [3, 4, 5]; a toroid's are its y–z curve's), or
   *  { ri, n } its first n even ones (A4, A6, …); ff: its freeform's terms (keys of row.ff.c: 'i,j' or Noll j; see ffKeys),
   *  each scaled as the sag it adds at the beam's edge about the freeform's centre; rx: its radius of rotation too (a
   *  toroid's: varied as the curvature 1/Rx, which passes through 0, flat across); ry: its radius R too (a toroid's y–z
   *  curve's, the curvature in y; as 1/R, likewise), not one a solve or a lock owns; k: its conic constant too (a curved
   *  surface's, not owned either; scaled as the sag it adds at the beam's edge, c³h⁴/8 a unit; with hold, off its axis, only
   *  with R, solved from it so the slope where the axis ray lands is kept), which a plain conic can use to make up for
   *  what the optics before it add (a plate in a beam that isn’t collimated); d: its off-axis distance (a height; not with hold);
   *  lim { R, Rx, k, d: [lo, hi] }: bounds on those (a step past one is refused).
   *  hold: the axis ray's path is kept (each varied surface's slope where it lands; see below), so the surfaces after, and
   *  the focal plane, don't move (with refocus, but along the beam).
   *  configs: [{ rows, fields, lambdas }] other configurations measured with this one (fields and wavelengths default to
   *  these), their rows as configRows gives them: a row with this one's id (else at its index) shares what varies here. Each
   *  is placed along its own axis ray, or, with fixedHardware, its rows that this one has are put where this one's are in
   *  the room (poseOf, placeRow): the same optics met by another beam (a Wollaston's two polarisations); but for those in
   *  its `own` (row ids), which keep their place on its own beam (rows that follow their beam, in a design with fixed
   *  hardware: a detector refocused for each).
   *  lost: 'refuse' (the default: a step that loses a ray is refused) or 'penalty' (a lost ray adds lostW, default the
   *  starting RMS, to its bundle's residuals, so a start near clipping can still move). Rays lost at the start are left out.
   *  For spectrographs: across { w, t } (or a number, w with t = 0): each bundle adds w × (its RMS spread across the
   *  direction measured − t, mm, when positive), so a merit along a direction can't narrow the line by smearing it
   *  sideways (into a Wollaston's other beam); units 'R' (along 'e' only): each bundle's residuals over λ |dx/dλ|, so a
   *  FWHM counts as 1/R, its resolution elements, and every wavelength alike however far apart the spectrum spreads it;
   *  weights: each wavelength's weight (an array by lambdas, or { λ: w }); retilt: the last surface's tilt and tiltY (deg)
   *  vary too, a detector following a tilted focal surface (with fixedHardware, the others' follow it).
   *  by 'wfe': the RMS wavefront error (waves) of the beam arriving at row wfeAt (default: the last) instead, as the WFE tab
   *  measures it (wavefront: each ray's OPD from the best-fit sphere, piston and tilt, fitted at whichever end of the
   *  stretch the beam was wider at the start); over each bundle's Gaussian quadrature, about its weighted mean. Round only
   *  (no along, across or units 'R'); rays need only get to that surface. hold, lim, weights, configs and lost alike.
   *  Terms that duplicate others varied on the same surface aren't varied: with its freeform, its asphere terms; with its
   *  R (a toroid's, or a round surface's) or a toroid's Rx, one of the freeform's second-order terms each; with its terms
   *  or freeform, its k (listed in `fixed`: [{ ri, asph, ff, k }]).
   *  Leaves rows as they are; returns { rows, configs (theirs, as measured), before, after, along, by, units, lost, fixed }
   *  (the RMS radius or spread, or the FWHMs' RMS over the bundles, of the rays that arrive, in mm, or with units 'R' in
   *  1/R, or by 'wfe' the RMS WFE in waves (units 'waves'); weighted; across and lost penalties left out; lost: how many
   *  don't). */
  function optimizeAsph(
    rows,
    {
      vary,
      fields = [0],
      lambdas,
      lambda = 0.55,
      refocus = false,
      hold = false,
      iters = 60,
      along = 'r',
      by = 'rms',
      configs = [],
      fixedHardware = false,
      lost = 'refuse',
      lostW,
      across = 0,
      units = 'mm',
      weights,
      retilt = false,
      wfeAt,
    },
  ) {
    if (!['r', 'x', 'y', 'e'].includes(along)) throw new Error(`no direction '${along}'`);
    if (!['rms', 'fwhm', 'wfe'].includes(by)) throw new Error(`no measure '${by}'`);
    const wfe = by === 'wfe';
    if (wfe && (along !== 'r' || units !== 'mm' || across))
      throw new Error('the wavefront error is round: no direction, units or across');
    if (by === 'fwhm' && along === 'r') throw new Error('FWHM is along x, y or the dispersion');
    if (lost !== 'refuse' && lost !== 'penalty') throw new Error(`no way '${lost}' with lost rays`);
    if (units !== 'mm' && units !== 'R') throw new Error(`no units '${units}'`);
    if (units === 'R' && along !== 'e') throw new Error('per resolution element (units R) is along the dispersion only');
    const acrossW = typeof across === 'number' ? across : (across?.w ?? 0);
    const acrossT = typeof across === 'number' ? 0 : (across?.t ?? 0);
    const R = structuredClone(rows);
    const S0 = build(R);
    if (S0.dp) throw new Error('not for a double pass');
    const a = R[0].ap;
    const P = [[0, 0]];
    for (let k = 1; k <= 5; k++)
      for (let j = 0; j < 6 * k; j++) {
        const t = (Math.PI * j) / (3 * k);
        P.push([((a * k) / 5) * Math.cos(t), ((a * k) / 5) * Math.sin(t)]);
      }
    const Ls = lambdas?.length ? lambdas : [lambda];
    const last = R.length - 2; // (the last surface, in S)
    // the configurations: this one, then the others, each with the index of each of this one's rows in its own (or −1)
    const C = [
      { rows: R, fields, lambdas: Ls, at: R.map((_, i) => i) },
      ...configs.map(c => ({
        orig: c.rows,
        own: new Set(c.own ?? []),
        rows: structuredClone(c.rows),
        fields: c.fields ?? fields,
        lambdas: c.lambdas?.length ? c.lambdas : Ls,
        at: R.map((r, i) =>
          r.id !== undefined ? c.rows.findIndex(q => q.id === r.id) : i < c.rows.length ? i : -1,
        ),
      })),
    ];
    const pen = lost === 'penalty';
    // by 'wfe': the row whose arriving beam is measured; each configuration's rays need only get through it (n surfaces)
    const wri = wfeAt ?? R.length - 1;
    if (wfe) {
      if (!(Number.isInteger(wri) && wri >= 1 && wri < R.length)) throw new Error(`no surface ${wri}`);
      if (!vary.some(v => v.ri < wri)) throw new Error(`nothing varied comes before surface ${wri}`);
      if (C.some(c => !(c.at[wri] > 1))) throw new Error(`a configuration doesn’t have surface ${wri}`);
    }
    const upto = k => (wfe ? C[k].at[wri] : C[k].rows.length - 1);
    // what varies here, shared with the others; with fixedHardware, each other's shared rows then put where this one's are
    const shared = vary.flatMap(({ ri, d, k }) => [
      ...['asph', 'ff', 'R', 'Rx'].map(k => [ri, k]),
      ...(d ? [[ri, 'd']] : []),
      ...(k ? [[ri, 'k']] : []),
    ]);
    const place = () => {
      const S = build(R);
      return C.map((c, k) => {
        if (!k) return { rows: R, S };
        const rs = (c.rows = structuredClone(c.orig));
        for (const [ri, key] of shared) {
          const j = c.at[ri];
          if (j < 1) continue;
          if (R[ri][key] === undefined) delete rs[j][key];
          else rs[j][key] = structuredClone(R[ri][key]);
        }
        if (refocus && c.at[last + 1] > 0) rs[c.at[last + 1] - 1].t = R[last].t;
        if (fixedHardware)
          for (let ri = 1; ri < R.length; ri++)
            if (c.at[ri] > 0 && !c.own.has(rs[c.at[ri]].id) && !placeRow(rs, c.at[ri], poseOf(S[ri - 1])))
              return null;
        return { rows: rs, S: build(rs) };
      });
    };
    const bundles = C.flatMap((c, k) => c.fields.flatMap(f => c.lambdas.map(l => ({ c: k, f, l }))));
    const sys0 = place();
    if (sys0.some(q => !q)) throw new Error('a configuration can’t be put where this one’s optics are');
    // each bundle's pupil points that get there at the start: keep, the hexapolar pattern (profiles for FWHM and the RMS
    // stage that starts it, beam radii, a lost chief ray's stand-in); keepQ, Gaussian quadrature ([x, y, w]) for an RMS
    // merit, exact where the hexapolar pattern's rim ring weighs the edge ~15% too much (6 rings for the WFE: with piston
    // and focus taken out, 4 radii are zeroed by A4–A10 in many ways, none the true optimum)
    const arrive = Ps =>
      bundles.map(({ c, f, l }) => {
        const { rows: rs, S } = sys0[c];
        const Sl = atWavelength(S, rs, l, lambda);
        return Ps.filter(([x, y]) => trace(Sl, x, y, f, upto(c)).length === upto(c));
      });
    const keep = arrive(P);
    const keepQ = arrive(Optics.gaussPupil(a, wfe ? 6 : 4));
    // by 'wfe': each bundle's arriving states (null: lost) and where its wavefront is fitted: at the start of the stretch
    // into the surface or its end, whichever the beam was wider at to begin with (wavefrontAt's choice, then held, so a
    // step can't flip it)
    const waveIn = (S, Sl, n, K, f) => {
      const j = n - 1;
      const A = S[j - 1].P;
      const u = S[j - 1].uOut;
      const rs = K.map(([x, y]) => {
        const r = trace(Sl, x, y, f, n);
        return r.length === n ? r[j - 1] : null;
      });
      return { rs, A, u, l: dot(add(S[j].P, A, -1), u) };
    };
    const wEnd = !wfe
      ? []
      : bundles.map(({ c, f, l }, b) => {
          const { rows: rs, S } = sys0[c];
          const w = waveIn(S, atWavelength(S, rs, l, lambda), upto(c), keepQ[b], f);
          const q = Optics.wavefrontAt(w.rs, w.A, w.u, w.l);
          if (!q) throw new Error('rays lost');
          return q.s0 > 0;
        });
    // the direction each bundle is measured along (none: round)
    const dmag = [];
    const dir = bundles.map(({ c: ci, f, l }, b) => {
      if (along !== 'e') return { x: [1, 0], y: [0, 1] }[along] ?? null;
      const { rows: rs, S } = sys0[ci];
      const c = [-1, 1].map(k => {
        const Sk = atWavelength(S, rs, l * (1 + k * 1e-4), lambda);
        const ch = trace(Sk, 0, 0, f);
        if (ch.length === S.length) return ch.at(-1).loc;
        const q = keep[b]
          .map(([x, y]) => trace(Sk, x, y, f))
          .filter(t => t.length === S.length)
          .map(t => t.at(-1).loc);
        return q.length && [0, 1].map(i => q.reduce((s, p) => s + p[i], 0) / q.length);
      });
      if (!c[0] || !c[1]) throw new Error('rays lost');
      const D = [0, 1].map(i => (c[1][i] - c[0][i]) / (2e-4 * l)); // (mm/µm)
      const m = Math.hypot(...D);
      if (!(m > 1e-4)) throw new Error('no dispersion on the last surface to measure along');
      dmag[b] = m;
      return D.map(v => v / m);
    });
    // each bundle's residuals scaled: by its wavelength's weight, and with units 'R' by 1/(λ |dx/dλ|), so each is in
    // resolution elements (FWHM/(λ D) = 1/R): wavelengths with little dispersion count as much as the rest
    const scale = bundles.map(({ c, l }, b) => {
      const w = Array.isArray(weights) ? (weights[C[c].lambdas.indexOf(l)] ?? 1) : (weights?.[l] ?? 1);
      return units === 'R' ? w / (l * dmag[b]) : w;
    });
    // each term scaled by its surface's beam radius, as the sag it adds there (so the steps are alike): about the parent's
    // axis for the terms, about the freeform's centre for its terms
    const beamOn = (ri, cen) => {
      const s = S0[ri - 1];
      const rs = bundles.flatMap(({ c, f }, b) =>
        c ? [] : keep[b].map(([x, y]) => trace(S0, x, y, f)[ri - 1]).filter(Boolean),
      );
      return Math.max(...rs.map(r => cen(r.loc[0], r.loc[1] + (s.seg ? 0 : s.d))), 1e-3);
    };
    const h = vary.map(({ ri }) => beamOn(ri, Math.hypot));
    for (const { ri, rx, ry, ff, d, k } of vary) {
      if (rx && typeof R[ri].Rx !== 'number') throw new Error(`surface ${ri} is not a toroid`);
      if (k && (!R[ri].R || R[ri].type === 'paraxial' || R[ri].solve?.k || R[ri].lock?.vary?.includes('k')))
        throw new Error(`the conic constant of surface ${ri} can’t vary (flat, solved or locked)`);
      if (ry && (R[ri].solve?.R || R[ri].lock?.vary?.includes('R')))
        throw new Error(`the radius of surface ${ri} is solved or locked`);
      if (ff?.length && !R[ri].ff) throw new Error(`surface ${ri} has no freeform`);
      if (ff?.length && (R[ri].oa === 'angle' || R[ri].type === 'paraxial'))
        throw new Error(`surface ${ri} can’t take a freeform`);
      if (d && (hold || R[ri].oa === 'angle' || R[ri].solve?.d || R[ri].lock?.vary?.includes('d')))
        throw new Error(
          `the off-axis distance of surface ${ri} can’t vary${hold ? ' while the focal plane is kept' : ''}`,
        );
      R[ri].asph = asphTerms(R[ri].asph); // (as { p: a })
      if (R[ri].ff) R[ri].ff = { ...R[ri].ff, c: { ...R[ri].ff.c } };
    }
    // hold: a freeform's piston and tilt terms are solved (ffHold), not varied
    const lowFF = (ri, k) => {
      const t = R[ri].ff?.type;
      return hold && (t === 'zern' ? ['1', '2', '3'] : ['0,0', '1,0', '0,1']).includes(String(k));
    };
    // terms that duplicate others varied on the same surface are left as they are (`fixed` in the result), so no shape has
    // two names (a step along one and back along the other costs nothing, and they wander off in opposite directions):
    // with its freeform varied, a surface's asphere terms (the polynomial spans an even one exactly, about any centre, and
    // an odd one nearly, off its axis); with a toroid's R or Rx varied too, for each, the freeform's second-order term
    // that curvature moves most (fitted over the freeform's disc: what remains spans the same quadratics with it); with
    // its terms or freeform varied, its k (what it adds over the beam, c³r⁴/8 at first, is theirs too: A4's, about the axis)
    const fixed = [];
    vary = vary.map(v => {
      const { ri, ff } = v;
      const out = { ...v };
      const f = { ri };
      const ps = v.p ?? Array.from({ length: v.n ?? 0 }, (_, i) => 2 * i + 4);
      if (v.k && (ff?.length || ps.length)) [f.k, out.k] = [true, false];
      if (!ff?.length) {
        if (f.k) fixed.push(f);
        return out;
      }
      if (ps.length) [f.asph, out.p, out.n] = [ps, [], 0];
      const type = R[ri].ff.type;
      const isTor = typeof R[ri].Rx === 'number';
      let quad = ff.filter(k => ffOrder(type, k) === 2);
      // (R: y², a round surface's x² + y²; Rx: x²; in the parent's frame)
      const curv = [...(v.ry ? [[isTor ? 0 : 1, 1]] : []), ...(v.rx ? [[1, 0]] : [])];
      if (curv.length && quad.length) {
        const Fk = k => ffBuild({ ...R[ri].ff, c: { [k]: 1 } }, R[ri].d);
        const { x0, y0, Rn } = Fk(ff[0]);
        const pts = [];
        for (let i = -4; i <= 4; i++)
          for (let j = -4; j <= 4; j++) if (i * i + j * j <= 16) pts.push([x0 + (Rn * i) / 4, y0 + (Rn * j) / 4]);
        const val = new Map(quad.map(k => [k, (F => pts.map(([x, y]) => ffEval(F, x, y)[0]))(Fk(k))]));
        const drop = [];
        for (const [ax, ay] of curv) {
          if (!quad.length) break;
          const c = lstsq(
            pts.map(([x, y], m) => [
              [1, (x - x0) / Rn, (y - y0) / Rn, ...quad.map(k => val.get(k)[m])],
              (ax * x * x + ay * y * y) / (Rn * Rn),
            ]),
          )
            .slice(3)
            .map(Math.abs);
          const m = c.indexOf(Math.max(...c));
          if (!(c[m] > 1e-9)) continue;
          drop.push(quad[m]);
          quad = quad.filter((_, i) => i !== m);
        }
        if (drop.length) [f.ff, out.ff] = [drop, ff.filter(k => !drop.includes(k))];
      }
      if (f.asph || f.ff || f.k) fixed.push(f);
      return out;
    });
    // each scaled as the sag it adds at the beam's edge there: aₚ hᵖ, a freeform term's (h′/Rn)ⁿ (h′ about its centre; n its
    // order), and (1/Rx) h², (1/R) h², k |c|³h⁴/8; d by itself
    const keys = vary.flatMap(({ ri, p, n, ff, rx, ry, k, d }, v) => {
      const F = S0[ri - 1].F ?? ffBuild({ ...R[ri].ff, type: 'xy', c: { '0,0': 1 } }, R[ri].d); // (its centre and radius)
      const hf = ff?.length ? beamOn(ri, (x, y) => Math.hypot(x - F.x0, y - F.y0)) / F.Rn : 1;
      return [
        ...(p ?? Array.from({ length: n ?? 0 }, (_, i) => 2 * i + 4)).map(p => ({ ri, p, sc: h[v] ** p })),
        ...(ff ?? [])
          .filter(k => !lowFF(ri, k))
          .map(k => ({ ri, ff: String(k), sc: hf ** Math.max(1, ffOrder(R[ri].ff.type, k)) })),
        ...(rx ? [{ ri, rx, sc: h[v] ** 2 }] : []),
        ...(ry ? [{ ri, ry, sc: h[v] ** 2 }] : []),
        ...(k ? [{ ri, k, sc: (Math.abs(1 / R[ri].R) ** 3 * h[v] ** 4) / 8 }] : []),
        ...(d ? [{ ri, d, sc: 1 }] : []),
      ];
    });
    // hold: each surface keeps its slope where the axis ray meets it (y = d, the segment's centre), so the ray takes the
    // same path and every surface after it (the focal plane among them) stays where it is; otherwise terms on an
    // off-axis segment tilt it there and re-aim everything after. Its lowest varied power q is solved from the others:
    // the conic's slope (its R varied: c|d|/√(1 − (1+k)c²d²)) + Σ p aₚ |d|ᵖ⁻¹ kept as it was. (Its sag there, and a
    // toroid's Rx, don't move the ray: the segment's centre is put on it, and across, in x, it has no slope.) With R varied
    // but no terms, nothing can keep that slope: R is held too; with R and k varied, R is solved from k to keep it (with no
    // terms or freeform, the conic's alone: c d/√(1 − (1+k)c²d²) = s, so c = s/(d √(1 + s²(1+k)))). A freeform keeps its own sag and slopes there (its piston
    // and tilt terms solved: see ffHold); about its own centre, the default, its terms from order 2 have none there anyway.
    const dep = new Map(); // the solved key → { ks: the others, w: p → the slope per unit term, cs: the conic's, g: Σ to keep }
    const ffHeld = new Map(); // ri → the freeform's [sag, ∂x, ∂y] where the axis ray lands, to keep
    const ffConic = new Map(); // ri → its conic's change of slope there (R varied, no terms: the freeform makes up for it)
    const rOfK = new Map(); // R's key → { ri, d, s: the conic's slope to keep } (R and k varied, no terms)
    if (hold)
      for (const { ri, ff } of vary) {
        if (ff?.length) ffHeld.set(ri, S0[ri - 1].F ? ffHere(S0[ri - 1].F, S0[ri - 1].d) : [0, 0, 0]);
        const d = Math.abs(S0[ri - 1].d);
        const ks = keys.filter(k => k.ri === ri && k.p);
        const ry = keys.some(k => k.ri === ri && k.ry);
        const kv = keys.some(k => k.ri === ri && k.k);
        if (!d || (!ks.length && !ry && !kv)) continue;
        if (!ks.length && ff?.length) {
          // its freeform's tilt in y takes up the conic's change of slope there instead
          const y = S0[ri - 1].d; // (signed: where the axis ray lands)
          const cs = () => {
            const c = R[ri].R ? 1 / R[ri].R : 0;
            return (c * y) / Math.sqrt(1 - (1 + (R[ri].k || 0)) * c * c * y * y);
          };
          const c0 = cs();
          ffConic.set(ri, () => cs() - c0);
          continue;
        }
        if (!ks.length && ry && kv) {
          const c = 1 / R[ri].R;
          rOfK.set(
            keys.find(k => k.ri === ri && k.ry),
            { ri, d, s: (c * d) / Math.sqrt(1 - (1 + (R[ri].k || 0)) * c * c * d * d) },
          );
          continue;
        }
        if (!ks.length)
          throw new Error(
            kv
              ? `keeping the focal plane holds the conic constant of surface ${ri}, off its axis, unless its radius varies too`
              : `keeping the focal plane holds the radius of surface ${ri}, off its axis, unless its terms vary too`,
          );
        const q = ks.reduce((a, b) => (b.p < a.p ? b : a));
        const w = p => p * d ** (p - 1);
        const cs = () => {
          const c = ry && R[ri].R ? 1 / R[ri].R : 0;
          return ry ? (c * d) / Math.sqrt(1 - (1 + (R[ri].k || 0)) * c * c * d * d) : 0;
        };
        const g = cs() + ks.reduce((t, k) => t + w(k.p) * (R[ri].asph[k.p] ?? 0), 0);
        dep.set(q, { ks: ks.filter(k => k !== q), w, cs, g });
      }
    /** Row ri's freeform's piston and tilt terms set so its sag and slopes where the axis ray lands are `want` again:
     *  u = (cos φ x̃ + sin φ ỹ), v = (−sin φ x̃ + cos φ ỹ), so a change (gx, gy) of the slopes is undone by the u, v tilts
     *  Rn (cos φ gx + sin φ gy), Rn (−sin φ gx + cos φ gy) (Z2 = 2u, Z3 = 2v take half), then the sag by the piston. */
    const ffHold = (ri, want) => {
      const ff = R[ri].ff;
      const z = ff.type === 'zern';
      const [k0, kx, ky] = z ? ['1', '2', '3'] : ['0,0', '1,0', '0,1'];
      const at = () => {
        const r = R[ri];
        const base = { c: r.R ? 1 / r.R : 0, k: r.k || 0, A: Optics.asphA(r.asph), tor: typeof r.Rx === 'number' };
        const F = ffBuild(ff, r.d, { ...base, cx: r.Rx ? 1 / r.Rx : 0 });
        return F ? ffHere(F, r.d) : [0, 0, 0];
      };
      const Rn = ff.norm > 0 ? ff.norm : 1;
      const φ = ((ff.rot || 0) * Math.PI) / 180;
      const [co, si] = [Math.cos(φ), Math.sin(φ)];
      let [, gx, gy] = at();
      [gx, gy] = [want[1] - gx, want[2] - gy];
      const f = z ? 0.5 : 1;
      ff.c[kx] = (ff.c[kx] ?? 0) + f * Rn * (co * gx + si * gy);
      ff.c[ky] = (ff.c[ky] ?? 0) + f * Rn * (-si * gx + co * gy);
      ff.c[k0] = (ff.c[k0] ?? 0) + want[0] - at()[0];
    };
    let bad = false;
    const free = keys.filter(k => !dep.has(k) && !rOfK.has(k));
    const val = ({ ri, p, rx, ry, ff, k, d }) =>
      k
        ? (R[ri].k ?? 0)
        : rx
          ? R[ri].Rx
            ? 1 / R[ri].Rx
            : 0
          : ry
            ? R[ri].R
              ? 1 / R[ri].R
              : 0
            : ff
              ? (R[ri].ff.c[ff] ?? 0)
              : d
                ? R[ri].d
                : (R[ri].asph[p] ?? 0);
    // retilt: the last surface's tilt and tiltY (deg) vary too: a detector following a tilted focal surface
    const det = R[last + 1];
    const get = () => [
      ...free.map(k => val(k) * k.sc),
      ...(refocus ? [R[last].t] : []),
      ...(retilt ? [det.tilt ?? 0, det.tiltY ?? 0] : []),
    ];
    const set = x => {
      free.forEach(({ ri, p, rx, ry, ff, k, d, sc }, m) => {
        if (ff) return void (R[ri].ff.c[ff] = x[m] / sc);
        if (k) return void (R[ri].k = x[m] / sc);
        if (d) return void (R[ri].d = x[m] / sc);
        if (!rx && !ry) return void (R[ri].asph[p] = x[m] / sc);
        const cv = x[m] / sc;
        R[ri][rx ? 'Rx' : 'R'] = cv ? 1 / cv : 0;
      });
      bad = false;
      for (const { ri, d, s } of rOfK.values()) {
        const q = 1 + s * s * (1 + (R[ri].k || 0)); // (≤ 0: no conic of that k has that slope there)
        if (q > 0) R[ri].R = (d * Math.sqrt(q)) / s;
        else bad = true;
      }
      for (const [q, { ks, w, cs, g }] of dep)
        R[q.ri].asph[q.p] = (g - cs() - ks.reduce((t, k) => t + w(k.p) * R[k.ri].asph[k.p], 0)) / w(q.p);
      for (const [ri, want] of ffHeld) {
        const dc = ffConic.get(ri)?.() ?? 0;
        ffHold(ri, [want[0], want[1], want[2] - dc]);
      }
      const nf = free.length;
      if (refocus) R[last].t = x[nf];
      if (retilt) [det.tilt, det.tiltY] = x.slice(nf + (refocus ? 1 : 0), nf + (refocus ? 3 : 2));
    };
    // bounds: a step past one is refused (and one that leaves R nothing to solve to)
    const within = () =>
      !bad &&
      vary.every(({ ri, lim }) =>
        Object.entries(lim ?? {}).every(([k, [lo, hi]]) => {
          const v = R[ri][k] ?? 0;
          return !(v < lo) && !(v > hi);
        }),
      );
    // each field and wavelength about its own centroid: where a wavelength lands is the design's (a grating's spectrum,
    // lateral colour), not something for the terms to undo
    // kind: the measure (by); fwhm: bw, the bandwidths to use (held through a step's derivatives), else each bundle's own
    // (out.bw). Lost rays (with the penalty): their places in the residuals hold 0, and each bundle adds W √(its lost)
    let W = 0;
    const res = (bw, kind = by) => {
      if (!within()) return null;
      const sys = place();
      if (sys.some(q => !q)) return null;
      const out = [];
      const extra = [];
      out.bw = [];
      out.lost = 0;
      out.nv = 0;
      for (let b = 0; b < bundles.length; b++) {
        const { rows: rs, S } = sys[bundles[b].c];
        const Sl = atWavelength(S, rs, bundles[b].l, lambda);
        if (kind === 'wfe') {
          // each ray's OPD (waves) from the fitted sphere, about the weighted mean (piston in the quadrature's measure)
          const { rs: ws, A, u, l } = waveIn(S, Sl, upto(bundles[b].c), keepQ[b], bundles[b].f);
          const ok = ws.filter(Boolean);
          if (!pen && ok.length < ws.length) return null;
          if (ok.length < 5) return null;
          const opd = Optics.wavefront(ok, add(A, u, wEnd[b] ? l : 0), u).opd.map(
            v => v / (bundles[b].l * 1e-3),
          );
          let m = 0;
          const wv = ws.map(r => (r ? opd[m++] : null));
          const w = keepQ[b].map((q, i) => (ws[i] ? q[2] : 0));
          const Wt = w.reduce((s, v) => s + v, 0);
          const mean = wv.reduce((s, v, i) => s + (v === null ? 0 : w[i] * v), 0) / Wt;
          const nl = ws.length - ok.length;
          out.lost += nl;
          if (pen) extra.push(W * Math.sqrt(nl));
          wv.forEach((v, i) =>
            out.push(v === null ? 0 : scale[b] * Math.sqrt((w[i] * ok.length) / Wt) * (v - mean)),
          );
          out.nv += ok.length;
          continue;
        }
        const pts = [];
        const K = kind === 'rms' && by === 'rms' ? keepQ[b] : keep[b]; // (FWHM's start: the RMS of its own rays)
        for (const [x, y] of K) {
          const r = trace(Sl, x, y, bundles[b].f);
          if (r.length === S.length) pts.push(r.at(-1).loc);
          else if (!pen) return null;
          else pts.push(null);
        }
        const ok = pts.filter(Boolean);
        const nl = pts.length - ok.length;
        out.lost += nl;
        if (pen) extra.push(W * Math.sqrt(nl));
        // weights (the quadrature's; 1 for the hexapolar pattern) of the rays that got there, and each residual's factor
        // √(w n / Σw), so the sum of squares is n times the weighted mean square, as nv counts them
        const w = K.map((q, m) => (pts[m] ? (q[2] ?? 1) : 0));
        const Wt = w.reduce((s, v) => s + v, 0);
        const fac = w.map(v => (Wt ? Math.sqrt((v * ok.length) / Wt) : 0));
        const c = Wt ? [0, 1].map(k => pts.reduce((s, p, m) => s + (p ? w[m] * p[k] : 0), 0) / Wt) : [0, 0];
        const v = dir[b];
        if (!v) {
          pts.forEach((p, m) => out.push(p ? fac[m] * (p[0] - c[0]) : 0, p ? fac[m] * (p[1] - c[1]) : 0));
          out.nv += 2 * ok.length;
          continue;
        }
        const k = scale[b];
        const ua = pts.map(p => (p ? (p[0] - c[0]) * v[0] + (p[1] - c[1]) * v[1] : 0));
        const u = ua.filter((_, m) => pts[m]);
        // across: the RMS spread across the direction measured, past acrossT (mm), times acrossW, one more residual a
        // bundle (so a merit along the dispersion can't narrow the line by smearing it sideways, e.g. into a Wollaston's
        // other beam); kept out of the reported size
        if (acrossW && ok.length) {
          const wv = pts.map(p => (p ? -(p[0] - c[0]) * v[1] + (p[1] - c[1]) * v[0] : 0));
          const across = Math.sqrt(wv.reduce((a, x, m) => a + w[m] * x * x, 0) / Wt);
          extra.push(acrossW * k * Math.max(0, across - acrossT));
        }
        if (kind === 'rms') {
          pts.forEach((p, m) => out.push(p ? k * fac[m] * ua[m] : 0));
          out.nv += ok.length;
          continue;
        }
        const s = bw ? bw[b] : ok.length > 1 ? bandwidth(u) : 1;
        out.bw.push(s);
        out.push(ok.length > 1 ? k * fwhmKDE(u, s) : 0);
        out.nv++;
      }
      out.np = extra.length;
      out.push(...extra);
      return out;
    };
    const cost = r => (r ? r.reduce((s, v) => s + v * v, 0) : Infinity);
    const rms = r => {
      const m = r.slice(0, r.length - (r.np ?? 0));
      return Math.sqrt(((along === 'r' && !wfe ? 2 : 1) * cost(m)) / Math.max(1, r.nv ?? m.length));
    };
    let x = get();
    const r0 = res();
    if (!r0) throw new Error('rays lost');
    const before = rms(r0);
    W = lostW ?? Math.max(before, 1e-6);
    // from x, one measure's damped least squares; leaves x, and the rows, at its minimum
    const lm = kind => {
      let r = res(null, kind);
      let mu = 1e-3;
      for (let it = 0; it < iters; it++) {
        const d = 1e-6;
        const bw = kind === 'fwhm' ? r.bw : null; // (held: the derivatives are the profile's, not the kernel's)
        const J = x.map((_, m) => {
          const x2 = x.slice();
          x2[m] += d;
          set(x2);
          let r2 = res(bw, kind);
          if (!r2) {
            // (a bound or a lost ray ahead: the difference backward)
            x2[m] -= 2 * d;
            set(x2);
            r2 = res(bw, kind);
            set(x);
            return r2 ? r2.map((v, q) => (r[q] - v) / d) : r.map(() => 0);
          }
          set(x);
          return r2.map((v, q) => (v - r[q]) / d);
        });
        const A = J.map(a => J.map(b => dot2(a, b)));
        const g = J.map(a => dot2(a, r));
        let ok = false;
        while (mu < 1e12) {
          const step = solveLin(
            A.map((row, m) => row.map((v, q) => v + (m === q ? mu * (A[m][m] || 1) : 0))),
            g.map(v => -v),
          );
          const xn = x.map((v, m) => v + step[m]);
          set(xn);
          const rn = res(null, kind);
          if (cost(rn) < cost(r)) {
            ok = cost(r) - cost(rn) > 1e-12 * cost(r);
            [x, r] = [xn, rn];
            mu /= 3;
            break;
          }
          set(x);
          mu *= 4;
        }
        if (!ok) break;
      }
      set(x);
    };
    // FWHM: few residuals (one a bundle) on a rough landscape; from the RMS spread's minimum along the same direction when
    // that is narrower already (a good start, where the profile's core is), then on the FWHMs themselves
    if (by === 'fwhm') {
      const x0 = x;
      lm('rms');
      if (!(cost(res()) < cost(r0))) set((x = x0));
    }
    lm(by);
    const r = res();
    const out = place();
    for (const { ri } of vary) {
      const q = R[ri];
      q.asph = asphRow(asphA(q.asph)); // (no zero terms)
      if (!q.asph) delete q.asph;
    }
    return {
      rows: R,
      configs: out.slice(1).map(q => q.rows),
      before,
      after: rms(r),
      along,
      by,
      units: wfe ? 'waves' : units,
      ...(wfe && { wfeAt: wri }),
      nb: bundles.length,
      lost: r.lost,
      fixed,
    };
  }
  /** Solve the small dense system M x = b (Gaussian elimination, partial pivoting). */
  function solveLin(M, b) {
    const n = b.length;
    const T = M.map((row, i) => [...row, b[i]]);
    for (let i = 0; i < n; i++) {
      const p = T.reduce((m, row, k) => (k >= i && Math.abs(row[i]) > Math.abs(T[m][i]) ? k : m), i);
      [T[i], T[p]] = [T[p], T[i]];
      for (let k = i + 1; k < n; k++) {
        const f = T[k][i] / T[i][i];
        for (let c = i; c <= n; c++) T[k][c] -= f * T[i][c];
      }
    }
    const x = Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--)
      x[i] = (T[i][n] - T[i].slice(i + 1, n).reduce((s, v, k) => s + v * x[i + 1 + k], 0)) / T[i][i];
    return x;
  }

  Object.assign(Optics, {
    optimizeAsph,
    solvesFor,
    applySolves,
    VARY,
    vget,
    vset,
    varies,
    unvary,
    lockPoint,
    lockRes,
    lockJac,
    holdFoci,
    conjugateMirror,
    dot2,
    varyPick,
    unloop,
    rooms,
    placeFlat,
    stigVary,
    realImage,
    unfold,
    fromRide,
    toRide,
    vertexTo,
    poseOf,
    placeRow,
  });
  if (typeof module === 'object') module.exports = Optics;
})(typeof module === 'object' ? require('./analysis.js') : globalThis.Optics);
