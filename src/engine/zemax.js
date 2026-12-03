// zemax.js — Zemax OpticStudio interchange: export a .zmx lens file, and best-effort import of one. Also a system reversed
// (reverseSystem), and placeRows, which re-describes surfaces placed absolutely (as the import and the reversal do) from
// any starting point, direction and frame.

(function engineZemax(Optics) {
  if (typeof module !== 'object') (Optics.SOURCES ??= []).push(String(engineZemax)); // (extensions' worker rebuilds the engine from these)
  ('use strict');
  const {
    add,
    carry,
    cross,
    dot,
    euler,
    toW,
    turn,
    unit,
    angleAt,
    build,
    grid,
    hit,
    angle,
    efl,
    secant,
    trace,
    start,
    inFocus,
    asphA,
    asphRow,
    nAt,
    sellN,
    ffBuild,
    ffEval,
    ffPoly,
    ffTan,
    ffParent,
    ffRot,
    ffU,
    nollNM,
    pAffine,
    pAdd,
  } = Optics;
  /** A model glass's n_d, from its index n at the primary wavelength lam (µm) by this tool's dispersion law (OpticStudio
   *  takes a model glass's n at the d line; a row's n is its index at the primary). */
  const nD = (n, abbe, lam) =>
    abbe ? 1 + (n - 1) / (1 + (lam ** -2 - 0.5875618 ** -2) / abbe / (0.4861327 ** -2 - 0.6562725 ** -2)) : n; // (the inverse of nAt(n_d, abbe, lam, λ_d))
  /** The Abbe number (d line) of Sellmeier terms c. */
  const vdOf = c => (sellN(c, 0.5875618) - 1) / (sellN(c, 0.4861327) - sellN(c, 0.6562725));
  /** The GLAS line of a medium of index n at the primary wavelength lam (µm), dispersed as row r says: a Schott glass by its
   *  name (r.glass, or the N- glass with its very terms: BK7 as N-BK7; the file names only the SCHOTT catalogue, where
   *  older glasses may be missing) while n is still its index there; else a model glass, its n_d by the row's Sellmeier
   *  terms (r.sell) or the inverse of this tool's law (nD), its V_d the row's Abbe number or the terms'. */
  function glasLine(n, r, lam, G) {
    const E = v => (+v).toExponential(15);
    if (n === 1) return [];
    const c = r?.glass && SELL[r.glass];
    const name = c && Object.keys(SELL).find(k => /^N-/.test(k) && SELL[k] === c);
    if (name && !r.cax && Math.abs(n - sellN(c, lam)) < 1e-9)
      return [`GLAS ${name} 0 0 ${E(sellN(c, 0.5875618))} ${E(vdOf(c))} 0 0 0 0 0 0`];
    const k = !r?.cax && catName(r?.sell, G?.glasses, r?.glass);
    if (k && Math.abs(n - sellN(r.sell, lam)) < 1e-9) return [catLine(k, G)];
    const v = r?.abbe || (r?.sell && vdOf(r.sell));
    if (!v) return [`GLAS ___BLANK 1 0 ${E(n)} 1.0E+6 0 0 0 0 0 0`];
    const nd = r.sell ? n - sellN(r.sell, lam) + sellN(r.sell, 0.5875618) : nD(n, v, lam);
    return [`GLAS ___BLANK 1 0 ${E(nd)} ${E(v)} 0 0 0 0 0 0`];
  }

  /** Whether two sets of Sellmeier terms are the same (to round-off). */
  const sameTerms = (a, b) =>
    !!a && !!b && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 1e-12 * (1 + Math.abs(v)));
  /** The name of the catalogue glass (glasses: parseAGF's, by name) whose terms are sell: the row's own glass name when it
   *  fits, else the first that does; undefined when none. */
  const catName = (sell, glasses, own) =>
    !sell || !glasses
      ? undefined
      : own && sameTerms(glasses[own]?.sell, sell)
        ? own
        : Object.keys(glasses).find(k => sameTerms(glasses[k].sell, sell));
  /** A catalogue glass's GLAS line (its n_d, V_d beside the name, as OpticStudio writes them), noting its catalogue in
   *  G.used (its `cat`, else '' for one not known). */
  function catLine(k, G) {
    const g = G.glasses[k];
    const E = v => (+v).toExponential(15);
    G.used.add(g.cat ?? '');
    const nd = g.nd > 1 ? g.nd : sellN(g.sell, 0.5875618);
    return `GLAS ${k} 0 0 ${E(nd)} ${E(g.vd > 0 ? g.vd : vdOf(g.sell))} 0 0 0 0 0 0`;
  }
  /** A grating's lines for a .zmx (a Diffraction Grating surface: lines/µm, then the order, which changes sign with the
   *  surface's y, g = −1 in a flipped frame). Its grooves lie along the surface's x: a `groove` turn is written as its frame
   *  turned about its axis (grooveXY), which changes nothing else on a surface of revolution. */
  /** An asphere's .zmx type: EVENASPH (PARM i the r²ⁱ term) when its powers are all even, else ODDASPHE (PARM i the rⁱ
   *  term; OpticStudio's has eight, to r⁸). */
  const asphType = s => (s.A.some((a, p) => a && p % 2) ? 'ODDASPHE' : 'EVENASPH');
  /** Its terms, in the frame's sign g. A toroid's (TOROIDAL): PARM 1 its radius of rotation (0: none), 2 … 9 the y–z
   *  curve's y², y⁴, … terms (its odd ones, which Zemax hasn't, left out). */
  const asphOut = (s, g) => {
    if (s.gk) return [];
    if (s.tor)
      return [
        `PARM 1 ${s.cx ? (1 / (g * s.cx)).toExponential(15) : 0}`,
        ...(s.A ?? []).flatMap((a, p) =>
          p && p % 2 === 0 ? [`PARM ${p / 2 + 1} ${(g * a).toExponential(15)}`] : [],
        ),
      ];
    if (!s.A) return [];
    const odd = asphType(s) === 'ODDASPHE';
    return s.A.flatMap((a, p) =>
      p && (odd || p % 2 === 0) ? [`PARM ${odd ? p : p / 2} ${(g * a).toExponential(15)}`] : [],
    );
  };
  const grooves = (s, g) => (s.gk ? [`PARM 1 ${s.lines * 1e-3}`, `PARM 2 ${g * (s.order ?? 1)}`] : []);
  /** A freeform surface (s.F) for a .zmx, in the frame's sign g (its y and z times g: G(X, Y) = g F(X, gY)): { type, lines
   *  (after CURV and CONI), dz (how far its vertex moves along s.ez) }, or null. A Zernike set (ff.type 'zern') is written
   *  as it is, as a Zernike Standard Sag (SZERNSAG; PARM 9, 10 its centre, a turn folded into each cos/sin pair, its even
   *  terms PARM 1–8); an XY set as an Extended Polynomial (XPOLYNOM), which has neither centre nor piston: re-expanded about
   *  the vertex, over a radius reaching from it past the old one's edge, its even terms folded in, and its piston moved into
   *  the vertex. (Odd terms, a toroid: not written; see ffNote.) A freeform in the tangent frame is an OFFAXISCF where
   *  it can be one (oacf), else refitted in the parent's frame (an Extended Polynomial). */
  function ffOut(s, g) {
    if (!s.F || s.gk) return null;
    const E = v => (+v).toExponential(15);
    const X = (k, v) => `XDAT ${k} ${E(v)} 0 0 1.000000000000E+000 0.000000000000E+000 0 ""`;
    const ff = s.ff;
    const A = s.A ?? [];
    if (s.F.tan) {
      // in the tangent frame: an Off-Axis Conic Freeform (OFFAXISCF) where it is one (a conic's, to order 20), written in
      // that frame (its piston moved into its origin, along the normal): XDAT 1 Y0, 2 the number of terms, 3 the radius,
      // 4 on the terms; else refitted in the parent's frame (see ffParent, ffNote). OFFAXISCF's centre is on its parent's
      // y axis: one off it (a freeform turned with its parent's clock, as fixed hardware places it in another
      // configuration) is written in the parent's frame clocked about its axis until it is (the same surface: the parent
      // is round), the frame's x laid on the plane from that, the terms turned to it
      const F = s.F;
      if (oacf(s)) {
        let { T, n, ex, ey } = F.tan;
        let [y0, P] = [F.y0, F.P];
        if (Math.abs(F.x0) > 1e-12 * (1 + F.Rn)) {
          y0 = (F.y0 < 0 ? -1 : 1) * Math.hypot(F.x0, F.y0);
          const x = [F.y0 / y0, -F.x0 / y0, 0]; // (the clocked parent's x: (x0, y0) on its y axis, at y0)
          const ex2 = unit(add(x, n, -dot(x, n)));
          const ey2 = cross(n, ex2);
          P = pAffine(P, [dot(ex2, ex), dot(ey2, ex), 0], [dot(ex2, ey), dot(ey2, ey), 0]);
          [ex, ey] = [ex2, ey2];
        }
        const G = P.map(r => r.map((v, j) => g * (g < 0 && j % 2 ? -v : v)));
        const p0 = P[0][0];
        G[0][0] = 0;
        let D = 0;
        G.forEach((r, i) => r.forEach((v, j) => v && (D = Math.max(D, i + j))));
        const terms = [];
        for (let k = 1; k <= D; k++) for (let j = 0; j <= k; j++) terms.push(G[k - j]?.[j] ?? 0);
        return {
          type: 'OFFAXISCF',
          dz: 0,
          frame: { V: add(s.V, toW(s, add(T, n, p0))), X: toW(s, ex), Y: toW(s, ey), Z: toW(s, n) },
          lines: [X(1, g * y0), X(2, terms.length), X(3, F.Rn), ...terms.map((v, t) => X(t + 4, v))],
        };
      }
      return ffOut({ ...s, ff: { ...ff, type: 'xy' }, F: ffParent(s) }, g);
    }
    if (ff.type === 'zern') {
      const C = {};
      const φ = ((ff.rot || 0) * Math.PI) / 180;
      for (const [k, v] of Object.entries(ff.c)) {
        const j = +k;
        const [n, m, kind] = nollNM(j);
        if (!+v) continue;
        if (!m) {
          C[j] = (C[j] ?? 0) + g * v;
          continue;
        }
        // θ in the row's frame is the polynomial's + φ: cos m(θ − φ), sin m(θ − φ) in its cos and sin terms; y → gy then
        // turns the sin terms by g
        const pj = [j - 1, j + 1].find(q => q >= 1 && nollNM(q)[0] === n && nollNM(q)[1] === m);
        const [jc, js] = kind > 0 ? [j, pj] : [pj, j];
        const [co, si] = [Math.cos(m * φ), Math.sin(m * φ)];
        const [ac, as] = kind > 0 ? [v * co, v * si] : [-v * si, v * co];
        C[jc] = (C[jc] ?? 0) + g * ac;
        C[js] = (C[js] ?? 0) + g * g * as;
      }
      const N = Math.max(1, ...Object.keys(C).map(Number));
      return {
        type: 'SZERNSAG',
        dz: 0,
        lines: [
          'PARM 0 1',
          ...A.flatMap((a, p) => (p && p % 2 === 0 && p <= 16 ? [`PARM ${p / 2} ${E(g * a)}`] : [])),
          `PARM 9 ${E(s.F.x0)}`,
          `PARM 10 ${E(g * s.F.y0)}`,
          X(1, N),
          X(2, s.F.Rn),
          ...Array.from({ length: N }, (_, i) => X(i + 3, C[i + 1] ?? 0)),
        ],
      };
    }
    const Rn = s.F.Rn + Math.hypot(s.F.x0, s.F.y0);
    let G = pAffine(s.F.P, [Rn / s.F.Rn, 0, -s.F.x0 / s.F.Rn], [0, (g * Rn) / s.F.Rn, -s.F.y0 / s.F.Rn]);
    // even terms: A_p r^p = A_p Rn^p (X² + Y²)^(p/2)
    for (let p = 2; p < A.length; p += 2)
      if (A[p]) {
        let q = [[1]];
        for (let i = 0; i < p / 2; i++) q = Optics.pMul(q, [[0, 0, 1], [0], [1]]);
        G = pAdd(G, q, A[p] * Rn ** p); // (in the row's z, as G is so far)
      }
    G = G.map(r => r.map(v => g * v)); // (the frame's z)
    const dz = g * G[0][0];
    G[0][0] = 0;
    let D = 0;
    G.forEach((r, i) => r.forEach((v, j) => v && (D = Math.max(D, i + j))));
    D = Math.max(1, D);
    const terms = [];
    for (let n = 1; n <= D; n++) for (let j = 0; j <= n; j++) terms.push(G[n - j]?.[j] ?? 0);
    return {
      type: 'XPOLYNOM',
      dz,
      lines: [X(1, terms.length), X(2, Rn), ...terms.map((v, t) => X(t + 3, v))],
    };
  }
  /** Whether a tangent-frame freeform is written as an Off-Axis Conic Freeform: on a conic (no terms, no toroid: round,
   *  so its centre can be put on the parent's y axis by clocking), to order 20. */
  const oacf = s => !!s.F?.tan && !s.A && !s.tor && s.F.P.length <= 21;
  /** What a .zmx can't say of rows' freeforms: one with a toroid's sweep, or odd asphere terms; an XY set past order 20.
   *  '' when nothing. */
  function ffNote(rows, fields = [0]) {
    const S = Optics.ffReach(build(rows), rows[0]?.ap, fields);
    const out = [];
    S.forEach((s, i) => {
      if (!s.F || s.gk) return;
      const who = s.name || 'surface ' + (i + 1);
      if (s.tor && !s.F.tan) out.push(`${who}: a freeform on a toroid is written without the toroid's sweep`);
      if (s.A?.some((a, p) => a && p % 2))
        out.push(`${who}: its odd asphere terms are not written with its freeform`);
      if (s.ff.type !== 'zern' && s.A?.some((a, p) => a && p > 16 && p % 2 === 0))
        out.push(`${who}: its asphere terms past r¹⁶ are not written`);
      if (s.F.tan && !oacf(s)) {
        const f = ffParent(s);
        out.push(
          `${who}: its tangent-frame freeform is refitted in its parent's frame (an Extended Polynomial, ${(f.pv * 1e6).toPrecision(2)} nm PV)`,
        );
      } else if (s.F.P.length > 21) out.push(`${who}: ${s.F.tan ? 'OFFAXISCF' : 'XPOLYNOM'} stops at order 20`);
    });
    return out.join('; ');
  }
  /** A surface's exported x and y (Y already times g, the flip): a grating's turned by its groove angle about its axis, so
   *  the DGRATING's grooves (along its x) lie as the row's do (build: across them, −sin·x + cos·y in its frame). */
  function grooveXY(s, X, Y, g) {
    const az = s.gk && s.groove ? (s.groove * Math.PI) / 180 : 0;
    if (!az) return [X, Y];
    const [co, si] = [Math.cos(az), Math.sin(az)];
    const y = Y.map(v => g * v); // (unflipped)
    return [X.map((v, k) => co * v + si * y[k]), X.map((v, k) => g * (co * y[k] - si * v))];
  }

  /** Zemax OpticStudio sequential lens file (.zmx) for the current geometry: surfaces, conics, spacings, glasses, fields,
   *  wavelength and entrance pupil. A beam from a focus becomes a finite object (thickness −R; negative, i.e. virtual,
   *  when converging) with object-height fields; a collimated beam an object at infinity with angle fields. Solves, pivots and apertures are not exported (the geometry they produce is).
   *  Each surface is written in a frame with its vertex at the origin and z along its parent axis. Between surfaces, one
   *  coordinate break moves that frame onto the next vertex and axis, in the form a designer would type: when the next
   *  vertex lies straight down the current axis (before a fold), thickness then tilt; when it lies straight down the new
   *  axis (after a fold), tilt then thickness; otherwise (an OAP's parent vertex) thickness, then decenter y and tilt. Zemax's mirror convention is kept: after an odd
   *  number of mirrors, light travels −z, so those frames are flipped (z → −z, y → −y), their curvatures change sign and
   *  thicknesses come out negative; a 45° fold exports as the usual CB, mirror, CB, negative thickness. OpticStudio tilts
   *  are right-handed about +x, which in this tool's y-up, z-right view is clockwise: tilt x = −(CCW turn). A double pass
   *  is written by zemaxConfigs: the way back as surfaces of its own. */
  /** The index after surface s (before it: in) as exports write it: a crystal's principal index nₑ (exports carry no
   *  birefringence: an extraordinary ray is written as an isotropic glass of that index), else the axis ray's. */
  const nOf = (s, before) => (before ? (s.xIn?.ne ?? s.nIn) : (s.xOut?.ne ?? s.nOut));
  /** Whether rows put light into a crystal as its extraordinary ray (which exports write as isotropic nₑ). */
  const crystals = rows => rows.some(r => r.cax && r.no);
  /** This tool's own crystals as catalogue glasses (NAME, NAME-E), as OpticStudio's BIREFRINGENT catalogue has them. */
  const ownCrystals = () =>
    Object.fromEntries(
      Object.entries(CRYSTAL).flatMap(([k, x]) => [
        [k, { sell: x.o, cat: 'BIREFRINGENT' }],
        [k + '-E', { sell: x.e, cat: 'BIREFRINGENT' }],
      ]),
    );
  /** The crystal a catalogue names for medium row m, traced as its extraordinary ray (n its nₑ, no its nₒ, both still the
   *  catalogue's at lam): its (ordinary) name, or undefined. */
  function crystalName(m, G, lam) {
    const gs = G.glasses;
    const fits = k =>
      sameTerms(gs[k + '-E']?.sell, m.sell) &&
      sameTerms(gs[k]?.sell, m.sellO) &&
      Math.abs(m.n - sellN(m.sell, lam)) < 1e-9 &&
      Math.abs(m.no - sellN(m.sellO, lam)) < 1e-9;
    if (!m.sell || !m.sellO) return undefined;
    return m.glass && fits(m.glass) ? m.glass : Object.keys(gs).find(k => !/-E$/.test(k) && fits(k));
  }
  /** Crystals in the export's paths (zemaxConfigs), as OpticStudio's birefringent surfaces: a surface into a crystal (in any
   *  configuration as its extraordinary ray, its crystal named by a catalogue) a BIRE__IN of that crystal, its axis in the
   *  surface's frame and the mode each configuration traces (1: extraordinary; 0: ordinary, where the medium is the
   *  crystal's ordinary glass), the next surface met a BIRE_OUT. Others stay isotropic glass of their nₑ (warned). */
  function birefringent(paths, G, lam, warnings) {
    const E = v => (+v).toExponential(15);
    const nameOf = el => el.lines.find(l => l.startsWith('COMM '))?.slice(5).replace(/_/g, ' ') ?? el.key;
    const X = new Map();
    const iso = new Map(); // (key → its name)
    for (const P of paths)
      for (const el of P) {
        if (!el.x || !el.m?.cax || el.mirror || X.has(el.key)) continue;
        const k = !/</.test(el.key) && crystalName(el.m, G, lam);
        if (!k || el.type !== 'STANDARD') {
          iso.set(el.key, nameOf(el));
          continue;
        }
        const ax = [el.X, el.Y, el.Z].map(a => dot(el.x.ax, a)).map(v => (Math.abs(v) < 1e-12 ? 0 : v));
        X.set(el.key, { k, ax });
      }
    for (const P of paths)
      P.forEach((el, i) => {
        const c = X.get(el.key);
        if (!c) return;
        const e = !!el.m?.cax;
        if (!e && !sameTerms(el.m?.sell, G.glasses[c.k].sell)) return; // (another medium here)
        const N = P[i + 1];
        if (!N || N.mirror || N.type !== 'STANDARD') {
          iso.set(el.key, nameOf(el));
          return;
        }
        el.type = 'BIRE__IN';
        el.lines = [
          ...el.lines.filter(l => !l.startsWith('GLAS ')),
          `PARM 1 ${e ? 1 : 0}`,
          ...c.ax.map((v, j) => `PARM ${j + 2} ${E(v)}`),
          catLine(c.k, G),
        ];
        N.type = 'BIRE_OUT';
      });
    // a crystal straight into another (a Wollaston's two prisms): OpticStudio needs each BIRE__IN closed by a BIRE_OUT, so
    // the first is closed on a surface of its own where the second begins (its pose: the break to it is nothing)
    for (const P of paths)
      for (let i = P.length - 1; i > 0; i--) {
        const [A, B] = [P[i - 1], P[i]];
        if (A.type !== 'BIRE__IN' || B.type !== 'BIRE__IN') continue;
        const name = B.lines.find(l => l.startsWith('COMM '))?.slice(5) ?? B.key;
        P.splice(i, 0, {
          key: `${B.key}~out`,
          V: B.V,
          X: B.X,
          Y: B.Y,
          Z: B.Z,
          type: 'BIRE_OUT',
          lines: [`COMM ${name}_(out_of_the_crystal_before)`, 'CURV 0', 'CONI 0', catLine(X.get(A.key).k, G)],
          m: A.m,
          mirror: false,
        });
      }
    for (const [k, nm] of iso)
      if (!X.has(k))
        warnings.push(`${nm}: a crystal no catalogue names; written as isotropic glass of its nₑ (no birefringence)`);
  }
  function zemax(
    rows,
    { fields = [0], lambda = 0.55, lambdas, name = 'Sloptical Design', glasses = {}, catalogues = [] } = {},
  ) {
    const waves = lambdas?.length > 1 ? lambdas : [lambda]; // the primary first
    const S = Optics.ffReach(build(rows), rows[0].ap, fields);
    // the way back written out; crystals as birefringent surfaces
    if (S.dp || crystals(rows))
      return zemaxConfigs([{ rows }], { fields, lambda, lambdas, name, glasses, catalogues }).text;
    const G = { glasses: { ...ownCrystals(), ...glasses }, used: new Set() };
    const E = v => (+v).toExponential(15);
    const out = [];
    const sf = [];
    const surf = (type, lines) => sf.push([`TYPE ${type}`, ...lines]);
    const three = S.some(s => s.ex || (s.gk && s.groove)) || fields.some(Array.isArray); // (turned grooves: their frame)
    let σ = 1; // −1 after an odd number of mirrors
    const frames = [
      { V: [0, 0, 0], ez: [0, 0, 1], lines: ['STOP', 'CURV 0'] },
      ...S.map((s, i, _, g = σ, __ = s.mirror && (σ = -σ), ff = ffOut(s, g)) => ({
        V: ff?.frame ? ff.frame.V : ff ? add(s.V, s.ez, ff.dz) : s.V,
        ez: (ff?.frame?.Z ?? s.ez).map(v => g * v),
        type:
          ff?.type ??
          (s.para ? 'PARAXIAL' : s.gk ? 'DGRATING' : s.tor ? 'TOROIDAL' : s.A ? asphType(s) : 'STANDARD'),
        lines: [
          `COMM ${(s.name || 'S' + (i + 1)).replace(/\s+/g, '_')}`,
          `CURV ${E(g * s.c)}`,
          ...(s.para ? [`PARM 1 ${E(s.f)}`, 'PARM 2 1'] : [`CONI ${E(s.k)}`]), // (an ideal lens: focal length, OPD by integration)
          ...grooves(s, g),
          ...(ff ? ff.lines : asphOut(s, g)),
          ...(s.mirror ? ['GLAS MIRROR 0 0 1.5 40 0 0 0 0 0 0'] : glasLine(nOf(s), rows[i + 1], lambda, G)),
        ],
      })),
    ];
    const cb = (dy, tilt, order, z) =>
      surf('COORDBRK', [
        'PARM 1 0',
        `PARM 2 ${E(dy)}`,
        `PARM 3 ${E(-tilt)}`,
        'PARM 4 0',
        'PARM 5 0',
        `PARM 6 ${order}`,
        `DISZ ${E(z)}`,
      ]);
    if (three) {
      // 3D: each break decenters in x and y, then tilts about x, y, z (order 0)
      σ = 1;
      const F3 = [
        { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1], V: [0, 0, 0] },
        ...S.map((s, i, _, g = σ, __ = s.mirror && (σ = -σ)) => {
          const [X, Y] = grooveXY(
            s,
            s.ex ?? [1, 0, 0],
            s.ey.map(v => g * v),
            g,
          );
          const ff = ffOut(s, g);
          if (ff?.frame) return { X: ff.frame.X, Y: ff.frame.Y.map(v => g * v), Z: ff.frame.Z.map(v => g * v), V: ff.frame.V };
          return { X, Y, Z: s.ez.map(v => g * v), V: ff ? add(s.V, s.ez, ff.dz) : s.V };
        }),
      ];
      frames.forEach((F, i) => {
        const A = F3[i];
        const N = F3[i + 1] ?? A;
        const q = add(N.V, A.V, -1);
        const ε = 1e-9;
        surf(F.type ?? 'STANDARD', [...F.lines, `DISZ ${E(dot(q, A.Z))}`]);
        const [t, y, k] = euler([A.X, A.Y, A.Z].map(a => [N.X, N.Y, N.Z].map(b => dot(a, b))));
        const dx = dot(q, A.X);
        const dy = dot(q, A.Y); // Zemax: right-handed, so tilt x = −(this tool's tilt)
        if ([dx, dy, t, y, k].some(v => Math.abs(v) > ε))
          surf('COORDBRK', [
            `PARM 1 ${E(dx)}`,
            `PARM 2 ${E(dy)}`,
            `PARM 3 ${E(-t)}`,
            `PARM 4 ${E(y)}`,
            `PARM 5 ${E(k)}`,
            'PARM 6 0',
            'DISZ 0',
          ]);
      });
    } else
      frames.forEach((F, i) => {
        const N = frames[i + 1] ?? F;
        const q = add(N.V, F.V, -1);
        const yz = ez => [dot(q, [0, ez[2], -ez[1]]), dot(q, ez)];
        const ε = 1e-9;
        const [dyF, dzF] = yz(F.ez);
        const [dyN, dzN] = yz(N.ez);
        const turn = ((angle(N.ez) - angle(F.ez) + 540) % 360) - 180;
        const after = Math.abs(dyF) > ε && Math.abs(dyN) < ε; // tilt first, then travel along the new axis
        surf(F.type ?? 'STANDARD', [...F.lines, `DISZ ${E(after ? 0 : dzF)}`]);
        if (after) cb(0, turn, 1, dzN);
        else if (Math.abs(dyF) > ε || Math.abs(turn) > ε) cb(dyF, turn, 0, 0);
      });
    surf('STANDARD', ['CURV 0', 'DISZ 0']); // image plane, on the last surface
    out.push(
      'VERS 190513 80 123457',
      'MODE SEQ',
      `NAME ${name}`,
      'UNIT MM X W X CM MR CPMM',
      `ENPD ${E(2 * rows[0].ap)}`,
      `GCAT ${[...new Set(['SCHOTT', ...[...G.used].flatMap(c => c || catalogues)])].join(' ')}`,
      'RAIM 0 0 1 1 0 0 0 0 0',
      `FTYP ${rows[0].R ? 1 : 0} 0 ${fields.length} ${waves.length} 0 0 0`,
      `XFLN ${fields.map(f => (Array.isArray(f) ? f[0] : 0)).join(' ')}`,
      `YFLN ${fields.map(f => (Array.isArray(f) ? f[1] : f)).join(' ')}`,
      `FWGN ${fields.map(() => 1).join(' ')}`,
      ...waves.map((l, k) => `WAVM ${k + 1} ${l} 1`),
      'PWAV 1',
      'SURF 0',
      '  TYPE STANDARD',
      '  CURV 0',
      `  DISZ ${rows[0].R ? E(-rows[0].R) : 'INFINITY'}`,
      ...sf.flatMap((l, i) => [`SURF ${i + 1}`, ...l.map(x => '  ' + x)]),
    );
    return out.join('\r\n') + '\r\n';
  }

  /** The sequence a design's light meets, as frames for a .zmx: the stop (the pupil), each surface, and in a double pass
   *  (S.dp) the way back: the surfaces before the last mirror again, last first, met from the other side, then the pupil
   *  plane where the light came in. Each: { key (the row's id, or its index; '<' marks the way back), V and frame X, Y, Z
   *  (Z the surface's axis, signed so that, as OpticStudio expects, the light travels +Z before an even number of mirrors
   *  and −Z after an odd one), lines (TYPE, COMM, CURV, CONI or PARM, GLAS) }. */
  function zmxPath(rows, lam, G, fields = [0]) {
    const S = Optics.ffReach(build(rows), rows[0].ap, fields);
    const E = v => (+v).toExponential(15);
    const key = i => (rows[i]?.id !== undefined ? String(rows[i].id) : 'r' + i);
    const els = [
      { key: 'stop', V: [0, 0, 0], ez: [0, 0, 1], ey: [0, 1, 0], u: [0, 0, 1], plain: ['STOP', 'CURV 0'] },
    ];
    const ax = trace(S, 0, 0, 0);
    S.forEach((s, i) =>
      els.push({
        key: key(i + 1),
        s,
        u: s.uIn,
        n: s.mirror ? 1 : nOf(s),
        m: rows[i + 1], // (the medium after it: its dispersion)
        name: s.name || 'S' + (i + 1),
      }),
    );
    if (S.dp && ax.length === S.length) {
      const back = Optics.traceBack(S, ax.at(-1));
      let u = S.at(-1).uOut;
      for (let i = S.length - 2, k = 0; i >= 0 && k < back.length; i--, k++) {
        const s = S[i];
        els.push({
          key: key(i + 1) + '<',
          s,
          u,
          n: s.mirror ? 1 : nOf(s, true),
          m: !s.mirror && i ? rows[i] : null, // (the medium before it)
          name: (s.name || 'S' + (i + 1)) + ' (back)',
        });
        u = back[k].u;
      }
      if (back.length === S.length)
        els.push({
          key: 'stop<',
          V: [0, 0, 0],
          ez: [0, 0, 1],
          ey: [0, 1, 0],
          u,
          plain: ['COMM Pupil_(back)', 'CURV 0'],
        });
    }
    let σ = 1;
    return els.map(e => {
      const s = e.s;
      const ez = s ? s.ez : e.ez;
      const g = σ * (dot(e.u, ez) < 0 ? -1 : 1);
      if (s?.mirror) σ = -σ;
      const [X, Y] = grooveXY(
        s ?? {},
        s ? (s.ex ?? [1, 0, 0]) : [1, 0, 0],
        (s ? s.ey : e.ey).map(v => g * v),
        g,
      );
      const ff = s && ffOut(s, g);
      const out = {
        key: e.key,
        V: s ? (ff?.frame ? ff.frame.V : ff ? add(s.V, s.ez, ff.dz) : s.V) : e.V,
        X: ff?.frame ? ff.frame.X : X,
        Y: ff?.frame ? ff.frame.Y.map(v => g * v) : Y,
        Z: (ff?.frame?.Z ?? ez).map(v => g * v),
      };
      if (!s) return { ...out, type: 'STANDARD', lines: e.plain };
      out.type = ff
        ? ff.type
        : s.para
          ? 'PARAXIAL'
          : s.gk
            ? 'DGRATING'
            : s.tor
              ? 'TOROIDAL'
              : s.A
                ? asphType(s)
                : 'STANDARD';
      out.lines = [
        `COMM ${e.name.replace(/\s+/g, '_')}`,
        `CURV ${E(g * s.c)}`,
        ...(s.para ? [`PARM 1 ${E(s.f)}`, 'PARM 2 1'] : [`CONI ${E(s.k)}`]),
        ...grooves(s, g),
        ...(ff ? ff.lines : asphOut(s, g)),
        ...(s.mirror ? ['GLAS MIRROR 0 0 1.5 40 0 0 0 0 0 0'] : glasLine(e.n, e.m, lam, G)),
      ];
      // (what a crystal needs: the medium after it, the crystal there as its extraordinary ray)
      return Object.assign(out, { m: e.m, x: s.xOut, mirror: s.mirror });
    });
  }

  /** One .zmx holding several configurations of a design in OpticStudio's multi-configuration editor. designs: [{ name,
   *  rows, placed }], each a configuration's rows (as configRows gives them: rows shared between configurations carry the
   *  same id) and, under fixed hardware, the rows another configuration places (placed: Map row id → its index, as
   *  Optics.exportDesigns gives them). Every surface any of them meets is in the one lens table, in an order each
   *  configuration's own follows; each is written as the surface then a coordinate break to the next one (decenter x, y,
   *  then tilt about x, y, z), and the values that differ between configurations (thicknesses, the breaks, curvatures,
   *  conics, parameters, comments, glasses) go in the editor (THIC, PRAM, CRVT, CONN, MCOM, GLSS, or a model glass's
   *  MIND and MABB), as do the surfaces a configuration doesn't have (IGNM, surface and break together). A placed surface
   *  is the placing configuration's in every one (its vertex, frame and terms), so only the breaks around it differ.
   *  Glasses: a catalogue glass (glasses: parseAGF's, by name, each with its catalogue's name as `cat`; this tool's own
   *  crystals as OpticStudio's BIREFRINGENT catalogue's) by its name, its catalogue in GCAT (catalogues: names for glasses
   *  whose catalogue isn't known); else a model glass. A uniaxial crystal a catalogue names (NAME and NAME-E) is written as
   *  OpticStudio's birefringent pair: the surface into it a BIRE__IN (parameter 1 its mode, 1 for the extraordinary ray and
   *  0 for the ordinary; 2 to 4 its axis in that surface's frame), the next one a BIRE_OUT; a configuration that traces it
   *  as its ordinary ray (a row of the crystal's ordinary terms, no axis) gets the same surfaces with the mode 0. A double
   *  pass (the last row's dp) is written out: the way back as surfaces of its own, ending on the pupil plane. Fields,
   *  wavelengths and the entrance pupil are the first configuration's (warned when they differ); active (an index) is the
   *  one saved as current. Returns { text, warnings }. */
  function zemaxConfigs(
    designs,
    {
      fields = [0],
      lambda = 0.55,
      lambdas,
      name = 'Sloptical Design',
      active = 0,
      glasses = {},
      catalogues = [],
    } = {},
  ) {
    const waves = lambdas?.length > 1 ? lambdas : [lambda];
    const E = v => (+v).toExponential(15);
    const warnings = [];
    const G = { glasses: { ...ownCrystals(), ...glasses }, used: new Set() };
    const paths = designs.map(d => zmxPath(d.rows, lambda, G, d.fields ?? fields));
    // fixed hardware: a surface another configuration places is that one's (its vertex, frame and terms); its name and its
    // glass, the medium after it, stay this one's
    paths.forEach((P, ci) => {
      for (const el of P) {
        const p = designs[ci].placed?.get(el.key);
        const src = p !== undefined && p !== ci && paths[p]?.find(e => e.key === el.key);
        if (!src?.lines || !el.lines) continue;
        Object.assign(el, { V: src.V, X: src.X, Y: src.Y, Z: src.Z, type: src.type });
        const own = l => /^(COMM|GLAS) /.test(l);
        el.lines = [
          ...el.lines.filter(l => /^COMM /.test(l)),
          ...src.lines.filter(l => !own(l)),
          ...el.lines.filter(l => /^GLAS /.test(l)),
        ];
      }
    });
    birefringent(paths, G, lambda, warnings);
    const used = [...G.used];
    const cats = [
      ...new Set(['SCHOTT', ...used.filter(Boolean), ...(used.includes('') ? catalogues : [])]),
    ];
    if (used.includes('') && !catalogues.length)
      warnings.push('glasses from a catalogue the file can’t name: add it to the catalogues (GCAT)');
    // one order for every configuration's surfaces: each configuration's own order is kept (a surface met out of the order
    // so far gets an entry of its own)
    const L = [];
    paths.forEach((P, ci) => {
      let at = -1;
      for (const el of P) {
        let k = L.indexOf(el.key);
        if (k >= 0 && k <= at) {
          el.key += `@${ci}`;
          k = -1;
        }
        if (k < 0) {
          L.splice(at + 1, 0, el.key);
          k = at + 1;
        }
        at = k;
      }
    });
    // per configuration, each surface's lines, thickness and break to the next surface it meets
    const per = paths.map(P => {
      const m = new Map();
      P.forEach((A, i) => {
        const N = P[i + 1] ?? A;
        const q = add(N.V, A.V, -1);
        const [t, y, k] = euler([A.X, A.Y, A.Z].map(a => [N.X, N.Y, N.Z].map(b => dot(a, b))));
        m.set(A.key, {
          type: A.type,
          lines: A.lines,
          disz: dot(q, A.Z),
          cb: [dot(q, A.X), dot(q, A.Y), -t, y, k].map(v => (Math.abs(v) < 1e-12 ? 0 : v)),
        });
      });
      return m;
    });
    const nC = designs.length;
    const first = j => (per[active]?.has(L[j]) ? active : per.findIndex(m => m.has(L[j])));
    const ops = [];
    const op = (code, surf, ci, value, int2 = 0) =>
      ops.push(`${code} ${surf} ${ci + 1} ${value} 0 ${int2} 0 1 1 1 0 0 "" 0`);
    const sf = [];
    const val = (lines, k) => lines.find(l => l.startsWith(k + ' '))?.slice(k.length + 1);
    L.forEach((key, j) => {
      const base = per[first(j)].get(key);
      const sEl = 2 * j + 1; // the surface; its break follows
      sf.push([`TYPE ${base.type}`, ...base.lines, `DISZ ${E(base.disz)}`]);
      sf.push(['TYPE COORDBRK', ...base.cb.map((v, p) => `PARM ${p + 1} ${E(v)}`), 'PARM 6 0', 'DISZ 0']);
      const have = per.map(m => m.get(key));
      if (nC < 2) return;
      if (have.some(h => !h))
        for (let ci = 0; ci < nC; ci++) op('IGNM', sEl, ci, have[ci] ? '0' : '1', sEl + 1);
      const each = f => per.map((m, ci) => f(have[ci] ?? base));
      const same = (a, b) =>
        a === b ||
        (isFinite(+a) &&
          isFinite(+b) &&
          a !== '' &&
          b !== '' &&
          Math.abs(+a - +b) <= 1e-10 * (1 + Math.abs(+a)));
      const differ = vs => vs.some((v, ci) => have[ci] && !same(v, vs[first(j)]));
      const write = (code, surf, vs, int2, fmt = v => v) => {
        if (differ(vs)) vs.forEach((v, ci) => op(code, surf, ci, fmt(v), int2));
      };
      write(
        'THIC',
        sEl,
        each(h => E(h.disz)),
        0,
      );
      for (let p = 0; p < 5; p++)
        write(
          'PRAM',
          sEl + 1,
          each(h => E(h.cb[p])),
          p + 1,
        );
      write(
        'CRVT',
        sEl,
        each(h => val(h.lines, 'CURV')),
        0,
      );
      write(
        'CONN',
        sEl,
        each(h => val(h.lines, 'CONI') ?? E(0)),
        0,
      );
      // the surface's own parameters (a paraxial lens's focal length, a crystal's mode, asphere terms, grooves)
      const parms = each(h =>
        Object.fromEntries(h.lines.filter(l => l.startsWith('PARM ')).map(l => l.split(' ').slice(1, 3))),
      );
      for (const p of new Set(parms.flatMap(o => Object.keys(o))))
        write(
          'PRAM',
          sEl,
          parms.map(o => o[p] ?? '0'),
          +p,
        );
      write(
        'MCOM',
        sEl,
        each(h => val(h.lines, 'COMM') ?? ''),
        0,
        v => `"${v}"`,
      );
      if (differ(each(h => h.type)))
        warnings.push(
          `${key}: its type differs between configurations; written as configuration ${first(j) + 1}'s`,
        );
      if (differ(each(h => h.lines.filter(l => l.startsWith('XDAT')).join('|'))))
        warnings.push(
          `${key}: its terms differ between configurations; written as configuration ${first(j) + 1}'s`,
        );
      // a glass that differs: a model glass's n_d and V_d (MIND, MABB), else the glass by name (GLSS; "" for air)
      const gl = each(h => (val(h.lines, 'GLAS') ?? '').split(' '));
      if (differ(gl.map(g => g.join(' ')))) {
        const named = g => g[0] !== '___BLANK' && g[0] !== 'MIRROR';
        if (gl.every((g, ci) => !have[ci] || g[0] === '___BLANK')) {
          write('MIND', sEl, gl.map(g => g[3] ?? '1'), 0);
          write('MABB', sEl, gl.map(g => g[4] ?? '0'), 0);
        } else if (gl.every((g, ci) => !have[ci] || named(g)))
          gl.forEach((g, ci) => op('GLSS', sEl, ci, `"${g[0]}"`));
        else
          warnings.push(
            `${key}: its glass differs between configurations; written as configuration ${first(j) + 1}'s`,
          );
      }
    });
    sf.push(['TYPE STANDARD', 'CURV 0', 'DISZ 0']); // the image, on the last surface met
    const r0 = designs[active].rows[0];
    const beamKey = p => JSON.stringify([p.fields, p.lam, p.lams]); // (a configuration's own fields and wavelengths)
    for (const d of designs)
      if (d.rows[0].ap !== r0.ap || (d.rows[0].R || 0) !== (r0.R || 0) || beamKey(d.rows[0]) !== beamKey(r0))
        warnings.push(
          `${d.name || 'a configuration'}: its entrance pupil or beam differs; written as the saved configuration's`,
        );
    const head = [
      'VERS 190513 80 123457',
      'MODE SEQ',
      `NAME ${name}`,
      'UNIT MM X W X CM MR CPMM',
      `ENPD ${E(2 * r0.ap)}`,
      `GCAT ${cats.join(' ')}`,
      'RAIM 0 0 1 1 0 0 0 0 0',
      `FTYP ${r0.R ? 1 : 0} 0 ${fields.length} ${waves.length} 0 0 0`,
      `XFLN ${fields.map(f => (Array.isArray(f) ? f[0] : 0)).join(' ')}`,
      `YFLN ${fields.map(f => (Array.isArray(f) ? f[1] : f)).join(' ')}`,
      `FWGN ${fields.map(() => 1).join(' ')}`,
      ...waves.map((l, k) => `WAVM ${k + 1} ${l} 1`),
      'PWAV 1',
      'SURF 0',
      '  TYPE STANDARD',
      '  CURV 0',
      `  DISZ ${r0.R ? E(-r0.R) : 'INFINITY'}`,
      ...sf.flatMap((l, i) => [`SURF ${i + 1}`, ...l.map(x => '  ' + x)]),
    ];
    const mce =
      nC < 2
        ? []
        : [
            `MNUM ${nC} ${active + 1}`,
            ...designs.map(
              (d, ci) => `MOFF 0 ${ci + 1} "${(d.name ?? '').replace(/"/g, "'")}" 0 0 0 1 1 0 0.0 "" 0`,
            ),
            ...ops,
          ];
    return { text: [...head, ...mce].join('\r\n') + '\r\n', warnings };
  }

  /** Text of a .zmx file from its bytes: OpticStudio saves UTF-16 (little-endian, with a byte-order mark); older files are
   *  plain ASCII. */
  function decodeText(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const le = (b[0] === 0xff && b[1] === 0xfe) || (b.length > 1 && b[0] && !b[1]);
    const be = b[0] === 0xfe && b[1] === 0xff;
    return new TextDecoder(le ? 'utf-16le' : be ? 'utf-16be' : 'utf-8').decode(b).replace(/^﻿/, '');
  }

  /** d-line indices (587.6 nm) of common catalogue glasses, for .zmx files that name a glass without giving its index. */
  const GLASS = {
    'N-BK7': 1.5168,
    BK7: 1.5168,
    UBK7: 1.5168, // (BK7 of high UV transmission: the same indices)
    F_SILICA: 1.45846,
    SILICA: 1.45846,
    'N-SF11': 1.78472,
    SF11: 1.78472,
    CAF2: 1.43385,
    'N-F2': 1.62005,
    F2: 1.62004,
    'N-SF6': 1.80518,
    SF6: 1.80518,
    'N-BAF10': 1.67003,
    BAFN10: 1.67003,
    SF5: 1.6727,
    'N-LAK22': 1.65113,
    'N-SF5': 1.67271,
    'N-SK16': 1.62041,
    'N-SF2': 1.64769,
    'N-K5': 1.52249,
    'N-LASF9': 1.85025,
    'N-SF10': 1.72828,
    SF10: 1.72825,
    SAPPHIRE: 1.7682,
    MGF2: 1.37774, // (Dodge's nₒ: see CRYSTAL)
    'S-BAL35': 1.58913,
    'S-BAL35R': 1.58913,
  };
  /** Their Abbe numbers (d line). */
  const GLASS_ABBE = {
    'N-BK7': 64.17,
    BK7: 64.17,
    UBK7: 64.17,
    F_SILICA: 67.82,
    SILICA: 67.82,
    'N-SF11': 25.68,
    SF11: 25.76,
    CAF2: 94.99,
    'N-F2': 36.43,
    F2: 36.37,
    'N-SF6': 25.36,
    SF6: 25.43,
    'N-BAF10': 47.11,
    BAFN10: 47.11,
    SF5: 32.21,
    'N-LAK22': 55.89,
    'N-SF5': 32.25,
    'N-SK16': 60.32,
    'N-SF2': 33.82,
    'N-K5': 59.48,
    'N-LASF9': 32.17,
    'N-SF10': 28.53,
    SF10: 28.41,
    SAPPHIRE: 72.24,
    MGF2: 106.22,
    'S-BAL35': 61.14,
    'S-BAL35R': 60.96,
  };

  /** Sellmeier terms [B1, C1, B2, C2, B3, C3] of catalogue glasses (n² = 1 + Σ B λ² / (λ² − C), λ in µm, C in µm²: see
   *  sellN), as their makers give them: Schott's datasheets; fused silica, CaF2 and sapphire (ordinary) Malitson's fits. An
   *  imported row takes them as its dispersion (row.sell) and its index at the file's primary wavelength from them. */
  const SELL = {
    'N-BK7': [1.03961212, 0.00600069867, 0.231792344, 0.0200179144, 1.01046945, 103.560653],
    F_SILICA: [0.6961663, 0.0684043 ** 2, 0.4079426, 0.1162414 ** 2, 0.8974794, 9.896161 ** 2],
    'N-SF11': [1.73759695, 0.013188707, 0.313747346, 0.0623068142, 1.89878101, 155.23629],
    SF11: [1.73848403, 0.0136068604, 0.311168974, 0.0615960463, 1.17490871, 121.922711],
    CAF2: [0.5675888, 0.050263605 ** 2, 0.4710914, 0.1003909 ** 2, 3.8484723, 34.64904 ** 2],
    'N-F2': [1.39757037, 0.00995906143, 0.159201403, 0.0546931752, 1.2686543, 119.248346],
    F2: [1.34533359, 0.00997743871, 0.209073176, 0.0470450767, 0.937357162, 111.886764],
    'N-SF6': [1.77931763, 0.0133714182, 0.338149866, 0.0617533621, 2.08734474, 174.01759],
    SF6: [1.72448482, 0.0134871947, 0.390104889, 0.0569318095, 1.04572858, 118.557185],
    'N-BAF10': [1.5851495, 0.00926681282, 0.143559385, 0.0424489805, 1.08521269, 105.613573],
    SF5: [1.46141885, 0.0111826126, 0.247713019, 0.0508594669, 0.949995832, 112.041888],
    'N-LAK22': [1.14229781, 0.00585778594, 0.535138441, 0.0198546147, 1.04088385, 100.834017],
    'N-SF5': [1.52481889, 0.011254756, 0.187085527, 0.0588995392, 1.42729015, 129.141675],
    'N-SK16': [1.34317774, 0.00704687339, 0.241144399, 0.0229005, 0.994317969, 92.7508526],
    'N-SF2': [1.47343127, 0.0109019098, 0.163681849, 0.0585683687, 1.36920899, 127.404933],
    'N-K5': [1.08511833, 0.00661099503, 0.199562005, 0.024110866, 0.930511663, 111.982777],
    'N-LASF9': [2.00029547, 0.0121426017, 0.298926886, 0.0538736236, 1.80691843, 156.530829],
    'N-SF10': [1.62153902, 0.0122241457, 0.256287842, 0.0595736775, 1.64447552, 147.468793],
    SF10: [1.61625977, 0.0127534559, 0.259229334, 0.0581983954, 1.07762317, 116.60768],
    SAPPHIRE: [1.4313493, 0.0726631 ** 2, 0.65054713, 0.1193242 ** 2, 5.3414021, 18.028251 ** 2],
  };
  Object.assign(SELL, {
    BK7: SELL['N-BK7'],
    UBK7: SELL['N-BK7'],
    SILICA: SELL.F_SILICA,
    BAFN10: SELL['N-BAF10'],
  }); // (the same glass, or so near it Schott gave it the same terms)

  /** Birefringent crystals: Sellmeier terms (as sellN takes them) of the ordinary (o) and extraordinary (e) index. MgF2:
   *  Dodge (1984), 0.2–7 µm, given as [B, λ₀ (µm)]. */
  const byLam = c => c.map((v, i) => (i % 2 ? v * v : v));
  const CRYSTAL = {
    MGF2: {
      o: byLam([0.48755108, 0.04338408, 0.39875031, 0.09461442, 2.3120353, 23.793604]),
      e: byLam([0.41344023, 0.03684262, 0.50497499, 0.09076162, 2.4904862, 23.771995]),
    },
  };
  SELL.MGF2 = CRYSTAL.MGF2.o; // (as an isotropic glass: its ordinary index)
  /** A crystal's index at l0 (µm), the Abbe number that gives the two-term law (nAt) its index at l1 too (for what reads only
   *  that), and its terms. */
  function crystal(sell, l0, l1) {
    const n = l => sellN(sell, l);
    const K = 0.4861327 ** -2 - 0.6562725 ** -2; // (the F and C lines: see nAt in analysis.js)
    return [n(l0), ((n(l0) - 1) * (l1 ** -2 - l0 ** -2)) / (K * (n(l1) - n(l0))), sell];
  }

  /** A glass catalogue in OpticStudio's .agf text: its glasses by upper-case name, { nd, vd, formula, range (µm) }, and
   *  sell, Sellmeier terms as sellN takes them, for the formulas of that form (2: Sellmeier 1; 6: Sellmeier 3; 9: Sellmeier
   *  4, n² = A + Bλ²/(λ² − C) + Dλ²/(λ² − E); 11: Sellmeier 5); a glass of another formula is read by its n_d and V_d. A
   *  birefringent crystal is two glasses, the extraordinary index NAME-E beside the ordinary NAME. For fromZemax's
   *  `glasses`. */
  function parseAGF(txt) {
    const out = {};
    let g = null;
    for (const raw of txt.split(/\r?\n/)) {
      const [k, ...a] = raw.trim().split(/\s+/);
      if (k === 'NM' && a[0]) g = out[a[0].toUpperCase()] = { formula: +a[1], nd: +a[3], vd: +a[4] };
      else if (k === 'CD' && g) {
        const c = a.map(Number);
        const f = g.formula;
        const sell =
          f === 2
            ? c.slice(0, 6)
            : f === 6
              ? c.slice(0, 8)
              : f === 11
                ? c.slice(0, 10)
                : f === 9
                  ? [c[0] - 1, 0, ...c.slice(1, 5)]
                  : null;
        if (sell?.every(isFinite)) g.sell = sell;
      } else if (k === 'LD' && g) g.range = [+a[0], +a[1]];
    }
    return out;
  }

  /** A surface placed absolutely (s: vertex V, axis ez, in 3D also ex, ey; curvature c along ez, conic k, mirror, n after,
   *  abbe, para and f) as a row of this tool, met by the axis ray r (hit there: h). Its axis is taken facing the light, its
   *  off-axis height (or, near an equator, its normal angle) read where the ray lands, and its tilt (3D: tilt, tilt y and
   *  clock, from the incoming frame fr = [x, y], carried on as build carries it) from its axis. Returns { row, fr, and the
   *  row's own x and z axes }. */
  function placed(s, r, h, D3, fr) {
    const σ = dot(s.ez, r.u) < 0 ? -1 : 1;
    const ez = s.ez.map(v => σ * v);
    const c = σ * s.c;
    const base = {
      type: s.mirror ? 'mirror' : s.para ? 'paraxial' : 'refract',
      ...(s.para && { f: s.f }),
      R: c ? 1 / c : 0,
      k: s.k,
      ...(s.A && { asph: asphRow(s.A, σ) }),
      ...(s.tor && { Rx: s.cx ? 1 / (σ * s.cx) : 0 }),
      t: 0,
      n: s.mirror ? 1 : s.n,
      ...(s.abbe && !s.mirror ? { abbe: s.abbe } : {}),
      ...(s.sell && !s.mirror && { sell: s.sell, ...(s.glass && { glass: s.glass }) }),
      ap: 0,
    };
    const q = add(h.p, s.V, -1);
    if (!D3) {
      const y = c || s.F ? dot(q, [0, ez[2], -ez[1]]) : 0; // (a freeform keeps the file's vertex: its terms are about it)
      const th = angleAt(c, s.k, y, dot(q, ez));
      const steep = Math.abs(th) > 80; // near or past an ellipsoid's equator: by angle
      return {
        row: {
          ...base,
          d: steep ? th : y,
          ...(steep ? { oa: 'angle' } : {}),
          tilt: ((angle(ez) - angle(r.u) + 540) % 360) - 180,
        },
        fr,
        x: [1, 0, 0],
        z: ez,
      };
    }
    // the segment's azimuth on the parent becomes the clock: of ±, the smaller clock
    const [fx, fy] = fr;
    const zq = dot(q, ez);
    const ρv = add(q, ez, -zq);
    const ρ = c || s.F ? Math.hypot(...ρv) : 0;
    const Fin = [fx, fy, r.u];
    const ref = Math.abs(dot(fy, ez)) < 0.99 ? fy : fx;
    // (a flat with a rectangular aperture keeps its own y, so the rectangle stays square to the row's axes)
    const yh =
      ρ > 1e-9 * (1 + Math.hypot(...q))
        ? ρv.map(v => v / ρ)
        : s.rect && !c
          ? s.ey
          : unit(add(ref, ez, -dot(ref, ez)));
    const opt = [1, -1]
      .map(g => {
        const ey = yh.map(v => g * v);
        const ex = cross(ey, ez);
        const e = euler(Fin.map(f => [ex, ey, ez].map(w => dot(f, w))));
        return { g, ex, e };
      })
      .sort((a, b) => Math.abs(a.e[2]) - Math.abs(b.e[2]))[0];
    const y = opt.g * ρ;
    const th = angleAt(c, s.k, y, zq);
    const steep = Math.abs(th) > 80;
    return {
      row: {
        ...base,
        d: steep ? th : y,
        ...(steep ? { oa: 'angle' } : {}),
        tilt: opt.e[0],
        tiltY: opt.e[1],
        clock: opt.e[2],
      },
      fr: carry(fx, fy, r.u, h.u, opt.ex),
      x: opt.ex,
      z: ez,
    };
  }
  /** A file surface's freeform, in its own x, y (lens units f mm each): XPOLYNOM's XDAT 1 its number of terms, 2 its
   *  normalisation radius, 3 on the terms x, y, x², xy, y², x³, … (by degree, the power of x falling); SZERNSAG's XDAT 1
   *  its highest term, 2 the radius, 3 on Z1, Z2, … (Zernike Standard: Noll), PARM 9 and 10 its centre's x and y (its
   *  even terms, PARM 1–8, are read as EVENASPH's). { type, norm, at, c } as a row's ff (see conic.js), or null. P: the
   *  surface's parameters. */
  function ffFile(type, z, f, P) {
    const X = k => {
      const v = +z.XDAT?.find(a => +a[0] === k)?.[1];
      return isFinite(v) ? v : 0;
    };
    if (type === 'OFFAXISCF') {
      // XDAT 1 the off-axis distance Y0, 2 its number of terms, 3 the normalisation radius, 4 on the terms x, y, x², xy,
      // y², …: in the plane tangent to the parent at (0, Y0), along its normal (see conic.js ffTan); the base conic's
      // (CURV, CONI) to place it (tb)
      const N = Math.round(X(2));
      const c = {};
      for (let n = 1, t = 1; t <= N; n++)
        for (let j = 0; j <= n && t <= N; j++, t++) X(t + 3) && (c[`${n - j},${j}`] = X(t + 3) * f);
      return {
        type: 'xy',
        frame: 'tangent',
        norm: (X(3) || 1) * f,
        at: [0, X(1) * f],
        c,
        tb: { c: +(z.CURV?.[0]?.[0] ?? 0) / f, k: +(z.CONI?.[0]?.[0] ?? 0) },
      };
    }
    if (type === 'IRREGULA') return irregular(z, f, P);
    if (type !== 'XPOLYNOM' && type !== 'SZERNSAG') return null;
    const N = Math.round(X(1));
    const norm = X(2) * f;
    if (!(N > 0) || !(norm > 0)) return null;
    const c = {};
    if (type === 'SZERNSAG') for (let j = 1; j <= N; j++) X(j + 2) && (c[j] = X(j + 2) * f);
    else
      for (let n = 1, t = 1; t <= N; n++)
        for (let j = 0; j <= n && t <= N; j++, t++) X(t + 2) && (c[`${n - j},${j}`] = X(t + 2) * f);
    const at = type === 'SZERNSAG' ? [P(9) * f, P(10) * f] : [0, 0];
    return { type: type === 'SZERNSAG' ? 'zern' : 'xy', norm, at, c };
  }
  /** The freeform fz (a row's ff, its centre given: in the frame whose x axis is X and axis Z, world; ffFile's, the file
   *  surface's own) as a row's ff in the frame x, y, z that shares its vertex (z = ±Z): the same surface. Its own u axis
   *  (rot from X) is turned to the new frame; its centre is carried; where z = −Z its sag changes sign and its v is read
   *  reversed (v′ = −v, so u, v′ keep the frame's handedness: the terms odd in v change sign too). */
  /** An Irregular surface's (IRREGULA) terms as a freeform about its vertex: Zs ρ⁴ + Za ρy² + Zc ρ² ρy (PARM 5–7, lens
   *  units; ρ = r over its semi-diameter), or null — with its decenter, tilt or turn of the terms (PARM 1–4, 8), which
   *  aren't read, or none. Its base conic is a standard surface's. */
  function irregular(z, f, P) {
    if ([1, 2, 3, 4, 8].some(k => P(k))) return null;
    const [s4, a2, c3] = [5, 6, 7].map(k => P(k) * f);
    const sd = +(z.DIAM?.[0]?.[0] ?? 0) * f;
    if (!(sd > 0) || !(s4 || a2 || c3)) return null;
    const c = { '4,0': s4, '2,2': 2 * s4, '0,4': s4, '0,2': a2, '2,1': c3, '0,3': c3 };
    for (const k in c) if (!c[k]) delete c[k];
    return { type: 'xy', norm: sd, at: [0, 0], c };
  }
  /** fz's terms with g's added (both XY, about one centre in one plane; g's renormalised to fz's radius). */
  function ffSum(fz, g) {
    const c = { ...fz.c };
    for (const [k, a] of Object.entries(g.c)) {
      const [i, j] = k.split(',').map(Number);
      c[k] = (c[k] ?? 0) + a * (fz.norm / g.norm) ** (i + j);
    }
    return { ...fz, c };
  }
  function ffIn(fz, X, Z, x, y, z) {
    const σ = dot(z, Z) < 0 ? -1 : 1;
    const Y = cross(Z, X);
    const r0 = ((fz.rot || 0) * Math.PI) / 180;
    const u = add(
      X.map(v => v * Math.cos(r0)),
      Y,
      Math.sin(r0),
    );
    const odd = k => (fz.type === 'zern' ? nollNM(+k)[2] < 0 : +String(k).split(',')[1] % 2);
    const C = Object.fromEntries(
      Object.entries(fz.c).map(([k, v]) => [k, σ * (σ < 0 && odd(k) ? -1 : 1) * v]),
    );
    const rot = (Math.atan2(dot(u, y), dot(u, x)) * 180) / Math.PI;
    const w = add(
      X.map(v => v * fz.at[0]),
      Y,
      fz.at[1],
    ); // (its centre, from the vertex)
    const at = [dot(w, x), dot(w, y)].map(v => (Math.abs(v) < 1e-12 * (1 + fz.norm) ? 0 : v));
    let turn = rot;
    if (fz.frame === 'tangent') {
      // its own u axis and plane's normal (from its base, tb), carried: the turn is read off the new plane's x
      const W = v => add(add(X.map(a => a * v[0]), Y, v[1]), Z, v[2]);
      const L = v => [dot(v, x), dot(v, y), dot(v, z)];
      const n = ffTan(fz.tb, ...fz.at).n;
      const nn = L(W(n)).map(v => σ * v);
      turn = ffRot(L(W(ffU(n, [1, 0, 0], fz.rot || 0))), nn, [1, 0, 0]);
    }
    return {
      type: fz.type,
      ...(fz.frame && { frame: fz.frame }),
      norm: fz.norm,
      at,
      ...(Math.abs(turn) > 1e-9 && { rot: turn }),
      c: C,
    };
  }
  /** A grating's row values: gr { lines, order, y: its y (the way its order counts) in the frame of the placed row pl }.
   *  The row's own y may point the other way (the order then changes sign) or be turned about its axis (groove, deg). */
  function grating({ lines, order }, y, pl) {
    let az = (Math.atan2(-dot(y, pl.x), dot(y, cross(pl.z, pl.x))) * 180) / Math.PI;
    const flip = Math.abs(az) > 90;
    if (flip) az -= Math.sign(az) * 180;
    return { lines, order: flip ? -order : order, ...(Math.abs(az) > 1e-9 && { groove: az }) };
  }
  /** Round-off in placed rows (1e-14 off-axis and the like) read as 0; planar rows keep no tilt y or clock. */
  function tidy(rows) {
    const size = Math.max(1, ...rows.map(r => Math.abs(r.t)));
    for (const r of rows)
      for (const k of ['t', 'R', 'd', 'tilt', 'tiltY', 'clock', 'ap', 'apX'])
        if (typeof r[k] === 'number')
          r[k] =
            Math.abs(r[k]) < 1e-11 * (['tilt', 'tiltY', 'clock'].includes(k) ? 1 : size)
              ? 0
              : +r[k].toPrecision(14);
    for (const r of rows) for (const k of ['tiltY', 'clock']) if (r[k] === 0) delete r[k];
    return rows;
  }

  // ── Configurations (OpticStudio's multi-configuration editor). Each operand line is `OP int1 config value solve int2 …`:
  // int1 the surface (IGNM: the first of a range, int2 its last; PRAM: int2 the parameter), value as the editor shows it
  // (pickups already resolved). The lens data in the file is the saved configuration's.
  /** The operands that change the surfaces, applied to the parsed surfaces Z for configuration k (IGNM and IGNR are read
   *  by the importer itself). */
  const MCE_DONE = [
    'THIC',
    'CRVT',
    'CONN',
    'PRAM',
    'GLSS',
    'MIND',
    'MABB',
    'MCOM',
    'SDIA',
    'IGNM',
    'IGNR',
    'MOFF',
    'WAVE',
    'XFIE',
    'YFIE',
  ];
  const MCE_BEAM = { WAVE: 'WAVM', XFIE: 'XFLN', YFIE: 'YFLN' }; // (a wavelength or field, by its number: into the header)
  const quoted = a => /"([^"]*)"/.exec(a.join(' '))?.[1];
  function mceApply(head, Z, k) {
    const at = i => Z.find(z => z.i === i);
    const glassOf = name => Z.find(z => z.GLAS?.[0]?.[0] === name)?.GLAS[0]; // (another surface's record of it: its n_d, V_d)
    for (const op of MCE_DONE)
      for (const a of head[op] ?? []) {
        if (+a[1] !== k || ['IGNM', 'IGNR', 'MOFF'].includes(op)) continue;
        if (op === 'WAVE') {
          const w = head.WAVM?.find(w => +w[0] === +a[0]);
          if (w) w[1] = a[2];
          else (head.WAVM ??= []).push([a[0], a[2], '1']);
        } else if (MCE_BEAM[op] && head[MCE_BEAM[op]]) head[MCE_BEAM[op]][0][+a[0] - 1] = a[2];
        if (MCE_BEAM[op]) continue;
        const z = at(+a[0]);
        if (!z) continue;
        if (op === 'THIC') z.DISZ = [[a[2]]];
        else if (op === 'CRVT') z.CURV = [[a[2], ...(z.CURV?.[0]?.slice(1) ?? [])]];
        else if (op === 'CONN') z.CONI = [[a[2]]];
        else if (op === 'SDIA') z.DIAM = [[a[2], ...(z.DIAM?.[0]?.slice(1) ?? [])]];
        else if (op === 'PRAM') z.PARM = [...(z.PARM ?? []).filter(p => +p[0] !== +a[4]), [a[4], a[2]]];
        else if (op === 'MCOM') z.COMM = [(quoted(a) ?? '').split(' ').filter(Boolean)];
        else if ((op === 'MIND' || op === 'MABB') && z.GLAS?.[0]?.[0] === '___BLANK')
          z.GLAS = [z.GLAS[0].map((v, i) => (i === (op === 'MIND' ? 3 : 4) ? a[2] : v))]; // (a model glass's n_d, V_d)
        else if (op === 'GLSS') {
          const g = quoted(a) ?? '';
          if (!g) delete z.GLAS;
          else if (z.GLAS?.[0]?.[0] !== g) z.GLAS = [glassOf(g) ?? [g]];
        }
      }
    // pickups (PPAR p from scale offset column, PZUP from scale offset column) whose source an operand changed here:
    // OpticStudio works them out again in each configuration (in surface order, so a pickup of a pickup follows); one
    // an operand sets itself keeps that value
    const set = new Set();
    for (const a of head.THIC ?? []) if (+a[1] === k) set.add(a[0] + ' t');
    for (const a of head.PRAM ?? []) if (+a[1] === k) set.add(a[0] + ' ' + a[4]);
    const changed = new Set(set);
    const parm = (z, p) => +(z?.PARM?.find(q => +q[0] === p)?.[1] ?? 0);
    for (const z of [...Z].sort((a, b) => a.i - b.i)) {
      for (const a of z.PPAR ?? []) {
        const [p, from, col] = [+a[0], +a[1], +a[4] || +a[0]];
        if (from < 0 || set.has(`${z.i} ${p}`) || !changed.has(`${from} ${col}`)) continue;
        const v = +a[2] * parm(at(from), col) + +(a[3] ?? 0);
        z.PARM = [...(z.PARM ?? []).filter(q => +q[0] !== p), [String(p), String(v)]];
        changed.add(`${z.i} ${p}`);
      }
      const a = z.PZUP?.[0];
      if (!a || +(a[3] ?? 0) || set.has(z.i + ' t') || !changed.has(+a[0] + ' t')) continue;
      z.DISZ = [[String(+a[1] * +(at(+a[0])?.DISZ?.[0]?.[0] ?? 0) + +(a[2] ?? 0))]];
      changed.add(z.i + ' t');
    }
  }
  /** Curvatures solved from a thickness: OpticStudio's pickup of a radius from another surface's thickness column
   *  (CURV c 0 p s 2: c = s / thickness; R = thickness / s, e.g. −2 × the distance from a focus for an OAP collimating
   *  it). The file stores the relation's scale (s) and the value it last gave, but names the surface in a way not
   *  documented; the surface is the one whose thickness gives exactly that value (p − 20 when several do). Returns
   *  [{ z, from, k }]. */
  function thicknessPickups(Z) {
    const out = [];
    for (const z of Z) {
      const a = z.CURV?.[0];
      const c = +a?.[0];
      const k = +a?.[3];
      if (!a || a[4] !== '2' || !c || !k || !+a[2]) continue;
      const fits = Z.filter(q => {
        const t = +q.DISZ?.[0]?.[0];
        return t && Math.abs(k / t - c) <= 1e-9 * Math.abs(c);
      });
      const from = fits.length > 1 ? (fits.find(q => q.i === +a[2] - 20) ?? null) : fits[0];
      if (from) out.push({ z, from, k });
    }
    return out;
  }

  /** Operand lines of the multi-configuration editor: [op, its lines]. */
  const mceOps = (head, n) =>
    Object.entries(head).filter(
      ([op, ls]) =>
        /^[A-Z]{4}$/.test(op) &&
        ls.every(
          a => a.length >= 6 && a.includes('""') && Number.isInteger(+a[1]) && +a[1] >= 1 && +a[1] <= n,
        ),
    );

  /** Every configuration of a .zmx: each imported on its own (fromZemax with config k), then put together as this tool's
   *  configurations (src/engine/configs.js): the rows of the file's surfaces in their order, each configuration having the
   *  ones it doesn't ignore, and the values that differ between them its own. The saved configuration is the active one.
   *  The plane ('auto') is one they all lie in, else 3D. Returns fromZemax's result for the saved configuration, its rows
   *  with ids, plus configs. */
  function fromZemaxConfigs(txt, { plane, keepDummies, n, glasses, fixed }) {
    const head = {};
    for (const raw of txt.split(/\r?\n/)) {
      if (!raw.trim() || /^\s/.test(raw)) continue;
      const [key, ...a] = raw.trim().split(/\s+/);
      (head[key] ??= []).push(a);
    }
    // fields that differ between configurations: every one keeps the file's axis (none is rebuilt about its own field)
    const axisZ = ['XFIE', 'YFIE'].some(op =>
      (head[op] ?? []).some((a, _, ls) => ls.some(b => b[0] === a[0] && +b[2] !== +a[2])),
    );
    const all = p => {
      const out = [];
      for (let k = 1; k <= n; k++)
        try {
          out.push({ k, im: fromZemax(txt, { plane: p, keepDummies, config: k, axisZ, glasses }) });
        } catch (err) {
          out.push({ k, err });
        }
      return out;
    };
    let per;
    if (plane === 'auto') {
      for (const p of ['yz', 'xz', '3d']) {
        per = all(p);
        if (p === '3d' || per.every(x => !x.im?.warnings.some(w => /out of the/.test(w)))) break;
      }
    } else per = all(plane);
    const saved = +head.MNUM?.[0]?.[1] || 1;
    const ok = per.filter(x => x.im);
    if (!ok.length) throw per[0].err;
    const main = (ok.find(x => x.k === saved) ?? ok[0]).im;
    const warnings = new Set();
    for (const x of per)
      if (x.err) warnings.add(`configuration ${x.k} not imported: ${x.err.message}`);
      else if (x.im !== main)
        for (const w of x.im.warnings)
          if (!main.warnings.includes(w)) warnings.add(`configuration ${x.k}: ${w}`);
    // names: the comments on the editor's comment lines (MOFF), per configuration
    const names = {};
    for (const a of head.MOFF ?? []) {
      const t = quoted(a);
      if (t && !(names[+a[1]] ??= []).some(x => x.toLowerCase() === t.toLowerCase())) names[+a[1]].push(t);
    }
    // operands not carried over (wavelengths, apertures, …), where they differ between configurations
    const skipped = mceOps(head, n)
      .filter(([op]) => !MCE_DONE.includes(op))
      .filter(([, ls]) => {
        const by = {};
        for (const a of ls) (by[a[0] + ' ' + (a[4] ?? '')] ??= new Set()).add(a[2]);
        return Object.values(by).some(v => v.size > 1);
      })
      .map(([op]) => op);
    if (skipped.length)
      warnings.add(
        `not imported per configuration (each has the saved one's): ${skipped.join(', ')} in the multi-configuration editor`,
      );
    // solves and pickups: OpticStudio works them out again in each configuration, and so does the import (pickups in
    // mceApply). A coordinate break's chief-ray solve (PPAR p -1 …) is named (see fromZemax; where it can't be done, that
    // configuration says so).
    const solves = [];
    for (const b of txt.split(/\r?\n(?=SURF )/)) {
      const si = /^SURF (\d+)/.exec(b)?.[1];
      if (si && /^\s+PPAR \d+ -1 /m.test(b)) solves.push(si);
    }
    const uniq = a => [...new Set(a)].join(', ');
    if (solves.length)
      warnings.add(
        `chief-ray solves on surfaces ${uniq(solves)}: worked out again in each configuration, following its own light, as OpticStudio does`,
      );
    // the pool: every configuration's rows by the file's surface, in its order (the pupil first)
    const id = r => (r._zi === undefined ? 'p' : 'z' + r._zi);
    const list = ok.map(x => ({
      id: 'c' + x.k,
      name: names[x.k]?.join(' · ') || `Config ${x.k}`,
      set: {},
      solved: {},
    }));
    const rowsOf = ok.map(x => x.im.rows.map(r => ({ ...r, id: id(r) })));
    // fields and wavelengths that differ: each configuration's own, on its pupil row
    const beam = ({ fields, lambda, lambdas }) => ({
      fields,
      lam: lambda,
      ...(lambdas && { lams: lambdas }),
    });
    if (new Set(ok.map(x => JSON.stringify(beam(x.im)))).size > 1)
      rowsOf.forEach((rs, ci) => Object.assign(rs[0], beam(ok[ci].im)));
    const order = [...new Set(rowsOf.flat().map(r => r.id))].sort((a, b) =>
      a === 'p' ? -1 : b === 'p' ? 1 : +a.slice(1) - +b.slice(1),
    );
    const mi = ok.findIndex(x => x.im === main);
    const pool = order.map(rid => {
      const have = rowsOf.map((rs, ci) => [ci, rs.find(r => r.id === rid)]).filter(([, r]) => r);
      const base = { ...(have.find(([ci]) => ci === mi) ?? have[0])[1] };
      delete base._zi;
      for (const k of new Set(have.flatMap(([, r]) => Object.keys(r)))) {
        if (k === '_zi' || k === 'id') continue;
        const vals = have.map(([, r]) => JSON.stringify(r[k]));
        if (vals.every(v => v === vals[0])) continue;
        for (const [ci, r] of have) (list[ci].set[rid] ??= {})[k] = r[k] === undefined ? null : r[k];
      }
      if (have.length < ok.length) base.only = have.map(([ci]) => list[ci].id);
      return base;
    });
    const sys = { rows: [], configs: { active: mi, show: [], list, rows: pool } };
    // the file's hardware is the same in every configuration where they share it: fixed hardware, if that keeps them
    const follow = fixed ? Optics.fixAsBuilt?.(sys) : null;
    const rows = Optics.configRows(sys, mi);
    const counts = rowsOf.map(rs => rs.length - 1);
    const who = ids => ids.map(id => pool.find(r => r.id === id)?.name || 'surface ' + id.slice(1)).join(', ');
    warnings.add(
      `${n} configurations${ok.length < n ? ` (${ok.length} imported)` : ''}: ${list.map((c, ci) => `${c.name} (${counts[ci]} surfaces)`).join('; ')}. The saved one is shown; each leaves out the surfaces it ignores.` +
        (follow
          ? ` Fixed hardware: each optic they share is placed by the first configuration having it${follow.length ? `, but for ${who(follow)}, which follow their beam (the file moves them)` : ''}.`
          : ''),
    );
    return {
      ...main,
      rows,
      configs: sys.configs,
      warnings: [...main.warnings, ...warnings],
      missing: [...new Set(ok.flatMap(x => x.im.missing))].sort(),
    };
  }

  /** Best-effort import of a Zemax OpticStudio sequential file (.zmx text; see decodeText) into rows for this tool.
   *  Kept: radius, conic, spacings, coordinate breaks, mirrors, paraxial (ideal) lenses, glass indices and Abbe numbers,
   *  the stop, fields, wavelengths, the aperture and surface comments. Several configurations: all of them, as this tool's
   *  configurations (fromZemaxConfigs; `configs: false` for the saved one alone, `config: k` for configuration k alone),
   *  each without the surfaces it ignores (IGNM, IGNR in the multi-configuration editor) and with its own fields and
   *  wavelengths where they differ (XFIE, YFIE, WAVE; kept on its pupil row as fields, lam, lams), and as fixed hardware
   *  where that keeps them as the file has them (Optics.fixAsBuilt; `fixed: false` not to try). Also read: diffraction
   *  gratings (rows with lines, order, groove; the primary wavelength then on the pupil row as lam), birefringent
   *  surfaces (a known crystal traced as its ordinary ray, or its extraordinary one with the crystal axis: rows with no,
   *  abbeO, cax), non-sequential components (left out), and rectangular apertures (SQAP: rows with ap and apX, decentred by OBDC as apAt). Ignored, with a warning where they
   *  occur: solves, aspheric and other higher-order terms, apertures, and (in a plane) anything out of it. plane: the
   *  file's global plane drawn as this tool's y–z plane: 'yz' (the default, as OpticStudio's Cross-Section layout; out of
   *  it: decenters in x, tilts about y), 'xz' (global x drawn as y; for systems folded in x–z), '3d', or 'auto' (the first
   *  of yz, xz the system lies in, else 3d).
   *  Placement is absolute: every surface's vertex and axis are first found in the file's global frame with OpticStudio's
   *  rules (thickness along local z; a coordinate break decenters then tilts about x, y, z in the rotated frame, or tilts
   *  z, y, x then decenters), so the breaks themselves vanish. The axis ray is the on-axis field's chief ray, aimed through
   *  the stop centre; a system with no on-axis field (built for an off-axis field, as a relay behind a telescope's focal
   *  plane is) takes field 1's, and the fields become angles from it. The entrance pupil is where a nearby chief ray
   *  crosses it in object space. This tool's pupil goes there (the origin, z along the axis ray), and each surface's
   *  distance, off-axis height and tilt are read off where the axis ray meets it, so the rows rebuild the same vertices and
   *  axes. Dummy planes (no power, no change of index) that are unnamed or hidden in OpticStudio, there for breaks, solves
   *  and merit functions, are dropped unless keepDummies. Returns { name, plane, fields, lambda, lambdas, rays, grid, rows,
   *  warnings }; with `vertices`, also vertices: each file surface's vertex in this tool's frame, by surface number (where
   *  OpticStudio measures its semi-diameters from: a flat's row has none of its own). */
  function fromZemax(
    txt,
    {
      plane = 'yz',
      keepDummies = false,
      config,
      configs = true,
      axisZ = false,
      vertices = false,
      glasses = {},
      fixed = true,
      frames = false,
      framesOnly = false,
      resolve = false,
      cbSet = {}, // (internal: chief-ray solves worked out for this configuration, { surface: { parameter: value } })
      pass = 0, // (internal: imports so far while working them out)
    } = {},
  ) {
    const more = { frames, framesOnly, resolve }; // (passed on to imports of the same file)
    if (configs && config === undefined) {
      const n = +/^MNUM\s+(\d+)/m.exec(txt)?.[1] || 1;
      if (n > 1) return fromZemaxConfigs(txt, { plane, keepDummies, n, glasses, fixed });
    }
    if (plane === 'auto') {
      // the first plane the system lies in (its own y–z, else x–z), else 3D
      for (const p of ['yz', 'xz']) {
        const im = fromZemax(txt, { plane: p, keepDummies, config, configs, vertices, glasses, ...more });
        if (!im.warnings.some(w => /out of the/.test(w))) return im;
      }
      return fromZemax(txt, { plane: '3d', keepDummies, config, configs, vertices, glasses, ...more });
    }
    if (!['yz', 'xz', '3d'].includes(plane)) throw Error(`plane ${plane}: choose yz or xz (or 3d)`);
    const D3 = plane === '3d'; // 3D: keep x (tilts about y and z, decenters in x)
    const inP = plane === 'xz' ? 0 : 1;
    const outP = 1 - inP; // the global axis drawn as this tool's y, and the one dropped
    const warnings = new Set();
    const warn = m => warnings.add(m);
    const missing = new Set(); // glasses known neither to this tool nor to the catalogues given (glasses), by name
    const cat = name => glasses[name];
    const head = {};
    const Z = [];
    let cur = null;
    for (const raw of txt.split(/\r?\n/)) {
      // indented lines belong to the SURF above them
      if (!raw.trim()) continue;
      const [key, ...a] = raw.trim().split(/\s+/);
      if (/^\s/.test(raw) && cur) {
        (cur[key] ??= []).push(a);
        continue;
      }
      cur = null;
      if (key === 'SURF') Z.push((cur = { i: +a[0] }));
      else (head[key] ??= []).push(a);
    }
    if (Z.length < 2) throw Error('no surfaces found: not a sequential .zmx file');
    // Older files (ZEMAX before the 12-field, 24-wavelength lists) give wavelengths as WAVL (weights WWGT) and fields as
    // XFLD / YFLD lists, and FTYP the field type alone: read as the newer keywords. (Newer files write both: the newer win.)
    if (!head.WAVM && head.WAVL)
      head.WAVM = head.WAVL[0].map((v, k) => [String(k + 1), v, head.WWGT?.[0]?.[k] ?? '1']);
    if (!head.YFLN && head.YFLD) {
      head.YFLN = head.YFLD;
      head.XFLN ??= head.XFLD ?? [head.YFLD[0].map(() => '0')];
    }
    if (head.FTYP && head.FTYP[0].length < 4)
      head.FTYP[0] = [
        head.FTYP[0][0] ?? '0',
        '0',
        String(head.YFLN?.[0]?.length ?? 1),
        String(head.WAVM?.length ?? 1),
      ];
    const f =
      { MM: 1, CM: 10, IN: 25.4, METER: 1000, M: 1000 }[head.UNIT?.[0][0] ?? 'MM'] ??
      (warn(`unknown units ${head.UNIT[0][0]}; read as mm`), 1);
    const num = (v, d = 0) => (v === undefined ? d : /^inf/i.test(v) ? Infinity : +v);
    const get = (z, k, j = 0) => num(z[k]?.[0]?.[j]);
    // Configurations: the lens data is saved as the active one shows it. The surfaces a configuration ignores (the lens
    // data's flag, HIDE's 6th field, as saved; IGNM, a range, and IGNR, one surface, in the multi-configuration editor)
    // are left out here as OpticStudio leaves them out of the trace (thickness and all).
    const nConf = num(head.MNUM?.[0]?.[0], 1);
    const saved = num(head.MNUM?.[0]?.[1], 1) || 1;
    const conf = config ?? saved;
    if (conf < 1 || conf > nConf) throw Error(`no configuration ${conf}: the file has ${nConf}`);
    if (conf !== saved) mceApply(head, Z, conf);
    for (const [i, vals] of Object.entries(cbSet)) {
      const z = Z.find(q => q.i === +i);
      for (const [k, v] of Object.entries(vals))
        z.PARM = [...(z.PARM ?? []).filter(q => +q[0] !== +k), [k, String(v)]];
    }
    const ignored = new Set(Z.filter(z => z.HIDE?.[0]?.[5] === '1').map(z => z.i));
    for (const op of ['IGNM', 'IGNR'])
      for (const a of head[op] ?? [])
        if (+a[1] === conf)
          for (let k = +a[0]; k <= (op === 'IGNM' ? Math.max(+a[0], +a[4] || 0) : +a[0]); k++)
            +a[2] ? ignored.add(k) : ignored.delete(k);
    if (nConf > 1 && config === undefined) {
      const cname = (head.MOFF ?? [])
        .map(a => a.join(' '))
        .map(l => +l.split(/\s+/)[1] === conf && /"([^"]*)"/.exec(l)?.[1])
        .find(Boolean);
      const runs = [...ignored]
        .sort((a, b) => a - b)
        .reduce((r, k) => (r.length && r.at(-1)[1] === k - 1 ? (r.at(-1)[1] = k) : r.push([k, k]), r), [])
        .map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`));
      warn(
        `${nConf} configurations: imported configuration ${conf}${cname ? ` (${cname})` : ''}, as saved` +
          (runs.length ? `; the surfaces it ignores (${runs.join(', ')}) are left out` : ''),
      );
    }
    const nw = (head.WAVM?.length >= 24 && num(head.FTYP?.[0]?.[3], Infinity)) || Infinity; // (OpticStudio lists all 24 slots; FTYP says how many are in use)
    const wl = head.WAVM?.map(w => [num(w[0]), num(w[1])]).filter(w => w[1] > 0 && w[0] <= nw);
    const pw = num(head.PWAV?.[0]?.[0], 1);
    const lambda = wl?.find(w => w[0] === pw)?.[1] || 0.55;
    const lambdas = wl?.length > 1 ? [lambda, ...wl.filter(w => w[0] !== pw).map(w => w[1])] : undefined; // the primary first
    // a crystal's dispersion is fitted at the file's wavelength farthest from the primary (with one only: the F or C line)
    const lamFar = (lambdas ?? [0.4861327, 0.6562725]).reduce((a, b) =>
      Math.abs(b - lambda) > Math.abs(a - lambda) ? b : a,
    );
    // Frames in the file's global coordinates (surface 0 at the origin): vertex O and axes M = [X, Y, Z] as columns.
    const mul = (A, B) =>
      A.map((r, i) => B[0].map((_, j) => r.reduce((s, _, k) => s + A[i][k] * B[k][j], 0)));
    const Rx = t => {
      const c = Math.cos(t);
      const s = Math.sin(t);
      return [
        [1, 0, 0],
        [0, c, -s],
        [0, s, c],
      ];
    };
    const Ry = t => {
      const c = Math.cos(t);
      const s = Math.sin(t);
      return [
        [c, 0, s],
        [0, 1, 0],
        [-s, 0, c],
      ];
    };
    const Rz = t => {
      const c = Math.cos(t);
      const s = Math.sin(t);
      return [
        [c, -s, 0],
        [s, c, 0],
        [0, 0, 1],
      ];
    };
    const col = (M, v) => [0, 1, 2].map(i => M[i][0] * v[0] + M[i][1] * v[1] + M[i][2] * v[2]);
    const rd = Math.PI / 180;
    let O = [0, 0, 0];
    let M = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    let n = 1;
    let abbe = 0;
    let sell = null; // (its Sellmeier terms, and the catalogue glass they are: see SELL)
    let glass = null;
    let xtal = null; // the crystal the light is in, from a BIRE__IN to its BIRE_OUT: { e (the extraordinary ray), ax, o }
    let out = false;
    const obj = get(Z[0], 'DISZ') * f;
    const A = [];
    // Coordinate breaks with chief-ray solves (PPAR p -1 1 0 on a decenter or tilt): the saved configuration's values are
    // OpticStudio's own; any other configuration's are worked out again from its own chief ray (below), as OpticStudio
    // does. Each: its surface, where it falls among A, its frame before it, its order, tilt z, solved parameters, values,
    // and whether its solve is of that form (others, PPAR p -1 1 3 say, name something not known here: kept).
    const cbs = [];
    const fr = {}; // (frames: each surface's own frame, in the file's global coordinates and units, by surface number)
    let comp = null; // (a composite surface's member, waiting for the surface it adds to)
    const composite = {}; // (frames: what each member adds, by the surface it adds to, in that one's own frame)
    if (isFinite(obj)) O = [0, 0, obj];
    for (const z of Z.slice(1)) {
      if (ignored.has(z.i)) continue;
      const type = z.TYPE?.[0][0] ?? 'STANDARD';
      const t = get(z, 'DISZ') * f;
      const P = k => num(z.PARM?.find(p => +p[0] === k)?.[1]);
      const nm = (z.COMM?.[0] ?? []).join(' ');
      /** A coordinate break: decenter x, y, then tilt about x, y, z (order 0), or the reverse (order ≠ 0). */
      const brk = (dx, dy, tx, ty, tz, order) => {
        const dec = () => {
          O = add(O, col(M, [dx * f, dy * f, 0]));
        };
        if (order) {
          M = mul(mul(mul(M, Rz(tz * rd)), Ry(ty * rd)), Rx(tx * rd));
          dec();
        } else {
          dec();
          M = mul(mul(mul(M, Rx(tx * rd)), Ry(ty * rd)), Rz(tz * rd));
        }
        if (!D3 && ((plane === 'yz' ? dx || ty : dy || tx) || (tz && Math.abs(Math.sin(tz * rd)) > 1e-12)))
          out = true;
      };
      /** A surface's own tilt/decenter (its Tilt/Decenter tab), read as `SCBD side order status dx dy tx ty tz`: side 1
       *  before the surface, 2 after it (before its thickness). A status other than explicit (a pickup, a reverse) isn't
       *  read: its values are taken as written. (Other SCBD records, as on breaks, are left alone.) */
      const tdc = side => {
        const b = z.SCBD?.find(a => +a[0] === side && a.length >= 8);
        if (!b) return;
        if (+b[2])
          warn(`surface ${z.i}: tilt/decenter ${side === 1 ? 'before' : 'after'} it read as explicit values`);
        brk(...b.slice(3, 8).map(num), +b[1]);
      };
      const sv =
        type === 'COORDBRK' && (conf !== saved || resolve)
          ? [1, 2, 3, 4].filter(k => z.PPAR?.some(a => +a[0] === k && a[1] === '-1'))
          : [];
      if (sv.length)
        cbs.push({
          i: z.i,
          j: A.length,
          O: [...O],
          M: M.map(r => [...r]),
          order: P(6),
          tz: P(5),
          sv,
          v: [1, 2, 3, 4].map(P),
          known: z.PPAR.every(a => a[1] !== '-1' || (+a[2] === 1 && !+a[3])),
        });
      // a composite surface's member (the 11th HIDE flag): its sag is added to the next surface's (in one frame, no
      // thickness between), and it is not met by itself. Read: an Irregular surface's terms (see irregular); a plain
      // plane adds nothing.
      if (type !== 'COORDBRK' && z.HIDE?.[0]?.[10] === '1') {
        tdc(1);
        const g = type === 'IRREGULA' && !get(z, 'CURV') && !get(z, 'CONI') && irregular(z, f, P);
        const none = type === 'STANDARD' && !get(z, 'CURV');
        if (g) comp = { ff: g, O: [...O], M: M.map(r => [...r]), i: z.i };
        else if (!none) warn(`surface ${z.i} (${type}), part of a composite surface: left out`);
        if (t) warn(`surface ${z.i}, part of a composite surface: its thickness (${t}) is kept`);
        tdc(2);
        if (frames) fr[z.i] = { O: [...O], X: [0, 1, 2].map(i => M[i][0]), Y: [0, 1, 2].map(i => M[i][1]), Z: [0, 1, 2].map(i => M[i][2]) };
        O = add(O, col(M, [0, 0, t]));
        continue;
      }
      // the composite's terms go with this surface only where it lies in the same frame
      let cmp = null;
      if (comp) {
        const same = Math.hypot(...add(O, comp.O, -1)) < 1e-9 && M.every((r, i) => r.every((v, j) => Math.abs(v - comp.M[i][j]) < 1e-12));
        if (same && type !== 'COORDBRK' && type !== 'SZERNSAG') cmp = composite[z.i] = comp.ff;
        else warn(`surface ${comp.i}, part of a composite surface: left out (the surface after it is ${type === 'SZERNSAG' ? 'a Zernike sag' : 'elsewhere'})`);
        comp = null;
      }
      if (type === 'COORDBRK') brk(P(1), P(2), P(3), P(4), P(5), P(6));
      else {
        tdc(1);
        const g = z.GLAS?.[0];
        const mirror = g?.[0] === 'MIRROR';
        const ez = [M[0][2], M[1][2], M[2][2]];
        const bire = type === 'BIRE__IN'; // (parameter 1, its mode: odd for the extraordinary ray)
        // a crystal: from a catalogue given (NAME, NAME-E), else this tool's by its name, else (MGF2_LI: another fit) by
        // what it starts with, said so
        const gn = g?.[0]?.toUpperCase();
        const own = gn && (CRYSTAL[gn] ?? CRYSTAL[gn.replace(/[-_].*$/, '')]);
        const xt =
          !mirror &&
          gn &&
          (cat(gn)?.sell && cat(gn + '-E')?.sell ? { o: cat(gn).sell, e: cat(gn + '-E').sell } : own);
        if (xt === own && own && !CRYSTAL[gn] && (bire || !GLASS[gn])) {
          missing.add(gn);
          warn(
            `${g[0]}: not in this tool; traced as ${gn.replace(/[-_].*$/, '')} (its own fit of that crystal)`,
          );
        }
        if (bire && !xt) {
          if (gn) missing.add(gn);
          warn(
            `${g?.[0] ?? 'no glass'}: no crystal data; its ordinary and extraordinary rays are traced alike`,
          );
        }
        // the crystal after this surface: entered at a BIRE__IN (its axis there, parameters 2 to 4, fixed in the crystal
        // from then on), left at its BIRE_OUT; a surface between (a cemented face, a tilted exit) keeps it
        if (bire)
          xtal = xt
            ? { e: P(1) % 2 === 1, ax: col(M, [P(2), P(3), P(4)]), o: crystal(xt.o, lambda, lamFar) } // (o: nₒ, Abbe, terms)
            : null;
        else if (type === 'BIRE_OUT' || mirror || !xt) xtal = mirror ? xtal : null;
        if (xt && (bire || xtal || !GLASS[g[0].toUpperCase()])) {
          [n, abbe, sell] = crystal(xt[xtal?.e ? 'e' : 'o'], lambda, lamFar);
          glass = xt !== own || CRYSTAL[gn] ? gn : null; // (the crystal's name, when these are its terms)
        } else if (!mirror) {
          // a catalogue glass by its name (the n_d, V_d written beside it are often placeholders); a model glass
          // (___BLANK) by those values; another name by them when they look real, else n = 1.5
          const name = g?.[0]?.toUpperCase();
          const nd = +g?.[3];
          const vd = +g?.[4];
          const real = nd > 1 && nd < 5;
          const cg = name !== '___BLANK' && cat(name); // (a catalogue given: before this tool's own)
          if (g && name !== '___BLANK' && !cg && !GLASS[name]) missing.add(name);
          n = !g
            ? 1
            : name === '___BLANK'
              ? real
                ? nd
                : 1
              : (cg?.nd ??
                GLASS[name] ??
                (real
                  ? (warn(`glass ${g[0]}: n_d ${nd} as the file gives it`), nd)
                  : (warn(`unknown glass ${g[0]}: n = 1.5`), 1.5)));
          abbe =
            n === 1
              ? 0
              : (cg?.vd ??
                GLASS_ABBE[name] ??
                (real && vd > 0 && vd < 1e5 && (name === '___BLANK' || !GLASS[name]) ? vd : 0));
          // a row's n is its index at the file's primary wavelength: by the glass's own terms where they are known (a file
          // without wavelengths keeps n_d)
          sell = (n !== 1 && name !== '___BLANK' && (cg ? cg.sell : SELL[name])) || null;
          glass = sell && name;
          if (wl?.length) n = sell ? sellN(sell, lambda) : nAt(n, abbe, lambda, 0.5875618);
        }
        const para = type === 'PARAXIAL';
        const nsc = type === 'NONSEQCO';
        if (nsc)
          warn(
            `non-sequential component${nm ? ` (${nm})` : ''} left out` +
              ([1, 2, 3, 4, 5, 6].some(P) ? ': its exit port is not read (taken as on the entry port)' : ''),
          );
        else if (
          ![
            'STANDARD',
            'PARAXIAL',
            'EVENASPH',
            'TOROIDAL',
            'BICONICX',
            'BICONIC',
            'ODDASPHE',
            'ODDASPH',
            'XASPHERE',
            'XPOLYNOM',
            'SZERNSAG',
            'OFFAXISCF',
            ...(type === 'IRREGULA' && (irregular(z, f, P) || ![1, 2, 3, 4, 8].some(P)) ? ['IRREGULA'] : []),
            'BIRE__IN',
            'BIRE_OUT',
            'DGRATING',
          ].includes(type)
        )
          warn(`${type} surface${nm ? ` (${nm})` : ''} read as a standard surface`);
        else if (['BICONICX', 'BICONIC', 'XASPHERE'].includes(type) && z.PARM?.some(p => +p[1]))
          warn(`higher-order terms of ${type} surfaces ignored`);
        // a freeform in the file's own x, y (see ffFile), with a composite's terms (in the same plane and frame)
        let ffz = ffFile(type, z, f, P);
        if (cmp) ffz = ffz ? ffSum(ffz, cmp) : cmp;
        if (ffz && type === 'SZERNSAG' && !P(0))
          warn(
            `${nm || 'surface ' + z.i}: its Zernike terms are traced beyond their normalisation radius too (OpticStudio drops them there)`,
          );
        if (type === 'XPOLYNOM' && z.PARM?.some(p => +p[1]))
          warn(`${nm || 'surface ' + z.i}: XPOLYNOM parameters (other than its terms) ignored`);
        const odd = type === 'ODDASPHE' || type === 'ODDASPH';
        const tor = type === 'TOROIDAL'; // (PARM 1 its radius of rotation, 0 for none; 2 … 9 the y–z curve's y², y⁴, … terms)
        // the terms by power, in mm: EVENASPH's PARM i is the r²ⁱ term, ODDASPHE's the rⁱ term, TOROIDAL's i + 1 the y²ⁱ term
        const asph =
          (type === 'EVENASPH' || type === 'SZERNSAG' || odd || tor) &&
          asphA(
            Object.fromEntries(
              [1, 2, 3, 4, 5, 6, 7, 8].map(i => [
                odd ? i : 2 * i,
                P(tor ? i + 1 : i) * f ** (1 - (odd ? i : 2 * i)),
              ]),
            ),
          );
        if (!D3 && (Math.abs(O[outP]) > 1e-9 || Math.abs(ez[outP]) > 1e-12)) out = true;
        const ax = j => [M[0][j], M[1][j], M[2][j]];
        const drawn = v => (D3 ? v : [0, v[inP], v[2]]);
        const gr = type === 'DGRATING' && P(1) && { lines: P(1) * 1e3, order: P(2), y: drawn(ax(1)) }; // (lines/µm; ruled along its x)
        if ((gr || tor) && !D3 && Math.abs(ax(0)[outP]) < 1 - 1e-9) out = true; // (its x must leave the plane)
        const sq = z.SQAP?.[0]; // a rectangular aperture: its half-widths in x and y
        // its centre: the vertex, moved by the aperture's own decenter (OBDC x y)
        const dc = add(O, col(M, [num(z.OBDC?.[0]?.[0]) * f, num(z.OBDC?.[0]?.[1]) * f, 0]));
        if (frames) fr[z.i] = { O: [...O], X: ax(0), Y: ax(1), Z: ax(2) };
        // an off-axis conic freeform's frame is its parent's tangent plane at (0, Y0): the surface is placed by its
        // parent's (vertex and axis), as a standard one is
        let [Vs, axs] = [O, ax];
        if (type === 'OFFAXISCF') {
          const { T, n, ex, ey } = ffTan(ffz.tb, ...ffz.at);
          const tc = v => [dot(v, ex), dot(v, ey), dot(v, n)]; // (a parent vector, in the tangent plane's frame)
          Vs = add(O, col(M, tc(T)), -1);
          axs = j => col(M, tc([0, 1, 2].map(i => +(i === j))));
        }
        A.push({
          ...(nsc && { nsc }),
          ...(+sq?.[0] > 0 &&
            +sq[1] > 0 && { rect: [+sq[0] * f, +sq[1] * f], C: D3 ? dc : [0, dc[inP], dc[2]] }),
          ...(gr && { gr }),
          ...(tor && { tor, cx: P(1) ? 1 / (P(1) * f) : 0 }),
          // its x axis (drawn: in the y–z plane the file's x is across it; in the x–z plane, the drawn y)
          ...(ffz && { ffz, ffX: D3 ? axs(0) : plane === 'xz' ? unit(drawn(axs(0))) : [1, 0, 0] }),
          // in a crystal as its extraordinary ray: the ordinary index (and Abbe number) and the crystal axis (sign free)
          ...(xtal?.e &&
            !mirror && { xo: xtal.o, cax: D3 ? xtal.ax : [xtal.ax[outP], xtal.ax[inP], xtal.ax[2]] }),
          zi: z.i,
          name: nm,
          V: D3 ? [...Vs] : [0, Vs[inP], Vs[2]],
          ez: D3 ? axs(2) : unit([0, axs(2)[inP], axs(2)[2]]),
          ...(D3 && { ex: axs(0), ey: axs(1) }),
          c: para ? 0 : get(z, 'CURV') / f,
          k: para ? 0 : get(z, 'CONI'),
          ...(asph && { A: asph }),
          mirror,
          n,
          abbe,
          ...(sell && !mirror && { sell, ...(glass && { glass }) }),
          stop: !!z.STOP,
          ...(para && { para, f: P(1) * f }), // an ideal lens: its focal length
          hidden: z.HIDE?.[0]?.[0] === '1', // (hidden in OpticStudio's layouts)
        });
        tdc(2);
      }
      O = add(O, col(M, [0, 0, t]));
    }
    if (out)
      warn(
        plane === 'yz'
          ? 'geometry out of the y–z plane (decenters in x, tilts about y or z) projected onto it (import in 3D to keep it)'
          : 'geometry out of the x–z plane (decenters in y, tilts about x or z) projected onto it (import in 3D to keep it)',
      );
    if (framesOnly && !cbs.length) return { frames: fr, composite, f, warnings: [...warnings] }; // (the frames alone: nothing to trace for)
    // Trace in global coordinates, aiming at the stop centre. Object space: collimated along the object z axis, or from the object point.
    const surf = (a, T = x => x, D = x => x, Dx = D) => {
      const ez = D(a.ez);
      return {
        ...a,
        xOut: a.xo ? { ax: unit(Dx(a.cax)), no: a.xo[0], ne: a.n } : null, // (the crystal after it, for hit: the axis whole)
        V: T(a.V),
        ...(a.C && { C: T(a.C) }), // (a rectangular aperture's centre)
        ez,
        ...(a.ex ? { ex: D(a.ex), ey: D(a.ey) } : { ey: [0, ez[2], -ez[1]] }),
        ...(a.ffz && {
          F: ffBuild(
            ffIn(a.ffz, Dx(a.ffX), ez, a.ex ? D(a.ex) : [1, 0, 0], a.ex ? D(a.ey) : [0, ez[2], -ez[1]], ez),
            0,
            a,
          ),
        }),
        ...(a.gr && {
          // a grating, for hit: its order counts along the file's y (in a plane: this frame's y, or against it)
          gk: a.gr.order * a.gr.lines * 1e-3,
          ge: [0, a.ex ? 1 : Math.sign(dot(D(a.gr.y), [0, ez[2], -ez[1]])), 0],
          lam: lambda,
        }),
        d: 0,
        zM: 0,
        ap: 0,
      };
    };
    const G = A.map(a => surf(a));
    G.forEach((s, j) => {
      s.xIn = G[j - 1]?.xOut ?? null;
      if (s.mirror) s.xOut = s.xIn; // (a mirror keeps the medium)
    });
    const si = Math.max(
      0,
      G.findIndex(a => a.stop),
    );
    const fin = isFinite(obj);
    // The axis: the on-axis field's chief ray, or, when the fields leave out the axis (a system used off-axis, built for
    // field 1, say), field 1's: a collimated beam along its direction, aimed through the stop centre. Fields are then
    // taken relative to it.
    const fty = num(head.FTYP?.[0]?.[0]);
    const nf = num(head.FTYP?.[0]?.[2], 1);
    const FX = (head.XFLN?.[0] ?? []).slice(0, nf).map(v => num(v));
    const FY = (head.YFLN?.[0] ?? ['0']).slice(0, nf).map(v => num(v));
    const F2 = FY.map((y, k) => [FX[k] ?? 0, y]); // (x, y) angles
    if (
      ['VDXN', 'VDYN', 'VCXN', 'VCYN', 'ZVDX', 'ZVDY', 'ZVCX', 'ZVCY'].some(k =>
        head[k]?.[0].slice(0, nf).some(v => +v),
      )
    )
      warn('vignetting factors ignored: every field fills the whole pupil');
    // ray aiming (RAIM: its second value, 1 paraxial, 2 real): here every field fills the paraxial entrance pupil
    const aiming = num(head.RAIM?.[0]?.[1]);
    if (aiming)
      warn(
        `${aiming === 1 ? 'paraxial' : 'real'} ray aiming not done: every field's beam fills the paraxial entrance pupil, unaimed (off-axis beams can differ from OpticStudio's)`,
      );
    // the environment (ENVD temperature °C, pressure atm): indices here are the catalogues' own, at 20 °C in air at 1 atm
    const [tC, atm] = [num(head.ENVD?.[0]?.[0], 20), num(head.ENVD?.[0]?.[1], 1)];
    if (tC !== 20 || atm !== 1)
      warn(`the system's environment (${tC} °C, ${atm} atm) not applied: indices at 20 °C, 1 atm`);
    const inPlane = ([x, y]) => (D3 ? [x, y] : [plane === 'xz' ? x : y]); // (the components drawn)
    const fdir = ([x, y]) =>
      D3
        ? unit([Math.tan(x * rd), Math.tan(y * rd), 1])
        : unit([0, Math.tan((plane === 'xz' ? x : y) * rd), 1]);
    const offAxis = !axisZ && !fin && fty === 0 && FY.length && !F2.some(F => inPlane(F).every(v => !v));
    const w0 = offAxis ? fdir(F2[0]) : [0, 0, 1];
    if (offAxis)
      warn(
        `no on-axis field: the axis is field 1's chief ray (${inPlane(F2[0]).join('°, ')}°), and the fields are angles from it`,
      );
    const ray = (x, h) =>
      fin
        ? { p: [0, h, 0], u: [0, Math.sin(x), Math.cos(x)], n: 1 }
        : offAxis
          ? {
              p: [D3 ? x[0] : 0, D3 ? x[1] : x, 0],
              u: h ? unit(add(w0, [0, 1, -w0[1] / w0[2]], h)) : w0,
              n: 1,
            }
          : { p: [0, x, 0], u: [0, Math.sin(h), Math.cos(h)], n: 1 };
    const atStop = (r, k = 1) => {
      for (let j = 0; j <= si; j++) if (!(r = hit(G[j], r))) return NaN;
      return r.loc[k];
    };
    // aiming: the start height (collimated; in 3D off-axis, the start point x, y) or angle (from an object point)
    const aim = (h, y = 0) => {
      if (!(offAxis && D3)) return secant(x => atStop(ray(x, h)) - y, 0, 1e-3);
      let q = [0, 0];
      const res = q => [atStop(ray(q, h), 0), atStop(ray(q, h), 1) - y];
      for (let it = 0; it < 40; it++) {
        const r0 = res(q);
        if (!r0.every(isFinite)) return [NaN, NaN];
        if (Math.hypot(...r0) < 1e-12 * (1 + Math.abs(y) + Math.hypot(...q))) break;
        const e = 1e-6 * (1 + Math.hypot(...q));
        const J = [0, 1].map(k => res(q.map((v, i) => v + (i === k ? e : 0))).map((v, i) => (v - r0[i]) / e));
        const det = J[0][0] * J[1][1] - J[1][0] * J[0][1];
        if (!det) return [NaN, NaN];
        q = [
          q[0] - (r0[0] * J[1][1] - r0[1] * J[1][0]) / det,
          q[1] - (J[0][0] * r0[1] - J[0][1] * r0[0]) / det,
        ];
      }
      return q;
    };
    const ok = x => [x].flat().every(isFinite);
    const x0 = aim(0);
    const ε = 1e-4;
    const xε = aim(fin ? 1e-3 * Math.max(1, Math.abs(obj) * 1e-3) : ε);
    if (!ok(x0)) throw Error('could not aim the axis ray through the stop');
    const r0 = ray(x0, 0);
    // chief-ray solves: the break's new z along the chief ray (field 1's at the primary wavelength, aimed through the
    // stop centre: the axis ray when field 1 is on the axis or there is none on it), against it after an odd number of
    // mirrors, and its new origin on it (order 0: where the ray crosses the break's own z = 0; order 1: the plane square
    // to the new z). The first break whose values move is set and the configuration imported again, until none moves.
    // Kept as the file has them where that can't be done here: a projection of a system out of its plane, field 1 off the
    // axis with a finite object, a solve of another form.
    if (cbs.length) {
      const chief = (() => {
        if (offAxis || !F2.length || inPlane(F2[0]).every(v => !v)) return r0;
        if (fin || fty !== 0) return null;
        const d = fdir(F2[0]);
        const st = q => ({ p: [D3 ? q[0] : 0, q[1], 0], u: d, n: 1 });
        const res = q => [D3 ? atStop(st(q), 0) : 0, atStop(st(q), 1)];
        let q = [r0.p[0], r0.p[1]];
        for (let it = 0; it < 40; it++) {
          const e0 = res(q);
          if (!e0.every(isFinite)) return null;
          if (Math.hypot(...e0) < 1e-12 * (1 + Math.hypot(...q))) return st(q);
          const e = 1e-6 * (1 + Math.hypot(...q));
          const J = [0, 1].map(k =>
            res(q.map((v, i) => v + (i === k ? e : 0))).map((v, i) => (v - e0[i]) / e),
          );
          const det = D3 ? J[0][0] * J[1][1] - J[1][0] * J[0][1] : J[1][1];
          if (!det) return null;
          q = D3
            ? [
                q[0] - (e0[0] * J[1][1] - e0[1] * J[1][0]) / det,
                q[1] - (J[0][0] * e0[1] - J[0][1] * e0[0]) / det,
              ]
            : [q[0], q[1] - e0[1] / det];
        }
        return null;
      })();
      const at = [chief];
      for (const g of G) at.push(at.at(-1) && hit(g, at.at(-1)));
      const g3 = v => (D3 ? v : Object.assign([0, 0, v[2]], { [inP]: v[1], [outP]: v[0] })); // (2D: back to the file's axes)
      const kept = [];
      for (const c of cbs) {
        const r = at[c.j];
        if (out || !c.known || !r) {
          kept.push(c.i);
          continue;
        }
        const L = v => [0, 1, 2].map(k => c.M[0][k] * v[0] + c.M[1][k] * v[1] + c.M[2][k] * v[2]);
        const q = L(add(g3(r.p), c.O, -1));
        const u = L(g3(r.u));
        if (Math.abs(u[2]) < 1e-9) continue;
        const w = col(
          Rz(-c.tz * rd),
          u.map(x => x * Math.sign(u[2])),
        );
        const v = [...c.v];
        const has = k => c.sv.includes(k);
        if (!c.order) {
          if (has(3)) v[2] = Math.atan2(-w[1], w[2]) / rd;
          if (has(4)) v[3] = Math.asin(w[0]) / rd;
          const τ = -q[2] / u[2];
          if (has(1)) v[0] = (q[0] + u[0] * τ) / f;
          if (has(2)) v[1] = (q[1] + u[1] * τ) / f;
        } else {
          if (has(3)) v[2] = Math.asin(-w[1]) / rd;
          if (has(4)) v[3] = Math.atan2(w[0], w[2]) / rd;
          const R = mul(mul(Rz(c.tz * rd), Ry(v[3] * rd)), Rx(v[2] * rd));
          const ax = k => [R[0][k], R[1][k], R[2][k]];
          const pt = add(q, u, -dot(q, ax(2)) / dot(u, ax(2)));
          if (has(1)) v[0] = dot(pt, ax(0)) / f;
          if (has(2)) v[1] = dot(pt, ax(1)) / f;
        }
        if (v.every((x, k) => Math.abs(x - c.v[k]) <= 1e-10 * (1 + Math.abs(x)))) continue;
        if (pass > 4 * cbs.length) break; // (not settling: keep these)
        const set = { ...cbSet, [c.i]: Object.fromEntries(c.sv.map(k => [k, v[k - 1]])) };
        return fromZemax(txt, {
          plane,
          keepDummies,
          config,
          configs,
          axisZ,
          vertices,
          glasses,
          ...more,
          cbSet: set,
          pass: pass + 1,
        });
      }
      if (kept.length)
        warn(
          `chief-ray solves on surfaces ${kept.join(', ')} kept as the saved configuration has them (${out ? 'the system is projected onto a plane' : 'their form or field isn’t worked out here'})`,
        );
    }
    const u0 = r0.u;
    const Yw = unit([0, u0[2], -u0[1]]); // the drawn y: across the axis, in the file's y–z plane
    let E = r0.p; // entrance pupil: where a chief ray crosses the axis ray
    let farPupil = false; // (the chief rays parallel in object space: the pupil at infinity, which a row 0 can't place)
    if (ok(xε)) {
      const r1 = ray(xε, fin ? 1e-3 * Math.max(1, Math.abs(obj) * 1e-3) : ε);
      // the point of the axis ray nearest the nearby chief ray
      const w = add(r1.p, r0.p, -1);
      const c = cross(r0.u, r1.u);
      const den = dot(c, c);
      const s = den ? dot(cross(w, r1.u), c) / den : NaN;
      if (Math.abs(s) < 1e7) E = add(r0.p, r0.u, s);
      else farPupil = fin;
    }
    // Aperture: the entrance pupil's semi-diameter.
    const stopY = get(Z[G[si].zi] ?? {}, 'DIAM') * f;
    const lateral = x => {
      const r = ray(x, 0);
      const s = dot(add(E, r.p, -1), u0) / dot(r.u, u0);
      const q = add(add(r.p, r.u, s), E, -1);
      return Math.hypot(...add(q, u0, -dot(q, u0)));
    };
    let ap = NaN;
    if (head.FLOA) ap = stopY ? lateral(aim(0, stopY)) : NaN;
    else if (head.FNUM)
      ap = -num(head.FNUM[0][0]); // resolved from the EFL below (image space F/#: EFL / EPD, at any conjugate)
    else if (head.OBNA && fin)
      ap = Math.abs(dot(add(E, [0, 0, 0], -1), u0)) * Math.tan(Math.asin(num(head.OBNA[0][0])));
    else if (head.ENPD) ap = (num(head.ENPD[0][0]) * f) / 2;
    if (!(Math.abs(ap) > 0)) {
      ap = stopY || 10;
      warn(
        farPupil
          ? `telecentric in object space (the entrance pupil at infinity): the pupil is put at the object surface, its semi-diameter ${+ap.toPrecision(6)} mm`
          : `aperture type not read: pupil semi-diameter ${+ap.toPrecision(6)} mm`,
      );
    }
    // Into this tool's frame (pupil at the origin, z along the object-space axis) and down the axis ray.
    const Xw = cross(Yw, u0);
    const T = p => [D3 ? dot(add(p, E, -1), Xw) : 0, dot(add(p, E, -1), Yw), dot(add(p, E, -1), u0)];
    const Td = v => [D3 ? dot(v, Xw) : 0, dot(v, Yw), dot(v, u0)];
    const Tx = v => [dot(v, Xw), dot(v, Yw), dot(v, u0)]; // (a crystal axis: across the plane too)
    const rows = [{ t: 0, ap, R: fin ? T([0, 0, 0])[2] : 0 }];
    let xIn = null;
    let r = { p: [0, 0, 0], u: [0, 0, 1], n: 1 };
    let nIn = 1;
    let fx = [1, 0, 0];
    let fy = [0, 1, 0]; // (3D: the incoming frame, carried as build carries it)
    const vx = {};
    for (const [j, a] of A.entries()) {
      const s = surf(a, T, Td, Tx);
      vx[a.zi] = s.V;
      s.xIn = xIn;
      if (s.mirror) s.xOut = xIn;
      if (
        j === si &&
        !s.c &&
        !s.mirror &&
        !s.para &&
        !a.gr &&
        s.n === nIn &&
        Math.hypot(...s.V) < 1e-6 * (1 + Math.abs(obj === Infinity ? 0 : obj))
      ) {
        nIn = s.n;
        xIn = s.xOut;
        continue;
      } // the stop is the pupil
      const h = hit(s, r);
      if (!h) {
        warn(`the axis ray misses surface ${a.zi}${a.name ? ` (${a.name})` : ''}; import stops there`);
        break;
      }
      rows.at(-1).t = dot(add(h.p, r.p, -1), r.u);
      const pl = placed(s, r, h, D3, [fx, fy]);
      const plain = !s.mirror && !s.para && !s.c && !a.stop && s.n === nIn && !a.gr;
      rows.push({
        name: a.name || (j === A.length - 1 ? 'Image' : ''),
        ...pl.row,
        ...(a.gr && grating(a.gr, Td(a.gr.y), pl)),
        ...(a.rect && rectAp(a, s, h, pl)),
        ...(a.ffz && { ff: ffIn(a.ffz, Tx(a.ffX), s.ez, pl.x, cross(pl.z, pl.x), pl.z) }),
        _zi: a.zi, // (the file's surface: what identifies it across configurations)
        _drop: plain && (s.hidden || !a.name), // (a dummy plane: see below)
        _nsc: plain && a.nsc, // (a non-sequential group's port: never kept)
        ...(a.xo && !s.mirror && crystalRow(a, s, pl)),
      });
      [fx, fy] = pl.fr;
      r = h;
      nIn = h.k ? s.xOut.ne : h.n; // (in a crystal, the principal index: |k| is the wave normal's own)
      xIn = s.xOut;
    }
    /** A surface into a crystal, as its extraordinary ray: the ordinary index, its Abbe number, and the crystal axis in the
     *  row's own frame (pl: its x and z). */
    function crystalRow(a, s, pl) {
      const w = s.xOut.ax;
      const y = cross(pl.z, pl.x);
      const cax = [pl.x, y, pl.z].map(e => +dot(w, e).toFixed(12) || 0);
      return { no: a.xo[0], ...(a.xo[1] && { abbeO: a.xo[1] }), ...(a.xo[2] && { sellO: a.xo[2] }), cax };
    }
    // Dummy planes (no power, no change of index) that OpticStudio hides or that have no name, there to anchor coordinate
    // breaks, solves and merit-function targets, are dropped: the axis runs straight through them, so the distance to them
    // and on from them add up. Named, visible ones (focal planes, pupil planes, stops) are kept.
    /** A surface's rectangular aperture (a.rect: half-widths along the file's x and y) as row values: ap along the row's y,
     *  apX along its x, centred on the aperture's own centre (s.C: the vertex, moved by its decenter): apAt, its offset
     *  from where the axis ray lands, in the row's x and y (projected: exact on a flat). */
    function rectAp(a, s, h, pl) {
      const who = a.name || 'surface ' + a.zi;
      const az = D3
        ? (Math.atan2(-dot(s.ey, pl.x), dot(s.ey, cross(pl.z, pl.x))) * 180) / Math.PI
        : plane === 'xz'
          ? 90
          : 0; // (the file's y in the row's frame)
      const q = Math.round(az / 90);
      const [apX, ap] = q % 2 ? [a.rect[1], a.rect[0]] : a.rect;
      const o = add(s.C ?? s.V, h.p, -1);
      const at = [pl.x, cross(pl.z, pl.x)].map(e => +dot(o, e).toFixed(12) || 0);
      if (Math.abs(az - 90 * q) > 1)
        warn(
          `${who}: its rectangular aperture is turned ${+(az - 90 * q).toFixed(1)}° about the axis; drawn square to the surface’s own axes`,
        );
      return { ap, apX, ...(Math.hypot(...at) > 1e-9 * Math.min(ap, apX) && { apAt: at }) };
    }
    const dropped = [];
    for (let i = rows.length - 2; i > 0; i--)
      if ((rows[i]._drop && !keepDummies) || rows[i]._nsc) {
        rows[i - 1].t += rows[i].t;
        if (!rows[i]._nsc) dropped.push(i);
        rows.splice(i, 1);
      }
    for (const r of rows) {
      delete r._drop;
      delete r._nsc;
      if (config === undefined) {
        r.id = r._zi === undefined ? 'p' : 'z' + r._zi; // (the file's surface, as fromZemaxConfigs names them)
        delete r._zi;
      }
    }
    if (dropped.length)
      warn(
        `${dropped.length} dummy surface${dropped.length > 1 ? 's' : ''} (no power; unnamed or hidden in OpticStudio) left out: the optics are placed as they were`,
      );
    tidy(rows);
    const [p, q] = rows.slice(-2); // an image plane written on top of the last surface
    if (
      rows.length > 2 &&
      !q.R &&
      !p.R &&
      p.type === 'refract' &&
      q.type === 'refract' &&
      Math.abs(p.t) < 1e-9 &&
      q.n === p.n &&
      !q.tilt &&
      !q.tiltY
    )
      rows.pop();
    const sg = Yw[1] < 0 ? -1 : 1;
    const [FIN, FOUT] = plane === 'xz' ? ['XFLN', 'YFLN'] : ['YFLN', 'XFLN']; // the fields in the drawn plane (3D: y, with x below)
    let fields;
    if (fty === 0 && !fin) {
      // angles: each field's direction, as seen from the axis (exactly the file's angles when the axis is along z)
      const deg = (a, b) => {
        const v = Math.atan2(a, b) / rd;
        return Math.abs(v) < 1e-12 ? 0 : offAxis ? Math.round(v * 1e7) / 1e7 : +v.toPrecision(14); // (from field 1: to 1e-7°)
      };
      fields = F2.map(F => {
        const w = Td(fdir(F));
        const y = deg(w[1], w[2]);
        const x = D3 ? deg(w[0], w[2]) : 0;
        return x ? [x, y] : y;
      });
    } else {
      fields = (head[FIN]?.[0] ?? ['0']).slice(0, nf).map(v => sg * num(v) * (fty === 1 ? f : 1));
      if (D3)
        fields = fields.map((y, k) => {
          const x = num(head.XFLN?.[0]?.[k]) * (fty === 1 ? f : 1);
          return x ? [x, y] : y;
        }); // (x as drawn: Xw is +x)
    }
    if (!D3 && (head[FOUT]?.[0] ?? []).slice(0, nf).some(v => +v))
      warn(`${plane === 'yz' ? 'x' : 'y'} fields ignored`);
    if (!((fty === 0 && !fin) || (fty === 1 && fin))) {
      warn(`field type ${fty} not read: on-axis field only`);
      fields = [0];
    }
    if (ap < 0) {
      const S = build(rows);
      const F = efl(S, 1e-4);
      rows[0].ap = Math.abs(F) / (2 * -ap);
      if (!isFinite(rows[0].ap)) rows[0].ap = stopY || 10;
    }
    if (rows.some(r => r.lines)) rows[0].lam = lambda; // (what a grating diffracts the axis ray by)
    return {
      name: (head.NAME?.[0] ?? []).join(' '),
      plane,
      fields: [...new Map(fields.map(f => [JSON.stringify(f), f])).values()],
      lambda,
      ...(lambdas && { lambdas }),
      rays: 9,
      grid: 21,
      rows,
      warnings: [...warnings],
      missing: [...missing].sort(),
      catalogues: head.GCAT?.[0] ?? [],
      ...(vertices && { vertices: vx }),
      // the file's frames (see above), and this tool's frame in the file's coordinates: its origin E and axes (in a plane,
      // drawn coordinates: the file's x–z plane drawn as y–z), the file's units, and the chief-ray solves worked out
      ...(frames && { frames: fr, composite, place: { E, X: Xw, Y: Yw, Z: u0, xz: plane === 'xz' }, f, solved: cbSet }),
    };
  }

  /** The frame with its origin at `origin`, z along `dir` and x along `x` made square to it (in a planar design, x is left
   *  out; without `x`, y is taken across the beam in the y–z plane, as reverseSystem does). T maps a point into it, Td a
   *  direction. */
  function frameAt(origin, dir, x, D3) {
    const w = unit(dir);
    let Xn;
    let Yn;
    if (x) {
      Xn = unit(add(x, w, -dot(x, w)));
      Yn = cross(w, Xn);
    } else {
      Yn = Math.hypot(w[1], w[2]) > 1e-9 ? unit([0, w[2], -w[1]]) : unit(cross(w, [1, 0, 0]));
      Xn = cross(Yn, w);
    }
    const Td = v => [D3 ? dot(v, Xn) : 0, dot(v, Yn), dot(v, w)];
    const T = p => Td(add(p, origin, -1));
    return { T, Td, X: Xn, Y: Yn, Z: w };
  }

  /** Built surface S[i] of a system with rows `rows`, to be met from the other side (the light on its way back): the same
   *  optic in the same place, leading into the index before it. For placeRows. */
  const facingBack = (s, rows, i) => ({
    ...s,
    n: s.mirror ? s.n : s.nIn,
    abbe: s.mirror ? 0 : i ? rows[i].abbe || 0 : 0,
    sell: !s.mirror && i ? rows[i].sell : undefined, // (and its terms, its catalogue name)
    glass: !s.mirror && i ? rows[i].glass : undefined,
    side: s.mirror ? s.side : -s.side,
    ap: 0,
  });

  /** A plain plane through point p with normal ez (world), named `name`, for placeRows (in 3D, its x is the world x made
   *  square to ez). */
  function planeAt(p, ez, name, D3) {
    const e = unit(ez);
    const g = { V: p, ez: e, ey: [0, e[2], -e[1]], c: 0, k: 0, d: 0, zM: 0, n: 1, name, plain: true };
    if (D3) {
      const ex0 = add([1, 0, 0], e, -e[0]);
      const ex = Math.hypot(...ex0) > 1e-9 ? unit(ex0) : unit(cross([0, 1, 0], e));
      Object.assign(g, { ex, ey: cross(e, ex) });
    }
    return g;
  }

  /** Rows of this tool for surfaces placed absolutely: G is [[surface, row], …], each surface as build makes them (vertex
   *  V, axis ez and ey (3D: ex too), curvature c, conic k, side, n, …) in any one frame, `row` extra values to keep (its
   *  name and aperture). The axis ray starts at `origin` along `dir` (in that frame) and meets them in order; the new
   *  design's frame has its pupil there, z along `dir` and x along `x` made square to it (default as frameAt). Each surface
   *  becomes a row met by that ray (see placed): its off-axis height where the ray lands and its tilts from its axis, so
   *  the optics stay exactly where they were. The pupil row gets ap, R (the incoming beam) and t; n is the index the light
   *  starts in. Stops at a surface the ray misses (warned). Returns { rows (tidied), warnings, frame }. */
  function placeRows(G, { origin = [0, 0, 0], dir = [0, 0, 1], x = null, D3, ap = 0, R = 0, n = 1 } = {}) {
    const d3 = D3 ?? (!!x || G.some(([g]) => g.ex));
    const frame = frameAt(origin, dir, x, d3);
    const { T, Td } = frame;
    const warnings = [];
    const out = [{ t: 0, ap, R }];
    let r = { p: [0, 0, 0], u: [0, 0, 1], n };
    let fr = [
      [1, 0, 0],
      [0, 1, 0],
    ];
    for (const [g0, row = {}] of G) {
      const ex0 = g0.ex ?? (d3 ? cross(g0.ey, g0.ez) : null);
      const g = { ...g0, V: T(g0.V), ez: Td(g0.ez), ey: Td(g0.ey), ...(ex0 && { ex: Td(ex0) }) };
      if (!d3) delete g.ex;
      const h = hit(g, r);
      if (!h) {
        warnings.push(`the light misses ${row.name || g.name || 'a surface'}: the system stops there`);
        break;
      }
      out.at(-1).t = dot(add(h.p, r.p, -1), r.u);
      const pl = placed(g, r, h, d3, fr);
      // a freeform: carried into the row's frame (its own frame's x: in a plane, the shared x)
      const ff =
        g.F &&
        g.ff &&
        ffIn(
          { ...g.ff, at: [g.F.x0, g.F.y0], tb: g.F.base },
          g.ex ?? [1, 0, 0],
          g.ez,
          pl.x,
          cross(pl.z, pl.x),
          pl.z,
        );
      out.push({
        name: row.name ?? g.name ?? '',
        ...pl.row,
        ...(ff && { ff }),
        ...(row.ap && { ap: row.ap }),
      });
      fr = pl.fr;
      r = h;
    }
    return { rows: tidy(out), warnings, frame };
  }

  /** The system run backwards: light from where it was imaged, through the same optics in the opposite order, to where it
   *  came from. The optics stay put (each surface's vertex, axis, curvature and conic), so every ray retraces its path; what
   *  changes is how they are described: the pupil moves to the exit pupil (where the chief rays leave from; its size the
   *  beam's there), each surface is met from the other side (its R flips sign as seen by the light, refracting surfaces
   *  lead back into the index before them), and the beam starts from the image: from the point the axis ray reaches on the
   *  last surface with the fields as the image points' heights there, or, when the light left collimated, collimated with
   *  the fields as the angles it left at. It ends where the original started: on the original pupil (collimated light), or
   *  at its source point (a plane there). Solves, locks and configurations are not carried over (the geometry is).
   *  sys: { rows, fields, ... }. Returns { rows, fields, warnings }. */
  function reverseSystem(sys) {
    const rows = sys.rows;
    const S = build(rows);
    const n = S.length;
    const warnings = [];
    if (n < 2) throw Error('nothing to reverse: the system needs an optic before its last surface');
    const fields = sys.fields ?? [0];
    const D3 = S.some(s => s.ex) || fields.some(Array.isArray);
    const beam = S.beam;
    const a = rows[0].ap;
    const last = S[n - 1];
    const L = S[n - 2]; // the last optic: image space follows it
    const u0 = L.uOut;
    let fin = inFocus(S, n - 1); // where the light arriving at the last surface focuses (null: collimated)
    const after = (px, py, f) => trace(S, px, py, f)[n - 2];
    // the exit pupil: where a chief ray a little off axis crosses the axis ray in image space
    const ε = beam ? 1e-4 * Math.max(1, Math.abs(beam)) : 1e-4;
    const r0 = { p: L.P, u: u0 };
    const r1 = after(0, 0, ε);
    let E = null;
    if (r1) {
      const c = cross(r0.u, r1.u);
      const den = dot(c, c);
      const sAx = den ? dot(cross(add(r1.p, r0.p, -1), r1.u), c) / den : NaN;
      if (Math.abs(sAx) < 1e7 * Math.max(1, a)) E = add(r0.p, r0.u, sAx);
    }
    if (!E) {
      E = L.P;
      warnings.push('the chief rays leave parallel (telecentric): the pupil is put at the last optic');
    }
    // its size: the marginal ray's distance from the axis there
    const rm = after(0, a, 0);
    let ap = a;
    if (rm) {
      const t = dot(add(E, rm.p, -1), u0) / dot(rm.u, u0);
      const q = add(add(rm.p, rm.u, t), E, -1);
      ap = Math.hypot(...add(q, u0, -dot(q, u0)));
    }
    // the reversed frame: the pupil at E, z back along the beam
    const w = u0.map(v => -v);
    const { T, Td } = frameAt(E, w, null, D3);
    const round = v => (Math.abs(v) < 1e-12 ? 0 : +v.toPrecision(12));
    const fround = v => (Math.abs(v) < 1e-9 ? 0 : +v.toPrecision(9)); // (fields, as typed)
    // the source: the image, where the axis ray reaches the last surface when that is (near) the focus, else the focus
    // itself; a beam slower than f/500 counts as collimated
    let src = null;
    if (fin) {
      const dE = Math.abs(dot(add(fin, E, -1), u0));
      if (dE > 1000 * Math.max(ap, a)) fin = null;
      else if (Math.abs(dot(add(fin, last.P, -1), u0)) <= 0.1 * dE) src = last.P;
      else {
        src = fin;
        warnings.push('the last surface is not at the image: the light starts from the focus instead');
      }
    }
    const R = fin ? T(src)[2] : 0;
    if (fin && (last.c || Math.abs(dot(last.ez, u0)) < 1 - 1e-9))
      warnings.push(
        'the image surface is tilted or curved: the field points are taken on a plane across the beam',
      );
    const nf = fields.map(f => {
      const tr = trace(S, 0, 0, f);
      if (tr.length < n) return null;
      const v = Td(tr[n - 2].u.map(x => -x));
      if (!fin) {
        const ax = fround((Math.atan2(v[0], v[2]) * 180) / Math.PI);
        const ay = fround((Math.atan2(v[1], v[2]) * 180) / Math.PI);
        return D3 && ax ? [ax, ay] : ay;
      }
      const q = T(tr[n - 2].p); // (the chief ray leaving the last optic, carried to the source's plane)
      const λ = (R - q[2]) / v[2];
      const [x, y] = [fround(q[0] + λ * v[0]), fround(q[1] + λ * v[1])];
      return D3 && x ? [x, y] : y;
    });
    if (nf.some(f => f === null)) warnings.push('some fields don’t reach the image: they are left out');
    // the optics, last to first, met from the other side
    const G = [
      ...S.slice(0, n - 1)
        .map((s, i) => [facingBack(s, rows, i), rows[i + 1]])
        .reverse(),
      [
        planeAt(
          beam ? [0, 0, beam] : [0, 0, 0],
          [0, 0, 1],
          beam ? 'Image (the source)' : 'Pupil (where the light came in)',
          D3,
        ),
        {},
      ],
    ];
    const placedOut = placeRows(G, { origin: E, dir: w, D3, ap: round(ap), R: round(R), n: last.nIn });
    warnings.push(
      ...placedOut.warnings.map(m => m.replace(': the system', ' on the way back: the reversed system')),
    );
    const out = placedOut.rows;
    // the pupil's size: so that its marginal ray meets the first optic where the original's left it
    const rmL = after(0, a, 0);
    if (rmL && out.length > 2) {
      const want = Math.hypot(...add(rmL.p, L.P, -1));
      const Sr = build(
        out.map((r, i) => (i ? { name: '', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ...r } : { R: 0, ...r })),
      );
      const got = h => {
        const q = trace(Sr, 0, h, nf[0] ?? 0)[0];
        return q ? Math.hypot(...add(q.p, Sr[0].P, -1)) - want : NaN;
      };
      const h = secant(got, out[0].ap, 1e-3 * out[0].ap);
      if (isFinite(h) && h > 0) out[0].ap = h;
    }
    if (rows.some(r => r.lines)) warnings.push('gratings become plain surfaces in the reversed system');
    if (rows.some(r => r.solve && Object.keys(r.solve).length) || rows.some(r => r.lock))
      warnings.push(
        'solves and focus locks are not carried over: the reversed system is the geometry as it stands',
      );
    return { rows: tidy(out), fields: nf.filter(f => f !== null), warnings };
  }

  Object.assign(Optics, {
    zemax,
    ffNote,
    decodeText,
    crystals,
    nOf,
    GLASS,
    GLASS_ABBE,
    SELL,
    parseAGF,
    fromZemax,
    reverseSystem,
    placeRows,
    facingBack,
    planeAt,
    frameAt,
    zemaxConfigs,
    zmxParts: { zmxPath, ownCrystals, catLine }, // (for zemaxEdit: an export's surfaces, before they become a file)
  });
  if (typeof module === 'object') module.exports = Optics;
})(typeof module === 'object' ? require('./edit.js') : globalThis.Optics);
