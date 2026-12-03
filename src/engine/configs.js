// configs.js — several configurations of one design (like OpticStudio's multi-configuration editor).
//
// A design with configurations keeps every surface it has in any of them in one list, the pool, and each configuration
// is the pool's surfaces that belong to it, in pool order:
//
//   sys.configs = {
//     active: 0,                        // the configuration in sys.rows (what is shown and edited)
//     show: ['c2'],                     // the other configurations drawn too (faded)
//     list: [{ id: 'c1', name: 'Science', set: { r3: { tilt: 46 } }, solved: { … } }, …],
//     rows: [{ id: 'r0', … }, { id: 'r1', …, only: ['c2'] }, …],   // the pool
//   }
//
// • Membership: a row without `only` is in every configuration; `only` lists the configurations it is in. Configurations
//   that share the rows up to some point and then have different ones fork there (a flip-in pickoff sends one of them
//   down its own arm). Nothing is hidden or ignored: a configuration's rows are simply the ones it has.
// • Values: a pool row holds the value its configurations share. A configuration's `set` overrides values of its own
//   (a value set in any configuration's `set` "varies by configuration"; null there means the key is absent). Its `solved`
//   keeps what its solves and focus locks last found for rows it shares, so each configuration solves on its own.
// • A row's distance out (t) varies by configuration wherever configurations sharing the row continue to different rows.
// • References between rows (focus-lock targets, tilt pivots) are row indices in a configuration's rows, as everywhere
//   else, and '@' + row id in the pool, so they follow their row whatever the configuration.
// • sys.rows is always the active configuration, complete: a reader that ignores `configs` sees a valid design.
//
// Fixed hardware (sys.configs.fixed: true). Each row is still described along its own configuration's axis ray, but an
// optic that configurations share is one piece of hardware: it stays where the first configuration in the list (the chip
// order) that has it puts it, and the others meet it there, wherever their own light now runs (a Wollaston's two
// polarisations through the same grating and camera). Their distance in, tilts, clock and off-axis value for it are
// worked out from that pose (Optics.placeRow) and kept in their `placed` layer, over their own values; its shape and
// whatever the placing configuration's solves and locks find are taken from it too (they are that configuration's). A row
// follows each configuration's own beam instead (as without fixed hardware) when it is marked so (pool row `follow`) or
// when the configuration gives it another pose on purpose: its tilt, tilt y, clock, off-axis value or pivot, or its
// distance in from the same row before it, set to a different value there (a flip mirror, a refocused detector). An edit
// here to a placed row's pose or distance in moves the hardware, for every configuration (writeBack: the configuration
// that places it takes the new pose in its own values). A row that can't be put there (its axis ray misses it) follows
// its own beam, and is listed by Optics.unplaced. A placed row's aperture stays where the placing configuration has it
// (`apAt`: its centre off where this light lands). Zemax import turns fixed hardware on when the file's shared surfaces
// already coincide (Optics.fixAsBuilt), marking the ones it moves per configuration to follow.
//
// A design without `configs` has one configuration and is exactly as before; so is one without `fixed`.

