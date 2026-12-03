// edit.js — Editing operations on rows: moving, turning and tilting optics while keeping the rest of the design in place.

(function engineEdit(Optics) {
  if (typeof module !== 'object') (Optics.SOURCES ??= []).push(String(engineEdit)); // (extensions' worker rebuilds the engine from these)
  ('use strict');
  const { add, dot, euler, rot, turn, unit, angleAt, atAngle, sag, build, lstsq, unvary, fromRide, toRide } =
    Optics;
  /** Row ri's riding image pin (an image that moves with the mirror), or null. */
  const ridePin = (rows, ri) => [rows[ri]?.lock?.f1, rows[ri]?.lock?.f2].find(t => t?.ride) ?? null;
  /** After an edit that moved surface s by `move` (a function of world points), carry its riding image along: it goes
   *  where the move takes it, as a point (or, at infinity, as a direction). R is the edited rows, S0 the system before. */
  function carryRide(R, S0, s, move) {
    const pin = ridePin(R, s + 1);
    if (!pin) return R;
    const S1 = build(R);
    const Q0 = fromRide(S0, s, pin.ride);
    if (pin.at === 'inf') {
      const D = add(Q0, S0[s].P, -1);
      const D1 = add(move(add(S0[s].P, D)), move(S0[s].P), -1); // the direction, turned as the optic turned
      pin.ride = toRide(S1, s, add(S1[s].P, D1));
    } else pin.ride = toRide(S1, s, move(Q0));
    return R;
  }

  /** Drag surface s: its parent conic moves rigidly by D = Q − P (P its current axis hit point), keeping its orientation.
   *  Nothing upstream changes, so the beam stays where it is. The move along the incoming axis goes into the distance in
   *  (rows[s].t) and the move across it into the off-axis distance d: the beam now lands elsewhere on the parent, and the
   *  optic's output (and everything downstream) follows from that. The two are solved together (Newton) so the vertex
   *  moves by exactly D, tilt and pivots included. A flat, or `along`, moves along the axis only. The optic's own focus
   *  locks then re-solve with their other varied values (in applySolves); the drag sets the distance in and off-axis, so a
   *  solve or lock variation on those is removed. Leaves `rows` unchanged; returns the new rows. */
  function moveOptic(rows, s, Q, opts = {}) {
    const ride = ridePin(rows, s + 1);
    const R = moveOptic0(rows, s, Q, opts);
    if (!ride) return R;
    const D = add(Q, build(rows)[s].P, -1);
    return carryRide(R, build(rows), s, p => add(p, D)); // the image moves with the mirror
  }
  function moveOptic0(rows, s, Q, { along = false } = {}) {
    const R = structuredClone(rows);
    const S0 = build(rows);
    const gap = R[s];
    const me = R[s + 1];
    const u = s ? S0[s - 1].uOut : [0, 0, 1];
    const e = [0, u[2], -u[1]];
    const D = add(Q, S0[s].P, -1);
    const side = !along && !!S0[s].c && !heldD(rows, s + 1); // a lock varying the off-axis distance owns it
    if (side && (D[0] !== 0 || S0[s].ex)) {
      if (gap.solve) delete gap.solve.t;
      unvary(R, s, 't');
      return placeVertex(R, s, add(S0[s].V, D));
    } // 3D
    gap.t += dot(D, u);
    if (gap.solve) delete gap.solve.t;
    unvary(R, s, 't');
    if (!side) return R;
    const target = add(S0[s].V, D);
    const V = () => build(R)[s].V;
    const res = () => {
      const q = add(V(), target, -1);
      return [dot(q, u), dot(q, e)];
    };
    if (me.oa !== 'angle') me.d -= dot(D, e);
    if (me.solve) delete me.solve.d;
    if (!ridePin(R, s + 1)) unvary(R, s + 1, 'd'); // first guess: the beam lands D·e lower on the parent (a riding image's lock keeps solving it)
    for (let it = 0, r = res(); it < 30 && Math.hypot(...r) > 1e-12 * (1 + Math.hypot(...target)); it++) {
      const h = 1e-6 * Math.max(1, Math.abs(gap.t));
      const k = 1e-6 * Math.max(1, Math.abs(me.d));
      gap.t += h;
      const a = res().map((v, i) => (v - r[i]) / h);
      gap.t -= h;
      me.d += k;
      const b = res().map((v, i) => (v - r[i]) / k);
      me.d -= k;
      const det = a[0] * b[1] - a[1] * b[0];
      if (!det || !isFinite(det)) break;
      gap.t -= (r[0] * b[1] - r[1] * b[0]) / det;
      me.d -= (a[0] * r[1] - a[1] * r[0]) / det;
      r = res();
    }
    return R;
  }

  /** 3D: put surface s's vertex on `target` (its orientation kept) by its distance in and where the beam lands on the parent,
   *  the off-axis value d and its azimuth (clock). Newton on the distance in and the off-axis vector (a, b) = d·(−sin, cos)(clock),
   *  which is smooth through d = 0, where the azimuth is undefined. Solves and lock variations on those values are removed.
   *  Mutates and returns R. */
  function placeVertex(R, s, target) {
    const gap = R[s];
    const me = R[s + 1];
    const S0 = build(R);
    const q = S0[s];
    const ex = q.ex ?? [1, 0, 0];
    const sign = Math.sign(me.d) || 1;
    const rad = Math.PI / 180;
    if (!ridePin(R, s + 1))
      for (const k of ['d', 'clock']) {
        if (me.solve) delete me.solve[k];
        unvary(R, s + 1, k);
      } // (a riding image's lock keeps solving them)
    const c0 = (me.clock || 0) * rad;
    const X0 = add(
      ex.map(v => v * Math.cos(c0)),
      q.ey,
      -Math.sin(c0),
    );
    const Y0 = add(
      ex.map(v => v * Math.sin(c0)),
      q.ey,
      Math.cos(c0),
    ); // the unclocked x, y
    let ab = [-me.d * Math.sin(c0), me.d * Math.cos(c0)];
    const set = ([a, b]) => {
      const ρ = Math.hypot(a, b);
      if (ρ < 1e-15) {
        me.d = 0;
        return;
      }
      me.d = sign * ρ;
      const c = Math.atan2(-a / me.d, b / me.d) / rad;
      me.clock = c + 360 * Math.round(((me.clock || 0) - c) / 360);
    };
    if (me.oa !== 'angle') {
      const D = add(target, q.V, -1);
      ab = [ab[0] - dot(D, X0), ab[1] - dot(D, Y0)];
    } // first guess: the beam lands that much lower on the parent
    const res = () => add(build(R)[s].V, target, -1);
    const x = () => [gap.t, ...ab];
    const put = v => {
      gap.t = v[0];
      ab = [v[1], v[2]];
      set(ab);
    };
    set(ab);
    let r = res();
    for (let it = 0; it < 30 && Math.hypot(...r) > 1e-12 * (1 + Math.hypot(...target)); it++) {
      const x0 = x();
      const J = [0, 1, 2].map(m => {
        const h = 1e-6 * Math.max(1, Math.abs(x0[m]));
        const v = [...x0];
        v[m] += h;
        put(v);
        const d = res();
        put(x0);
        return d.map((w, i) => (w - r[i]) / h);
      });
      const step = lstsq([0, 1, 2].map(i => [J.map(col => col[i]), -r[i]]));
      if (!step.every(isFinite)) break;
      put(x0.map((v, m) => v + step[m]));
      r = res();
    }
    if (me.clock !== undefined && Math.abs(me.clock) < 1e-12 && !rows3(R)) delete me.clock;
    return R;
  }

  const rows3 = R => R.some(r => r.tiltY || r.clock);

  /** Turn surface s by `deg` degrees, right-handed, about the world axis `axis` through its axis hit point: its frame turns,
   *  expressed back as tilt, tiltY and clock (OS.euler, nearest the current values); the vertex turns with it. A pivot is
   *  dropped (the optic turns about where the beam meets it; tiltOptic keeps pivots). Solves and lock variations on the
   *  angles are removed. Leaves `rows` unchanged; returns the new rows. */
  function turnOptic(rows, s, axis, deg) {
    const R = structuredClone(rows);
    const r = R[s + 1];
    const q = build(rows)[s];
    const k = unit(axis);
    const a = (deg * Math.PI) / 180;
    const F = [q.ex ?? [1, 0, 0], q.ey, q.ez].map(v => turn(v, k, a));
    const Fin = [q.exIn, q.eyIn, q.uIn];
    const [t, y, c] = euler(
      Fin.map(f => F.map(g => dot(f, g))),
      [r.tilt, r.tiltY || 0, r.clock || 0],
    );
    if (ridePin(R, s + 1)) return carryRide(R, build(rows), s, p => add(q.P, turn(add(p, q.P, -1), k, a))); // a riding image turns with the optic, about its hit point; its lock keeps solving the angles
    for (const key of ['tilt', 'tiltY', 'clock']) {
      if (r.solve) delete r.solve[key];
      unvary(R, s + 1, key);
    }
    const swung = !!r.pivot;
    const V = add(q.P, turn(add(q.V, q.P, -1), k, a));
    delete r.pivot;
    const snap = v => (Math.abs(v) < 1e-12 ? 0 : v);
    Object.assign(r, { tilt: t });
    if (snap(y) || r.tiltY) r.tiltY = snap(y);
    if (snap(c) || r.clock) r.clock = snap(c);
    return swung ? placeVertex(R, s, V) : R;
  }

  /** Give row ri's off-axis position as a height ('height', mm: the default) or as the parent's normal angle there ('angle',
   *  deg; see atAngle), keeping the geometry. Past an ellipsoid's equator (|angle| > 90°) no height from its vertex reaches:
   *  it is described from the far vertex instead (tilt, tiltY and clock change; see below). On the equator itself, and on a
   *  flat for an angle, nothing changes and it returns false. Nor does a surface with asphere terms or a toroid's Rx take an
   *  angle: a segment placed by angle is a pure conic (build ignores both), so they would vanish, and come back with a height.
   *  A row given by angle that has them anyway (made so before that was refused) drops them as it takes a height: they never
   *  shaped it, and kept they would reshape it now. What clearing them left (Optics.bare) doesn't refuse an angle: it is
   *  dropped. With configurations, writeBack converts the others' (configs.js offAxisOthers). */
  function offAxisAs(rows, ri, mode) {
    const r = rows[ri];
    const c = r.R ? 1 / r.R : 0;
    const now = r.oa === 'angle' ? 'angle' : 'height';
    if (now === mode) return true;
    if (mode === 'angle') {
      if (!Optics.bare(r)) return false;
      const th = angleAt(c, r.k, r.d, sag(c, r.k, r.d * r.d));
      if (!c || !isFinite(th)) return false;
      Optics.bare(r, true);
      r.d = th;
      r.oa = 'angle';
      return true;
    }
    const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180;
    if (Math.abs(wrap(r.d)) > 90 && r.pivot?.at === 'coc' && (r.pivot.ref ?? r.tilt) !== r.tilt) {
      // swung about its centre of curvature, which the far vertex's isn't: the swing goes into its pose first (placeRow:
      // posed where it is, the off-axis where the axis ray now lands), so there is none to keep. Not alone, nor with its
      // distance in owned elsewhere
      const placed = ri > 0 && Optics.placeRow(rows, ri, Optics.poseOf(build(rows)[ri - 1]));
      if (!placed || r.pivot.ref !== r.tilt) return false;
    }
    const [y] = c ? atAngle(c, r.k, r.d) : [0];
    const th = wrap(r.d);
    // (on the equator: a height can't hold it)
    if (Math.abs(Math.abs(th) - 90) < 1e-9 || !isFinite(y)) return false;
    if (Math.abs(th) < 90) r.d = y;
    else {
      // past the equator (an ellipsoid's far half) no height from its vertex reaches: the same surface is described from
      // the far vertex, its reflection through the centre (z ↦ 2/cK − z: the same R and k about an axis turned round). The
      // frame turns 180° about its own x (y and z reversed), so the segment is at height −y there; a pivot keeps its swing
      // (one about its centre of curvature was put into its pose above), grooves and an aperture's centre their places
      const t0 = r.tilt ?? 0;
      if (r.tiltY || r.clock) {
        const M = Optics.frameRot(t0, r.tiltY || 0, r.clock || 0).map(([a, b, d]) => [a, -b, -d]);
        const [tl, ty, cl] = euler(M, [t0, r.tiltY || 0, r.clock || 0]);
        Object.assign(r, { tilt: tl, tiltY: ty, clock: cl });
      } else r.tilt = t0 + (t0 > 0 ? -180 : 180);
      if (r.pivot) r.pivot = { ...r.pivot, ref: r.tilt + ((r.pivot.ref ?? t0) - t0) };
      if (r.lines) r.groove = ((((180 - (r.groove || 0) + 180) % 360) + 360) % 360) - 180;
      if (r.apAt) r.apAt = [r.apAt[0], -r.apAt[1]];
      r.d = -y;
    }
    delete r.oa;
    for (const k of ['asph', 'asphVary', 'Rx', 'RxVary', 'ff', 'ffVary']) delete r[k];
    return true;
  }

  /** Whether row ri's focus locks vary its off-axis distance (then a drag moves the optic along its incoming axis only:
   *  where the beam lands on the parent is the lock's to choose, together with R, k and whatever else it varies). */
  const heldD = (rows, ri) => {
    const L = rows[ri]?.lock;
    return !!(L && (L.f1 || L.f2) && L.vary?.includes('d')) && !ridePin(rows, ri); // (an image riding with it: it slides, image and all)
  };

  /** Tilt surface s by `by` degrees (CCW) about its pivot (its hit point by default, else its pivot's centre of curvature
   *  or upstream hit point). Nothing else moves; downstream follows the new output axis, and the optic's focus locks then
   *  re-solve with their other varied values. A tilt solve or lock variation is removed. Leaves `rows` unchanged. */
  function tiltOptic(rows, s, by) {
    const R = structuredClone(rows);
    const r = R[s + 1];
    r.tilt += by;
    if (ridePin(R, s + 1)) {
      // a riding image swings round with the optic, about its pivot (the same turn tilt makes), and the lock solves the
      // shape from it (a paraboloid in a collimated beam keeps facing the beam: its tilt isn't the lock's to change)
      if (!r.lock.vary?.includes('tilt')) r.tilt -= by;
      const S0 = build(rows);
      const O = S0[s].pivotAt ?? S0[s].P;
      return carryRide(R, S0, s, p => add(O, rot(add(p, O, -1), by)));
    }
    if (r.solve) delete r.solve.tilt;
    unvary(R, s + 1, 'tilt');
    return R;
  }

  /** Row indices of a row's references (lock targets, a held point's space, pivots) through f: f(at) is the new value,
   *  null drops the reference. Mutates and returns the row. (Configurations map them to '@' + id and back with it.) */
  function mapRefs(row, f) {
    for (const k of ['f1', 'f2']) {
      const t = row.lock?.[k];
      if (t && t.at !== undefined) {
        const v = f(t.at);
        if (v === null) delete row.lock[k];
        else t.at = v;
      }
      if (t && t.space !== undefined) {
        // a held point's space (after surface `space`): by its row, like a target
        const v = f(Number.isInteger(t.space) ? t.space + 1 : t.space);
        if (v === null) delete t.space;
        else t.space = Number.isInteger(v) ? v - 1 : v;
      }
    }
    if (row.pivot && row.pivot.at !== undefined && row.pivot.at !== 'coc') {
      const v = f(row.pivot.at);
      if (v === null) delete row.pivot;
      else row.pivot.at = v;
    }
    return row;
  }

  /** The index of the light after each row (a mirror keeps it; an ideal lens without one too). */
  const indices = rows => {
    let n = 1;
    return rows.map(
      (r, i) => (n = r.type === 'mirror' && i ? n : r.type === 'paraxial' && !r.n ? n : (r.n ?? 1)),
    );
  };

  /** Move rows `sel` (indices ≥ 1, any set) to the gap after row `after`, as one block: rows apart are gathered in order,
   *  each keeping its axial offset from the first (sums of t). Where they leave, the gaps close as a delete closes them
   *  (the distance joins the row before), so the optics after stay put along the axis. In the gap they go to (T, after
   *  row `after`) the block, of length L, is centred: (T − L)/2 either side when it fits, else T/2 either side (what
   *  follows is pushed on by the block). After the last row it keeps the gap it had before it. Distances are taken along
   *  the light (t after an odd number of mirrors is negative), so a lens taken past a fold turns with it. References follow their
   *  rows; a solve or lock variation on a gap that was split or merged is dropped. `after` in the selection: the row
   *  before it that isn't. Leaves `rows` unchanged; returns { rows, map (old index → new), note } — note when the
   *  block leaves the light in another index than it finds it (there or where it was). */
  function moveRows(rows, sel, after) {
    const N = rows.length;
    const S = new Set([...sel].filter(i => Number.isInteger(i) && i >= 1 && i < N));
    while (S.has(after)) after--;
    const ids = [...S].sort((a, b) => a - b);
    const rest = rows.map((_, i) => i).filter(i => !S.has(i));
    const at = rest.indexOf(after);
    const order = [...rest.slice(0, at + 1), ...ids, ...rest.slice(at + 1)];
    const map = [];
    order.forEach((o, i) => (map[o] = i));
    if (!ids.length || at < 0 || order.every((o, i) => o === i))
      return { rows: structuredClone(rows), map: rows.map((_, i) => i), note: '' };
    // positions along the light: each t runs along the axis ray as it leaves its row, after a mirror as before it, so a
    // block keeps its own distances wherever it goes (its surfaces are posed relative to the light arriving, as well)
    const u = rows.map(r => r.t ?? 0);
    const z = [0];
    for (let i = 1; i < N; i++) z[i] = z[i - 1] + u[i - 1]; // positions along the light
    const zEnd = z[N - 1] + u[N - 1];
    const R = order.map(o =>
      mapRefs(structuredClone(rows[o]), v => (Number.isInteger(v) ? (map[v] ?? null) : v)),
    );
    // the rows left: each up to the next one left (the closed gaps)
    rest.forEach((o, k) => (R[map[o]].t = (k + 1 < rest.length ? z[rest[k + 1]] : zEnd) - z[o]));
    // the block, inside
    ids.forEach((o, k) => k + 1 < ids.length && (R[map[o]].t = z[ids[k + 1]] - z[o]));
    const L = z[ids.at(-1)] - z[ids[0]];
    const a = R[map[after]];
    const last = R[map[ids.at(-1)]];
    if (at === rest.length - 1) {
      last.t = a.t; // at the end: the block takes the last row's distance out, and the gap it had before it
      a.t = u[ids[0] - 1];
    } else {
      const T = a.t;
      const fits = T === 0 ? L === 0 : Math.sign(T) === Math.sign(L || T) && Math.abs(T) >= Math.abs(L);
      a.t = last.t = fits ? (T - L) / 2 : T / 2;
    }
    R.forEach(r => (r.t += 0)); // (+0: not −0)
    // gaps split or merged: their solves and lock variations go (a solve would move what was just placed)
    R.forEach((r, i) => {
      if ((order[i + 1] ?? N) === order[i] + 1) return;
      if (r.solve) delete r.solve.t;
      unvary(R, i, 't');
    });
    const n0 = indices(rows);
    const n1 = indices(R);
    const fmt = n => +n.toFixed(4);
    const found = [n0[ids[0] - 1], n1[map[ids[0]] - 1]];
    const left = [n0[ids.at(-1)], n1[map[ids.at(-1)]]];
    const note =
      found[1] !== left[1]
        ? `the light leaves them in n = ${fmt(left[1])}, not the ${fmt(found[1])} they now sit in`
        : found[0] !== left[0]
          ? `where they were, the light is now in n = ${fmt(found[0])}, not ${fmt(left[0])}`
          : '';
    return { rows: R, map, note };
  }

  /** Two lists matched by their keys kA, kB: the longest common subsequence, and what lies between two matches paired by
   *  position. → [[i, j]] in order of both (i or j −1: only in B, only in A). */
  function alignKeys(kA, kB) {
    const [m, n] = [kA.length, kB.length];
    const L = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--)
      for (let j = n - 1; j >= 0; j--)
        L[i][j] = kA[i] === kB[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const pairs = [];
    let [i, j] = [0, 0];
    const gap = (i1, j1) => {
      for (; i < i1 || j < j1; i++, j++) pairs.push([i < i1 ? i : -1, j < j1 ? j : -1]);
      [i, j] = [i1, j1];
    };
    for (let p = 0, q = 0; p < m && q < n; )
      if (kA[p] === kB[q]) {
        gap(p, q);
        pairs.push([p++, q++]);
        [i, j] = [p, q];
      } else if (L[p + 1][q] >= L[p][q + 1]) p++;
      else q++;
    gap(m, n);
    return pairs;
  }

  /** What changed from design a (saved) to b (now), for a reader: [{ where, key, was, now }] in table order (design
   *  settings, then rows, then configurations). Rows are matched by id when every row has one (a move is noted), else
   *  by name and type in order (the longest common run), rows left over in the same gap paired by position; a row only in
   *  a is { key: null, was: 'removed' }, only in b { now: 'added' }. With configurations, the pool and each
   *  configuration's own values (`set`) are compared, not sys.rows (the active one, made from them) nor what solves and
   *  fixed hardware work out (`solved`, `placed`). Nested values are compared key by key (key 'ff.c.2,0'), arrays of
   *  objects with ids by id, other arrays whole. Values are as stored (undefined: not there). */
  function designDiff(a, b) {
    const out = [];
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    const plain = v => v && typeof v === 'object' && !Array.isArray(v);
    const ided = v => Array.isArray(v) && v.length && v.every(e => plain(e) && e.id != null);
    const walk = (x, y, where, key, skip = []) => {
      if (same(x, y)) return;
      if (plain(x) && plain(y))
        for (const k of new Set([...Object.keys(x), ...Object.keys(y)]))
          !skip.includes(k) && walk(x[k], y[k], where, !key ? k : key.endsWith(':') ? key + ' ' + k : key + '.' + k);
      else if (ided(x) && ided(y))
        for (const id of new Set([...x.map(e => e.id), ...y.map(e => e.id)])) {
          const [p, q] = [x.find(e => e.id === id), y.find(e => e.id === id)];
          const w = `${key} ${(q ?? p).name ?? id}`;
          if (!p || !q) out.push({ where, key: w, ...(p ? { was: 'removed' } : { now: 'added' }) });
          else walk(p, q, where, w);
        }
      else out.push({ where, key, was: x, now: y });
    };
    const rows = (A = [], B = [], label) => {
      const byId = A.length && B.length && [...A, ...B].every(r => r.id != null);
      const kA = A.map(r => (byId ? r.id : `${r.name ?? ''}|${r.type ?? 'refract'}`));
      const kB = B.map(r => (byId ? r.id : `${r.name ?? ''}|${r.type ?? 'refract'}`));
      const pairs = [];
      if (byId) {
        B.forEach((r, j) => pairs.push([kA.indexOf(kB[j]), j]));
        A.forEach((r, i) => !kB.includes(kA[i]) && pairs.push([i, -1]));
      } else pairs.push(...alignKeys(kA, kB));
      for (const [i, j] of pairs) {
        const r = j >= 0 ? B[j] : A[i];
        const where = `${label} ${j >= 0 ? j : i}${r.name ? ' · ' + r.name : ''}`;
        if (i < 0) out.push({ where, key: null, was: undefined, now: 'added' });
        else if (j < 0) out.push({ where: `${label} ${i}${r.name ? ' · ' + r.name : ''}`, key: null, was: 'removed' });
        else {
          if (byId && i !== j) out.push({ where, key: '#', was: i, now: j });
          walk(A[i], B[j], where, '');
        }
      }
    };
    const C = [a.configs, b.configs];
    walk(a, b, 'Design', '', ['rows', 'configs']);
    if (!C[0] && !C[1]) return rows(a.rows, b.rows, 'Row'), out;
    if (!C[0] || !C[1])
      out.push({ where: 'Configurations', key: null, ...(C[0] ? { was: 'removed' } : { now: 'added' }) });
    const [pa, pb] = [C[0]?.rows ?? a.rows, C[1]?.rows ?? b.rows];
    rows(pa, pb, 'Row');
    const [la, lb] = [C[0]?.list ?? [], C[1]?.list ?? []];
    walk(C[0] ?? {}, C[1] ?? {}, 'Configurations', '', ['rows', 'list']);
    const rowName = id => {
      const j = pb.findIndex(r => r.id === id);
      const r = pb[j] ?? pa.find(r => r.id === id);
      return `Row ${j >= 0 ? j : id}${r?.name ? ' · ' + r.name : ''}`;
    };
    for (const id of new Set([...la.map(c => c.id), ...lb.map(c => c.id)])) {
      const [p, q] = [la.find(c => c.id === id), lb.find(c => c.id === id)];
      const where = `Configuration ${(q ?? p).name ?? id}`;
      if (!p || !q) out.push({ where, key: null, ...(p ? { was: 'removed' } : { now: 'added' }) });
      else {
        walk(p, q, where, '', ['solved', 'placed', 'set']);
        // its own values, by row: 'Row 3 · M2: tilt'
        for (const r of new Set([...Object.keys(p.set ?? {}), ...Object.keys(q.set ?? {})]))
          walk(p.set?.[r], q.set?.[r], where, rowName(r) + ':');
      }
    }
    return out;
  }

  Object.assign(Optics, {
    alignKeys,
    designDiff,
    moveOptic,
    placeVertex,
    rows3,
    turnOptic,
    offAxisAs,
    heldD,
    tiltOptic,
    mapRefs,
    moveRows,
  });
  if (typeof module === 'object') module.exports = Optics;
})(typeof module === 'object' ? require('./solves.js') : globalThis.Optics);
