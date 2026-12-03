// analysis.js — Analysis of traced rays: spots, NA, wavefront fits, paraxial focus, EFL, conjugate images, stigmatic tests.

(function engineAnalysis(Optics) {
  if (typeof module !== 'object') (Optics.SOURCES ??= []).push(String(engineAnalysis)); // (extensions' worker rebuilds the engine from these)
  ('use strict');
  const { add, cross, dot, toL, unit, angleAt, foci, sag, bundle, start, trace } = Optics;

  /** Centroid and RMS radius of 2D points, and the RMS spreads in x and y (rms² = rx² + ry²); with weights w (one a
   *  point), their weighted means. */
  function spot(pts, w) {
    const W = w ? w.reduce((s, v) => s + v, 0) : pts.length;
    const mean = f => pts.reduce((s, p, k) => s + (w ? w[k] : 1) * f(p), 0) / W;
    const cx = mean(p => p[0]);
    const cy = mean(p => p[1]);
    const rx = Math.sqrt(mean(p => (p[0] - cx) ** 2));
    const ry = Math.sqrt(mean(p => (p[1] - cy) ** 2));
    return { cx, cy, rms: Math.hypot(rx, ry), rx, ry };
  }

  /** The spot of field f through surfaces S by Gaussian quadrature over the pupil (gaussPupil, radius a): on takes each
   *  ray's states ([start, ...after each surface]) to its point ([x, y, …]) or null. → spot() weighted, with pts and w
   *  (the points and their weights) and n; null when a ray doesn't get there (the quadrature is then no longer exact for
   *  what does: the caller measures its grid instead). */
  function quadSpot(S, f, a, on, rings = 6) {
    const Q = Optics.gaussPupil(a, rings);
    const pts = [];
    for (const [x, y] of Q) {
      const p = on([start(x, y, f, S.beam), ...trace(S, x, y, f)]);
      if (!p) return null;
      pts.push(p);
    }
    const w = Q.map(q => q[2]);
    return { ...spot(pts, w), pts, w, n: pts.length };
  }

  /** Numerical aperture of a ray bundle with directions `us` in index n: n·sin(largest angle to the mean direction).
   *  The Airy first-zero radius is then 0.61 λ / NA (= 1.22 λ F#). */
  const na = (us, n) => {
    const m = unit(us.reduce((a, u) => add(a, u), [0, 0, 0]));
    return n * Math.max(...us.map(u => Math.hypot(...add(u, m, -dot(u, m)))));
  };

  /** Ray states carried to the plane through Q ⊥ u: plane coords xy (x, and y along [0,u_z,−u_y]), point, direction, path. */
  const toPlane = (rs, Q, u, F = axesAcross(u)) =>
    rs.map(r => {
      const t = dot(add(Q, r.p, -1), u) / dot(r.u, u);
      const p = add(r.p, r.u, t);
      const q = add(p, Q, -1);
      return {
        xy: F ? [dot(q, F[0]), dot(q, F[1])] : [q[0], dot(q, [0, u[2], -u[1]])],
        p,
        u: r.u,
        n: r.n,
        L: r.L + r.n * t,
      };
    }); // F: the plane's [x, y] axes (3D)

  /** x and y axes across a direction u with an x component (null in the y–z plane, where they are +x and u turned +90° about x):
   *  y as near that as can be, x = y × u. (A beam along ±x gets y = +y.) */
  function axesAcross(u) {
    if (u[0] === 0) return null;
    const e = [0, u[2], -u[1]];
    const m = Math.hypot(...e);
    const ey = m > 1e-6 ? e.map(v => v / m) : unit(add([0, 1, 0], u, -u[1]));
    return [cross(ey, u), ey];
  }

  /** Least squares over rows [a, b]: x minimising Σ(a·x − b)², by normal equations (SPD, so no pivoting). */
  function lstsq(rows) {
    const m = rows[0][0].length;
    const M = Array.from({ length: m }, () => Array(m + 1).fill(0));
    for (const [a, b] of rows)
      for (let i = 0; i < m; i++) {
        for (let j = 0; j < m; j++) M[i][j] += a[i] * a[j];
        M[i][m] += a[i] * b;
      }
    for (let i = 0; i < m; i++)
      for (let r = 0; r < m; r++)
        if (r !== i) {
          const f = M[r][i] / M[i][i];
          for (let c = i; c <= m; c++) M[r][c] -= f * M[i][c];
        }
    return M.map((row, i) => row[m] / row[i]);
  }

  /** Wavefront of a bundle at the plane through Q ⊥ u: the sphere best fitted to it (the radius R, > 0 converging, centre R
   *  downstream of Q) and each ray's residual OPD. The fit is made far from any focus: on a plane moved back (virtually, along
   *  the rays extended) until it is 100 radii from the sphere's centre. Near a focus the wavefront is small and sharply curved,
   *  and its error there, taken across the fitted sphere, is not yet the OPD each ray carries (it settles as the radius grows;
   *  checked against batoid and optiland, tests/xcheck). */
  function wavefront(rs, Q, u) {
    const w = fitWave(rs, Q, u);
    const k =
      Math.sqrt(toPlane(rs, Q, u).reduce((a, r) => a + r.xy[0] ** 2 + r.xy[1] ** 2, 0) / rs.length) || 1;
    if (!(Math.abs(w.R) < 1e3 * k)) return w; // (near-)collimated: nothing to move away from (and moving a nearly flat,
    // aberrated wavefront 99 of its huge radii away would scatter its rays across one another)
    const D = 99 * Math.abs(w.R);
    const sg = Math.sign(w.R);
    const w2 = fitWave(rs, add(Q, u, -sg * D), u);
    return { R: w2.R - sg * D, opd: w2.opd };
  }

  /** Wavefront of a bundle at the plane through Q ⊥ u. Each ray is moved along itself to the mean optical path, giving
   *  points on one wavefront; these are fitted with piston + tilt + exact sphere. Returns the sphere radius R (> 0:
   *  converging, centre R downstream of Q) and each ray's residual OPD. Evaluate away from a focus, where the fit degenerates. */
  function fitWave(rs, Q, u) {
    const pl = toPlane(rs, Q, u);
    const L0 = pl.reduce((a, r) => a + r.L, 0) / pl.length;
    const F = axesAcross(u);
    const ey = F ? F[1] : [0, u[2], -u[1]];
    const W = pl.map(r => {
      const q = add(add(r.p, r.u, (L0 - r.L) / r.n), Q, -1);
      return [F ? dot(q, F[0]) : q[0], dot(q, ey), dot(q, u)];
    });
    const k = Math.sqrt(W.reduce((a, w) => a + w[0] * w[0] + w[1] * w[1], 0) / W.length) || 1; // scale for conditioning
    let cv = 0;
    let opd;
    let h0;
    let x0 = 0;
    let y0 = 0;
    let flat = false; // a beam so nearly collimated that its apex runs off: its tilt fitted as tilt (tx, ty) instead
    let tx = 0;
    let ty = 0;
    // Fit h − (sphere − parabola) = a + bx + cy + e·r², then cv = 2e. The parabola's apex is free (the tilt terms move it), and
    // the sphere's correction is taken about that apex: an off-axis field's wavefront is a sphere about its own image point, and
    // measured about the axis instead it would leave a false coma.
    for (let it = 0; it < 8; it++) {
      const g = W.map(([x, y, h]) => {
        const r2 = x * x + y * y;
        const q2 = (x - x0) ** 2 + (y - y0) ** 2;
        return [[1, x / k, y / k, r2 / (k * k)], h - (sag(cv, 0, q2) - (cv * q2) / 2)];
      });
      const c = lstsq(g);
      const e = c[3] / (k * k);
      cv = 2 * e;
      const ax = e ? -c[1] / k / (2 * e) : Infinity;
      const ay = e ? -c[2] / k / (2 * e) : Infinity;
      flat = !(Math.hypot(ax, ay) < 1e3 * k);
      if (flat) [x0, y0, tx, ty] = [0, 0, c[1] / k, c[2] / k];
      else [x0, y0] = [ax, ay];
      h0 = flat ? c[0] : c[0] - e * (x0 * x0 + y0 * y0);
    }
    // Then the exact best-fit sphere (Gauss–Newton from there, on apex height h0, apex x0, y0 and curvature cv): each ray's
    // error is taken along itself (n·cos to the axis: the wavefront's normal, which leans off axis for an oblique beam), and
    // the sum of their squares made least. The parabola-based start alone falls short for fast beams (NA ≳ 0.3).
    const wt = pl.map(r => r.n * dot(r.u, u));
    const res = ([a, x1, y1, c1]) =>
      flat
        ? W.map(([x, y, h], i) => wt[i] * (h - a - x1 * x - y1 * y - sag(c1, 0, x * x + y * y))) // (x1, y1: tilts)
        : W.map(([x, y, h], i) => wt[i] * (h - a - sag(c1, 0, (x - x1) ** 2 + (y - y1) ** 2)));
    let p = flat ? [h0, tx, ty, cv] : [h0, x0, y0, cv];
    let f = res(p);
    let ss = f.reduce((a, v) => a + v * v, 0);
    for (let it = 0; it < 20 && cv; it++) {
      const J = W.map(([x, y], i) => {
        const dx = flat ? x : x - p[1];
        const dy = flat ? y : y - p[2];
        const r2 = dx * dx + dy * dy;
        const S = Math.sqrt(Math.max(1e-300, 1 - p[3] * p[3] * r2));
        const ds = p[3] / (2 * S);
        return [
          -wt[i],
          flat ? -wt[i] * x : -wt[i] * ds * (-2 * dx),
          flat ? -wt[i] * y : -wt[i] * ds * (-2 * dy),
          -wt[i] * (r2 / (1 + S) + (p[3] * p[3] * r2 * r2) / (S * (1 + S) ** 2)),
        ];
      });
      const sc = flat ? [1, 1 / k, 1 / k, 1 / (k * k)] : [1, k, k, 1 / (k * k)];
      const step = lstsq(J.map((row, i) => [row.map((v, m) => v * sc[m]), -f[i]])).map((v, m) => v * sc[m]); // (scaled columns)
      let t = 1;
      let q;
      let fq;
      let sq;
      do {
        q = p.map((v, m) => v + t * step[m]);
        fq = res(q);
        sq = fq.reduce((a, v) => a + v * v, 0);
        t /= 2;
      } while (!(sq <= ss) && t > 1e-4);
      if (!(sq <= ss)) break;
      const done = ss - sq <= 1e-14 * ss;
      [p, f, ss] = [q, fq, sq];
      if (done) break;
    }
    [h0, , , cv] = p;
    opd = f;
    return { R: 1 / cv + h0, opd }; // radius from the plane (the fitted apex sits h0 downstream of Q)
  }

  /** Meridional paraxial curvature 1/R (> 0 converging) of the on-axis beam leaving surface j, from a ray at pupil height h. */
  function curv(S, j, h) {
    const s = S[j];
    const r = s && trace(S, 0, h, 0, j + 1)[j];
    if (!r) return NaN;
    const [q] = toPlane([r], s.P, s.uOut);
    const u = s.uOut;
    if (u[0] === 0 && r.u[0] === 0 && r.p[0] === 0)
      return -dot(r.u, [0, u[2], -u[1]]) / dot(r.u, u) / q.xy[1]; // planar
    const t = tangent(S, j, h);
    return t ? -dot(t[1], t[0]) / dot(t[0], t[0]) : NaN;
  }

  /** 3D: the near-axis ray leaving surface j in the tangential plane (that of the last fold up to j, or up to surface `at`:
   *  the plane of its incoming and outgoing axes; the pupil's y without one), as its offset from the axis and its transverse
   *  slope per unit along the axis. A combination of the pupil-x and pupil-y rays, which is exact to first order. Null when
   *  lost. */
  function tangent(S, j, h, at = j) {
    const s = S[j];
    const u = s.uOut;
    const one = (px, py) => {
      const r = trace(S, px, py, 0, j + 1)[j];
      if (!r) return null;
      const [q] = toPlane([r], s.P, u);
      return [
        add(q.p, s.P, -1),
        add(
          r.u.map(v => v / dot(r.u, u)),
          u,
          -1,
        ),
      ];
    };
    let n = null;
    for (let k = Math.min(at, S.length - 1); k >= 0 && !n; k--) {
      const c = cross(S[k].uIn, S[k].uOut);
      if (Math.hypot(...c) > 1e-9) n = unit(c);
    }
    const Y = one(0, h);
    if (!Y || !n) return Y;
    const X = one(h, 0);
    if (!X) return Y;
    const a = dot(Y[0], n);
    const b = -dot(X[0], n);
    return Math.hypot(a, b) < 1e-12 * h
      ? Y
      : [0, 1].map(m =>
          add(
            X[m].map(v => v * a),
            Y[m],
            b,
          ),
        );
  }

  /** Direction of a vector in the y–z plane, degrees CCW from +z. */
  const angle = u => (Math.atan2(u[1], u[2]) * 180) / Math.PI;

  /** Secant-method root of f from x0 (first step dx). Returns NaN if it does not converge. */
  function secant(f, x0, dx, tol = 1e-11) {
    let x1 = x0 + dx;
    let f0 = f(x0);
    let f1;
    if (Math.abs(f0) < tol) return x0;
    for (let i = 0; i < 60 && isFinite(x1); i++) {
      if (!isFinite((f1 = f(x1)))) return NaN;
      if (Math.abs(f1) < tol) return x1;
      [x0, f0, x1] = [x1, f1, x1 - (f1 * (x1 - x0)) / (f1 - f0)];
    }
    return NaN;
  }

  /** Wavefront of a pupil-grid bundle ([start, ...states] per ray) in axis segment j (0 = object space; default: the last,
   *  arriving at the final surface), fitted where the beam is widest in that segment (s0 = 0 or its length).
   *  Returns wavefront() plus s0, the pupil coordinates pp of the rays used, and the fraction kept; null if < 5 rays. */
  function wavefrontIn(S, bundle, j = S.length - 1) {
    const A = j ? S[j - 1].P : [0, 0, 0];
    const u = j ? S[j - 1].uOut : [0, 0, 1];
    const l = dot(add(S[j].P, A, -1), u);
    const sel = bundle.filter(r => r.length > j + 1);
    const w = wavefrontAt(
      sel.map(r => r[j]),
      A,
      u,
      l,
    );
    return w && { ...w, pp: sel.map(r => r[0].p), kept: sel.length / bundle.length };
  }
  /** The wavefront of rays rs (states at the start of a stretch of beam: from A along u, l long), fitted at whichever end
   *  the beam is wider (see wavefrontIn). */
  function wavefrontAt(rs, A, u, l) {
    if (rs.length < 5) return null;
    const spread = s => spot(toPlane(rs, add(A, u, s), u).map(q => q.xy)).rms;
    const s0 = spread(0) >= spread(l) ? 0 : l;
    return { ...wavefront(rs, add(A, u, s0), u), s0 };
  }

  /** The focus of the beam arriving at surface i (0-based): where its paraxial on-axis beam converges or seems to diverge from,
   *  on the incoming axis; null when it is collimated. For a stigmatic upstream this is exact (one ray at any height crosses it).
   *  An aberrated beam (a plate in a diverging beam, say) has no point every ray crosses: its focus is where its near-axis rays
   *  do, the paraxial one, which a perfect mirror on it images on its other focus, the rest of the aberration passed on. An
   *  astigmatic one (a plate tilted out of the plane, a crystal) has two, a line focus in each principal plane: this is the
   *  one in the tangential plane, that of the last fold up to i − 1, or up to surface `at`. A mirror asks with its own
   *  (at = i, before it and after it), so the point it images is exactly where it puts its image, whichever way upstream
   *  folds. Planar: the meridional ray alone, exact for any aberration. */
  function inFocus(S, i, at = i - 1) {
    if (!i) return S.beam ? [0, 0, S.beam] : null;
    const s = S[i - 1];
    const h = S.ap * 1e-4;
    const r = trace(S, 0, h, 0, i)[i - 1]; // a near-axis ray, where it crosses the axis (as curv, inverted:
    if (!r) return null; // finite with the focus on the surface itself, as on a focal plane)
    const u = s.uOut;
    const [q] = toPlane([r], s.P, u);
    const planar = u[0] === 0 && r.u[0] === 0 && r.p[0] === 0;
    const t = planar ? null : tangent(S, i - 1, h, at);
    if (!planar && !t) return null;
    const z = planar
      ? -q.xy[1] / (dot(r.u, [0, u[2], -u[1]]) / dot(r.u, u))
      : -dot(t[0], t[1]) / dot(t[1], t[1]);
    return isFinite(z) && Math.abs(z) < 1e6 * S.ap ? add(s.P, u, z) : null; // (farther: collimated)
  }

  /** Whether curved mirror i (0-based) images perfectly (null when it isn't a curved mirror): one of its foci sits on the focus of
   *  the beam arriving at it (it then images that point on its other focus, at infinity for a paraboloid), or, in a collimated
   *  beam, it is a paraboloid whose axis is parallel to the beam. Geometry only; locks don't matter. Asphere terms, a toroid or a
   *  freeform: never, but only ones that shape it (cleared ones, a freeform without terms or an Rx sweeping the curve into
   *  itself, leave the conic). The incoming focus is in its own fold plane (see inFocus). */
  function stigmatic(S, i, tol = 1e-7) {
    const s = S[i];
    if (!s?.mirror || !s.c) return null;
    const tor = s.tor && !(s.cx === s.c && !s.k);
    if (s.A || tor || (s.F && s.F.P.some(a => a.some(Boolean)))) return false;
    const fin = inFocus(S, i, i);
    if (fin) {
      const L = Math.hypot(...add(fin, s.P, -1)) + Math.abs(1 / s.c);
      return foci(s).some(f => f && Math.hypot(...add(f, fin, -1)) < tol * L);
    }
    const u = i ? S[i - 1].uOut : [0, 0, 1];
    return Math.abs(s.k + 1) < 1e-9 && Math.abs(Math.abs(dot(s.ez, u)) - 1) < 1e-12;
  }

  /** Distance from surface j's axis hit to the plane (⊥ axis) of minimum RMS spot for rays in state list `rs`.
   *  Each ray's transverse offset is linear in distance s: e + s·f, so the least-squares minimum is closed form. */
  function bestFocus(S, j, rs) {
    const { P, uOut: u } = S[j];
    const ef = rs.map(({ p, u: v }) => {
      const q = add(p, P, -1);
      const w = dot(q, u);
      const g = dot(v, u);
      const f = add(v, u, -g).map(x => x / g);
      return [add(add(q, u, -w), f, -w), f];
    });
    const mean = i => [0, 1, 2].map(k => ef.reduce((s, r) => s + r[i][k], 0) / ef.length);
    const E = mean(0);
    const F = mean(1);
    let num = 0;
    let den = 0;
    for (const [e, f] of ef) {
      const de = add(e, E, -1);
      const df = add(f, F, -1);
      num += dot(de, df);
      den += dot(df, df);
    }
    return -num / den;
  }

  /** Effective focal length from a near-axis collimated ray at height h: EFL = h / tan(output angle to the axis ray).
   *  A system property, so it ignores the incoming beam. */
  function efl(S, h) {
    const rs = trace(S, 0, h, 0, S.length, 0);
    const v = rs.at(-1)?.u;
    const u = S.at(-1).uOut;
    if (rs.length < S.length) return NaN;
    const g = dot(v, u);
    return (h * g) / Math.hypot(...add(v, u, -g));
  }

  /** The surfaces (0-based) that rays meet at or past their parent's equator (where its normal is ⊥ its axis, |angle| ≥ 90°):
   *  beyond what a sag z(r) describes, and so beyond a Standard surface in OpticStudio or a quadric in batoid or optiland.
   *  rays: state lists as trace returns them (state i after surface i). */
  function pastEquator(S, rays) {
    const out = new Set();
    for (const rs of rays)
      rs.forEach((r, i) => {
        const s = S[i];
        if (!s?.c || !(s.k > -1)) return;
        const L = toL(s, add(r.p, s.V, -1));
        if (Math.abs(angleAt(s.c, s.k, Math.hypot(L[0], L[1]), L[2])) >= 90 - 1e-6) out.add(i);
      });
    return [...out].sort((a, b) => a - b);
  }

  /** Transverse frames carried along the axis: per segment j (0: pupil → S1; k: after surface k−1; S.length: past the last
   *  surface) its start p, direction u and axes [e1, e2] across it. A mirror reflects the axes (so they turn left-handed, as
   *  an image seen in a mirror does: an unfolded view), any other surface turns them with the axis. Folds out of a plane
   *  rotate a beam about its axis; these frames follow that, so a pair of them relates any two planes along the beam. */
  function axisFrames(S) {
    const fr = [
      {
        p: [0, 0, 0],
        u: [0, 0, 1],
        e: [
          [1, 0, 0],
          [0, 1, 0],
        ],
      },
    ];
    for (let k = 0; k < S.length; k++) {
      const { u: ui, e } = fr[k];
      const uo = S[k].uOut;
      let E;
      if (S[k].mirror) {
        const nv = unit(add(uo, ui, -1));
        E = e.map(v => add(v, nv, -2 * dot(v, nv)));
      } else {
        const ax = cross(ui, uo);
        const sn = Math.hypot(...ax);
        const cs = dot(ui, uo);
        E =
          sn < 1e-15
            ? e
            : e.map(v => {
                const kx = ax.map(c => c / sn); // Rodrigues: v turned by the angle from ui to uo about kx
                return add(
                  add(
                    v.map(c => c * cs),
                    cross(kx, v),
                    sn,
                  ),
                  kx,
                  dot(kx, v) * (1 - cs),
                );
              });
      }
      const e1 = unit(add(E[0], uo, -dot(E[0], uo)));
      let e2 = add(E[1], uo, -dot(E[1], uo));
      e2 = unit(add(e2, e1, -dot(e2, e1)));
      fr.push({ p: S[k].P, u: uo, e: [e1, e2] });
    }
    return fr;
  }

  /** Images (conjugates) of a plane through the whole system: the pupil (i = −1) or the plane across the axis at surface i
   *  (0-based). Paraxially, from four traced rays (pupil heights in x and y, small fields in x and y: combinations stay rays):
   *  the rays leaving the plane's axis point form a two-parameter family, and in each axis segment their spread across the
   *  axis is a 2×2 matrix linear in the distance s. Where it is singular the family meets in a line: a plane through tilted or
   *  off-axis optics images to two line images (astigmatism), a stigmatic one to a point where both coincide. Each image is
   *  reported at the middle of its pair: { j, s, m, virtual, astig: [s1, s2] (the two lines, when they differ) }, s along
   *  segment j (0: pupil → S1; k: after surface k−1; S.length: past the last surface), m the lateral magnification (unfolded:
   *  negative = inverted; |m| from the area scale, the sign from whether it turns over) and rot its rotation about the axis
   *  in degrees (3D folds turn images; omitted when there is none). Real images are those inside a segment; virtual ones are
   *  listed only in object space (segment 0, as seen from the source: e.g. a stop's entrance pupil) and image space (past
   *  the last surface: e.g. the exit pupil). */
  function conjugates(S, i, a) {
    const h = 1e-4 * a;
    const ε = S.beam ? 1e-4 * Math.max(1, Math.abs(S.beam)) : 1e-3;
    const ins = [
      [h, 0, 0],
      [0, h, 0],
      [0, 0, [ε, 0]],
      [0, 0, [0, ε]],
    ];
    const R = ins.map(([x, y, f]) => [start(x, y, f, S.beam), ...trace(S, x, y, f)]);
    const F = axisFrames(S);
    // the four rays at the start of segment j: heights [y1, y2] and slopes [t1, t2] in its frame (null if one is lost)
    const at = j => {
      const { p, u, e } = F[j];
      const g = R.map(r => {
        const q = r[j];
        if (!q) return null;
        const cu = dot(q.u, u);
        const d = add(q.p, p, -1);
        const x = add(d, q.u, -dot(d, u) / cu);
        return [e.map(v => dot(x, v)), e.map(v => dot(q.u, v) / cu)];
      });
      return g.every(Boolean) ? g : null;
    };
    const g0 = at(i + 1);
    if (!g0) return [];
    // the rays from the plane's axis point: c with Σ c_k y_k = 0 there, a 2D null space N (two 4-vectors)
    const Y = g0.map(q => q[0]);
    const det2 = m => m[0][0] * m[1][1] - m[0][1] * m[1][0];
    const A0 = [
      [Y[0][0], Y[1][0]],
      [Y[0][1], Y[1][1]],
    ];
    const dA = det2(A0);
    if (!dA) return [];
    const N = [
      [1, 0],
      [0, 1],
    ].map(([c3, c4]) => {
      const b = [0, 1].map(k => -(c3 * Y[2][k] + c4 * Y[3][k]));
      return [(b[0] * A0[1][1] - A0[0][1] * b[1]) / dA, (A0[0][0] * b[1] - A0[1][0] * b[0]) / dA, c3, c4];
    });
    // a ray from an off-axis point of the plane, unit offset along each of its axes (least-norm c with Σ c_k y_k = δ)
    const YYt = [0, 1].map(r => [0, 1].map(c => Y.reduce((t, y) => t + y[r] * y[c], 0)));
    const dY = det2(YYt);
    const P = [0, 1].map(k => {
      const w = [k ? -YYt[0][1] / dY : YYt[1][1] / dY, k ? YYt[0][0] / dY : -YYt[1][0] / dY];
      return Y.map(y => y[0] * w[0] + y[1] * w[1]);
    });
    const mix = (g, c, s) => [0, 1].map(k => g.reduce((t, q, r) => t + c[r] * (q[0][k] + s * q[1][k]), 0));
    const out = [];
    const pts = [F[i + 1].p];
    const same = (p, q) => Math.hypot(...add(p, q, -1)) < 1e-6 * Math.max(1, a, Math.hypot(...p));
    for (let j = 0; j <= S.length; j++) {
      const g = at(j);
      if (!g) break;
      // det(M0 + s M1) = qa s² + qb s + qc, M(s) the axis point's rays' heights (columns: the null-space pair)
      const M0 = N.map(c => mix(g, c, 0));
      const M1 = N.map((c, k) => mix(g, c, 1).map((v, n) => v - M0[k][n]));
      const qa = det2(M1);
      const qc = det2(M0);
      const qb = M0[0][0] * M1[1][1] + M1[0][0] * M0[1][1] - M0[0][1] * M1[1][0] - M1[0][1] * M0[1][0];
      const n1 = Math.max(...M1.flat().map(Math.abs));
      if (!(Math.abs(qa) > 1e-12 * n1 * n1)) continue; // one direction (or both) images at infinity
      const s = -qb / (2 * qa);
      const disc = qb * qb - 4 * qa * qc;
      const half = Math.sqrt(Math.abs(disc)) / (2 * Math.abs(qa)); // half the gap between the line images
      if (disc < 0 && half > 1e-3 * Math.max(1, Math.abs(s))) continue; // the rays twist past each other: no image
      const L = j < S.length ? dot(add(S[j].P, F[j].p, -1), F[j].u) : Infinity;
      const real = s >= -1e-9 * (1 + Math.abs(L === Infinity ? s : L)) && s <= L * (1 + 1e-12); // inside this segment
      if ((!real && !(j === S.length || (j === 0 && i >= 0))) || !(Math.abs(s) + half < 1e6 * Math.max(1, a)))
        continue; // virtual: object or image space only; beyond 1e6 a (either line): at infinity
      const near = 1e-5 * Math.max(1, a, isFinite(L) ? Math.abs(L) : Math.abs(s));
      if ((j === i + 1 && Math.abs(s) < near) || (j === i && Math.abs(s - L) < near)) continue; // the plane itself, either side of it
      const pt = add(F[j].p, F[j].u, s); // a virtual image only seen through plain planes is one already found
      if (!real && pts.some(q => same(pt, q))) continue;
      // magnification: where the off-axis points land, in this segment's (carried) frame
      const Mm = P.map(c => mix(g, c, s)); // columns: the images of unit offsets along the plane's two axes
      const dm = det2(Mm);
      const tr = Mm[0][0] + Mm[1][1];
      const rot = (Math.atan2(Mm[0][1] - Mm[1][0], tr) * 180) / Math.PI;
      const flip = Math.abs(rot) > 90;
      const c = {
        j,
        s,
        virtual: !real,
        m: (flip ? -1 : 1) * Math.sqrt(Math.abs(dm)),
      };
      if (same(pt, pts[0]) && Math.abs(c.m - 1) < 1e-6) continue; // the plane itself, through optics of no length
      pts.push(pt);
      const r = flip ? rot - Math.sign(rot) * 180 : rot;
      if (Math.abs(r) > 0.05) c.rot = r;
      if (half > 1e-6 * Math.max(1, a, Math.abs(s))) c.astig = disc < 0 ? [s, s] : [s - half, s + half];
      out.push(c);
    }
    return out;
  }

  // ── Wavelengths. A refracting row's n is its index at the primary wavelength λ0; how it changes with wavelength is set
  // by the row's Sellmeier terms (row.sell, a catalogue glass's or crystal's: see sellN) if it has them, else by an Abbe
  // number (row.abbe, at the d line: (n_d − 1)/(n_F − n_C)) through a two-term Cauchy law n = A + B/λ². Rows with neither
  // don't disperse. A grating (row.lines) disperses too.
  const LF = 0.4861327; // µm: the F, d and C lines
  const LD = 0.5875618;
  const LC = 0.6562725;
  /** Index at wavelength lam (µm) of a medium with index n at lam0 and Abbe number abbe (0 or none: no dispersion). */
  const nAt = (n, abbe, lam, lam0) =>
    !abbe || n === 1 || lam === lam0
      ? n
      : n + ((n - 1) / abbe / (LF ** -2 - LC ** -2)) * (lam ** -2 - lam0 ** -2);
  /** Index at lam (µm) by Sellmeier terms c = [B1, C1, B2, C2, …]: n² = 1 + Σ B λ² / (λ² − C), C in µm² (OpticStudio's
   *  Sellmeier 1, the form glass catalogues give). */
  const sellN = (c, lam) =>
    Math.sqrt(1 + c.reduce((s, B, i) => (i % 2 ? s : s + (B * lam * lam) / (lam * lam - c[i + 1])), 0));
  /** Index at lam of a medium with index n at lam0: moved as its Sellmeier terms sell move it (exact when n is theirs at
   *  lam0; an edited n keeps the glass's dispersion), else by its Abbe number (nAt). */
  const nLam = (n, abbe, sell, lam, lam0) =>
    sell && n !== 1 && lam !== lam0 ? n + sellN(sell, lam) - sellN(sell, lam0) : nAt(n, abbe, lam, lam0);
  /** Whether any row disperses (has Sellmeier terms or an Abbe number after a refracting surface into glass). */
  const dispersive = rows =>
    rows.some((r, i) => i && (r.lines || (r.type !== 'mirror' && (r.abbe || r.sell) && r.n !== 1)));
  /** Surfaces S (built at lam0, which sets where everything is) with the indices at wavelength lam: a ray traced through these
   *  takes the path that wavelength takes through the same optics. */
  function atWavelength(S, rows, lam, lam0) {
    if (lam === lam0 || !dispersive(rows)) return S;
    let nIn = S[0]?.nIn ?? 1; // (each surface's index before it too: a double pass goes back into it)
    let xIn = null; // (and the crystal before it: see hit in trace.js)
    const out = S.map((s, i) => {
      const r = rows[i + 1];
      const g = s.gk && { lam }; // (a grating diffracts by the wavelength)
      if (s.mirror) {
        const x = xIn && xIn !== s.xIn && { xIn, xOut: xIn };
        return g || x ? { ...s, ...g, ...x } : s; // (a plain mirror is the same surface)
      }
      const n = r.abbe || r.sell ? nLam(r.n, r.abbe, r.sell, lam, lam0) : s.n;
      // a crystal: both its indices at this wavelength (the ordinary one by its own terms or Abbe number)
      const xOut = s.xOut && { ...s.xOut, ne: n, no: nLam(r.no, r.abbeO, r.sellO, lam, lam0) };
      const same = n === s.n && nIn === s.nIn && !g && !xOut && !s.xIn;
      const q = same ? s : { ...s, n, nIn, ...g, xIn: xIn ?? s.xIn, xOut: xOut ?? s.xOut };
      if (xOut) q.no = xOut.no;
      nIn = n;
      xIn = xOut ?? null;
      return q;
    });
    return Object.assign(out, { beam: S.beam, ap: S.ap, dp: S.dp });
  }

  /** The first surface after which another wavelength's light (surfaces Sl: atWavelength) visibly parts from the reference's
   *  (S): where some field's chief ray (or, should an aperture stop that, a ray half way out the pupil) leaves in a direction
   *  more than tol (rad) from the reference's. −1: nowhere (a lens's colour shifts the focus but hardly turns the beam; a
   *  grating or a prism turns it). */
  function partsFrom(S, Sl, fields = [0], tol = 1e-3) {
    if (Sl === S) return -1;
    const h = (S.ap ?? 1) / 2;
    const pupil = [
      [0, 0],
      [0, h],
      [0, -h],
      [h, 0],
      [-h, 0],
    ];
    const pairs = fields.flatMap(f => pupil.map(([x, y]) => [trace(S, x, y, f), trace(Sl, x, y, f)]));
    return S.findIndex((_, i) =>
      pairs.some(([a, b]) => a[i] && b[i] && Math.hypot(...add(a[i].u, b[i].u, -1)) > tol),
    );
  }

  /** Rays on demand, as extensions trace them (their ctx.trace and ctx.plane): through rows' optics at the primary
   *  wavelength, or at any other λ (µm) through the same optics (atWavelength, each kept once made). A field is a number (y)
   *  or a pair [x, y].
   *  trace(f, px, py, lam?, i?): the ray from pupil point (px, py), its state at the start and after each surface it
   *    reaches ({ p, u, n, L, loc }; loc: where it hit that surface, in its own x, y); with i, only the state after surface
   *    i (null if lost before).
   *  plane(j, s, f, px, py, lam?): the ray on the plane s mm along axis segment j (0: pupil to the first surface; k: after
   *    surface k − 1), across the axis: { x, y, dx, dy, dz, index, L }, direction cosines in the plane's own x, y axes (as
   *    toPlane measures positions); null if lost before it. */
  function rayAccess(rows) {
    const S = Optics.build(rows);
    const AX = [{ p: [0, 0, 0], u: [0, 0, 1] }, ...S.map(s => ({ p: s.P, u: s.uOut }))];
    const lam0 = rows[0].lam ?? 0.55; // (as build: what the optics are placed by)
    const at = new Map();
    const Sl = l => {
      if (l == null || l === lam0) return S;
      if (!at.has(l)) at.set(l, atWavelength(S, rows, l, lam0));
      return at.get(l);
    };
    const ray = (f, px, py, l) => [start(px, py, f, S.beam), ...trace(Sl(l), px, py, f)];
    const state = q => q && { p: q.p, u: q.u, n: q.n, L: q.L, loc: q.loc ?? null };
    return {
      S,
      /** spots(j, s, lams, fields, n, i?, opt?): spotsVsLam's spots on the plane s mm along segment j (as plane()), or with
       *  i on surface i itself (its own x, y), for the pupil grid n across; with directions, so opt.diff can be had. */
      spots: (j, s, lams, fields, n, i = null, opt = {}) => {
        const u = AX[j].u;
        const Q = add(AX[j].p, u, s);
        const F = axesAcross(u);
        const nd = (q, d) => [...d.map(v => v * Math.abs(q.n))];
        const on =
          i == null
            ? r => {
                if (!(r.length > j)) return null;
                const [q] = toPlane([r[j]], Q, u, F);
                return [...q.xy, ...nd(q, acrossAxes(q.u, u, F))];
              }
            : r => {
                const h = r[i + 1];
                return h?.loc ? [h.loc[0], h.loc[1], ...nd(h, toL(S[i], h.u).slice(0, 2))] : null;
              };
        return spotsVsLam(S, rows, lams, fields, rows[0].ap, n, on, lam0, opt);
      },
      trace: (f, px, py, l, i) => {
        const r = ray(f, px, py, l);
        return i == null ? r.map(state) : (state(r[i + 1]) ?? null);
      },
      plane: (j, s, f, px, py, l) => {
        const r = ray(f, px, py, l);
        if (!(j >= 0 && r.length > j)) return null;
        const u = AX[j].u;
        const [ex, ey] = axesAcross(u) ?? [
          [1, 0, 0],
          [0, u[2], -u[1]],
        ];
        const [q] = toPlane([r[j]], add(AX[j].p, u, s), u);
        return {
          x: q.xy[0],
          y: q.xy[1],
          dx: dot(q.u, ex),
          dy: dot(q.u, ey),
          dz: dot(q.u, u),
          index: q.n,
          L: q.L,
        };
      },
    };
  }

  /** A vector v (a ray's direction, say) in the x, y axes of the plane across u, as toPlane measures positions there. */
  const acrossAxes = (v, u, F = axesAcross(u)) =>
    F ? [dot(v, F[0]), dot(v, F[1])] : [v[0], dot(v, [0, u[2], -u[1]])];

  /** A Gaussian of σ sb (in bins) convolved with n values of a, at a[o + k·st] (k < n): in place. */
  function smooth(a, o, n, st, sb) {
    const m = Math.ceil(4 * sb);
    const k = Array.from({ length: 2 * m + 1 }, (_, t) => Math.exp(-0.5 * ((t - m) / sb) ** 2));
    const v = Array.from({ length: n }, (_, b) => a[o + b * st]);
    for (let b = 0; b < n; b++) {
      let s = 0;
      for (let t = Math.max(0, b - m); t <= Math.min(n - 1, b + m); t++) s += v[t] * k[t - b + m];
      a[o + b * st] = s;
    }
  }
  const SIG = 2 * Math.sqrt(2 * Math.LN2); // FWHM / σ of a Gaussian
  /** Kernel density bandwidth for evenly spread rays: two thirds of Silverman's rule (in d dimensions: σ n^(−1/(d+4)),
   *  1.06 σ n^(−1/5) in one), σ the smaller of the spread and the interquartile range's (an outlier doesn't widen it). */
  function bandwidth(u, d = 1) {
    const m = u.reduce((a, v) => a + v, 0) / u.length;
    const sd = Math.sqrt(u.reduce((a, v) => a + (v - m) ** 2, 0) / u.length);
    const w = [...u].sort((a, b) => a - b);
    const q = p => {
      const x = p * (w.length - 1);
      const i = Math.floor(x);
      return w[i] + (x - i) * (w[Math.min(i + 1, w.length - 1)] - w[i]);
    };
    const s = Math.min(sd, (q(0.75) - q(0.25)) / 1.349) || sd;
    return (d === 1 ? 0.6 : 2 / 3) * s * u.length ** (-1 / (d + 4));
  }
  /** Full width at half maximum of the profile of 1D positions u (equal weights; a line spread function) convolved with a
   *  Gaussian of σ sk (mm): between its outermost half-maximum crossings, interpolated linearly. Binned at most 2000
   *  across: a spread much wider than the kernel is resolved to 1/2000 of itself. 0 without a kernel. */
  function fwhm1(u, sk) {
    if (!(sk > 0)) return 0;
    const lo = Math.min(...u) - 4 * sk;
    const hi = Math.max(...u) + 4 * sk;
    const h = Math.max((hi - lo) / 2000, sk / 16);
    const nb = Math.ceil((hi - lo) / h) + 1;
    const a = new Float64Array(nb);
    for (const v of u) a[Math.min(nb - 1, Math.floor((v - lo) / h))]++;
    smooth(a, 0, nb, 1, sk / h);
    const half = Math.max(...a) / 2;
    let i = 0;
    let j = nb - 1;
    while (a[i] < half) i++;
    while (a[j] < half) j--;
    const x = b => lo + (b + 0.5) * h;
    const left = i === 0 ? x(i) : x(i - 1) + ((half - a[i - 1]) / (a[i] - a[i - 1])) * h;
    const right = j === nb - 1 ? x(j) : x(j) + ((a[j] - half) / (a[j] - a[j + 1])) * h;
    return right - left;
  }
  /** fwhm1's measure without its bins: the outermost half-maximum crossings of the exact kernel density Σ exp(−(t − u)²/2s²)
   *  (its peak by Newton on f′, the crossings by Newton kept inside the grid cell that brackets them, step ≤ s/2), each to
   *  machine precision, so it is smooth in u: what an optimizer's finite differences need (fwhm1's bins make it jump as a
   *  ray crosses one). 0 without a kernel. */
  function fwhmKDE(u, s) {
    if (!(s > 0) || !u.length) return 0;
    const q = 1 / (s * s);
    const f = t => {
      let a = 0;
      for (const v of u) a += Math.exp(-0.5 * (t - v) ** 2 * q);
      return a;
    };
    const fd = t => {
      let [a, b, c] = [0, 0, 0];
      for (const v of u) {
        const x = t - v;
        const e = Math.exp(-0.5 * x * x * q);
        a += e;
        b -= x * q * e;
        c += (x * x * q - 1) * q * e;
      }
      return [a, b, c];
    };
    const lo = Math.min(...u) - 4 * s;
    const hi = Math.max(...u) + 4 * s;
    const m = Math.ceil((hi - lo) / (s / 2));
    const h = (hi - lo) / m;
    const g = Array.from({ length: m + 1 }, (_, i) => f(lo + i * h));
    const k = g.indexOf(Math.max(...g));
    let tp = lo + k * h;
    for (let it = 0; it < 60; it++) {
      const [, f1, f2] = fd(tp);
      const tn = tp - f1 / f2;
      if (!(f2 < 0) || !(Math.abs(tn - (lo + k * h)) < h)) break; // (stays in the cells either side)
      const done = Math.abs(tn - tp) <= 1e-15 * (Math.abs(tp) + s);
      tp = tn;
      if (done) break;
    }
    const half = Math.max(f(tp), g[k]) / 2;
    const root = (a, b) => {
      let up = f(a) < half; // (rising from a to b)
      let t = (a + b) / 2;
      for (let it = 0; it < 200; it++) {
        const [F, F1] = fd(t);
        if (F < half === up) a = t;
        else b = t;
        let tn = t - (F - half) / F1;
        if (!(tn > a && tn < b)) tn = (a + b) / 2;
        const done = Math.abs(tn - t) <= 1e-15 * (Math.abs(t) + s) || b - a <= 1e-15 * (Math.abs(t) + s);
        t = tn;
        if (done) break;
      }
      return t;
    };
    const i = g.findIndex(v => v >= half);
    let j = m;
    while (g[j] < half) j--;
    const left = i > 0 ? root(lo + (i - 1) * h, lo + i * h) : lo;
    const right = j < m ? root(lo + j * h, lo + (j + 1) * h) : hi;
    return right - left;
  }
  /** The FWHM of a spot (2D points) convolved with a Gaussian of σ sx, sy (mm) along x, y: the diameter of the circle as
   *  large as the area where it is above half its peak (a round Gaussian's FWHM; an elliptical one's, the geometric mean of
   *  its two). Binned at most 128 across each way. 0 without a kernel. */
  function fwhm2(pts, sx, sy) {
    if (!(sx > 0 && sy > 0)) return 0;
    const ax = k => {
      const s = k ? sy : sx;
      const lo = Math.min(...pts.map(p => p[k])) - 4 * s;
      const hi = Math.max(...pts.map(p => p[k])) + 4 * s;
      const h = Math.max((hi - lo) / 128, s / 4);
      return { lo, h, n: Math.ceil((hi - lo) / h) + 1, s };
    };
    const [X, Y] = [ax(0), ax(1)];
    const a = new Float64Array(X.n * Y.n);
    for (const p of pts)
      a[
        Math.min(Y.n - 1, Math.floor((p[1] - Y.lo) / Y.h)) * X.n +
          Math.min(X.n - 1, Math.floor((p[0] - X.lo) / X.h))
      ]++;
    for (let r = 0; r < Y.n; r++) smooth(a, r * X.n, X.n, 1, X.s / X.h);
    for (let c = 0; c < X.n; c++) smooth(a, c, Y.n, X.n, Y.s / Y.h);
    let top = 0;
    for (const v of a) if (v > top) top = v;
    let m = 0;
    for (const v of a) if (v >= top / 2) m++;
    return 2 * Math.sqrt((m * X.h * Y.h) / Math.PI);
  }
  /** The diffraction-limited widths taken with the geometric ones: a uniformly filled round pupil's line spread function,
   *  FWHM 0.5008 λ/NA (along one direction, NA the beam's along it), and its Airy core, FWHM 0.5145 λ/NA; each convolved
   *  as the Gaussian of the same FWHM. (A perfect grating spectrograph then reaches R ≈ m N, the grating's own limit.) */
  const DIFF_LINE = 0.5008;
  const DIFF_SPOT = 0.5145;

  /** Spot sizes against wavelength: at each λ (µm) of lams, for each field, the pupil grid (radius a, n × n) traced through
   *  the same optics at that wavelength (atWavelength; the optics placed by lam0) and measured where `on` takes each ray
   *  (its states, [start, ...after each surface], → a point [x, y], or null where it doesn't get there; [x, y, dx, dy] to
   *  give its optical direction cosines too, n times the direction's components along x and y, which diffraction needs):
   *  spot() of the points (centroid, RMS radius, RMS spreads in x and y) and how many there were, or null with fewer than
   *  two. The centroid and RMS sizes (and re) are by Gaussian quadrature (quadSpot: exact, quad true) when its rays all get
   *  there, else the grid's; the profiles are always the grid's. Options:
   *    disp: the linear dispersion D (mm/µm, [x, y]: how far the chief ray's point walks per µm, from λ ± 10⁻⁴ λ; the grid's
   *      centroid where the chief ray is lost), its direction e and the RMS spread along it, re;
   *    fwhm: the full widths at half maximum to measure from the spot's own profile (not from its RMS): 'x', 'y', 'e' (the
   *      line spread function along x, y, the dispersion) and 'r' (the round spot's, fwhm2) → fw { x, y, e, r }. The rays'
   *      scatter is smoothed by a kernel density estimate's bandwidth (rays evenly spread over the pupil: a uniformly
   *      filled defocused line, FWHM √3 ρ, comes out about 1% wide);
   *    diff: with diffraction (needs the directions): each profile also convolved with its diffraction-limited spread
   *      (DIFF_LINE, DIFF_SPOT), for NA the beam's along that direction (half the spread of the optical direction cosines);
   *      wd the diffraction widths alone, fg the 1D ones without diffraction. With directions, na: the NAs. */
  function spotsVsLam(S, rows, lams, fields, a, n, on, lam0 = rows[0].lam ?? 0.55, opt = {}) {
    const pts = Optics.grid(a, n);
    const ws = opt.fwhm ?? [];
    const go = (Sl, f) =>
      pts.map(([x, y]) => on([start(x, y, f, S.beam), ...trace(Sl, x, y, f)])).filter(Boolean);
    return lams.map(l => {
      const Sl = atWavelength(S, rows, l, lam0);
      const Sd = opt.disp && [-1, 1].map(k => atWavelength(S, rows, l * (1 + k * 1e-4), lam0));
      return fields.map(f => {
        const xy = go(Sl, f);
        if (xy.length < 2) return null;
        // the sizes by Gaussian quadrature when its rays all get there (exact), else the grid's; profiles from the grid
        const q = quadSpot(Sl, f, a, on);
        const sp = { ...spot(xy), n: xy.length };
        if (q) Object.assign(sp, { cx: q.cx, cy: q.cy, rms: q.rms, rx: q.rx, ry: q.ry, quad: true });
        const [qp, qw] = q ? [q.pts, q.w] : [xy, xy.map(() => 1)];
        let e = null;
        if (opt.disp) {
          const c = Sd.map(Sk => {
            const p = on([start(0, 0, f, S.beam), ...trace(Sk, 0, 0, f)]);
            if (p) return p;
            const q = go(Sk, f);
            return q.length && [spot(q).cx, spot(q).cy];
          });
          if (c.every(Boolean)) {
            sp.D = [0, 1].map(k => (c[1][k] - c[0][k]) / (2e-4 * l));
            const m = Math.hypot(...sp.D);
            if (m > 1e-9) {
              e = sp.D.map(v => v / m);
              sp.e = e;
              sp.re = Math.sqrt(
                qp.reduce((s, p, k) => s + qw[k] * ((p[0] - sp.cx) * e[0] + (p[1] - sp.cy) * e[1]) ** 2, 0) /
                  qw.reduce((s, v) => s + v, 0),
              );
            }
          }
        }
        if (!ws.length) return sp;
        const along = { x: [1, 0], y: [0, 1], e };
        const dirs = xy.every(p => p.length > 3); // (the NAs: with directions; diffraction: asked for too)
        const diff = opt.diff && dirs;
        const naOf = v => {
          const c = xy.map(p => p[2] * v[0] + p[3] * v[1]);
          return (Math.max(...c) - Math.min(...c)) / 2;
        };
        const lmm = l * 1e-3;
        sp.fw = {};
        if (dirs) sp.na = {};
        if (diff) [sp.wd, sp.fg] = [{}, {}];
        for (const w of ws) {
          if (w === 'r') {
            const bx = bandwidth(
              xy.map(p => p[0]),
              2,
            );
            const by = bandwidth(
              xy.map(p => p[1]),
              2,
            );
            let [dx, dy] = [0, 0];
            if (dirs) [sp.na.x, sp.na.y] = [naOf([1, 0]), naOf([0, 1])];
            if (diff) {
              [dx, dy] = [sp.na.x, sp.na.y].map(v => (v > 0 ? (DIFF_SPOT * lmm) / v : 0));
              sp.wd.r = Math.sqrt(dx * dy);
            }
            sp.fw.r = fwhm2(xy, Math.hypot(bx, dx / SIG), Math.hypot(by, dy / SIG));
            continue;
          }
          const v = along[w];
          if (!v) continue;
          const u = xy.map(p => p[0] * v[0] + p[1] * v[1]);
          const bw = bandwidth(u);
          let d = 0;
          if (dirs) sp.na[w] = naOf(v);
          if (diff) {
            d = sp.na[w] > 0 ? (DIFF_LINE * lmm) / sp.na[w] : 0;
            sp.wd[w] = d;
            sp.fg[w] = fwhm1(u, bw);
          }
          sp.fw[w] = fwhm1(u, Math.hypot(bw, d / SIG));
        }
        return sp;
      });
    });
  }

  // ── Surface sag and aspheric departure ─────────────────────────────────────────────────────────────────────────────
  // As OpticStudio's Surface Sag (map and cross-sections, with a best-fit sphere removed) and CODE V's aspheric departure
  // (from a best-fit sphere, or through the vertex and edge): the surface sampled over its clear aperture, in its own frame
  // (x, and y about the segment centre, as a hit's loc; sag along the parent's axis). Departures are taken normal to the
  // reference, + where the surface lies further along the local z. References:
  //   bfs    the sphere of least RMS departure, free in radius and placement (an off-axis segment's own, not its parent's)
  //   edge   the sphere tangent at the aperture centre through its rim (the mean of the rim's curvatures from the centre: on
  //          axis, CODE V's vertex-and-edge sphere)
  //   para   the paraboloid of least RMS departure, free in vertex radius and pose: an off-axis parabola for a segment
  //   oap    the conic of least RMS departure, free in vertex radius, conic constant and pose: the best-fit off-axis conic
  //          (what a freeform departs from as made: the manufacturing number)
  //   base   the surface's own conic (R, k) without its terms or toroidal sweep: what the terms add
  //   ff     the surface without its freeform: the freeform alone (its sag, along the parent's axis)

  /** Rotate v about axis vector w by |w| radians (Rodrigues). */
  const spin = (v, w) => {
    const a = Math.hypot(...w);
    if (!a) return v;
    const k = w.map(x => x / a);
    const [c, s] = [Math.cos(a), Math.sin(a)];
    return add(
      add(
        v.map(x => x * c),
        cross(k, v),
        s,
      ),
      k,
      dot(k, v) * (1 - c),
    );
  };
  /** Solve the small system A x = b (Gaussian elimination, partial pivoting). */
  function solveN(A, b) {
    const m = b.length;
    const M = A.map((r, i) => [...r, b[i]]);
    for (let i = 0; i < m; i++) {
      let p = i;
      for (let r = i + 1; r < m; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
      [M[i], M[p]] = [M[p], M[i]];
      for (let r = 0; r < m; r++)
        if (r !== i && M[i][i]) {
          const f = M[r][i] / M[i][i];
          for (let c = i; c <= m; c++) M[r][c] -= f * M[i][c];
        }
    }
    return M.map((r, i) => r[m] / r[i]);
  }
  /** Levenberg–Marquardt: θ minimising Σ res(θ)² from θ0, forward differences of steps h. */
  function levmar(res, θ0, h, iters = 80) {
    let θ = θ0.slice();
    let r = res(θ);
    const ss = v => v.reduce((a, x) => a + x * x, 0);
    let E = ss(r);
    let lam = 1e-3;
    for (let it = 0; it < iters && E > 0; it++) {
      const J = h.map((hk, k) => {
        const t = θ.slice();
        t[k] += hk;
        return res(t).map((v, i) => (v - r[i]) / hk);
      });
      const A = J.map(a => J.map(b => a.reduce((s, x, i) => s + x * b[i], 0)));
      const g = J.map(a => a.reduce((s, x, i) => s + x * r[i], 0));
      let ok = false;
      for (let tries = 0; tries < 12 && !ok; tries++) {
        const d = solveN(
          A.map((row, i) => row.map((v, j) => v + (i === j ? lam * (v || 1e-30) : 0))),
          g.map(v => -v),
        );
        const θn = θ.map((v, k) => v + d[k]);
        const rn = res(θn);
        const En = ss(rn);
        if (En < E) {
          ok = true;
          const done = E - En < 1e-9 * E;
          [θ, r, E] = [θn, rn, En];
          lam = Math.max(lam / 4, 1e-12);
          if (done) return θ;
        } else lam *= 6;
      }
      if (!ok) break;
    }
    return θ;
  }
  /** Normal departure of local point p from the conic (curvature κ, constant k) whose vertex is O, axes X, Y, Z. */
  function offConic(p, { O, X, Y, Z, κ, k }) {
    const v = add(p, O, -1);
    const [x, y, z] = [dot(v, X), dot(v, Y), dot(v, Z)];
    const r2 = x * x + y * y;
    const sl = 2 * Optics.dsag(κ, k, r2) * Math.sqrt(r2);
    return (z - sag(κ, k, r2)) / Math.sqrt(1 + sl * sl);
  }

  /** Sag and aspheric departure of built surface s over an aperture: { ap, apX } (a radius, or half-widths apX × ap) about
   *  `at` ([x, y] in loc coordinates; default its centre), from reference `ref` ('bfs', 'edge', 'para', 'oap', 'base', 'ff'; see above),
   *  on an n × n grid ('oap': k too, fit.k; 'ff': the freeform alone, its sag). Returns { u, v (the grid's loc x and y, from `at`), sag, dep (n rows of n: z − z(centre), departure;
   *  NaN off the aperture), cuts { x, y: { t, sag, dep } } (through the centre), fit (the reference: R; a paraboloid's oad,
   *  its axis's distance from the centre, and tilt, its axis's angle to the parent's, deg; a best-fit sphere's centre, off
   *  the centre's normal), pv, rms (departure, about its mean), slope (the largest departure gradient, rad), sagPV }; null
   *  for a segment placed by its normal angle or a paraxial lens. */
  function sagMap(s, { ap, apX = 0, at = [0, 0], ref = 'bfs', n = 65 } = {}) {
    if (s.seg || s.para || !(ap > 0)) return null;
    const rect = apX > 0;
    const [hx, hy] = rect ? [apX, ap] : [ap, ap];
    const inside = (u, v) =>
      rect ? Math.abs(u) <= hx && Math.abs(v) <= hy : u * u + v * v <= ap * ap * (1 + 1e-12);
    const pt = (u, v) => {
      const x = at[0] + u;
      const y = s.d + at[1] + v;
      return [x, y, Optics.sagXY(s, x, y)];
    };
    const P0 = pt(0, 0);
    const [zx, zy] = Optics.slopeXY(s, P0[0], P0[1]);
    const N0 = unit([-zx, -zy, 1]);
    // the tangent frame at the centre: the local frame turned by the least rotation taking its z to the normal there
    const turn = (a, b) => {
      const w = cross(a, b);
      const sn = Math.hypot(...w);
      return sn ? w.map(v => (v / sn) * Math.atan2(sn, dot(a, b))) : [0, 0, 0];
    };
    const w0 = turn([0, 0, 1], N0);
    const X0 = spin([1, 0, 0], w0);
    const Y0 = spin([0, 1, 0], w0);
    const fromT = q =>
      add(
        add(
          X0.map(v => v * q[0]),
          Y0,
          q[1],
        ),
        N0,
        q[2],
      ); // tangent coordinates → local
    const grid = m => Array.from({ length: m }, (_, i) => -1 + (2 * i) / (m - 1));
    const samples = m =>
      grid(m).flatMap(b => grid(m).flatMap(a => (inside(a * hx, b * hy) ? [pt(a * hx, b * hy)] : [])));
    const rimPts = rect
      ? grid(17).flatMap(t => [pt(t * hx, -hy), pt(t * hx, hy), pt(-hx, t * hy), pt(hx, t * hy)])
      : Array.from({ length: 72 }, (_, i) =>
          pt(ap * Math.cos((i * Math.PI) / 36), ap * Math.sin((i * Math.PI) / 36)),
        );
    // the sphere tangent at the centre through the rim: κ = 2h / |p − P0|² for each rim point, averaged
    const κE =
      rimPts.reduce((a, p) => {
        const d = add(p, P0, -1);
        return a + (2 * dot(d, N0)) / dot(d, d);
      }, 0) / rimPts.length;
    const H = Math.max(hx, hy);
    // A sphere, θ = [κ, piston, αx, αy]: tangent at the centre, turned about it by α (about X0, Y0), moved along N0.
    // A paraboloid, θ = [κ, hx, hy, piston, αx, αy]: its point (hx, hy) (off its axis; the azimuth clocks it) put on the
    // centre (moved along N0) with its normal there along N0 turned by α, by the least rotation. So each parameter is its
    // own shape (power; astigmatism and coma; tilt; piston), as rigid tilts and sideways moves of a paraboloid are not.
    const sphere = θ => {
      const w = add(
        X0.map(x => x * θ[2]),
        Y0,
        θ[3],
      );
      return { O: add(P0, N0, θ[1]), X: spin(X0, w), Y: spin(Y0, w), Z: spin(N0, w), κ: θ[0], k: 0 };
    };
    // (an off-axis conic, θ[6] its k: the same with the conic's own sag and normal at (hx, hy))
    const paraboloid = ([κ, hx, hy, pz, ax, ay, k = -1]) => {
      const r2 = hx * hx + hy * hy;
      const sl = 2 * Optics.dsag(κ, k, r2);
      const Q = [hx, hy, k === -1 ? (κ * r2) / 2 : sag(κ, k, r2)];
      const w = turn(unit([-sl * hx, -sl * hy, 1]), spin([0, 0, 1], [ax, ay, 0]));
      const [X, Y, Z] = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ].map(e => fromT(spin(e, w)));
      const O = add(add(add(add(P0, N0, pz), X, -Q[0]), Y, -Q[1]), Z, -Q[2]);
      return { O, X, Y, Z, κ, k };
    };
    const parentF = { O: [0, 0, 0], X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
    let R; // the reference: a conic posed in the local frame
    const fit = {};
    if (ref === 'ff') {
      R = null; // (the freeform's own sag: see depAt)
    } else if (ref === 'base') {
      R = { ...parentF, κ: s.c, k: s.k };
      fit.R = s.c ? 1 / s.c : Infinity;
      fit.k = s.k;
    } else if (ref === 'edge') {
      R = sphere([κE, 0, 0, 0]);
      fit.R = κE ? 1 / κE : Infinity;
    } else {
      const oap = ref === 'oap';
      const para = ref === 'para' || oap;
      const pose = para ? paraboloid : sphere;
      // from the surface's own parent (where the centre lies on it) or the sphere through the rim; fitted on a coarse grid,
      // then on the grid reported on (so its RMS there is the least). An off-axis conic from the paraboloid that fits best.
      let θ0 = para ? [s.c, P0[0], P0[1], 0, 0, 0] : [κE, 0, 0, 0];
      let h = para
        ? [1e-6 / (H * H), 1e-6, 1e-6, 1e-7, 1e-7 / H, 1e-7 / H]
        : [1e-6 / (H * H), 1e-7, 1e-7 / H, 1e-7 / H];
      if (oap) {
        const res0 = F => t => F.map(p => offConic(p, pose(t))).map(v => (isFinite(v) ? v : 1e3));
        θ0 = [...levmar(res0(samples(Math.min(n, 25))), θ0, h), -1];
        h = [...h, 1e-4];
      }
      const res = F => t => F.map(p => offConic(p, pose(t))).map(v => (isFinite(v) ? v : 1e3));
      const θ = levmar(res(samples(n)), levmar(res(samples(Math.min(n, 25))), θ0, h), h, 8);
      R = pose(θ);
      fit.R = θ[0] ? 1 / θ[0] : Infinity;
      if (oap) fit.k = θ[6];
      if (para) {
        const v = add(P0, R.O, -1);
        fit.oad = Math.hypot(dot(v, R.X), dot(v, R.Y));
        fit.tilt = (Math.acos(Math.min(1, Math.abs(R.Z[2]))) * 180) / Math.PI;
      } else if (isFinite(fit.R)) {
        const C = add(R.O, R.Z, fit.R);
        const d = add(C, P0, -1);
        fit.centre = [dot(d, X0), dot(d, Y0)];
      }
    }
    const depAt = R ? p => offConic(p, R) : p => Optics.ffAt(s, p[0], p[1])[0];
    const u = grid(n).map(a => a * hx);
    const v = grid(n).map(b => b * hy);
    const sagG = v.map(y => u.map(x => (inside(x, y) ? pt(x, y)[2] - P0[2] : NaN)));
    const depG = v.map(y => u.map(x => (inside(x, y) ? depAt(pt(x, y)) : NaN)));
    const vals = depG.flat().filter(Number.isFinite);
    const mean = vals.reduce((a, x) => a + x, 0) / vals.length;
    const sv = sagG.flat().filter(Number.isFinite);
    let slope = 0;
    for (let j = 1; j < n - 1; j++)
      for (let i = 1; i < n - 1; i++) {
        const [a, b, c, d] = [depG[j][i - 1], depG[j][i + 1], depG[j - 1][i], depG[j + 1][i]];
        if ([a, b, c, d].every(Number.isFinite))
          slope = Math.max(
            slope,
            Math.hypot((b - a) / (u[i + 1] - u[i - 1]), (d - c) / (v[j + 1] - v[j - 1])),
          );
      }
    const cut = (m, along) => {
      const t = grid(m).map(a => a * (along ? hy : hx));
      const ps = t.map(q => (along ? pt(0, q) : pt(q, 0)));
      return { t, sag: ps.map(p => p[2] - P0[2]), dep: ps.map(depAt) };
    };
    return {
      u,
      v,
      sag: sagG,
      dep: depG,
      cuts: { x: cut(129, 0), y: cut(129, 1) },
      fit,
      pv: Math.max(...vals) - Math.min(...vals),
      rms: Math.sqrt(vals.reduce((a, x) => a + (x - mean) ** 2, 0) / vals.length),
      slope,
      sagPV: Math.max(...sv) - Math.min(...sv),
      ref,
    };
  }

  Object.assign(Optics, {
    sagMap,
    quadSpot,
    spotsVsLam,
    fwhm1,
    fwhm2,
    fwhmKDE,
    bandwidth,
    acrossAxes,
    rayAccess,
    partsFrom,
    spot,
    na,
    toPlane,
    axesAcross,
    lstsq,
    wavefront,
    wavefrontAt,
    fitWave,
    curv,
    tangent,
    angle,
    secant,
    wavefrontIn,
    inFocus,
    stigmatic,
    bestFocus,
    efl,
    pastEquator,
    conjugates,
    axisFrames,
    nAt,
    sellN,
    nLam,
    dispersive,
    atWavelength,
    LINES: { F: LF, d: LD, C: LC },
  });
  if (typeof module === 'object') module.exports = Optics;
})(typeof module === 'object' ? require('./trace.js') : globalThis.Optics);