(function engineConfigs(Optics) {
  if (typeof module !== 'object') (Optics.SOURCES ??= []).push(String(engineConfigs)); // (extensions' worker rebuilds the engine from these)
  ('use strict');

  const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const inConfig = (row, c) => !row.only || row.only.includes(c.id);

  const { mapRefs } = Optics; // row indices of references (lock targets, pivots) → '@id' (to the pool), or back (from it)
  const toPool = (row, ids) =>
    mapRefs(row, at => (Number.isInteger(at) ? (ids[at] ? '@' + ids[at] : null) : at));
  const fromPool = (row, ids) =>
    mapRefs(row, at => {
      if (typeof at !== 'string' || at[0] !== '@') return at;
      const i = ids.indexOf(at.slice(1));
      return i < 0 ? null : i; // a target that isn't in this configuration: dropped here
    });

  /** The pool rows of configuration ci, in order. */
  const poolPath = (sys, ci) => sys.configs.rows.filter(r => inConfig(r, sys.configs.list[ci]));

  /** Configuration ci's rows: the pool's values, then its solved values, then its own, then (fixed hardware) where it is
   *  put the hardware that configurations before it place (as plain rows, with ids). placed false: without that layer. */
  function configRows(sys, ci, { placed = true } = {}) {
    const c = sys.configs.list[ci];
    const path = poolPath(sys, ci);
    const ids = path.map(r => r.id);
    const M = placers(sys, ci);
    const rows = path.map(p => {
      const row = clone(p);
      delete row.only;
      delete row.follow;
      for (const layer of [c.solved?.[p.id], c.set?.[p.id], placed && M.size ? c.placed?.[p.id] : null])
        for (const [k, v] of Object.entries(layer ?? {})) {
          if (v === null) delete row[k];
          else row[k] = clone(v);
        }
      return fromPool(row, ids);
    });
    // a placed row's pose is the placing configuration's: its solves and locks are that one's (a solve on its distance
    // out stays while the row after it isn't placed), and nothing here solves its distance in
    rows.forEach((r, j) => {
      if (!M.has(r.id)) return;
      if (r.solve) for (const k of Object.keys(r.solve)) if (k !== 't') delete r.solve[k];
      if (r.solve && !Object.keys(r.solve).length) delete r.solve;
      delete r.lock;
      delete r.room;
      const q = rows[j - 1];
      if (q.solve?.t) delete q.solve.t;
      if (q.solve && !Object.keys(q.solve).length) delete q.solve;
      if (q.lock?.vary) q.lock.vary = q.lock.vary.filter(k => k !== 't');
    });
    return rows;
  }

  // ── Fixed hardware (see the top). Pose keys: a row's own place on its beam; its distance in is the row before's t.
  const POSE = ['tilt', 'tiltY', 'clock', 'd', 'oa', 'pivot'];
  const META = new Set(['id', 'only', 'follow', 'name', 'solve', 'lock', 'room']);
  const near = (a, b) =>
    typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-10 * (1 + Math.abs(a)) : same(a, b);
  /** Row id's value of k as configuration c gives it itself (its own, else the pool's: nothing solved or placed). */
  const explicit = (sys, c, id, k) => {
    const s = c.set?.[id];
    return s && k in s ? (s[k] ?? undefined) : poolRow(sys, id)?.[k];
  };

  /** The rows configuration ci doesn't place itself: Map row id → the index of the configuration that places it (the
   *  first in the list that has it). Empty without fixed hardware, and for the first configuration. */
  function placers(sys, ci) {
    const C = sys.configs;
    const M = new Map();
    if (!C?.fixed || !ci) return M;
    const c = C.list[ci];
    const paths = new Map();
    const pathOf = k => paths.get(k) ?? paths.set(k, poolPath(sys, k).map(r => r.id)).get(k);
    const mine = pathOf(ci);
    mine.forEach((id, j) => {
      const row = poolRow(sys, id);
      if (!j || row.follow) return;
      const p = C.list.findIndex(x => inConfig(row, x));
      if (p < 0 || p >= ci) return;
      const P = C.list[p];
      if (POSE.some(k => !same(explicit(sys, P, id, k), explicit(sys, c, id, k)))) return; // posed otherwise here on purpose
      const theirs = pathOf(p);
      const before = theirs[theirs.indexOf(id) - 1];
      if (before === mine[j - 1] && !same(explicit(sys, P, before, 't'), explicit(sys, c, before, 't'))) return; // (refocused)
      M.set(id, p);
    });
    return M;
  }

  /** Configuration ci's frame in the common world (its own `place`, else the design's), or null (the world's). */
  const frameOf = (sys, ci) => {
    const P = sys.configs.list[ci]?.place ?? sys.place;
    return P && [P.o, P.x, P.y, P.z].every(v => Array.isArray(v) && v.length === 3) ? P : null;
  };
  /** A pose (Optics.poseOf) in configuration a's frame, in configuration b's (they may be placed apart: sys.place). */
  function poseTo(sys, a, b, pose) {
    const A = frameOf(sys, a);
    const B = frameOf(sys, b);
    if (A === B) return pose;
    const out = (P, v) => (P ? [0, 1, 2].map(k => P.x[k] * v[0] + P.y[k] * v[1] + P.z[k] * v[2]) : v);
    const back = (P, v) => (P ? [P.x, P.y, P.z].map(e => e[0] * v[0] + e[1] * v[1] + e[2] * v[2]) : v);
    const pt = v => (A ? out(A, v).map((x, k) => x + A.o[k]) : v);
    const unpt = v => (B ? back(B, v.map((x, k) => x - B.o[k])) : v);
    return { ...pose, V: unpt(pt(pose.V)), F: pose.F.map(v => back(B, out(A, v))) };
  }

  /** Whether built surface s (placed) is the hardware at pose `at`: the same surface in the room. A flat may slide in its
   *  plane, and a grating, a cylinder or a rectangular aperture along its x (placeRow keeps their clock). */
  function samePlace(s, at) {
    const { dot, add } = Optics;
    const [ex, ey, ez] = at.F;
    if (dot(s.ez, ez) < 1 - 1e-12) return false;
    const D = add(s.V, at.V, -1);
    const tol = 1e-6 * (1 + Math.hypot(...at.V));
    if (Math.abs(dot(D, ez)) > tol) return false;
    if (!s.c && !s.A && !s.F && !s.tor) return true;
    const slides = s.lines || (s.tor && !s.cx);
    return Math.abs(dot(D, ey)) <= tol && (slides || Math.abs(dot(D, ex)) <= tol);
  }

  /** Every configuration placed in turn: { layers (each one's `placed` layer, or null), unplaced (each one's row ids that
   *  couldn't be put where the placing configuration has them) }. */
  function placing(sys) {
    const C = sys.configs;
    const built = [];
    const layers = C.list.map(() => null);
    const unplaced = C.list.map(() => []);
    if (!C.fixed) return { layers, unplaced };
    C.list.forEach((c, ci) => {
      const M = placers(sys, ci);
      const rows = configRows(sys, ci, { placed: false });
      const ids = rows.map(r => r.id);
      const raw = clone(rows);
      const place = new Map();
      rows.forEach((r, j) => {
        const p = M.get(r.id);
        if (p === undefined) return;
        const P = built[p];
        const i = P.rows.findIndex(q => q.id === r.id);
        const src = P.rows[i];
        for (const k of new Set([...Object.keys(src), ...Object.keys(r)])) {
          // its shape and what solves and locks found, from the configuration placing it; not its own varied values
          if (META.has(k) || POSE.includes(k) || k === 't' || variesByConfig(sys, r.id, k)) continue;
          if (src[k] === undefined) delete r[k];
          else r[k] = clone(src[k]);
        }
        place.set(j, poseTo(sys, p, ci, Optics.poseOf(P.S[i - 1])));
      });
      Optics.applySolves(rows, place.size ? { place } : {});
      const S = Optics.build(rows);
      for (const [j, at] of place) if (!samePlace(S[j - 1], at)) unplaced[ci].push(rows[j].id);
      // its aperture stays where the placing configuration has it: off where this light lands on it (rows' apAt)
      for (const j of place.keys()) {
        const r = rows[j];
        if (!(r.ap > 0) || unplaced[ci].includes(r.id)) continue;
        const P = built[M.get(r.id)];
        const sp = P.S[P.rows.findIndex(q => q.id === r.id) - 1];
        const W = Optics.onSurf(sp, [[sp.apAt?.[0] ?? 0, sp.apAt?.[1] ?? 0]])[0];
        if (!W) continue;
        const loc = Optics.locOn(S[j - 1], poseTo(sys, M.get(r.id), ci, { V: W, F: [] }).V);
        if (Math.hypot(...loc) > 1e-9 * (1 + r.ap)) r.apAt = loc;
        else delete r.apAt;
      }
      const L = {};
      rows.forEach((r, j) => {
        const keys = M.has(r.id)
          ? new Set([...Object.keys(r), ...Object.keys(raw[j])])
          : M.has(rows[j + 1]?.id)
            ? ['t']
            : [];
        for (const k of keys) {
          if (META.has(k) || near(r[k], raw[j][k])) continue;
          if (k !== 't' && k !== 'ff' && !POSE.includes(k) && variesByConfig(sys, r.id, k)) continue;
          (L[r.id] ??= {})[k] = r[k] === undefined ? null : layerValue(k, r[k], ids);
        }
      });
      layers[ci] = Object.keys(L).length ? L : null;
      built[ci] = { rows, S };
    });
    return { layers, unplaced };
  }

  const lastUnplaced = new WeakMap(); // (sys.configs → its unplaced rows, as placeConfigs last found them)
  /** Work out where each configuration meets the hardware the ones before it place (fixed hardware), into their `placed`
   *  layers; without fixed hardware, drop any. Mutates sys (not sys.rows). */
  function placeConfigs(sys) {
    const C = sys.configs;
    if (!C) return;
    if (!C.fixed) {
      for (const c of C.list) delete c.placed;
      return;
    }
    const { layers, unplaced } = placing(sys);
    C.list.forEach((c, ci) => {
      if (layers[ci]) c.placed = layers[ci];
      else delete c.placed;
    });
    lastUnplaced.set(C, unplaced);
  }
  /** Configuration ci's rows (ids) that couldn't be put where the configuration placing them has them (its axis ray misses
   *  them there): they follow its own beam. */
  function unplaced(sys, ci) {
    const C = sys.configs;
    if (!C?.fixed) return [];
    if (!lastUnplaced.has(C)) lastUnplaced.set(C, placing(sys).unplaced);
    return lastUnplaced.get(C)[ci] ?? [];
  }
  /** Which configuration places each of configuration ci's rows: Map row id → index, for those it doesn't place itself. */
  const placedBy = (sys, ci) => placers(sys, ci);

  /** The rows put back as configuration ci now has them, in place (the same row objects where the ids match). */
  function refreshRows(sys, rows = sys.rows) {
    const fresh = configRows(sys, sys.configs.active);
    if (rows.length !== fresh.length || rows.some((r, j) => r.id !== fresh[j].id))
      return void rows.splice(0, rows.length, ...fresh);
    rows.forEach((r, j) => {
      for (const k of Object.keys(r)) delete r[k];
      Object.assign(r, fresh[j]);
    });
  }
  /** Re-place every configuration and put the active one's rows back as placed (fixed hardware); else nothing. */
  function replace(sys) {
    if (!sys.configs?.fixed) return;
    placeConfigs(sys);
    refreshRows(sys);
  }

  /** Turn fixed hardware on or off. Mutates sys (and sys.rows). */
  function setFixed(sys, on) {
    const C = sys.configs;
    if (!C || !!C.fixed === !!on) return;
    if (on) C.fixed = true;
    else delete C.fixed;
    placeConfigs(sys);
    refreshRows(sys);
  }
  /** Mark row id to follow each configuration's own beam (on), or to be fixed hardware again. Mutates sys. */
  function setFollow(sys, id, on) {
    const row = poolRow(sys, id);
    if (!row || !!row.follow === !!on) return;
    if (on) row.follow = true;
    else delete row.follow;
    placeConfigs(sys);
    refreshRows(sys);
  }
  /** Move configuration `from` to position `to` in the list (the chip order: who places shared hardware). */
  function moveConfig(sys, from, to) {
    const C = sys.configs;
    if (!C || from === to || !C.list[from] || !C.list[to]) return;
    const act = C.list[C.active];
    const [c] = C.list.splice(from, 1);
    C.list.splice(to, 0, c);
    C.active = C.list.indexOf(act);
    placeConfigs(sys);
    sys.rows = configRows(sys, C.active);
  }

  /** For an import (whose configurations hold the file's own hardware where it is shared): turn fixed hardware on when
   *  that keeps every configuration as it is. A row that a configuration poses with values of its own but that sits where
   *  its placing configuration has it takes that one's values (it is then placed); one that sits elsewhere (the file
   *  moves it there: a refocus, an optic re-aimed) follows its beam. Off, with sys as it was, unless every surface of
   *  every configuration is then where it was and some row is placed. Mutates sys. Returns the rows marked to follow, or
   *  null (off). */
  function fixAsBuilt(sys) {
    const C = sys.configs;
    if (!C || C.fixed || C.list.length < 2) return null;
    const built = ci => {
      const rows = configRows(sys, ci);
      Optics.applySolves(rows);
      return { rows, S: Optics.build(rows) };
    };
    const was = C.list.map((c, ci) => built(ci));
    const at = (b, id) => {
      const j = b.rows.findIndex(r => r.id === id);
      return j > 0 ? b.S[j - 1] : null;
    };
    // a grating's grooves in the room (order · lines along the world direction across them; null: no grating). An import
    // gives each configuration's row its own frame, so the same grooves may be its clock in one and its groove in another
    const grooves = s => (s.gk ? Optics.toW(s, s.ge).map(v => v * s.gk) : null);
    const sameGrooves = (a, b) =>
      !a === !b && (!a || Math.hypot(...a.map((v, k) => v - b[k])) <= 1e-9 * (1 + Math.hypot(...b)));
    const keep = clone({ rows: C.rows, list: C.list });
    const follow = [];
    for (let pass = 0; pass < 8; pass++) {
      Object.assign(C, clone(keep));
      for (const id of follow) poolRow(sys, id).follow = true;
      // per-configuration poses that agree with the placing configuration's in the room: the placing one's values
      C.fixed = true;
      C.list.forEach((c, ci) => {
        const path = poolPath(sys, ci).map(r => r.id);
        path.forEach((id, j) => {
          const row = poolRow(sys, id);
          const p = C.list.findIndex(x => inConfig(row, x));
          if (!j || row.follow || p < 0 || p >= ci) return;
          const s = at(was[ci], id);
          const sp = at(was[p], id);
          if (!s || !sp || !samePlace(s, poseTo(sys, p, ci, Optics.poseOf(sp)))) return;
          const g = grooves(sp);
          if (!sameGrooves(grooves(s), g && poseTo(sys, p, ci, { V: [0, 0, 0], F: [g] }).F[0])) return;
          const theirs = poolPath(sys, p).map(r => r.id);
          const before = theirs[theirs.indexOf(id) - 1];
          const adopt = (rid, k) => {
            const v = explicit(sys, C.list[p], rid, k);
            if (same(v, poolRow(sys, rid)[k])) {
              if (c.set?.[rid]) delete c.set[rid][k];
              if (c.set?.[rid] && !Object.keys(c.set[rid]).length) delete c.set[rid];
            } else put((c.set ??= {}), rid, k, v, true);
          };
          for (const k of POSE) adopt(id, k);
          if (row.lines) adopt(id, 'groove'); // (the placing configuration's frame: its grooves are turned in it)
          if (before === path[j - 1]) adopt(before, 't');
        });
      });
      placeConfigs(sys);
      const off = new Set();
      C.list.forEach((c, ci) => {
        const now = built(ci);
        for (const r of was[ci].rows.slice(1)) {
          const s = at(now, r.id);
          const w = at(was[ci], r.id);
          if (!s || !samePlace(s, Optics.poseOf(w)) || !sameGrooves(grooves(s), grooves(w))) off.add(r.id);
        }
      });
      if (!off.size) {
        if (!C.list.some((c, ci) => placers(sys, ci).size)) break;
        sys.rows = configRows(sys, C.active);
        return follow;
      }
      const more = [...off].filter(id => !follow.includes(id) && !poolRow(sys, id).follow);
      if (!more.length) break;
      follow.push(...more);
    }
    Object.assign(C, clone(keep));
    delete C.fixed;
    placeConfigs(sys);
    return null;
  }

  /** The configurations (indices) whose rows include row `id`. */
  const configsOf = (sys, id) => {
    const row = sys.configs.rows.find(r => r.id === id);
    return sys.configs.list.flatMap((c, i) => (row && inConfig(row, c) ? [i] : []));
  };
  /** Whether rows[id][k] varies by configuration. */
  const variesByConfig = (sys, id, k) => sys.configs.list.some(c => c.set?.[id] && k in c.set[id]);

  /** Every configuration's value of rows[id][k] (undefined where the row isn't in it). */
  const configValues = (sys, id, k) =>
    sys.configs.list.map((c, ci) => configRows(sys, ci).find(r => r.id === id)?.[k]);

  /** Write value v of rows[id][k] (undefined: remove it) into one layer of a configuration or the pool. */
  function put(obj, id, k, v, nullForAbsent) {
    const o = (obj[id] ??= {});
    if (v === undefined && !nullForAbsent) delete o[k];
    else o[k] = v === undefined ? null : clone(v);
    if (!Object.keys(o).length) delete obj[id];
  }
  const poolRow = (sys, id) => sys.configs.rows.find(r => r.id === id);
  function putBase(sys, id, k, v, ids) {
    const p = poolRow(sys, id);
    if (v === undefined) delete p[k];
    else p[k] = k === 'lock' || k === 'pivot' ? toPool({ [k]: clone(v) }, ids)[k] : clone(v);
  }
  /** Pool form of a value (references as ids) for a configuration's layers. */
  const layerValue = (k, v, ids) =>
    v !== undefined && (k === 'lock' || k === 'pivot') ? toPool({ [k]: clone(v) }, ids)[k] : v;

  /** Make rows[id][k] vary by configuration (on: every configuration that has the row keeps its current value as its
   *  own), or stop it varying (off: every configuration takes the active one's value). */
  function setVariesByConfig(sys, id, k, on) {
    const C = sys.configs;
    if (on) {
      if (variesByConfig(sys, id, k)) return;
      for (const ci of configsOf(sys, id)) {
        const rows = configRows(sys, ci);
        put(
          (C.list[ci].set ??= {}),
          id,
          k,
          layerValue(
            k,
            rows.find(r => r.id === id)[k],
            rows.map(r => r.id),
          ),
          true,
        );
      }
    } else {
      const rows = configRows(sys, C.active);
      const row = rows.find(r => r.id === id);
      if (row)
        putBase(
          sys,
          id,
          k,
          row[k],
          rows.map(r => r.id),
        );
      for (const c of C.list) if (c.set?.[id]) put(c.set, id, k, undefined);
    }
  }

  /** Set rows[id][k] to v in configuration ci alone (other configurations keep theirs). */
  function setIn(sys, ci, id, k, v) {
    const rows = configRows(sys, ci);
    const ids = rows.map(r => r.id);
    if (same(rows.find(r => r.id === id)?.[k], v)) return;
    const c = sys.configs.list[ci];
    if (configsOf(sys, id).length === 1 && !variesByConfig(sys, id, k)) return putBase(sys, id, k, v, ids);
    setVariesByConfig(sys, id, k, true);
    put((c.set ??= {}), id, k, layerValue(k, v, ids), true);
  }

  /** Keys of rows[i] that its solves and focus locks set (their values are each configuration's own). */
  function solvedKeys(rows, i) {
    const r = rows[i];
    const L = r.lock && (r.lock.f1 || r.lock.f2) ? (r.lock.vary ?? []) : [];
    const ks = new Set([...Object.keys(r.solve ?? {}), ...L.filter(k => k !== 'tin')]);
    const n = rows[i + 1]?.lock;
    if (n && (n.f1 || n.f2) && n.vary?.includes('tin')) ks.add('t');
    return ks;
  }

  /** Where configurations sharing a row continue to different rows, its distance out varies by configuration. */
  function forkDistances(sys) {
    const C = sys.configs;
    const paths = C.list.map((_, ci) => poolPath(sys, ci).map(r => r.id));
    for (const row of C.rows) {
      const next = paths.filter(p => p.includes(row.id)).map(p => p[p.indexOf(row.id) + 1] ?? null);
      if (new Set(next).size > 1) setVariesByConfig(sys, row.id, 't', true);
    }
  }

  const newId = (sys, pre) => {
    const used = new Set([...sys.configs.rows.map(r => r.id), ...sys.configs.list.map(c => c.id)]);
    let n = 1;
    while (used.has(pre + n)) n++;
    return pre + n;
  };

  /** Take the active configuration's rows as edited (rows, ids kept on the rows) back into the design. Values change where
   *  they live: a value that varies by configuration changes in this configuration only, a shared one for every
   *  configuration that has the row; values found by solves and locks are kept per configuration. New rows (no id) join
   *  this configuration only; a deleted row leaves every configuration (each
   *  closes the gap the way this one did, adding the row's distance to the one before). Mutates sys; returns it. */
  function writeBack(sys, rows = sys.rows) {
    const C = sys.configs;
    if (!C.fixed) return writeIn(sys, C.active, rows);
    // fixed hardware: a placed row's pose edited here (its own pose values, or its distance in from the same row) is the
    // hardware moved: the configuration placing it takes that pose in its own values, then every one is placed again
    const ci = C.active;
    const M = placers(sys, ci);
    const old = configRows(sys, ci);
    const moves = [];
    if (M.size) {
      const S = Optics.build(rows);
      rows.forEach((r, i) => {
        const at = old.findIndex(o => o.id === r.id);
        if (!M.has(r.id) || at < 0) return;
        const o = old[at];
        const inSame = at > 0 && old[at - 1].id === rows[i - 1].id;
        if (POSE.some(k => !same(o[k], r[k])) || (inSame && !same(old[at - 1].t, rows[i - 1].t)))
          moves.push([r.id, M.get(r.id), Optics.poseOf(S[i - 1])]);
      });
    }
    writeIn(sys, ci, rows, M);
    for (const [id, p, pose] of moves) {
      const rp = configRows(sys, p);
      Optics.applySolves(rp);
      const j = rp.findIndex(r => r.id === id);
      if (j > 0 && Optics.placeRow(rp, j, poseTo(sys, ci, p, pose))) writeIn(sys, p, rp);
    }
    placeConfigs(sys);
    if (rows === sys.rows) refreshRows(sys);
    return sys;
  }

  /** writeBack into configuration ci (rows: its rows as edited). M: its rows placed by others (fixed hardware), whose pose
   *  values (and distance in) are where it meets them, not edits: they aren't written (writeBack moves the hardware). */
  function writeIn(sys, ci, rows, M = new Map()) {
    const C = sys.configs;
    const c = C.list[ci];
    const before = C.list.map((_, k) => configRows(sys, k));
    const old = before[ci];
    const oldIds = old.map(r => r.id);
    const used = new Set([...C.rows.map(r => r.id), ...C.list.map(x => x.id)]);
    for (const r of rows) {
      if (r.id && oldIds.includes(r.id)) continue;
      let n = 1;
      while (used.has('r' + n)) n++;
      if (!r.id || used.has(r.id)) r.id = 'r' + n; // a new row (or a copy of one)
      used.add(r.id);
    }
    const ids = rows.map(r => r.id);
    const shared = id => configsOf(sys, id).length > 1;

    // new rows: into the pool after the row before them, in this configuration only (the Configs column adds them to others)
    rows.forEach((r, i) => {
      if (oldIds.includes(r.id)) return;
      const row = toPool(clone(r), ids);
      if (C.list.length > 1) row.only = [c.id];
      const pos = C.rows.findIndex(q => q.id === ids[i - 1]);
      C.rows.splice(pos + 1, 0, row);
    });
    forkDistances(sys); // a new row makes the one before it a fork: its distance out is then this configuration's own

    // changed values
    rows.forEach((r, i) => {
      const o = old[oldIds.indexOf(r.id)];
      if (!o) return;
      const sk = solvedKeys(rows, i);
      const placed = M.has(r.id);
      for (const k of new Set([...Object.keys(o), ...Object.keys(r)])) {
        if (k === 'id' || same(o[k], r[k])) continue;
        if ((placed && POSE.includes(k)) || (k === 't' && M.has(rows[i + 1]?.id))) continue; // (where it meets the hardware)
        if (placed && k === 'ff' && r.ff) {
          // its terms, but the centre and turn the configuration placing it gives it (here: turned to where it meets it)
          const own = configRows(sys, M.get(r.id)).find(q => q.id === r.id)?.ff ?? {};
          const v = clone(r.ff);
          for (const x of ['at', 'rot']) {
            if (own[x] === undefined) delete v[x];
            else v[x] = clone(own[x]);
          }
          r = { ...r, ff: v };
        }
        if (k === 'solve' && !variesByConfig(sys, r.id, 'solve')) {
          // a solve on a value that differs by configuration is that configuration's own (a focus solve on a fork's
          // distance out, say: the configurations continue to different surfaces)
          const solves = new Set([...Object.keys(o.solve ?? {}), ...Object.keys(r.solve ?? {})]);
          const own = [...solves].some(
            v => !same(o.solve?.[v], r.solve?.[v]) && variesByConfig(sys, r.id, v),
          );
          if (own) setVariesByConfig(sys, r.id, 'solve', true);
        }
        if (variesByConfig(sys, r.id, k)) put((c.set ??= {}), r.id, k, layerValue(k, r[k], ids), true);
        else if (sk.has(k) && shared(r.id)) put((c.solved ??= {}), r.id, k, layerValue(k, r[k], ids));
        else {
          putBase(sys, r.id, k, r[k], ids);
          for (const cc of C.list) if (cc.solved?.[r.id]) put(cc.solved, r.id, k, undefined); // a typed value replaces solved ones
        }
      }
      if ((o.oa === 'angle') !== (r.oa === 'angle') && !variesByConfig(sys, r.id, 'oa')) offAxisOthers(sys, before, r);
    });

    // deleted rows: out of the pool; every other configuration that had one closes its gap too
    const gone = oldIds.filter(id => !ids.includes(id));
    const gaps = [];
    for (const id of gone)
      before.forEach((b, k) => {
        const at = b.findIndex(r => r.id === id);
        if (k !== ci && at > 0) gaps.push([k, b[at - 1].id, (b[at - 1].t ?? 0) + (b[at].t ?? 0)]);
      });
    C.rows = C.rows.filter(r => !gone.includes(r.id));
    for (const cc of C.list) for (const L of [cc.set, cc.solved]) for (const id of gone) if (L) delete L[id];
    for (const [k, id, t] of gaps) if (!gone.includes(id)) setIn(sys, k, id, 't', t);

    forkDistances(sys);
    return sys;
  }

  /** Row r's off-axis, now given the other way (height or normal angle, Optics.offAxisAs), in the active configuration:
   *  writeBack shares its mode, so every other configuration that has it converts its own off-axis value (each by its R
   *  and k as they were: before, every configuration's rows ahead of the edit), wherever that is held — its own values,
   *  what its locks solved, or the pool (then by setIn: d varies by configuration when its value differs). Else an angle
   *  would be read as a height there, and its locks would solve again from that. A configuration that can't take the
   *  mode (no height past 90°, say) keeps its own. Mutates sys. */
  function offAxisOthers(sys, before, r) {
    const C = sys.configs;
    const mode = r.oa === 'angle' ? 'angle' : 'height';
    const conv = (q, d) => {
      const x = { ...clone(q), d };
      return Optics.offAxisAs([x], 0, mode) ? x : null;
    };
    for (const ci of configsOf(sys, r.id)) {
      const q = before[ci].find(x => x.id === r.id);
      if (ci === C.active || !q) continue;
      const c = C.list[ci];
      const x = conv(q, q.d);
      if (!x) {
        put((c.set ??= {}), r.id, 'oa', q.oa, true); // (kept as it was: the mode varies by configuration)
        continue;
      }
      const v = x.d;
      // past the equator, described from the far vertex: its frame turned round too (each from its own pose, wherever that
      // is held; what the active one wrote to the pool may already be it)
      for (const k of ['tilt', 'tiltY', 'clock', 'pivot', 'groove', 'apAt']) {
        if (same(x[k], q[k])) continue;
        if (c.solved?.[r.id] && k in c.solved[r.id]) put(c.solved, r.id, k, clone(x[k]));
        else setIn(sys, ci, r.id, k, clone(x[k]));
      }
      if (c.solved?.[r.id] && 'd' in c.solved[r.id]) {
        // (hidden by its own value, if it has one: converted all the same)
        const w = conv(q, c.solved[r.id].d)?.d;
        put(c.solved, r.id, 'd', isFinite(w) ? w : undefined);
      }
      if (c.set?.[r.id] && 'd' in c.set[r.id]) put(c.set, r.id, 'd', v);
      else if (!(c.solved?.[r.id] && 'd' in c.solved[r.id])) setIn(sys, ci, r.id, 'd', v);
    }
  }

  /** Start configurations (the design becomes configuration 1) and add one: a copy of the active configuration, made active.
   *  Returns its index. */
  function addConfig(sys, name) {
    if (!sys.configs) {
      const seen = new Set(); // (rows keep ids they have, as an import's file surfaces, when unique)
      const rows = sys.rows.map((r, i) => ({ ...r, id: r.id && !seen.has(r.id) ? (seen.add(r.id), r.id) : 'r' + i }));
      const ids = rows.map(r => r.id);
      sys.configs = {
        active: 0,
        show: [],
        list: [{ id: 'c1', name: 'Config 1', set: {}, solved: {} }],
        rows: rows.map(r => toPool(clone(r), ids)),
      };
      sys.rows = configRows(sys, 0);
    }
    const C = sys.configs;
    const from = C.list[C.active];
    const id = newId(sys, 'c');
    C.list.push({
      id,
      name: name ?? `Config ${C.list.length + 1}`,
      set: clone(from.set ?? {}),
      solved: clone(from.solved ?? {}),
    });
    for (const r of C.rows) if (r.only?.includes(from.id)) r.only.push(id);
    C.active = C.list.length - 1;
    placeConfigs(sys);
    sys.rows = configRows(sys, C.active);
    return C.active;
  }

  /** Remove configuration ci (and the rows only it had). With one left, the design goes back to having none. */
  function removeConfig(sys, ci) {
    const C = sys.configs;
    if (!C || C.list.length < 2) return;
    const [gone] = C.list.splice(ci, 1);
    C.rows = C.rows.filter(r => !r.only || (r.only = r.only.filter(x => x !== gone.id)).length);
    C.show = (C.show ?? []).filter(x => x !== gone.id);
    if (C.active > ci) C.active--;
    else if (C.active === ci) C.active = Math.min(ci, C.list.length - 1);
    forkDistances(sys);
    placeConfigs(sys);
    sys.rows = configRows(sys, C.active);
    if (C.list.length === 1) {
      sys.rows.forEach(r => delete r.id);
      delete sys.configs;
    }
  }

  /** Make configuration ci the one in sys.rows. */
  function setActive(sys, ci) {
    sys.configs.active = ci;
    sys.rows = configRows(sys, ci);
  }

  /** Put row `id` into configuration ci, or take it out (taking it out of the active configuration closes the gap there:
   *  its distance joins the row before's). A row in no configuration is deleted. */
  function setMember(sys, id, ci, on) {
    const C = sys.configs;
    const row = poolRow(sys, id);
    const c = C.list[ci];
    if (!row || row === C.rows[0] || inConfig(row, c) === on) return; // (the pupil is in every configuration)
    const before = configRows(sys, ci);
    const at = before.findIndex(r => r.id === id);
    if (on) row.only = [...row.only, c.id];
    else row.only = (row.only ?? C.list.map(x => x.id)).filter(x => x !== c.id);
    if (row.only.length === C.list.length) delete row.only;
    if (!on && at > 0) setIn(sys, ci, before[at - 1].id, 't', (before[at - 1].t ?? 0) + (before[at].t ?? 0));
    if (row.only && !row.only.length) {
      C.rows = C.rows.filter(r => r !== row);
      for (const x of C.list) for (const L of [x.set, x.solved]) if (L) delete L[id];
    }
    forkDistances(sys);
    placeConfigs(sys);
    sys.rows = configRows(sys, C.active);
  }

  /** Move rows `ids` to after row `afterId` (moved itself: the one before it that isn't), in every configuration: the pool's
   *  order changes, and each configuration having any of them closes and centres the gaps (Optics.moveRows) with its own
   *  distances. A value that comes out the same in every configuration stays shared. Mutates sys; returns { map, note } for
   *  the active configuration (map: old row index → new). */
  function moveRowsAll(sys, ids, afterId) {
    const C = sys.configs;
    const moved = new Set(ids.filter(id => id !== C.rows[0].id)); // (the pupil stays first)
    let ai = C.rows.findIndex(r => r.id === afterId);
    while (ai >= 0 && moved.has(C.rows[ai].id)) ai--;
    const none = { map: sys.rows.map((_, i) => i), note: '' };
    if (ai < 0 || !moved.size) return none;
    const before = C.list.map((_, k) => configRows(sys, k));
    const rest = C.rows.filter(r => !moved.has(r.id));
    const at = rest.indexOf(C.rows[ai]);
    C.rows = [...rest.slice(0, at + 1), ...C.rows.filter(r => moved.has(r.id)), ...rest.slice(at + 1)];
    let out = none;
    const changes = [];
    before.forEach((rows, ci) => {
      const sel = rows.flatMap((r, i) => (moved.has(r.id) ? [i] : []));
      if (!sel.length) return;
      const path = poolPath(sys, ci).map(r => r.id);
      const res = Optics.moveRows(
        rows,
        sel,
        rows.findIndex(r => r.id === path[path.indexOf(rows[sel[0]].id) - 1]),
      );
      if (ci === C.active) out = res;
      res.rows.forEach(r => {
        const o = rows.find(q => q.id === r.id);
        for (const k of ['t', 'solve', 'lock']) if (!same(o[k], r[k])) changes.push([ci, r.id, k, r[k]]);
      });
    });
    const keys = [...new Set(changes.map(([, id, k]) => id + ' ' + k))].map(s => s.split(' '));
    const varied = new Set(keys.filter(([id, k]) => variesByConfig(sys, id, k)).map(x => x.join(' ')));
    for (const [ci, id, k, v] of changes) {
      if (k === 't' && C.list[ci].solved?.[id]) put(C.list[ci].solved, id, 't', undefined); // (placed now, not solved)
      setIn(sys, ci, id, k, v);
    }
    for (const [id, k] of keys) {
      // made to vary only by the move, but alike everywhere: shared again
      if (varied.has(id + ' ' + k) || !variesByConfig(sys, id, k)) continue;
      const cs = configsOf(sys, id);
      const vals = cs.map(ci => configRows(sys, ci).find(r => r.id === id)[k]);
      if (!vals.every(v => same(v, vals[0]))) continue;
      const rows = configRows(sys, cs[0]);
      putBase(
        sys,
        id,
        k,
        vals[0],
        rows.map(r => r.id),
      );
      for (const c of C.list) if (c.set?.[id]) put(c.set, id, k, undefined);
    }
    forkDistances(sys);
    placeConfigs(sys);
    sys.rows = configRows(sys, C.active);
    return { map: out.map, note: out.note };
  }

  /** A configuration's rows with its solves and locks applied (for drawing or exporting one that isn't active). */
  function solvedConfig(sys, ci) {
    const rows = configRows(sys, ci);
    Optics.applySolves(rows);
    return rows;
  }

  /** Every configuration as an export takes it (Optics.zemaxConfigs' designs): { name, rows (solved; the active one's
   *  `rows` when given, as the app has them), placed (fixed hardware: Map row id → the configuration placing it, where
   *  both share a frame) }. */
  function exportDesigns(sys, rows) {
    const C = sys.configs;
    return C.list.map((c, ci) => {
      const placed = new Map();
      for (const [id, p] of placers(sys, ci)) if (!c.place && !C.list[p].place) placed.set(id, p);
      return { name: c.name, rows: ci === C.active && rows ? rows : solvedConfig(sys, ci), placed };
    });
  }

  Object.assign(Optics, {
    configRows,
    exportDesigns,
    configsOf,
    variesByConfig,
    configValues,
    setVariesByConfig,
    setIn,
    writeBack,
    addConfig,
    removeConfig,
    setActive,
    setMember,
    forkDistances,
    solvedConfig,
    moveRowsAll,
    placeConfigs,
    replaceConfigs: replace,
    placedBy,
    unplaced,
    setFixed,
    setFollow,
    moveConfig,
    fixAsBuilt,
  });
  if (typeof module === 'object') module.exports = Optics;
})(typeof module === 'object' ? require('./python.js') : globalThis.Optics);
