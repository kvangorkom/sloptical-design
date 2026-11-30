// versions.js — saved versions of a design, kept in its own file (File ▸ Versions).
//
// A design file is the design itself (what File ▸ Save always wrote, so every reader of it is unchanged) and, after it, one
// more key, `versions`: every version saved, so nothing saved is lost, whoever wrote the file next.
//
//   "versions": {
//     "v": 1,
//     "head": "p81a",            // the version the design above it is (if it isn't: it was changed outside, see below)
//     "list": [                  // in the order they were saved (one per line in the file, so a save is one line in git)
//       { "id": "k3f9", "parent": null, "at": "2026-11-29T14:02:11Z", "by": "save", "hash": "…", "full": { …design } },
//       { "id": "p81a", "parent": "k3f9", "at": "…", "by": "save", "note": "sent to vendor", "hash": "…", "patch": [ … ] },
//     ]
//   }
//
// • A version holds what changed from the one it came from (`parent`: designPatch), or every 25th along a line, or when a
//   patch wouldn't reproduce it, the whole design (`full`), so rebuilding one never applies a long run of patches.
// • `hash` (designHash) is its design's fingerprint: a rebuilt version is checked against it, and a file whose design
//   isn't its head's was changed outside (a script, an editor, an older copy of the app, git): the app saves that design as
//   a version of its own (by 'outside') before its own.
// • Versions are linked by parent, not numbered: two tabs saving the same file make two lines from one version, and both are
//   kept (mergeVersions). They are numbered in the order saved, when shown.
// • `by`: 'save', 'save as' (from: the file it was saved from), 'outside', 'revert' (from: the version's id). `note`: the
//   user's label, optional.
//
// The history is never part of the design (sys): links, read-only pages, exports and extensions see only the design.

