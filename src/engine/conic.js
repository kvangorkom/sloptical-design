// conic.js — Conic surfaces: sag, ray–conic intersection, off-axis segments, foci, and outlines for drawing.
//
// A surface is described in its own local frame (see trace.js for how frames are placed). Sag:
//   z = c r² / (1 + √(1 − (1 + k) c² r²)) + A1 r + A2 r² + A3 r³ + …,  c = 1/R (R = 0: flat). The polynomial terms (A, from
//   a row's `asph`: an extended asphere, odd and even powers) are optional; the conic alone (the parent, with its foci) is
//   what has a closed form. A toroid (a row's `Rx`, as Zemax's Toroidal surface): that sag in y alone is the y–z curve,
//   swept about an axis parallel to y at Rx from the vertex (its radius of rotation; 0, none: a cylinder along x). A
//   freeform (a row's `ff`: XY monomials or Zernikes about the segment's centre; see ffBuild) adds a polynomial in x and y.

(function engineConic(Optics) {
  if (typeof module !== 'object') (Optics.SOURCES ??= []).push(String(engineConic)); // (extensions' worker rebuilds the engine from these)
  ('use strict');
  const { add, dot, cross, unit, toL, toW } = Optics;

  /** Sag at r² = r2; A: the asphere terms by power, A[p] the r^p coefficient (optional; see asphA). */
  const sag = (c, k, r2, A) => {
    let z = (c * r2) / (1 + Math.sqrt(1 - (1 + k) * c * c * r2));
    if (A) for (let p = 1, r = Math.sqrt(r2), q = r; p < A.length; p++, q *= r) z += A[p] * q;
    return z;
  };
  /** dz/d(r²) of sag (for the normal of an asphere: ∝ (2x z', 2y z', −1)). The r term's is A1 / 2r: at the vertex (a
   *  cone's tip, where the surface has no normal) it is left out, so the normal there is the axis. */
  const dsag = (c, k, r2, A) => {
    let d = c / (2 * Math.sqrt(1 - (1 + k) * c * c * r2));
    if (A) {
      const r = Math.sqrt(r2);
      if (A[1] && r) d += A[1] / (2 * r);
      for (let p = 2, q = 1; p < A.length; p++, q *= r) d += (p * A[p] * q) / 2;
    }
    return d;
  };
  /** Sag of surface s at local (x, y): its conic and terms about the axis, or (a toroid, s.tor) the y–z curve's sag zy
   *  swept about the axis parallel to y at 1/cx: z = zy + cₑx² / (1 + √(1 − cₑ²x²)), cₑ = cx / (1 − cx zy), the circle
   *  through the curve's point about that axis (the curvature form: no cancellation as cx → 0, where it is zy). A freeform
   *  (s.F, see ffBuild) adds its polynomial to either; one in the frame tangent to them (F.tan) is met through tanAt. */
  function sagXY(s, x, y) {
    if (s.F?.tan) return tanAt(s.F, x, y)[0];
    let z;
    if (!s.tor) z = sag(s.c, s.k, x * x + y * y, s.A);
    else {
      const zy = sag(s.c, s.k, y * y, s.A);
      const ce = s.cx / (1 - s.cx * zy);
      z = zy + (ce * x * x) / (1 + Math.sqrt(1 - ce * ce * x * x));
    }
    return s.F ? z + ffEval(s.F, x, y)[0] : z;
  }
  /** Its slopes [∂z/∂x, ∂z/∂y] (the normal ∝ (zx, zy, −1)). A toroid's: cₑx / q and zy′ / q, q = √(1 − cₑ²x²). */
  function slopeXY(s, x, y) {
    if (s.F?.tan) return tanAt(s.F, x, y).slice(1);
    let g;
    if (!s.tor) {
      const d = 2 * dsag(s.c, s.k, x * x + y * y, s.A);
      g = [d * x, d * y];
    } else {
      const zy = sag(s.c, s.k, y * y, s.A);
      const ce = s.cx / (1 - s.cx * zy);
      const q = Math.sqrt(1 - ce * ce * x * x);
      g = [(ce * x) / q, (2 * y * dsag(s.c, s.k, y * y, s.A)) / q];
    }
    if (s.F) {
      const [, fx, fy] = ffEval(s.F, x, y);
      g[0] += fx;
      g[1] += fy;
    }
    return g;
  }

  // ── Freeforms. A row's `ff` adds a polynomial in x and y to its sag (along the parent's axis, in parent-vertex
  // coordinates, as the terms are): F(u, v), u, v the local x, y about its centre `at` ([x0, y0]; default [0, d], the
  // segment's centre) over its normalisation radius `norm`, turned by `rot` (deg: its own u axis that far from the local x,
  // toward y). type 'xy': c { 'i,j': a } the coefficient of uⁱ vʲ (mm), as OpticStudio's Extended Polynomial (XPOLYNOM);
  // 'zern': c { j: a } of the Zernike Standard term Z_j (Noll's order and normalisation: Z_j = N Rₙᵐ(ρ) cos mθ for even j,
  // sin mθ for odd, N = √(2(n + 1)), √(n + 1) for m = 0; ρ, θ of (u, v)), as its Zernike Standard Sag (SZERNSAG). Either
  // becomes one table of monomials when the surface is built (Zernikes expand exactly), so sag, slope and ray meeting share
  // one path. Polynomials here are dense triangular tables: P[i][j] the coefficient of xⁱ yʲ, i + j ≤ the degree.
  // frame 'tangent': u, v and the sag are instead in the plane tangent to the base at the centre (see ffTan).

  /** A zero polynomial of degree N. */
  const pZero = N => Array.from({ length: N + 1 }, (_, i) => Array(N + 1 - i).fill(0));
  /** The degree of P's table (not of its nonzero terms). */
  const pDeg = P => P.length - 1;
  /** A + g B. */
  function pAdd(A, B, g = 1) {
    const C = pZero(Math.max(pDeg(A), pDeg(B)));
    A.forEach((r, i) => r.forEach((a, j) => (C[i][j] += a)));
    B.forEach((r, i) => r.forEach((b, j) => (C[i][j] += g * b)));
    return C;
  }
  /** A B. */
  function pMul(A, B) {
    const C = pZero(pDeg(A) + pDeg(B));
    A.forEach((r, i) =>
      r.forEach((a, j) => {
        if (a) B.forEach((q, k) => q.forEach((b, l) => (C[i + k][j + l] += a * b)));
      }),
    );
    return C;
  }
  /** P(a x + b y + e, c x + d y + f), exactly (binomially expanded): P moved, turned, scaled. */
  function pAffine(P, [a, b, e], [c, d, f]) {
    const N = pDeg(P);
    const pw = L => {
      const out = [[[1]]];
      for (let i = 1; i <= N; i++) out.push(pMul(out[i - 1], L));
      return out;
    };
    const U = pw([[e, b], [a]]);
    const V = pw([[f, d], [c]]);
    let Q = pZero(N);
    P.forEach((r, i) =>
      r.forEach((p, j) => {
        if (p) Q = pAdd(Q, pMul(U[i], V[j]), p);
      }),
    );
    return Q;
  }
  /** Noll's Zernike index j (from 1) as [n, m, kind]: kind 1 cos mθ (even j), −1 sin mθ (odd j), 0 for m = 0. */
  function nollNM(j) {
    if (!(Number.isInteger(j) && j >= 1)) throw new Error(`no Zernike term ${j}`);
    for (let n = 0, k = 1; ; n++)
      for (let m = n % 2; m <= n; m += 2) {
        if (!m) {
          if (k === j) return [n, 0, 0];
          k++;
        } else {
          if (k === j || k + 1 === j) return [n, m, j % 2 ? -1 : 1];
          k += 2;
        }
      }
  }
  const fact = n => (n < 2 ? 1 : n * fact(n - 1));
  const ZXY = [];
  /** Zernike Standard term j (Noll) as a monomial table in (u, v): N Σₛ (−1)ˢ (n − s)! / (s! ((n+m)/2 − s)! ((n−m)/2 − s)!)
   *  (u² + v²)^((n−m)/2 − s) · Re or Im (u + iv)ᵐ. Cached. */
  function zernXY(j) {
    if (ZXY[j]) return ZXY[j];
    const [n, m, kind] = nollNM(j);
    // (u + iv)ᵐ: its real part (cos mθ ρᵐ) or imaginary part (sin mθ ρᵐ)
    const T = pZero(m);
    for (let k = 0; k <= m; k++) {
      if (kind >= 0 ? k % 2 : !(k % 2)) continue;
      const sg = Math.floor(k / 2) % 2 ? -1 : 1;
      T[m - k][k] = (sg * fact(m)) / (fact(k) * fact(m - k));
    }
    const r2 = [[0, 0, 1], [0], [1]];
    let Z = pZero(n);
    for (let s = 0; s <= (n - m) / 2; s++) {
      const a = ((s % 2 ? -1 : 1) * fact(n - s)) / (fact(s) * fact((n + m) / 2 - s) * fact((n - m) / 2 - s));
      let q = T;
      for (let t = 0; t < (n - m) / 2 - s; t++) q = pMul(q, r2);
      Z = pAdd(Z, q, a);
    }
    const N = Math.sqrt(m ? 2 * (n + 1) : n + 1);
    return (ZXY[j] = Z.map(r => r.map(v => N * v)));
  }
  /** A row's freeform as its own monomial table in (u, v) (before `rot`), or null when every coefficient is zero. */
  function ffPoly(ff) {
    const C = Object.entries(ff?.c ?? {}).filter(([, a]) => +a);
    if (!C.length) return null;
    if (ff.type === 'zern') return C.reduce((P, [j, a]) => pAdd(P, zernXY(+j), +a), pZero(0));
    const ij = C.map(([k, a]) => [...k.split(',').map(Number), +a]);
    const P = pZero(Math.max(...ij.map(([i, j]) => i + j)));
    for (const [i, j, a] of ij) P[i][j] += a;
    return P;
  }
  /** A built surface's freeform: { Rn, x0, y0, P }, P its table in ((x − x0)/Rn, (y − y0)/Rn) (the turn folded in); d is
   *  the segment's centre (the default centre's y). null for none (or all zero). A tangent-frame one (ff.frame 'tangent')
   *  also takes its base (the surface without it: c, k, A, tor, cx) and keeps it and its frame (base, tan; see ffTan). */
  function ffBuild(ff, d = 0, base = null) {
    const tan = ff?.frame === 'tangent' && base;
    let P = ffPoly(ff) ?? (tan ? pZero(0) : null); // (one in the tangent frame stays, terms or none: it says where that is)
    if (!P) return null;
    const Rn = ff.norm > 0 ? ff.norm : 1;
    const [x0, y0] = ff.at ?? [0, d];
    const φ = ((ff.rot || 0) * Math.PI) / 180;
    if (φ) P = pAffine(P, [Math.cos(φ), Math.sin(φ), 0], [-Math.sin(φ), Math.cos(φ), 0]);
    if (!tan) return { Rn, x0, y0, P }; // (without its base: as if in the parent's frame)
    const b = { c: base.c || 0, k: base.k || 0, A: base.A ?? null, tor: !!base.tor, cx: base.cx || 0 };
    return { Rn, x0, y0, P, base: b, tan: ffTan(b, x0, y0) };
  }
  /** Freeforms in the tangent frame (ff.frame 'tangent', as OpticStudio's Off-Axis Conic Freeform, OFFAXISCF): the
   *  polynomial is in coordinates a, b on the plane tangent to the base surface (conic, terms, toroid) at its centre `at`,
   *  and adds along that plane's normal n: a surface point is B + P(a, b) n, B the base's point whose tangent coordinates
   *  are a, b. The plane's a axis ex is the parent's x laid on it (x − (x·n) n, normalised), its b axis ey = n × ex (on a
   *  segment centred on the y axis: x and the tilted y, as OpticStudio's). Its frame: { T (the centre on the base), n
   *  (toward the parent's +z), ex, ey }. */
  function ffTan(b, x0, y0) {
    const [gx, gy] = slopeXY(b, x0, y0);
    const n = unit([-gx, -gy, 1]);
    const ex = unit([1 - n[0] * n[0], -n[0] * n[1], -n[0] * n[2]]);
    return { T: [x0, y0, sagXY(b, x0, y0)], n, ex, ey: cross(n, ex) };
  }
  /** A tangent-frame freeform's surface at parent x, y: [z, ∂z/∂x, ∂z/∂y]. Newton on the base point (X, Y) whose moved
   *  point B + P n lands over (x, y); slopes by the implicit function theorem. */
  function tanAt(F, x, y) {
    const { T, n, ex, ey } = F.tan;
    let [X, Y] = [x, y];
    for (let it = 0; ; it++) {
      const B = sagXY(F.base, X, Y);
      const [Bx, By] = slopeXY(F.base, X, Y);
      const D = [X - T[0], Y - T[1], B - T[2]];
      const [p, pa, pb] = ffEval(F, F.x0 + dot(D, ex), F.y0 + dot(D, ey));
      // the tangent coordinates' change with X and Y (along the base: (1, 0, Bx) and (0, 1, By)), and P's
      const PX = pa * (ex[0] + Bx * ex[2]) + pb * (ey[0] + Bx * ey[2]);
      const PY = pa * (ex[1] + By * ex[2]) + pb * (ey[1] + By * ey[2]);
      const M = [
        [1 + n[0] * PX, n[0] * PY],
        [n[1] * PX, 1 + n[1] * PY],
      ];
      const det = M[0][0] * M[1][1] - M[0][1] * M[1][0];
      const r = [X + n[0] * p - x, Y + n[1] * p - y];
      if ((Math.abs(r[0]) + Math.abs(r[1]) < 1e-13 * (1 + Math.abs(x) + Math.abs(y)) || it > 30) && det) {
        const zX = Bx + n[2] * PX;
        const zY = By + n[2] * PY;
        return [B + n[2] * p, (zX * M[1][1] - zY * M[1][0]) / det, (zY * M[0][0] - zX * M[0][1]) / det];
      }
      if (!det || !isFinite(det)) return [NaN, NaN, NaN];
      X -= (r[0] * M[1][1] - r[1] * M[0][1]) / det;
      Y -= (r[1] * M[0][0] - r[0] * M[1][0]) / det;
    }
  }
  /** What surface s's freeform adds at local (x, y): [Δz, Δ∂x, Δ∂y] (in the tangent frame, the surface less its base). */
  function ffAt(s, x, y) {
    if (!s.F) return [0, 0, 0];
    if (!s.F.tan) return ffEval(s.F, x, y);
    const b = s.F.base;
    const [z, zx, zy] = tanAt(s.F, x, y);
    const [bx, by] = slopeXY(b, x, y);
    return [z - sagXY(b, x, y), zx - bx, zy - by];
  }
  /** Surface s's tangent-frame freeform refitted as one in its parent's frame (for formats that have none in the tangent
   *  frame): what it adds along the parent's z (ffAt) over a disc of `radius` about its centre (default its aperture's
   *  reach, else the light's, s.reach (Optics.ffReach), else its normalisation radius), fitted by monomials to `order` (default two past its own: on a 13° segment
   *  ~0.1 nm) about that centre, over that radius. { Rn, x0, y0, P, rms, pv } (the fit's residuals, mm). Least squares by
   *  modified Gram–Schmidt (the monomials are far from orthogonal). */
  function ffParent(s, { radius, order } = {}) {
    const F = s.F;
    const [x0, y0] = [F.x0, F.y0];
    const R = radius ?? (s.ap > 0 ? s.ap + Math.hypot(x0, y0 - (s.d || 0)) : s.reach || F.Rn);
    const N = order ?? Math.min(20, F.P.length + 1);
    const K = [];
    for (let n = 0; n <= N; n++) for (let j = 0; j <= n; j++) K.push([n - j, j]);
    const m = 4 * N + 9;
    const pts = [];
    for (let i = 0; i < m; i++)
      for (let j = 0; j < m; j++) {
        const [u, v] = [(2 * i) / (m - 1) - 1, (2 * j) / (m - 1) - 1];
        if (u * u + v * v > 1) continue;
        const z = ffAt(s, x0 + R * u, y0 + R * v)[0];
        if (isFinite(z)) pts.push([u, v, z]);
      }
    const Q = K.map(([a, b]) => pts.map(([u, v]) => u ** a * v ** b));
    const Rm = K.map(() => Array(K.length).fill(0));
    for (let i = 0; i < K.length; i++) {
      for (let k = 0; k < i; k++) {
        const r = Q[k].reduce((t, q, l) => t + q * Q[i][l], 0);
        Rm[k][i] = r;
        Q[i] = Q[i].map((q, l) => q - r * Q[k][l]);
      }
      Rm[i][i] = Math.hypot(...Q[i]);
      Q[i] = Q[i].map(q => q / Rm[i][i]);
    }
    const qb = Q.map(q => q.reduce((t, w, l) => t + w * pts[l][2], 0));
    const a = Array(K.length).fill(0);
    for (let i = K.length - 1; i >= 0; i--) {
      let t = qb[i];
      for (let k = i + 1; k < K.length; k++) t -= Rm[i][k] * a[k];
      a[i] = t / Rm[i][i];
    }
    const P = pZero(N);
    K.forEach(([i, j], q) => (P[i][j] = a[q]));
    const res = pts.map(([u, v, z]) => K.reduce((t, [i, j], q) => t + a[q] * u ** i * v ** j, 0) - z);
    const rms = Math.sqrt(res.reduce((t, r) => t + r * r, 0) / res.length);
    return { Rn: R, x0, y0, P, rms, pv: Math.max(...res) - Math.min(...res) };
  }
  /** A tangent-frame freeform's turn (deg) once its plane's normal is n and the frame's x is x (both in one frame): its own
   *  u axis is U there (see ffU). */
  function ffRot(U, n, x) {
    const ex = unit(add(x, n, -dot(x, n)));
    return (Math.atan2(dot(U, cross(n, ex)), dot(U, ex)) * 180) / Math.PI;
  }
  /** Its own u axis: the plane's x (the frame's x laid on it) turned by rot (deg) toward its y. */
  function ffU(n, x, rot = 0) {
    const ex = unit(add(x, n, -dot(x, n)));
    const φ = (rot * Math.PI) / 180;
    return add(
      ex.map(v => v * Math.cos(φ)),
      cross(n, ex),
      Math.sin(φ),
    );
  }
  /** Freeform F at local (x, y): [its sag, ∂/∂x, ∂/∂y] (Horner in u over polynomials in v). */
  function ffEval(F, x, y) {
    const u = (x - F.x0) / F.Rn;
    const v = (y - F.y0) / F.Rn;
    const P = F.P;
    let z = 0;
    let zu = 0;
    let zv = 0;
    for (let i = P.length - 1; i >= 0; i--) {
      const r = P[i];
      let q = 0;
      let dq = 0;
      for (let j = r.length - 1; j >= 0; j--) {
        dq = dq * v + q;
        q = q * v + r[j];
      }
      zu = zu * u + z;
      z = z * u + q;
      zv = zv * u + dq;
    }
    return [z, zu / F.Rn, zv / F.Rn];
  }
  /** The freeform terms of a kind: for type 'xy' the monomials 'i,j' of degree from … order (by degree, the power of u
   *  falling), for 'zern' the Noll j of radial order from … order; sym 'x' keeps those even in u (symmetric about the
   *  v–z plane, as a planar layout is about its y–z plane), 'y' those even in v. From 2 by default: piston and tilt (degree
   *  0 and 1, Z1–Z3) repeat the segment's place and turn. */
  function ffKeys(type = 'xy', { order = 4, sym = null, from = 2 } = {}) {
    const out = [];
    if (type === 'zern') {
      for (let j = 1; ; j++) {
        const [n, m, kind] = nollNM(j);
        if (n > order) return out;
        const evenX = kind === 0 || (kind > 0 ? m % 2 === 0 : m % 2 === 1); // (x → −x: θ → π − θ)
        if (n < from || (sym === 'x' && !evenX) || (sym === 'y' && kind < 0)) continue;
        out.push(String(j));
      }
    }
    for (let n = from; n <= order; n++)
      for (let j = 0; j <= n; j++) {
        if ((sym === 'x' && (n - j) % 2) || (sym === 'y' && j % 2)) continue;
        out.push(`${n - j},${j}`);
      }
    return out;
  }
  /** The Zernike Standard (Noll) coefficients [0, Z1, Z2, …] of the monomial table P in the unit disk's (u, v): exact,
   *  the terms of radial order up to P's degree spanning its monomials (solved by elimination). */
  function zernOf(P) {
    const D = pDeg(P);
    const J = ((D + 1) * (D + 2)) / 2;
    const idx = [];
    for (let i = 0; i <= D; i++) for (let j = 0; i + j <= D; j++) idx.push([i, j]);
    const cols = Array.from({ length: J }, (_, k) => zernXY(k + 1));
    const M = idx.map(([i, j]) => [...cols.map(Z => Z[i]?.[j] ?? 0), P[i][j]]);
    for (let c = 0; c < J; c++) {
      let p = c;
      for (let r = c + 1; r < J; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < J; r++)
        if (r !== c && M[r][c]) {
          const f = M[r][c] / M[c][c];
          for (let k = c; k <= J; k++) M[r][k] -= f * M[c][k];
        }
    }
    return [0, ...M.map((r, c) => r[J] / r[c])];
  }
  /** A term's order: i + j of 'i,j', or a Zernike's radial order n. */
  const ffOrder = (type, key) =>
    type === 'zern'
      ? nollNM(+key)[0]
      : String(key)
          .split(',')
          .reduce((a, b) => a + +b, 0);
  /** Whether a row has a freeform with a nonzero term. */
  const hasFF = r => !!ffPoly(r?.ff);
  /** A row's asphere terms, { p: a } (zeros kept: they hold the terms a table shows). row.asph is that, or (as first saved,
   *  an even asphere) [A4, A6, …]. */
  const asphTerms = asph =>
    Array.isArray(asph)
      ? Object.fromEntries(asph.map((a, i) => [2 * i + 4, +a || 0]))
      : Object.fromEntries(
          Object.entries(asph ?? {})
            .filter(([p]) => Number.isInteger(+p) && +p >= 1)
            .map(([p, a]) => [+p, +a || 0]),
        );
  /** The same by power: A[p] the r^p coefficient (A[0] unused), as sag takes them; null when every term is zero. */
  function asphA(asph) {
    const T = Object.entries(asphTerms(asph)).filter(([, a]) => a);
    if (!T.length) return null;
    const A = Array(Math.max(...T.map(([p]) => +p)) + 1).fill(0);
    for (const [p, a] of T) A[p] = a;
    return A;
  }
  /** Whether row r's toroid (row.Rx) shapes it: not when Rx sweeps its y–z curve into itself (Rx = R, k 0 and no terms:
   *  the sphere the popover's Toroid starts from, or a flat). Rx 0 with a curve is a cylinder: it does. */
  const toroidal = r =>
    typeof r?.Rx === 'number' && !(r.Rx === (r.R || 0) && (!r.k || !r.R) && !asphA(r.asph));
  /** Whether row r is its conic alone: no asphere term, freeform term or toroid that shapes it. What clearing them leaves
   *  (an asph or ff without terms, a freeform's frame, an Rx sweeping the curve into itself, their Vary marks) doesn't
   *  count; with `tidy` it is dropped, so the row is the one it would be had it never had them. */
  function bare(r, tidy) {
    const is = !asphA(r.asph) && !hasFF(r) && !toroidal(r);
    if (is && tidy)
      for (const k of ['asph', 'asphVary', 'ff', 'ffVary', 'Rx', 'RxVary', 'RVary']) delete r[k];
    return is;
  }
  /** And back to a row's: { p: a } of A's nonzero terms, each times g; undefined when none. */
  const asphRow = (A, g = 1) => {
    const T = (A ?? []).flatMap((a, p) => (a && p ? [[p, g * a]] : []));
    return T.length ? Object.fromEntries(T) : undefined;
  };

  /** Where the line P + τD (local coordinates) meets the conic F = c(x²+y²+Kz²) − 2z = 0, K = 1 + k: the finite roots τ of
   *  Aτ² + 2Bτ + C = 0, each in the numerically stable form (a flat, or a line parallel to a paraboloid's axis, has one).
   *  With `side`, only the root where the line crosses the conic that way (the sign of dF/dτ = 2(Aτ + B)): of a line's two
   *  meetings with a conic, it enters the region F < 0 at one and leaves it at the other. */
  function roots(c, K, P, D, side) {
    const A = c * (D[0] * D[0] + D[1] * D[1] + K * D[2] * D[2]);
    const B = c * (P[0] * D[0] + P[1] * D[1] + K * P[2] * D[2]) - D[2];
    const C = c * (P[0] * P[0] + P[1] * P[1] + K * P[2] * P[2]) - 2 * P[2];
    const disc = B * B - A * C;
    if (disc < 0) return [];
    const q = -(B + (B < 0 ? -1 : 1) * Math.sqrt(disc));
    const ts = q ? [q / A, C / q].filter(isFinite) : A ? [0] : [];
    if (!side || ts.length < 2) return ts;
    const one = ts.filter(τ => Math.sign(A * τ + B) === side);
    return one.length === 1 ? one : ts;
  }

  /** Point on a conic's meridian, local [y, z], where the parent's normal makes angle th (deg) with its axis: 0 at the vertex,
   *  90 where the normal is ⊥ the axis (an ellipsoid's equator, its minor-axis end), on to 180 at an ellipsoid's far vertex.
   *  The sign is the side, like an off-axis distance's. A paraboloid only reaches 90° at infinity and a hyperboloid stops
   *  short of its asymptote's angle: NaN beyond. From the normal (cy, cKz − 1): with w = 1 − |c|Kz', w² (1 + K tan²th) = 1. */
  function atAngle(c, k, th) {
    const a = (th * Math.PI) / 180;
    const C = Math.abs(c);
    const K = 1 + k;
    const co = Math.cos(a);
    const si = Math.sin(a);
    const q = co * co + K * si * si;
    if (!C || !(q > 0) || (co < 0 && !(K > 0))) return [NaN, NaN];
    const w = co / Math.sqrt(q);
    const z = w >= 0 ? (si * si) / (C * q * (1 + w)) : (1 - w) / (C * K);
    return [si / (C * Math.sqrt(q)), Math.sign(c) * z];
  }

  /** The normal angle (deg) of the parent at its local point [y, z] (see atAngle); 0 for a flat. */
  const angleAt = (c, k, y, z) =>
    c ? (Math.atan2(Math.abs(c) * y, 1 - c * (1 + k) * z) * 180) / Math.PI : 0;

  /** Local point of a surface's parent at segment coordinate v (as hit's loc[1]): height v from the segment centre across
   *  the parent's axis; with oa 'angle', v along the segment's tangent, then onto the parent along its normal. */
  function segPoint(s, v) {
    if (!s.seg) {
      const y = s.d + v;
      return [0, y, sagXY(s, 0, y)];
    }
    const P = [0, s.d + v * s.tg[1], s.zM + v * s.tg[2]];
    const ts = roots(s.c, 1 + s.k, P, s.nb);
    return ts.length
      ? add(
          P,
          s.nb,
          ts.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a)),
        )
      : [0, NaN, NaN];
  }

  /** World points along a surface's meridional profile, segment coordinates y0…y1 (see segPoint). Points past the parent's
   *  edge (an ellipsoid's rim seen from the segment) are left out. */
  const profile = (s, y0, y1, m = 48) =>
    Array.from({ length: m }, (_, i) => y0 + ((y1 - y0) * i) / (m - 1))
      .map(y => segPoint(s, y))
      .filter(q => isFinite(q[1]) && isFinite(q[2]))
      .map(q => add(s.V, toW(s, q)));

  /** Geometric foci of a surface's parent conic (world points), nearer the vertex first: F1 = V + ez·R/(1+e) and
   *  F2 = V + ez·R/(1−e), e = √−k. A paraboloid's F1 is its focus R/2 and its F2 is at infinity (null); a sphere's two
   *  coincide at its centre; a hyperboloid's F2 lies behind the vertex (virtual). Flats and oblate ellipsoids (k > 0) have none on the axis. */
  function foci(s) {
    if (!s.c || s.k > 0) return [];
    const e = Math.sqrt(-s.k);
    const at = z => add(s.V, s.ez, z);
    return [at(1 / s.c / (1 + e)), s.k === -1 ? null : at(1 / s.c / (1 - e))];
  }

  /** Local y range (relative to the segment centre) of the whole parent that contains segment y0…y1: symmetric about the
   *  parent axis, so it passes through the vertex; an ellipsoid stops just short of its rim. */
  function parentSpan(s, y0, y1) {
    let Y = Math.max(Math.abs(s.d + y0), Math.abs(s.d + y1));
    if (s.c && s.k > -1) Y = Math.min(Y, 0.9999 / Math.abs(s.c) / Math.sqrt(1 + s.k));
    return [-Y - s.d, Y - s.d];
  }

  /** World points of the parent's whole meridian out to the segment y0…y1, both sides of its vertex (for drawing it): the
   *  points whose normal angle is within the segment's. With oa 'angle' this can be all of an ellipsoid. A freeform is
   *  left out (its polynomial is the segment's, not the parent's: far from its centre it runs away). */
  function parent(s, y0, y1, m = 160) {
    if (!s.seg || !s.c) return profile(s.F ? { ...s, F: null } : s, ...parentSpan(s, y0, y1), m);
    const T = Math.max(
      ...[y0, y1]
        .map(v => {
          const q = segPoint(s, v);
          return Math.abs(angleAt(s.c, s.k, q[1], q[2]));
        })
        .filter(isFinite),
      Math.abs(s.th),
    );
    return Array.from({ length: m }, (_, i) => atAngle(s.c, s.k, -T + (2 * T * i) / (m - 1)))
      .filter(q => isFinite(q[0]) && isFinite(q[1]))
      .map(([y, z]) => add(s.V, toW(s, [0, y, z])));
  }

  /** Mirror blank outline: the front profile closed by a flat back ⊥ the parent axis, `th` behind the segment's highest sag.
   *  An off-axis segment of a powered parent therefore comes out wedged, as if cut from the parent blank. With oa 'angle'
   *  the back is parallel to the segment's tangent plane instead. */
  function blank(s, y0, y1, th) {
    const front = profile(s, y0, y1);
    const L = front.map(p => toL(s, add(p, s.V, -1)));
    const ends = [L.at(-1), L[0]]; // (the ends the parent has)
    if (!front.length) return [];
    if (s.seg) {
      const M = [0, s.d, s.zM];
      const hb = Math.max(...L.map(q => dot(add(q, M, -1), s.nb))) + th;
      return [
        ...front,
        ...ends.map(q => add(s.V, toW(s, add(add(M, s.tg, dot(add(q, M, -1), s.tg)), s.nb, hb)))),
      ];
    }
    const zb = Math.max(...L.map(q => q[2])) + th;
    return [...front, ...ends.map(q => add(s.V, toW(s, [0, q[1], zb])))];
  }

  /** Local point of a surface's parent at segment coordinate v (as segPoint) and x across the meridian (x = 0: segPoint). */
  function surfPoint(s, v, x = 0) {
    if (!x) return segPoint(s, v);
    if (!s.seg) {
      const y = s.d + v;
      return [x, y, sagXY(s, x, y)];
    }
    const P = [x, s.d + v * s.tg[1], s.zM + v * s.tg[2]];
    const ts = roots(s.c, 1 + s.k, P, s.nb);
    return ts.length
      ? add(
          P,
          s.nb,
          ts.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a)),
        )
      : [NaN, NaN, NaN];
  }

  const onSurf = (s, pts) =>
    pts
      .map(([x, v]) => surfPoint(s, v, x))
      .filter(q => q.every(isFinite))
      .map(q => add(s.V, toW(s, q)));

  /** World points round a surface's rim: the circle of radius (y1 − y0)/2 about the middle of the segment span y0…y1, or,
   *  for a rectangular aperture (s.apX, its half-width along x), the rectangle of that span in y (m/4 points a side). */
  const rim = (s, y0, y1, m = 48) => {
    const c = (y0 + y1) / 2;
    const a = (y1 - y0) / 2;
    const b = s.apX;
    const side = i => ((i % (m / 4)) / (m / 4)) * 2 - 1; // −1 … 1 along a side
    const at =
      b > 0
        ? i =>
            [
              [b, a * side(i)],
              [-b * side(i), a],
              [-b, -a * side(i)],
              [b * side(i), -a],
            ][Math.floor((4 * i) / m)]
        : i => [a * Math.cos((2 * Math.PI * i) / m), a * Math.sin((2 * Math.PI * i) / m)];
    const x0 = (s.ap > 0 && s.apAt?.[0]) || 0; // (an aperture off the segment centre: see trace.js)
    return onSurf(
      s,
      Array.from({ length: m }, (_, i) => [x0 + at(i)[0], c + at(i)[1]]),
    );
  };

  /** World points along the surface across that circle (or rectangle) in local direction w = [wx, wy] (unit; [0, 1] is the
   *  meridian). */
  const slice = (s, y0, y1, w, m = 48) => {
    const c = (y0 + y1) / 2;
    const a = (y1 - y0) / 2;
    const h = s.apX > 0 ? Math.min(s.apX / Math.abs(w[0]), a / Math.abs(w[1])) : a; // (to the rectangle's edge that way)
    const x0 = (s.ap > 0 && s.apAt?.[0]) || 0;
    return onSurf(
      s,
      Array.from({ length: m }, (_, i) => {
        const t = -h + (2 * h * i) / (m - 1);
        return [x0 + t * w[0], c + t * w[1]];
      }),
    );
  };

  /** A mirror blank as a solid, for drawing it from any direction: the rim of its face, the rim of its flat back (the face's rim
   *  pushed onto the back: th behind the face's highest sag, ⊥ the parent axis, or parallel to the segment's tangent plane with
   *  oa 'angle', as blank()), and its section through the middle in local direction w (the face's slice closed by the back),
   *  which is blank() itself for w = [0, 1]. World points. */
  function blankSolid(s, y0, y1, th, w = [0, 1], m = 48) {
    const L = p => toL(s, add(p, s.V, -1));
    const W = q => add(s.V, toW(s, q));
    const front = rim(s, y0, y1, m);
    const cut = slice(s, y0, y1, w, m);
    if (!cut.length) return { front, back: [], section: [] };
    const Lf = [...front, ...slice(s, y0, y1, [0, 1], m)].map(L);
    const Lc = cut.map(L);
    let back;
    if (s.seg) {
      const M = [0, s.d, s.zM];
      const hb = Math.max(...Lf.map(q => dot(add(q, M, -1), s.nb))) + th;
      back = q => add(q, s.nb, hb - dot(add(q, M, -1), s.nb));
    } else {
      const zb = Math.max(...Lf.map(q => q[2])) + th;
      back = q => [q[0], q[1], zb];
    }
    return {
      front,
      back: front.map(p => W(back(L(p)))),
      section: [...cut, ...[Lc.at(-1), Lc[0]].map(q => W(back(q)))],
    };
  }

  Object.assign(Optics, {
    sag,
    dsag,
    sagXY,
    slopeXY,
    asphTerms,
    asphA,
    asphRow,
    pZero,
    pAdd,
    pMul,
    pAffine,
    nollNM,
    zernXY,
    ffPoly,
    ffBuild,
    ffEval,
    ffTan,
    ffAt,
    ffParent,
    ffRot,
    ffU,
    ffKeys,
    ffOrder,
    zernOf,
    hasFF,
    toroidal,
    bare,
    roots,
    atAngle,
    angleAt,
    segPoint,
    profile,
    foci,
    parentSpan,
    parent,
    blank,
    surfPoint,
    onSurf,
    rim,
    slice,
    blankSolid,
  });
  if (typeof module === 'object') module.exports = Optics;
})(typeof module === 'object' ? require('./vector.js') : globalThis.Optics);
