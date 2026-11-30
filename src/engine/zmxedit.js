// zmxedit.js — a design imported from a .zmx, written back into that very file (zemaxEdit): the file as it was, with only
// what the design changed, so that a diff against the original shows the edits and nothing else. Everything the import
// leaves out or this tool can't say (coordinate breaks as the designer laid them out, pickups and solves, apertures and
// coatings, non-sequential parts, the merit function, tolerances, notes) stays as it was.

(function engineZmxEdit(Optics) {
  if (typeof module !== 'object') (Optics.SOURCES ??= []).push(String(engineZmxEdit)); // (extensions' worker rebuilds the engine from these)
  ('use strict');
  const { add, dot, cross, toW, build, trace, fromZemax, exportDesigns, applySolves, asphTerms, pAffine } =
    Optics;

  // ── The file as lines ───────────────────────────────────────────────────────────────────────────────────────────────
  /** The file as lines (its own line ends kept) and where things are in it: each surface's block (SURF i to the next
   *  unindented line), the multi-configuration editor's operands ({ op, a: the values after it, li: its line }), the
   *  number of configurations n and the saved one. */
  function readDoc(text) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const doc = { eol, lines: text.split(eol) };
    index(doc);
    return doc;
  }
  function index(doc) {
    doc.surf = new Map();
    doc.ops = [];
    doc.n = 1;
    doc.saved = 1;
    let cur = null;
    doc.lines.forEach((l, i) => {
      if (!l.trim()) return;
      if (/^\s/.test(l)) {
        if (cur) cur.end = i + 1;
        return;
      }
      const t = l.trim().split(/\s+/);
      cur = null;
      if (t[0] === 'SURF') doc.surf.set(+t[1], (cur = { zi: +t[1], at: i, end: i + 1 }));
      else if (t[0] === 'MNUM') [doc.n, doc.saved, doc.mnum] = [+t[1] || 1, +t[2] || 1, i];
      else if (
        /^[A-Z]{4}$/.test(t[0]) &&
        t.length >= 7 &&
        t.includes('""') &&
        +t[2] >= 1 &&
        Number.isInteger(+t[2])
      )
        doc.ops.push({ op: t[0], a: t.slice(1), li: i });
    });
  }
  const docText = doc => doc.lines.join(doc.eol);
  const copyDoc = doc => ({ ...doc, lines: doc.lines.slice() }); // (for trials that change values only, not lines)
  const toks = l => [...l.matchAll(/\S+/g)];
  const num = v => (v === undefined ? 0 : /^-?inf/i.test(v) ? (v[0] === '-' ? -Infinity : Infinity) : +v);
  /** Token k of line li set to v, the rest of the line (its spacing, trailing blanks) left as it was. */
  function setTok(doc, li, k, v) {
    const l = doc.lines[li];
    const t = toks(l);
    if (k < t.length) doc.lines[li] = l.slice(0, t[k].index) + v + l.slice(t[k].index + t[k][0].length);
    else doc.lines[li] = l.replace(/\s+$/, '') + ' ' + v;
  }
  /** The line in surface zi's block whose key is key (and, for numbered keys, whose number is p), or -1. */
  function lineOf(doc, zi, key, p) {
    const b = doc.surf.get(zi);
    if (!b) return -1;
    for (let i = b.at + 1; i < b.end; i++) {
      const t = doc.lines[i].trim().split(/\s+/);
      if (t[0] === key && (p === undefined || +t[1] === p)) return i;
    }
    return -1;
  }
  const linesOf = (doc, zi, key) => {
    const b = doc.surf.get(zi);
    const out = [];
    for (let i = b?.at + 1; b && i < b.end; i++) if (doc.lines[i].trim().split(/\s+/)[0] === key) out.push(i);
    return out;
  };
  /** A line into surface zi's block: after the last of its key's lines, else after `after` (a key), else at its end. */
  function insertIn(doc, zi, line, after) {
    const b = doc.surf.get(zi);
    const key = line.trim().split(/\s+/)[0];
    const same = linesOf(doc, zi, key);
    const a = after ? lineOf(doc, zi, after) : -1;
    const at = same.length ? same.at(-1) + 1 : a >= 0 ? a + 1 : b.end;
    doc.lines.splice(at, 0, '  ' + line);
    index(doc);
  }

  // ── Numbers as OpticStudio writes them ─────────────────────────────────────────────────────────────────────────────
  /** C's %.17g (how OpticStudio writes the lens data). */
  function g17(v) {
    if (!isFinite(v)) return v > 0 ? 'INFINITY' : '-INFINITY';
    if (v === 0) return Object.is(v, -0) ? '-0' : '0';
    const [m, x] = v.toExponential(16).split('e');
    const e = +x;
    if (e < -4 || e >= 17)
      return m.replace(/\.?0+$/, '') + 'e' + (e < 0 ? '-' : '+') + String(Math.abs(e)).padStart(2, '0');
    return v
      .toFixed(Math.max(0, 16 - e))
      .replace(/(\.\d*?)0+$/, '$1')
      .replace(/\.$/, '');
  }
  /** v written as the token it replaces was: an exponential form keeps its digits and exponent width, else %.17g. */
  function like(old, v) {
    const m = /^-?\d\.(\d+)([eE])([+-])(\d+)$/.exec(old ?? '');
    if (!m || !isFinite(v)) return g17(v);
    const [mt, x] = v.toExponential(m[1].length).split('e');
    return mt + m[2] + (+x < 0 ? '-' : '+') + String(Math.abs(+x)).padStart(m[4].length, '0');
  }
  const E12 = v => like('0.000000000000E+00', v);
  const near = (a, b, tol = 1e-12) => a === b || Math.abs(a - b) <= tol * (1 + Math.abs(a) + Math.abs(b));

  // ── Values: the lens data (the saved configuration's), or an operand in the multi-configuration editor ──────────────
  // A cell: { key: 'DISZ' | 'CURV' | 'CONI' | 'PARM' | 'XDAT', p (PARM, XDAT: its number) }.
  const CODE = { DISZ: 'THIC', CURV: 'CRVT', CONI: 'CONN', PARM: 'PRAM' };
  const at2 = c => c.key === 'PARM' || c.key === 'XDAT'; // (its value after its number)
  const opsOf = (doc, zi, c) =>
    CODE[c.key]
      ? doc.ops.filter(o => o.op === CODE[c.key] && +o.a[0] === zi && (c.key !== 'PARM' || +o.a[4] === c.p))
      : [];
  function ldeTok(doc, zi, c) {
    const li = lineOf(doc, zi, c.key, at2(c) ? c.p : undefined);
    return li < 0 ? undefined : toks(doc.lines[li])[at2(c) ? 2 : 1]?.[0];
  }
  /** The value of cell c of surface zi in configuration k. */
  function cellVal(doc, zi, c, k) {
    const o = opsOf(doc, zi, c).find(o => +o.a[1] === k);
    return num(o ? o.a[2] : ldeTok(doc, zi, c));
  }
  /** Cell c of surface zi in the lens data set to v (its line added if it has none). */
  function setLde(doc, zi, c, v, note) {
    const li = lineOf(doc, zi, c.key, at2(c) ? c.p : undefined);
    if (li < 0) {
      if (!v && c.key !== 'DISZ') return; // (an absent value is 0)
      insertIn(
        doc,
        zi,
        `${c.key} ${at2(c) ? c.p + ' ' : ''}${g17(v)}`,
        c.key === 'CONI' ? 'CURV' : undefined,
      );
      note?.(zi, c);
      return;
    }
    const k = at2(c) ? 2 : 1;
    const old = toks(doc.lines[li])[k]?.[0];
    if (old !== undefined && near(num(old), v, 1e-15)) return;
    setTok(doc, li, k, like(old, v));
    note?.(zi, c);
  }
  /** Operand lines for cell c of surface zi, one per configuration (values vs), after the editor's last operand. */
  function addOps(doc, code, zi, p, vs) {
    const last = Math.max(doc.mnum ?? -1, ...doc.ops.map(o => o.li));
    const pad = v => String(v).padStart(3);
    const lines = vs.map(
      (v, i) =>
        `${code} ${pad(zi)} ${pad(i + 1)} ${v} 0 ${p} 0 1 1 1.000000000000E+00 0.000000000000E+00 0 "" 0`,
    );
    doc.lines.splice(last + 1, 0, ...lines);
    index(doc);
  }
  /** Cell c of surface zi set, in the configurations want (Map k → v) has; the others keep theirs. Where the editor
   *  has the cell, each configuration's operand (and the lens data, for the saved one); else the lens data, when the
   *  values agree, or new operands, when they don't. */
  function setCell(doc, zi, c, want, note) {
    const ops = opsOf(doc, zi, c);
    if (ops.length) {
      for (const o of ops) {
        const k = +o.a[1];
        if (want.has(k) && !near(+o.a[2], want.get(k), 1e-15)) {
          setTok(doc, o.li, 3, like(o.a[2], want.get(k)));
          note?.(zi, c);
        }
      }
      index(doc);
      if (want.has(doc.saved)) setLde(doc, zi, c, want.get(doc.saved), note);
      return;
    }
    const all = Array.from({ length: doc.n }, (_, i) =>
      want.has(i + 1) ? want.get(i + 1) : cellVal(doc, zi, c, i + 1),
    );
    if (all.every(v => near(v, all[0], 1e-15)) || !CODE[c.key])
      return setLde(doc, zi, c, all[doc.saved - 1], note);
    setLde(doc, zi, c, all[doc.saved - 1], note);
    addOps(doc, CODE[c.key], zi, c.key === 'PARM' ? c.p : 0, all.map(E12));
    note?.(zi, c, true);
  }

  // ── The file's own structure ───────────────────────────────────────────────────────────────────────────────────────
  const typeOf = (doc, zi) => {
    const li = lineOf(doc, zi, 'TYPE');
    return li < 0 ? 'STANDARD' : doc.lines[li].trim().split(/\s+/)[1];
  };
  /** The surfaces configuration k traces (not hidden from it, as the import reads IGNM and IGNR). */
  function pathOf(doc, k) {
    const ign = new Set();
    for (const zi of doc.surf.keys()) {
      const li = lineOf(doc, zi, 'HIDE');
      if (li >= 0 && doc.lines[li].trim().split(/\s+/)[6] === '1') ign.add(zi);
    }
    for (const o of doc.ops)
      if ((o.op === 'IGNM' || o.op === 'IGNR') && +o.a[1] === k)
        for (let z = +o.a[0]; z <= (o.op === 'IGNM' ? Math.max(+o.a[0], +o.a[4] || 0) : +o.a[0]); z++)
          +o.a[2] ? ign.add(z) : ign.delete(z);
    return [...doc.surf.keys()].filter(zi => zi > 0 && !ign.has(zi)).sort((a, b) => a - b);
  }
  /** Pickups and solves: { from: [{ zi, c, src, sc, off, sp }] (a value picked up from another), fixed: Set of
   *  'zi key p' (a picked-up or solved value, not free to set), chief: chief-ray solves ('zi p') }. A curvature taken
   *  from a thickness (CURV … 2: see the import's thicknessPickups) makes that thickness fixed too. */
  function pickups(doc) {
    const from = [];
    const fixed = new Set();
    for (const zi of doc.surf.keys()) {
      for (const li of linesOf(doc, zi, 'PPAR')) {
        const a = doc.lines[li].trim().split(/\s+/).slice(1);
        fixed.add(`${zi} PARM ${+a[0]}`);
        if (a[1] !== '-1' && +a[1] >= 0)
          from.push({
          zi,
          c: { key: 'PARM', p: +a[0] },
          src: +a[1],
          sc: num(a[2]),
          off: num(a[3]),
          sp: +a[4] || +a[0],
        });
      }
      for (const li of linesOf(doc, zi, 'PZUP')) {
        const a = doc.lines[li].trim().split(/\s+/).slice(1);
        fixed.add(`${zi} DISZ`);
        from.push({ zi, c: { key: 'DISZ' }, src: +a[0], sc: num(a[1]), off: num(a[2]) });
      }
      const cv = lineOf(doc, zi, 'CURV');
      const a = cv >= 0 ? doc.lines[cv].trim().split(/\s+/).slice(1) : [];
      if (a[4] === '2' && +a[0] && +a[3]) {
        const fits = [...doc.surf.keys()].filter(q => {
          const t = num(ldeTok(doc, q, { key: 'DISZ' }));
          return t && Math.abs(+a[3] / t - +a[0]) <= 1e-9 * Math.abs(+a[0]);
        });
        const src = fits.length > 1 ? fits.find(q => q === +a[2] - 20) : fits[0];
        if (src !== undefined) fixed.add(`${src} DISZ`);
      }
    }
    return { from, fixed };
  }
  /** Values picked up from others set again from their sources (in the lens data), as OpticStudio will. */
  function applyPickups(doc, pk) {
    for (let pass = 0; pass < 3; pass++)
      for (const q of pk.from) {
        const v = cellVal(
        doc,
        q.src,
        q.c.key === 'DISZ' ? { key: 'DISZ' } : { key: 'PARM', p: q.sp },
        doc.saved,
      );
        setLde(doc, q.zi, q.c, q.sc * v + q.off);
      }
  }

  // ── Frames ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  // A frame: { O, X, Y, Z } (origin, axes) in the file's global coordinates, in mm.
  /** This tool's coordinates of configuration k as the file's (place: an import's, see fromZemax `frames`). */
  const toFile = P => {
    const back = d => (P.xz ? [d[1], -d[0], d[2]] : d); // (the x–z plane drawn as y–z)
    const dir = v => back([0, 1, 2].map(i => P.X[i] * v[0] + P.Y[i] * v[1] + P.Z[i] * v[2]));
    return { dir, pt: v => add(back(P.E), dir(v)) };
  };
  const inv = F => [F.X, F.Y, F.Z];
  /** Frame G's origin and axes in frame F's own coordinates. */
  const rel = (F, G) => ({
    off: inv(F).map(e => dot(e, add(G.O, F.O, -1))),
    R: inv(F).map(e => [G.X, G.Y, G.Z].map(g => dot(e, g))),
  });
  /** Frame F carried by relation q (rel's): what G was to F's old self. */
  const carry = (F, q) => {
    const w = v => add(add(F.X.map(x => x * v[0]), F.Y.map(y => y * v[1])), F.Z.map(z => z * v[2]));
    return {
      O: add(F.O, w(q.off)),
      X: w(q.R.map(r => r[0])),
      Y: w(q.R.map(r => r[1])),
      Z: w(q.R.map(r => r[2])),
    };
  };
  const sameFrame = (F, G, tol = 1e-9) =>
    Math.hypot(...add(F.O, G.O, -1)) < tol &&
    ['X', 'Y', 'Z'].every(a => Math.hypot(...add(F[a], G[a], -1)) < tol * 1e-2);
  /** Pose error of F from the target T: [the origin's (mm), the turn's (rad, as a rotation vector, × 100 mm)]. free:
   *  { clock: its turn about its own axis doesn't count, slide: nor its origin's place in its own plane }. */
  function poseErr(F, T, free = {}) {
    let d = add(F.O, T.O, -1);
    if (free.slide) d = T.Z.map(z => z * dot(d, T.Z));
    // R = T Fᵀ: its skew part is the rotation vector, for small turns
    const R = [0, 1, 2].map(i => [0, 1, 2].map(j => T.X[i] * F.X[j] + T.Y[i] * F.Y[j] + T.Z[i] * F.Z[j]));
    let w = [(R[2][1] - R[1][2]) / 2, (R[0][2] - R[2][0]) / 2, (R[1][0] - R[0][1]) / 2];
    if (dot(T.Z, F.Z) < 0) {
      const c = cross(F.Z, T.Z);
      w = add(w, Math.hypot(...c) ? unitOf(c) : T.X, 2);
    }
    if (free.clock) w = add(w, T.Z, -dot(w, T.Z));
    return [...d, ...w.map(v => 100 * v)];
  }
  const unitOf = v => v.map(x => x / Math.hypot(...v));
  /** The least turn taking direction a to b, as a function of a vector (Rodrigues). */
  function least(a, b) {
    const k = cross(a, b);
    const s = Math.hypot(...k);
    const c = dot(a, b);
    if (s < 1e-15) return v => (c > 0 ? v : v.map(x => -x)); // (none, or a half turn: a flip, which keeps it square)
    const u = k.map(x => x / s);
    return v => add(add(v.map(x => x * c), cross(u, v).map(x => x * s)), u.map(x => x * dot(u, v) * (1 - c)));
  }

  // ── Least squares on a few columns ────────────────────────────────────────────────────────────────────────────────
  /** x minimising |J x + r| over the columns cols of J (rows of J are residuals); { x, res } or null (rank short). */
  function lsq(J, r, cols) {
    const n = cols.length;
    const A = cols.map(a => cols.map(b => J.reduce((s, row) => s + row[a] * row[b], 0)));
    const g = cols.map(a => -J.reduce((s, row, i) => s + row[a] * r[i], 0));
    const diag = A.map((row, i) => row[i]);
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let q = i + 1; q < n; q++) if (Math.abs(A[q][i]) > Math.abs(A[p][i])) p = q;
      if (Math.abs(A[p][i]) <= 1e-12 * Math.max(...diag)) return null;
      [A[i], A[p], g[i], g[p]] = [A[p], A[i], g[p], g[i]];
      for (let q = i + 1; q < n; q++) {
        const f = A[q][i] / A[i][i];
        for (let k = i; k < n; k++) A[q][k] -= f * A[i][k];
        g[q] -= f * g[i];
      }
    }
    const x = Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--)
      x[i] = (g[i] - A[i].slice(i + 1).reduce((s, a, k) => s + a * x[i + 1 + k], 0)) / A[i][i];
    const res = Math.hypot(...r.map((v, i) => v + cols.reduce((s, a, k) => s + J[i][a] * x[k], 0)));
    return { x, res };
  }
  function* combos(n, k, from = 0, pre = []) {
    if (!k) return yield pre;
    for (let i = from; i <= n - k; i++) yield* combos(n, k - 1, i + 1, [...pre, i]);
  }

  // ── Rows: what the design changed ──────────────────────────────────────────────────────────────────────────────────
  const SHAPE = ['type', 'R', 'k', 'Rx', 'ff', 'lines', 'order', 'groove', 'f', 'oa'];
  const MEDIUM = ['n', 'abbe', 'sell', 'no', 'abbeO', 'sellO', 'cax'];
  const same = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') return near(a, b, 1e-12);
    if (Array.isArray(a) && Array.isArray(b))
      return a.length === b.length && a.every((v, i) => same(v, b[i]));
    if (a && b && typeof a === 'object' && typeof b === 'object')
      return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => same(a[k], b[k]));
    return (a ?? 0) === (b ?? 0) || (!a && !b);
  };
  const shapeChanged = (a, d) =>
    SHAPE.some(k => !same(a[k], d[k])) || !same(asphTerms(a.asph ?? {}), asphTerms(d.asph ?? {}));
  const mediumChanged = (a, d) => MEDIUM.some(k => !same(a[k], d[k]));

  /** The design (sys, or its rows for a single one; rows: the active configuration's as edited) written into the .zmx it
   *  was imported from (src: its text, as decodeText gives it), with the import's settings (plane, keepDummies, the
   *  glass catalogues). Rows are matched to the file's surfaces by id (z12: surface 12, as the import names them), so the
   *  design must still have the file's surfaces and configurations, in order (else it throws: export a new file then).
   *  Written in place, nothing else touched:
   *  - shapes and media: radius, conic, asphere and XY freeform terms (in the file's own frame of the surface), a
   *    grating's lines and order, a glass (by name from a catalogue, else a model glass), a crystal's mode on its
   *    BIRE__IN (and its axis), comments. A surface whose type changes (a freeform added) changes its TYPE.
   *  - moves: a surface the design moved is put where it is by the thicknesses and coordinate-break values of the
   *    surfaces just before it, back to the last surface with a row (those after it stay put the same way): of those,
   *    the fewest that do it, then the least change; a value picked up or solved is left to OpticStudio (and worked out
   *    here as it will: pickups set again, chief-ray solves traced).
   *  - per configuration: a value the editor holds changes there; a value that comes to differ between configurations
   *    gets operands of its own.
   *  The result is imported again and traced against the design. Returns { text, warnings, changes (what was written,
   *  by surface), dev (mm: the largest distance between their rays where they end) }. */
  function zemaxEdit(
    src,
    sys,
    { rows, plane = 'auto', keepDummies = false, glasses = {}, fixed = true } = {},
  ) {
    const warnings = [];
    const doc = readDoc(src);
    const orig = fromZemax(src, { plane, keepDummies, glasses, fixed });
    plane = orig.plane;
    const multi = !!orig.configs;
    // the configurations, by the file's numbers
    const C = sys.configs;
    if (!!C !== multi || (C && C.list.length !== doc.n))
      throw Error('the design’s configurations aren’t the file’s: export a new file');
    const kOf = ci => (C ? +/^c(\d+)$/.exec(C.list[ci].id)?.[1] : 1);
    if (C && new Set(C.list.map((_, ci) => kOf(ci))).size !== doc.n)
      throw Error('the design’s configurations aren’t the file’s: export a new file');
    const solved = rs => {
      const r = JSON.parse(JSON.stringify(rs));
      applySolves(r);
      return r;
    };
    const D = {};
    const A = {};
    if (C) {
      exportDesigns(sys, rows ?? sys.rows).forEach((d, ci) => (D[kOf(ci)] = d.rows));
      const As = { rows: orig.rows, configs: orig.configs };
      exportDesigns(As).forEach((d, ci) => (A[+As.configs.list[ci].id.slice(1)] = d.rows));
    } else {
      D[1] = solved(rows ?? sys.rows);
      A[1] = solved(orig.rows);
    }
    const ks = Object.keys(D).map(Number);
    for (const k of ks) {
      const ia = A[k].map(r => r.id).join(' ');
      const id = D[k].map(r => r.id).join(' ');
      if (ia !== id)
        throw Error(
          `${C ? `configuration ${k}: ` : ''}surfaces added, removed or reordered since the import: the file’s structure can’t take that; export a new file`,
        );
    }
    // glasses the file names that this import couldn't find (no catalogue for them) while a medium differs: the design
    // may have come in with the catalogue (or the change is real; there's no telling). Traced without it, the file's
    // optics go otherwise (a prism's deviation), so where its surfaces are can't be worked out: refuse, naming them
    const lost = orig.missing ?? [];
    if (lost.length && ks.some(k => A[k].some((a, i) => mediumChanged(a, D[k][i]))))
      throw Object.assign(
        Error(`load the glass catalogue with ${lost.join(', ')} first (a medium differs)`),
        { needGlasses: lost },
      );
    // fields, wavelengths, the pupil: not written
    const beam = (rs, s) =>
      JSON.stringify([rs[0].ap, rs[0].R || 0, rs[0].fields ?? s.fields, rs[0].lam ?? s.lambda]);
    for (const k of ks)
      if (beam(A[k], orig) !== beam(D[k], sys))
        warnings.push(
          `${C ? `configuration ${k}: ` : ''}the pupil, fields or wavelength changed: not written (the file keeps its own)`,
        );
    // axis ray of configurations whose fields differ: as the import takes it
    const axisZ =
      multi &&
      ['XFIE', 'YFIE'].some(op =>
        doc.ops.some(
          o => o.op === op && doc.ops.some(p => p.op === op && p.a[0] === o.a[0] && +p.a[2] !== +o.a[2]),
        ),
      );
    const imp = (txt, k, o = {}) =>
      fromZemax(txt, { plane, keepDummies, glasses, axisZ, ...(multi && { config: k }), frames: true, ...o });
    // what was changed, by surface (for the result)
    const changes = new Map();
    const note = (zi, c) => {
      const s = changes.get(zi) ?? changes.set(zi, new Set()).get(zi);
      s.add(c.key === 'PARM' || c.key === 'XDAT' ? `${c.key} ${c.p}` : c.key);
    };
    const nameOf = zi => {
      const li = lineOf(doc, zi, 'COMM');
      return li < 0 ? '' : doc.lines[li].trim().slice(5).trim();
    };

    // each configuration: its frames as the file has them, and each row's export (its frame, the lines it would write)
    const G = { glasses: { ...Optics.zmxParts.ownCrystals(), ...glasses }, used: new Set() };
    const per = {};
    for (const k of ks) {
      const im = imp(src, k);
      const T = toFile(im.place);
      const g = F => ({ O: T.pt(F.V), X: T.dir(F.X), Y: T.dir(F.Y), Z: T.dir(F.Z) });
      const exA = Optics.zmxParts.zmxPath(A[k], A[k][0].lam ?? orig.lambda, G, im.fields);
      // (a freeform in the tangent frame is an OFFAXISCF where it can be one, in its tangent frame: a surface the file has
      // in its parent's frame is moved there and retyped, as the shapes below write it)
      const exD = Optics.zmxParts.zmxPath(D[k], D[k][0].lam ?? sys.lambda, G, im.fields);
      const SD = build(D[k]);
      const SA = build(A[k]);
      // where an aperture is centred (in the file's coordinates): its row's surface, apAt off the segment centre
      const apC = (s, r) => T.pt(add(s.V, toW(s, [r.apAt?.[0] ?? 0, s.d + (r.apAt?.[1] ?? 0), 0])));
      const rowsOf = new Map();
      A[k].forEach((a, i) => {
        if (!i) return;
        const zi = +/^z(\d+)$/.exec(a.id)?.[1];
        const eA = exA.find(e => e.key === a.id);
        const eD = exD.find(e => e.key === a.id);
        if (!(zi in im.frames) || !eA || !eD) return;
        const FA = g(eA);
        const FD = g(eD);
        const Ff = im.frames[zi];
        const d = D[k][i];
        const ty = typeOf(doc, zi);
        const ownAp = ['SQAP', 'OBDC'].some(key => lineOf(doc, zi, key) >= 0);
        // what of its pose is free: the turn about its own axis, where the surface is round as written and stays so (a
        // crystal's axis is written in whatever frame it ends up in); a plane's place in itself
        const ROUND = ['STANDARD', 'EVENASPH', 'ODDASPHE', 'PARAXIAL'];
        const round = [...ROUND, 'BIRE__IN', 'BIRE_OUT'].includes(ty) && ROUND.includes(eD.type) && !ownAp;
        const plane = [a, d].every(
          r => !r.R && !r.ff && !r.Rx && !Object.values(asphTerms(r.asph ?? {})).some(Boolean),
        );
        // (a plane's round aperture is its own too: sliding the plane would move it off the light)
        const planeAp = plane && (ownAp || lineOf(doc, zi, 'CLAP') >= 0);
        // where the file's frame must go: as it was to the import's export frame, now to the design's; a surface round
        // in the file (whose export frame's turn about its axis means nothing) turned the least way onto its new axis,
        // so every configuration's frame of it turns alike (a freeform written into it is one for all of them)
        let Tf = sameFrame(FA, FD, 1e-10) ? Ff : carry(FD, rel(FA, Ff));
        if (Tf !== Ff && [...ROUND, 'BIRE__IN', 'BIRE_OUT'].includes(ty) && !ownAp) {
          const turnTo = least(FA.Z, FD.Z);
          Tf = { ...Tf, X: turnTo(Ff.X), Y: turnTo(Ff.Y), Z: turnTo(Ff.Z) };
        }
        // a plane with an aperture of its own: slid in itself so that its aperture is where the design has it (fixed
        // hardware may write it at another configuration's vertex, far from this one's light)
        if (planeAp && Tf !== Ff && !SA[i - 1].seg) {
          const cA = carry(FD, rel(FA, { ...FA, O: apC(SA[i - 1], a) })).O;
          const dc = add(apC(SD[i - 1], d), cA, -1);
          Tf = { ...Tf, O: add(Tf.O, dc, 1) };
        }
        rowsOf.set(zi, {
          a,
          d,
          s: SD[i - 1],
          eD,
          FD,
          F: Ff,
          T: Tf,
          free: { clock: round, slide: plane && !planeAp }, // (an aperture of its own is written in its frame)
          plane,
          axis: v => T.dir(v),
          pt: v => T.pt(v),
          i,
        });
      });
      per[k] = { rows: rowsOf, path: pathOf(doc, k), composite: im.composite ?? {} };
    }
    const sKeys = [...new Set(ks.flatMap(k => [...per[k].rows.keys()]))].sort((a, b) => a - b);
    // a surface written once for all (its terms in its own frame: not round) that the design has in one place in several
    // configurations goes to one frame in all of them, the saved configuration's (else the first's), turn and all
    for (const zi of sKeys) {
      const K = ks.filter(k => per[k].rows.has(zi));
      const k0 = K.includes(doc.saved) ? doc.saved : K[0];
      const r0 = per[k0]?.rows.get(zi);
      if (!r0 || r0.free.clock || r0.free.slide) continue;
      for (const k of K) {
        const r = per[k].rows.get(zi);
        // (the export's frames of it may turn about its axis between configurations: its lines are in each one's)
        const one =
          Math.hypot(...add(r.FD.O, r0.FD.O, -1)) < 1e-5 && Math.hypot(...add(r.FD.Z, r0.FD.Z, -1)) < 1e-7;
        if (k !== k0 && one) r.T = r0.T;
      }
    }

    // ── moves ──
    const pk = pickups(doc);
    const frozen = new Set();
    const framesNow = (d, k) => {
      try {
        return imp(docText(d), k, { framesOnly: true, resolve: true, plane: '3d', keepDummies: true }).frames;
      } catch {
        return null;
      }
    };
    const errAt = (F, zi, k) => poseErr(F, per[k].rows.get(zi).T, per[k].rows.get(zi).free);
    // moves, solves and shapes, again while writing the shapes moves anything: a shape changed before a chief-ray solve
    // (a collimator before the break that aims at its beam) turns what follows when OpticStudio works the solve out
    // again, so the moves are made once more with the shapes in place
    for (let pass = 0; ; pass++) {
      const w0 = warnings.length;
      const cur = Object.fromEntries(ks.map(k => [k, framesNow(doc, k)]));
      for (const zi of sKeys) {
        const K = ks.filter(k => per[k].rows.has(zi));
        const off = K.filter(k => cur[k]?.[zi] && Math.hypot(...errAt(cur[k][zi], zi, k)) > 1e-8);
        if (!off.length) continue;
        const who = nameOf(zi) || 'surface ' + zi;
        // (knobs from the configurations it's off in, the others held where they are)
        if (!solveMove(zi, off, K)) {
          // each configuration on its own: values they shared may become each one's
          const bad = off.filter(k => !solveMove(zi, [k], [k], true));
          if (bad.length)
            warnings.push(
              `${who}: moved in a way the file can’t make by the values before it${C ? ` in configuration${bad.length > 1 ? 's' : ''} ${bad.join(', ')}` : ''}: left where the file has it there`,
            );
        }
        for (const k of ks) cur[k] = framesNow(doc, k);
      }
      /** Put surface zi where the design has it in configurations K (residuals from those in R), by the free values just
       *  before it; own: every value as each configuration's (where they differ, operands of their own). */
      function solveMove(zi, K, R, own = false) {
        // the knobs: thicknesses from the last surface with a row on, and the breaks between, in each configuration
        const vars = [];
        const seen = new Set();
        for (const k of K) {
          const path = per[k].path;
          const mapped = [...per[k].rows.keys()].filter(z => z < zi);
          const mp = mapped.length ? Math.max(...mapped) : path[0];
          for (const s of path.filter(z => z >= mp && z < zi)) {
            const cells = [{ key: 'DISZ' }];
            if (s > mp && typeOf(doc, s) === 'COORDBRK')
              for (let p = 1; p <= 5; p++) cells.push({ key: 'PARM', p });
            for (const c of cells) {
              const id = `${s} ${c.key}${c.p ? ' ' + c.p : ''}`;
              if (pk.fixed.has(id) || (c.key === 'DISZ' && !isFinite(cellVal(doc, s, c, k)))) continue;
              // (each configuration's own value where the editor has one, or where a configuration not solved for
              // traces the surface: a shared value would move it)
              const each =
                own ||
                opsOf(doc, s, c).length > 0 ||
                ks.some(k2 => !R.includes(k2) && per[k2].path.includes(s));
              if (!each && frozen.has(id)) continue;
              const key = each ? `${id} @${k}` : id;
              if (seen.has(key)) continue;
              seen.add(key);
              vars.push({ s, c, id, ks: each ? [k] : null, step: 1e-6 });
            }
          }
        }
        vars.sort((a, b) => b.s - a.s); // (the nearest first)
        if (!vars.length) return false;
        const v0 = vars.map(v => cellVal(doc, v.s, v.c, v.ks?.[0] ?? doc.saved));
        const trial = vals => {
          const d = copyDoc(doc);
          vars.forEach((v, i) => {
            if (v.ks) for (const k of v.ks) setOne(d, v.s, v.c, k, vals[i]);
            else setLde(d, v.s, v.c, vals[i]);
          });
          applyPickups(d, pk);
          return d;
        };
        const res = vals => {
          const d = trial(vals);
          const out = [];
          for (const k of R) {
            const F = framesNow(d, k)?.[zi];
            if (!F) return null;
            out.push(...errAt(F, zi, k));
          }
          return out;
        };
        const jac = (vals, cols) => {
          const r0 = res(vals);
          if (!r0) return null;
          const J = r0.map(() => Array(vars.length).fill(0));
          for (const j of cols) {
            const h = vars[j].step * (1 + Math.abs(vals[j]) * 1e-3);
            const r1 = res(vals.map((x, i) => (i === j ? x + h : x)));
            if (!r1) return null;
            r1.forEach((v, i) => (J[i][j] = (v - r0[i]) / h));
          }
          return { J, r0 };
        };
        const all = vars.map((_, i) => i).slice(0, 24);
        const lin = jac(v0, all);
        if (!lin) return false;
        const r0n = Math.hypot(...lin.r0);
        // the fewest knobs that can do it, then the least change: sets of up to three that fit to first order, or nearly
        // (a finite turn isn't linear: the knob that makes it exactly leaves a second-order residual), tried with Newton
        const tol = 1e-7 * r0n + 1e-10;
        const fit = cols => {
          const s = lsq(lin.J, lin.r0, cols);
          return s && { cols, x: s.x, norm: Math.hypot(...s.x), res: s.res };
        };
        const cand = [];
        for (let size = 1; size <= Math.min(3, all.length); size++)
          for (const cols of combos(all.length, size)) {
            const f = fit(cols);
            if (f && f.res <= 0.05 * r0n + 1e-10) cand.push(f);
          }
        // larger sets, grown one knob at a time (the one that helps most) from each of the knobs that help most alone:
        // when no small one fits, or the small ones fit only to first order (Newton then stalls)
        const grown = () => {
          const out = [];
          const starts = all
            .map(j => fit([j]))
            .filter(Boolean)
            .sort((a, b) => a.res - b.res)
            .slice(0, 6);
          for (const st of starts)
            for (let S = st.cols; S.length < Math.min(all.length, lin.r0.length + 1); ) {
              const best = all
                .filter(j => !S.includes(j))
                .map(j => fit([...S, j]))
                .filter(Boolean)
                .sort((a, b) => a.res - b.res)[0];
              if (!best) break;
              S = best.cols;
              if (best.res <= tol) out.push(best);
            }
          return out;
        };
        // (fewest first; of as many, those exact to first order by the least change, then the nearest)
        const order = (c, n) =>
          c
            .sort(
              (a, b) =>
                a.cols.length - b.cols.length ||
                (a.res > tol) - (b.res > tol) ||
                (a.res > tol ? a.res - b.res : a.norm - b.norm),
            )
            .slice(0, n);
        // Newton on those knobs, each step cut back until it helps; written when within 10 pm (and 10⁻¹⁰ rad: the
        // frames' own reckoning, through the chief-ray solves worked out again, is good to about that)
        const newton = c => {
          let vals = v0;
          let L = lin;
          for (let it = 0; it < 15 && L; it++) {
            const n0 = Math.hypot(...L.r0);
            if (n0 < 1e-8) {
              // (one more step, kept if it helps: a value moved exactly reads exactly)
              const s = n0 > 1e-13 && lsq(L.J, L.r0, c.cols);
              if (s) {
                const v = vals.slice();
                c.cols.forEach((j, i) => (v[j] += s.x[i]));
                const r = res(v);
                if (r && Math.hypot(...r) < n0) vals = v;
              }
              vars.forEach((v, i) => {
                if (near(vals[i], v0[i], 1e-15)) return;
                if (v.ks) setCell(doc, v.s, v.c, new Map(v.ks.map(k => [k, vals[i]])), note);
                else setLde(doc, v.s, v.c, vals[i], note);
                frozen.add(v.id);
              });
              applyPickups(doc, pk);
              return true;
            }
            const s = lsq(L.J, L.r0, c.cols);
            if (!s) return false;
            let next = null;
            for (let h = 0, t = 1; h < 8 && !next; h++, t /= 2) {
              const v = vals.slice();
              c.cols.forEach((j, i) => (v[j] += t * s.x[i]));
              const r = res(v);
              if (r && Math.hypot(...r) < n0) next = v;
            }
            if (!next) return false;
            vals = next;
            L = jac(vals, c.cols);
          }
          return false;
        };
        const key = c => c.cols.join(' ');
        const tried = new Set(cand.map(key));
        const more = [...new Map(grown().map(c => [key(c), c])).values()].filter(c => !tried.has(key(c)));
        return order(cand, 10).some(newton) || order(more, 12).some(newton);
      }

      // chief-ray solves as OpticStudio will work them out: their values written (the saved configuration's in the lens
      // data, each one's where the editor holds it)
      if (changes.size)
        for (const k of ks) {
          let im;
          try {
            im = imp(docText(doc), k, { resolve: true, plane: '3d', keepDummies: true });
          } catch {
            continue;
          }
          for (const [s, vals] of Object.entries(im.solved ?? {}))
            for (const [p, v] of Object.entries(vals)) {
              const c = { key: 'PARM', p: +p };
              if (opsOf(doc, +s, c).length) setCell(doc, +s, c, new Map([[k, v]]));
              else if (k === doc.saved) setLde(doc, +s, c, v);
            }
        }
      for (const k of ks) cur[k] = framesNow(doc, k);

      // ── shapes and media, in the frames the surfaces now have ──
      for (const zi of sKeys) {
        const type = typeOf(doc, zi);
        const who = nameOf(zi) || 'surface ' + zi;
        const at = ks.filter(k => per[k].rows.has(zi) && cur[k]?.[zi]);
        const want = new Map(); // cell → { c, vals: Map k → v }
        const put = (c, k, v) => {
          const id = c.key + (c.p ?? '');
          (want.get(id) ?? want.set(id, { c, vals: new Map() }).get(id)).vals.set(k, v);
        };
        const glass = new Map();
        const comm = new Map();
        const types = new Map();
        const xdat = new Map();
        for (const k of at) {
          const { a, d, s, eD, FD, axis } = per[k].rows.get(zi);
          const Fn = cur[k][zi]; // (the file's frame of it now)
          if ((a.name ?? '') !== (d.name ?? '')) comm.set(k, d.name ?? '');
          // a crystal: its mode (and axis) on its BIRE__IN; else the glass as the export writes it
          if (mediumChanged(a, d) || a.type !== d.type) {
            const gli = lineOf(doc, zi, 'GLAS');
            const gl = gli >= 0 ? (doc.lines[gli].trim().split(/\s+/)[1] ?? '') : '';
            const xo = G.glasses[gl]?.sell;
            const xe = G.glasses[gl + '-E']?.sell;
            if (xo && xe && d.type !== 'mirror') {
              const e = !!d.cax;
              const fits = e ? same(d.sell, xe) && same(d.sellO, xo) : same(d.sell, xo);
              if (!fits) warnings.push(`${who}: its crystal changed: not written (the file keeps ${gl})`);
              else if (type === 'BIRE__IN') {
                put({ key: 'PARM', p: 1 }, k, e ? 1 : 0);
                if (e && s?.xOut?.ax) {
                  const w = axis(s.xOut.ax); // (the crystal axis, in the file's coordinates)
                  const cur3 = [2, 3, 4].map(p => cellVal(doc, zi, { key: 'PARM', p }, k));
                  const was = add(
            add(Fn.X.map(x => x * cur3[0]), Fn.Y.map(y => y * cur3[1])),
            Fn.Z.map(z => z * cur3[2]),
          );
                  if (Math.hypot(...cross(was, w)) > 1e-9 * Math.hypot(...was))
                    [Fn.X, Fn.Y, Fn.Z].forEach((ax, j) =>
              put({ key: 'PARM', p: j + 2 }, k, +dot(w, ax).toFixed(15)),
            );
                }
              }
            } else glass.set(k, (eD.lines.find(l => l.startsWith('GLAS ')) ?? '').slice(5));
          }
          if (!shapeChanged(a, d)) continue;
          // the export's lines are in its frame of the surface (FD); the file's is Fn, in FD's coordinates q
          const q = rel(FD, Fn);
          const Rq = q.R;
          const σ = Rq[2][2];
          const square = Math.abs(Math.abs(σ) - 1) < 1e-9;
          const flat = !s.c && !s.A && !s.F && !s.tor;
          const oa = type === 'OFFAXISCF' || eD.type === 'OFFAXISCF'; // (in its tangent frame: no slide, no turn but a flip)
          if (
            !square ||
            (!flat && (!s.F || oa) && Math.hypot(q.off[0], q.off[1]) > 1e-6) ||
            Math.abs(q.off[2]) > 1e-6 ||
            (oa && (Math.abs(Rq[0][0] - 1) > 1e-9 || Math.abs(Rq[1][1] - σ) > 1e-9))
          ) {
            warnings.push(`${who}: where the file has it doesn’t fit its shape: shape not written`);
            continue;
          }
          const SHAPED = ['STANDARD', 'EVENASPH', 'ODDASPHE', 'TOROIDAL', 'XPOLYNOM', 'DGRATING', 'PARAXIAL'];
          // (an OFFAXISCF: a surface of a plain shape becomes one, its old parameters cleared; one stays one only as one)
          const eType = oa
            ? eD.type === 'OFFAXISCF' && (type === 'OFFAXISCF' || SHAPED.includes(type))
              ? 'OFFAXISCF'
              : type === eD.type && type
            : SHAPED.includes(type)
              ? eD.type
              : eD.type === 'STANDARD'
                ? type
                : null;
          if (!eType) {
            warnings.push(`${who}: a ${type} surface can’t take its new shape: not written`);
            continue;
          }
          const L = (k2, v) => eD.lines.find(l => l.startsWith(k2 + ' '))?.split(' ')[1] ?? v;
          const turned = Math.abs(Rq[0][0] - 1) > 1e-9 || Math.abs(Rq[1][1] - 1) > 1e-9;
          if (eType === 'TOROIDAL' && turned) {
            warnings.push(`${who}: a toroid turned in the file’s frame: its terms not written`);
            continue;
          }
          if (eType === 'DGRATING' && Math.abs(Math.abs(Rq[0][0]) - 1) > 1e-9) {
            warnings.push(`${who}: its grooves lie otherwise in the file’s frame: grating not written`);
            continue;
          }
          types.set(k, eType);
          put({ key: 'CURV' }, k, σ * num(L('CURV', '0')));
          put({ key: 'CONI' }, k, num(L('CONI', '0')));
          const parms = Object.fromEntries(
            eD.lines.filter(l => l.startsWith('PARM ')).map(l => l.split(' ').slice(1).map(Number)),
          );
          const SHAPE_P = { EVENASPH: 8, ODDASPHE: 8, TOROIDAL: 9, DGRATING: 2, PARAXIAL: 2 };
          const nP = SHAPED.includes(type) ? Math.max(SHAPE_P[eType] ?? 0, SHAPE_P[type] ?? 0) : 0;
          for (let p = 1; p <= nP; p++) {
            let v = parms[p] ?? 0;
            if (eType === 'DGRATING' && p === 2) v *= Math.sign(Rq[1][1]);
            else if (['EVENASPH', 'ODDASPHE'].includes(eType) || (eType === 'TOROIDAL' && p > 1)) v *= σ;
            put({ key: 'PARM', p }, k, v);
          }
          if (eType === 'OFFAXISCF') {
            // XDAT 1 Y0, 2 its number of terms, 3 the radius, 4 on the terms, in the file's frame (the same plane, its y and
            // z maybe flipped: Y0 → σ Y0, G(u, v) → σ G(u, σ v)); less what a composite's other member adds there (the
            // import folded it in)
            const [Y0, nT, Rn, ...c] = eD.lines.filter(l => l.startsWith('XDAT ')).map(l => num(l.split(' ')[2]));
            const cm = per[k].composite[zi];
            const out = [];
            let N = 0;
            for (let t = 0; t < nT; N++) t += N + 2;
            N = Math.max(N, cm ? 4 : 0);
            for (let n = 1, t = 0; n <= N; n++)
              for (let j = 0; j <= n; j++, t++) {
                const i = n - j;
                let v = σ * (σ < 0 && j % 2 ? -1 : 1) * (c[t] ?? 0);
                if (cm?.c[`${i},${j}`]) v -= cm.c[`${i},${j}`] * (Rn / cm.norm) ** n;
                out.push(v);
              }
            while (out.length && !out.at(-1)) out.pop();
            xdat.set(k, [σ * Y0, out.length, Rn, ...out]);
          }
          if (eType === 'XPOLYNOM') {
            // its terms G(u, v) about the export's vertex, in the file's x, y: u_e = R00 u + R01 v + x0 / Rn, …
            const xd = eD.lines.filter(l => l.startsWith('XDAT ')).map(l => num(l.split(' ')[2]));
            const [nT, Rn, ...c] = xd;
            const P = [];
            let t = 0;
            for (let n = 1; t < nT; n++)
              for (let j = 0; j <= n && t < nT; j++, t++) (P[n - j] ??= [])[j] = c[t];
            const N = P.length - 1;
            const Pf = Array.from({ length: N + 1 }, (_, i) =>
              Array.from({ length: N + 1 - i }, (_, j) => P[i]?.[j] ?? 0),
            );
            const Q = pAffine(
              Pf,
              [Rq[0][0], Rq[0][1], q.off[0] / Rn],
              [Rq[1][0], Rq[1][1], q.off[1] / Rn],
            ).map(r => r.map(v => σ * v));
            if (Math.abs(Q[0][0]) > 1e-9)
              warnings.push(`${who}: its freeform’s piston at the file’s vertex left out`);
            const out = [];
            for (let n = 1; n <= N; n++) for (let j = 0; j <= n; j++) out.push(Q[n - j]?.[j] ?? 0);
            xdat.set(k, [out.length, Rn, ...out]);
          }
        }
        // written: the type, then the values
        const ty = [...new Set(types.values())];
        if (ty.length > 1) warnings.push(`${who}: its type differs between configurations: written as one`);
        if (ty.length && ty[0] !== type) {
          setTok(doc, lineOf(doc, zi, 'TYPE'), 1, ty[0]);
          note(zi, { key: 'TYPE' });
        }
        for (const { c, vals } of want.values()) setCell(doc, zi, c, vals, note);
        const xs = [...xdat.entries()];
        if (xs.length) {
          const [k0, v] = xs.find(([k]) => k === doc.saved) ?? xs[0];
          // (an Extended Polynomial refitted from the tangent frame is fitted over each configuration's own light, so its
          // terms differ a little, off the light most: the trace below says whether that matters)
          const refitted = at.every(k => per[k].rows.get(zi).d.ff?.frame === 'tangent');
          const alike = w => refitted || (w.length === v.length && w.every((x, i) => near(x, v[i], 1e-9)));
          if (xs.some(([, w]) => !alike(w)))
            warnings.push(
              `${who}: its freeform terms differ between configurations: written as configuration ${k0}’s`,
            );
          const had = linesOf(doc, zi, 'XDAT').map(li => +doc.lines[li].trim().split(/\s+/)[1]);
          v.forEach((x, i) => {
            if (lineOf(doc, zi, 'XDAT', i + 1) < 0) {
              insertIn(doc, zi, `XDAT ${i + 1} ${E12(x)} 0 0 1.000000000000E+00 0.000000000000E+00 0 ""`);
              note(zi, { key: 'XDAT', p: i + 1 });
            } else setLde(doc, zi, { key: 'XDAT', p: i + 1 }, x, note);
          });
          for (const p of had) if (p > v.length) setLde(doc, zi, { key: 'XDAT', p }, 0, note);
        }
        writeText(doc, zi, 'COMM', comm, who, warnings, note);
        writeGlass(doc, zi, glass, who, warnings, note);
      }
      const moved = ks.some(k => {
        const now = framesNow(doc, k);
        return Object.entries(cur[k] ?? {}).some(
          ([zi, F]) =>
            !now?.[zi] ||
            Math.hypot(...add(now[zi].O, F.O, -1)) > 1e-9 ||
            Math.hypot(...add(now[zi].Z, F.Z, -1)) > 1e-12,
        );
      });
      if (!moved || pass === 3) break;
      warnings.length = w0;
    }

    // ── round apertures (CLAP, decentred by OBDC; the import doesn't read them): kept on the light ──
    // A segment's aperture is about where its light lands (as this tool cuts one): where the light now lands elsewhere on
    // the surface's own frame (a collimator reshaped), its decenter moves by as much, else the file's aperture could stop
    // every ray (OpticStudio vignettes them; the trace below wouldn't see it). Then rays each one stops that the
    // original's didn't are warned of.
    {
      const f0 = k => D[k][0].fields?.[0] ?? sys.fields?.[0] ?? 0;
      const fieldsOf = k => D[k][0].fields ?? sys.fields ?? [0];
      const P = [
        [0, 0],
        [0, 0.7],
        [0, -0.7],
        [0.7, 0],
        [-0.5, 0.5],
      ];
      const now = Object.fromEntries(ks.map(k => [k, framesNow(doc, k)]));
      const traces = rs => {
        const S = build(rs);
        const ap = rs[0].ap;
        return f => P.map(([x, y]) => trace(S, x * ap, y * ap, f));
      };
      const TA = Object.fromEntries(ks.map(k => [k, traces(A[k])]));
      const TD = Object.fromEntries(ks.map(k => [k, traces(D[k])]));
      const loc = (F, W) => {
        const d = add(W, F.O, -1);
        return [dot(d, F.X), dot(d, F.Y), 0];
      };
      const obdc = zi => {
        const li = lineOf(doc, zi, 'OBDC');
        return li < 0 ? [0, 0, 0] : [...toks(doc.lines[li]).slice(1, 3).map(t => num(t[0])), 0];
      };
      for (const zi of sKeys) {
        const li = lineOf(doc, zi, 'CLAP');
        if (li < 0) continue;
        const [r0, r1] = toks(doc.lines[li]).slice(1, 3).map(t => num(t[0]));
        const K = ks.filter(k => per[k].rows.has(zi) && now[k]?.[zi]);
        if (!K.length) continue;
        const who = nameOf(zi) || 'surface ' + zi;
        const was = obdc(zi);
        const at = (k, T, F) => {
          const { i, pt } = per[k].rows.get(zi);
          const h = T[i - 1];
          return h ? loc(F, pt(h.p)) : null;
        };
        // where the axis ray lands, then and now, in the surface's own frame
        const shift = new Map();
        for (const k of K) {
          const a = at(k, TA[k](f0(k))[0], per[k].rows.get(zi).F);
          const b = at(k, TD[k](f0(k))[0], now[k][zi]);
          if (a && b) shift.set(k, add(b, a, -1));
        }
        const k0 = shift.has(doc.saved) ? doc.saved : [...shift.keys()][0];
        const dv = shift.get(k0);
        // (a plane is slid in itself to keep its aperture on the light instead; where the configurations' light moves
        // otherwise, as a Wollaston's two beams, the saved configuration's decides, and the count below says if it matters)
        if (dv && Math.hypot(...dv) > 1e-6 && !per[k0].rows.get(zi).plane) {
          const c = add(was, dv);
          const lo = lineOf(doc, zi, 'OBDC');
          if (lo >= 0) {
            const t = toks(doc.lines[lo]);
            setTok(doc, lo, 1, like(t[1][0], c[0]));
            setTok(doc, lo, 2, like(t[2][0], c[1]));
          } else insertIn(doc, zi, `OBDC ${E12(c[0])} ${E12(c[1])}`, 'CLAP');
          note(zi, { key: 'OBDC' });
        }
        // the rays it stops, then and now
        const stops = (T, F, c) =>
          T.filter(h => {
            if (!h) return false;
            const q = add(loc(F, h), c, -1);
            const r = Math.hypot(...q);
            return r > r1 || r < r0;
          }).length;
        let n = 0;
        let m = 0;
        for (const k of K) {
          const { i, pt, F } = per[k].rows.get(zi);
          for (const f of fieldsOf(k)) {
            const ra = TA[k](f).map(T => T.length >= i && pt(T[i - 1].p));
            const rd = TD[k](f).map(T => T.length >= i && pt(T[i - 1].p));
            m += stops(ra, F, was);
            n += stops(rd, now[k][zi], obdc(zi));
          }
        }
        if (n > m)
          warnings.push(
            `${who}: its round aperture (CLAP) stops ${n} of the rays checked${m ? ` (the original ${m})` : ''}`,
          );
      }
    }

    // ── the result, imported again and traced against the design ──
    if (changes.size && orig.warnings.some(w => /out of the/.test(w)))
      warnings.push(
        'the design is the file projected onto a plane it isn’t in: what was written is as near as that allows (import in 3D to keep it)',
      );
    // operands added that came to hold one value in every configuration: back to the lens data alone
    const had = new Set(readDoc(src).ops.map(o => `${o.op} ${o.a[0]} ${o.a[4]}`));
    const groups = new Map();
    for (const o of doc.ops) {
      const key = `${o.op} ${o.a[0]} ${o.a[4]}`;
      if (!had.has(key)) (groups.get(key) ?? groups.set(key, []).get(key)).push(o);
    }
    const drop = [...groups.values()].filter(g => g.every(o => o.a[2] === g[0].a[2])).flat();
    if (drop.length) {
      const li = new Set(drop.map(o => o.li));
      doc.lines = doc.lines.filter((_, i) => !li.has(i));
      index(doc);
    }
    const text = docText(doc);
    const dev = {};
    if (changes.size) {
      // (every chief-ray solve worked out again, the saved configuration's too: OpticStudio does on opening it)
      const back = fromZemax(text, { plane, keepDummies, glasses, fixed: false, resolve: true });
      const E = {};
      if (back.configs)
        exportDesigns({ rows: back.rows, configs: back.configs }).forEach(
          (d, ci) => (E[+back.configs.list[ci].id.slice(1)] = d.rows),
        );
      else E[1] = solved(back.rows);
      for (const k of ks) {
        dev[k] = 0;
        let lost = 0;
        const [S1, S2] = [D[k], E[k]].map(r => build(r));
        const ap = D[k][0].ap;
        for (const f of D[k][0].fields ?? sys.fields ?? [0])
          for (const [x, y] of [
            [0, 0],
            [0, 0.7],
            [0, -0.7],
            [0.7, 0],
            [-0.5, 0.5],
          ]) {
            const p = trace(S1, x * ap, y * ap, f);
            const q = trace(S2, x * ap, y * ap, f);
            if (p.length !== S1.length) continue;
            if (q.length !== S2.length) lost++;
            else dev[k] = Math.max(dev[k], Math.hypot(...add(p.at(-1).p, q.at(-1).p, -1)));
          }
        if (lost)
          warnings.push(
            `${C ? `configuration ${k}: ` : ''}the file loses ${lost} of the rays checked that the design traces`,
          );
        if (dev[k] > 1e-6)
          warnings.push(
            `${C ? `configuration ${k}: ` : ''}the file traces ${+(dev[k] * 1e3).toPrecision(3)} µm from the design where its rays end`,
          );
      }
    }
    const out = [...changes].map(
      ([zi, s]) => `surface ${zi}${nameOf(zi) ? ` (${nameOf(zi)})` : ''}: ${[...s].join(', ')}`,
    );
    return { text, warnings, changes: out, dev: Math.max(0, ...Object.values(dev)), devs: dev };
  }

  /** One configuration's value of a cell set (its operand, and the lens data for the saved one). */
  function setOne(doc, zi, c, k, v) {
    const o = opsOf(doc, zi, c).find(o => +o.a[1] === k);
    if (o) {
      setTok(doc, o.li, 3, like(o.a[2], v));
    }
    if (!o || k === doc.saved) setLde(doc, zi, c, v);
  }
  /** A comment changed (want: Map k → text): the lens data's COMM line, or the editor's MCOM operands. */
  function writeText(doc, zi, key, want, who, warnings, note) {
    if (!want.size) return;
    const ops = doc.ops.filter(o => o.op === 'MCOM' && +o.a[0] === zi);
    const v = [...new Set(want.values())];
    if (ops.length) {
      for (const o of ops)
        if (want.has(+o.a[1]))
          doc.lines[o.li] = doc.lines[o.li].replace(/"[^"]*"/, `"${want.get(+o.a[1]).replace(/"/g, "'")}"`);
      index(doc);
    } else if (v.length > 1) warnings.push(`${who}: its name differs between configurations: written as one`);
    if (!ops.length || want.has(doc.saved)) {
      const t = want.get(doc.saved) ?? v[0];
      const li = lineOf(doc, zi, key);
      if (li >= 0) doc.lines[li] = doc.lines[li].replace(/^(\s*COMM)\b.*$/, `$1 ${t}`);
      else if (t) insertIn(doc, zi, `COMM ${t}`, 'SSID');
    }
    note(zi, { key });
  }
  /** A glass changed (want: Map k → the GLAS line's values, '' for none): the lens data's, or by configuration GLSS (a
   *  named glass) or MIND and MABB (a model glass's n_d, V_d). */
  function writeGlass(doc, zi, want, who, warnings, note) {
    if (!want.size) return;
    const pad = v => String(v).padStart(3);
    const opsG = () => doc.ops.filter(o => ['GLSS', 'MIND', 'MABB'].includes(o.op) && +o.a[0] === zi);
    const lde = () => {
      const li = lineOf(doc, zi, 'GLAS');
      return li < 0 ? '' : doc.lines[li].trim().slice(5).trim();
    };
    /** Configuration k's glass as the file has it: the editor's, else the lens data's. */
    const curOf = k => {
      const o = c => opsG().find(o => o.op === c && +o.a[1] === k);
      if (o('GLSS')) return /"([^"]*)"/.exec(doc.lines[o('GLSS').li])?.[1] ?? '';
      if (o('MIND') || o('MABB'))
        return `___BLANK 1 0 ${o('MIND')?.a[2] ?? lde().split(/\s+/)[3]} ${o('MABB')?.a[2] ?? lde().split(/\s+/)[4]}`;
      return lde();
    };
    const key = g => {
      const t = g.trim().split(/\s+/);
      return t[0] === '___BLANK'
        ? `${t[0]} ${+(+t[3]).toPrecision(12)} ${+(+t[4]).toPrecision(12)}`
        : (t[0] ?? '');
    };
    if ([...want].every(([k, g]) => key(g) === key(curOf(k)))) return;
    const all = Array.from({ length: doc.n }, (_, i) => (want.has(i + 1) ? want.get(i + 1) : curOf(i + 1)));
    const t = all.map(g => g.trim().split(/\s+/));
    const last = () => Math.max(doc.mnum ?? -1, ...doc.ops.map(o => o.li));
    const line = (code, k, v) =>
      `${code} ${pad(zi)} ${pad(k)} ${v} 0 0 0 1 1 1.000000000000E+00 0.000000000000E+00 0 "" 0`;
    const drop = codes => {
      for (const o of opsG()
        .filter(o => codes.includes(o.op))
        .sort((a, b) => b.li - a.li))
        doc.lines.splice(o.li, 1);
      index(doc);
    };
    if (new Set(all.map(key)).size > 1 || opsG().length) {
      if (t.every(x => x[0] && x[0] !== '___BLANK' && x[0] !== 'MIRROR')) {
        drop(['MIND', 'MABB']);
        const have = opsG().filter(o => o.op === 'GLSS');
        if (have.length)
          for (const o of have)
            doc.lines[o.li] = doc.lines[o.li].replace(/"[^"]*"/, `"${t[+o.a[1] - 1][0]}"`);
        else doc.lines.splice(last() + 1, 0, ...t.map((x, i) => line('GLSS', i + 1, `"${x[0]}"`)));
        index(doc);
      } else if (t.every(x => x[0] === '___BLANK')) {
        drop(['GLSS']);
        for (const [code, j] of [
          ['MIND', 3],
          ['MABB', 4],
        ]) {
          const have = opsG().filter(o => o.op === code);
          if (have.length) for (const o of have) setTok(doc, o.li, 3, E12(num(t[+o.a[1] - 1][j])));
          else doc.lines.splice(last() + 1, 0, ...t.map((x, i) => line(code, i + 1, E12(num(x[j])))));
          index(doc);
        }
      } else
        warnings.push(`${who}: its glass differs between configurations in a way the file can’t hold: written as one`);
    }
    const g = all[doc.saved - 1];
    const at = lineOf(doc, zi, 'GLAS');
    if (!g) {
      if (at >= 0) doc.lines.splice(at, 1);
      index(doc);
    } else if (at >= 0) doc.lines[at] = doc.lines[at].replace(/^(\s*GLAS)\b.*$/, `$1 ${g}`);
    else insertIn(doc, zi, `GLAS ${g}`, 'DISZ');
    note(zi, { key: 'GLAS' });
  }

  Object.assign(Optics, { zemaxEdit, zmxG17: g17 });
  if (typeof module === 'object') module.exports = Optics;
})(typeof module === 'object' ? require('./configs.js') : globalThis.Optics);