(function engineVersions(Optics) {
  ('use strict');
  const KEY = 25; // (a whole design at least every KEY versions along a line)
  const plain = v => v && typeof v === 'object' && !Array.isArray(v);
  const json = v => JSON.stringify(v);
  const clone = v => (v === undefined ? v : JSON.parse(json(v)));

  /** The design's fingerprint: FNV-1a (two 32-bit runs) of its JSON with keys sorted, so the order a writer puts them in
   *  doesn't matter. 16 hex digits. */
  function designHash(o) {
    const canon = v =>
      Array.isArray(v)
        ? `[${v.map(canon).join(',')}]`
        : plain(v)
          ? `{${Object.keys(v)
              .filter(k => v[k] !== undefined)
              .sort()
              .map(k => json(k) + ':' + canon(v[k]))
              .join(',')}}`
          : json(v ?? null);
    const t = canon(o);
    let [h1, h2] = [0x811c9dc5, 0x01000193 ^ t.length];
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ c, 0x01000197) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  /** The changes that make design a into b, as operations on paths (arrays of keys and indices), applied in order by
   *  applyPatch: ['s', path, value] sets, ['d', path] deletes a key, ['r', path, i, n, ...items] splices an array. Lists
   *  of objects (rows, configurations, shapes) are matched by id where all have one, else by name and type (alignKeys), so
   *  an inserted row is one splice and the rows after it keep their own small changes; an item a patch would take more to
   *  describe than itself is set whole. Other arrays (fields, terms) are set whole. */
  function designPatch(a, b) {
    const ops = [];
    const gen = (x, y, path, out) => {
      if (json(x) === json(y)) return;
      if (plain(x) && plain(y)) {
        for (const k of Object.keys(x)) if (!(k in y) || y[k] === undefined) x[k] !== undefined && out.push(['d', [...path, k]]);
        for (const k of Object.keys(y))
          if (y[k] === undefined) continue;
          else if (!(k in x) || x[k] === undefined) out.push(['s', [...path, k], clone(y[k])]);
          else gen(x[k], y[k], [...path, k], out);
        return;
      }
      const objs = v => Array.isArray(v) && v.length && v.every(plain);
      if (objs(x) && objs(y)) {
        const k = [...x, ...y].every(e => e.id != null) ? e => 'id:' + e.id : e => `${e.name ?? ''}|${e.type ?? ''}`;
        let at = 0; // (the array being patched is y's first `at` items, then x's from this pair on)
        for (const [i, j] of Optics.alignKeys(x.map(k), y.map(k))) {
          const last = out.at(-1);
          // (a run of removals and insertions is one splice: it removes x's items at `at` and puts y's there)
          const run = last?.[0] === 'r' && json(last[1]) === json(path) && last[2] + last.length - 4 === at;
          if (j < 0) {
            if (run) last[3]++;
            else out.push(['r', path, at, 1]);
          } else if (i < 0) {
            if (run) last.push(clone(y[j]));
            else out.push(['r', path, at, 0, clone(y[j])]);
            at++;
          } else {
            const sub = [];
            gen(x[i], y[j], [...path, at], sub);
            if (json(sub).length > json(y[j]).length) out.push(['s', [...path, at], clone(y[j])]);
            else out.push(...sub);
            at++;
          }
        }
        return;
      }
      out.push(['s', path, clone(y)]);
    };
    gen(clone(a), clone(b), [], ops);
    return ops;
  }

  /** Design a with patch p applied (designPatch's operations, in order); a is untouched. */
  function applyPatch(a, p) {
    const o = clone(a);
    const root = { o };
    for (const [op, path, ...rest] of p) {
      const full = ['o', ...path];
      let at = root;
      for (const k of full.slice(0, -1)) at = at[k];
      const k = full.at(-1);
      if (op === 's') at[k] = clone(rest[0]);
      else if (op === 'd') delete at[k];
      else if (op === 'r') at[k].splice(rest[0], rest[1], ...clone(rest.slice(2)));
      else throw Error(`not a patch operation: ${op}`);
    }
    return root.o;
  }

  const byId = (st, id) => st.list.find(v => v.id === id);
  /** Version id's design, rebuilt from the nearest whole one before it; checked against its hash (a mismatch throws:
   *  the history is damaged there). */
  function versionDesign(st, id) {
    const run = [];
    for (let v = byId(st, id); v; v = v.full ? null : byId(st, v.parent)) {
      run.push(v);
      if (!v.full && !byId(st, v.parent)) throw Error(`version ${v.id} is missing the version it came from`);
    }
    if (!run.length) throw Error(`no version ${id}`);
    let o = clone(run.at(-1).full);
    for (let k = run.length - 2; k >= 0; k--) o = applyPatch(o, run[k].patch);
    if (run[0].hash && designHash(o) !== run[0].hash) throw Error(`version ${id} doesn’t rebuild as saved`);
    return o;
  }
  /** How many patches lead to version id from the whole design before it. */
  const depth = (st, id) => {
    let n = 0;
    for (let v = byId(st, id); v && !v.full; v = byId(st, v.parent)) n++;
    return n;
  };
  const newId = st => {
    let id;
    do id = Math.random().toString(36).slice(2, 10);
    while (byId(st, id));
    return id;
  };

  /** A new history (or st, copied) with design o saved as a version after `parent` (default: st.head), which becomes the
   *  head. meta: { by, note, from, at (ISO time; default now) }. A design the same as its parent's isn't saved again
   *  (unless it has a note or isn't a plain save): st comes back with head = parent. */
  function addVersion(st, o, meta = {}) {
    const s = st ? { v: 1, head: st.head ?? null, list: [...st.list] } : { v: 1, head: null, list: [] };
    const parent = meta.parent !== undefined ? meta.parent : s.head;
    const hash = designHash(o);
    const p = parent && byId(s, parent);
    if (p && p.hash === hash && !meta.note && (meta.by ?? 'save') === 'save') return { ...s, head: p.id };
    const v = { id: newId(s), parent: p ? p.id : null, at: meta.at ?? new Date().toISOString(), by: meta.by ?? 'save' };
    if (meta.from) v.from = meta.from;
    if (meta.note) v.note = String(meta.note);
    v.hash = hash;
    let patch = null;
    if (p && depth(s, p.id) < KEY - 1)
      try {
        const base = versionDesign(s, p.id);
        patch = designPatch(base, o);
        if (designHash(applyPatch(base, patch)) !== hash) patch = null; // (a patch that doesn't come back: the whole)
      } catch {
        patch = null;
      }
    if (patch) v.patch = patch;
    else v.full = clone(o);
    s.list.push(v);
    s.head = v.id;
    return s;
  }

  /** Both histories' versions (by id; the same version in both is one, as b has it: only a note can differ), in the order
   *  saved; head: b's. */
  function mergeVersions(a, b) {
    if (!a) return b;
    if (!b) return a;
    const list = [...b.list];
    for (const v of a.list) if (!byId(b, v.id)) list.push(v);
    list.sort((p, q) => (p.at < q.at ? -1 : p.at > q.at ? 1 : 0));
    return { v: 1, head: b.head ?? a.head, list };
  }

  /** The history without the versions `drop` (ids) — or, a number, keeping only that many of the newest — every kept
   *  version that came from a dropped one made whole (its design written out) and its parent cleared. */
  function dropVersions(st, drop) {
    if (!st) return st;
    const gone = new Set(
      typeof drop === 'number' ? st.list.slice(0, Math.max(0, st.list.length - drop)).map(v => v.id) : drop,
    );
    if (!gone.size) return st;
    const list = st.list
      .filter(v => !gone.has(v.id))
      .map(v => {
        if (v.full || !gone.has(v.parent)) return v;
        const { patch, ...w } = v;
        void patch;
        return { ...w, parent: null, full: versionDesign(st, v.id) };
      });
    return { v: 1, head: gone.has(st.head) ? null : st.head, list };
  }

  /** A design file's text: the design as Save writes it (one space indent), then its history, one version a line. */
  function designFile(o, st) {
    const body = JSON.stringify(o, null, 1);
    if (!st?.list?.length) return body;
    const lines = st.list.map(v => '   ' + JSON.stringify(v)).join(',\n');
    return (
      body.replace(/\n}$/, '') +
      `,\n "versions": {\n  "v": 1,\n  "head": ${JSON.stringify(st.head)},\n  "list": [\n${lines}\n  ]\n }\n}`
    );
  }

  /** A design file's object split into the design (without `versions`) and its history (null if it has none, or one
   *  this version can't read). */
  function splitDesign(o) {
    if (!plain(o) || !('versions' in o)) return { design: o, versions: null };
    const { versions, ...design } = o;
    const ok = plain(versions) && versions.v === 1 && Array.isArray(versions.list) && versions.list.every(plain);
    return { design, versions: ok ? { v: 1, head: versions.head ?? null, list: versions.list } : null };
  }

  /** Whether design o is the history's head (false: it was changed outside since, or there is no head). */
  const atHead = (st, o) => !!st?.head && byId(st, st.head)?.hash === designHash(o);

  Object.assign(Optics, {
    designHash,
    designPatch,
    applyPatch,
    versionDesign,
    addVersion,
    mergeVersions,
    dropVersions,
    designFile,
    splitDesign,
    atHead,
  });
  if (typeof module === 'object') module.exports = Optics;
})(typeof module === 'object' ? require('./shapes.js') : globalThis.Optics);
