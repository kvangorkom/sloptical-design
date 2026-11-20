"""Resolving power: R = λ / Δλ against wavelength at a plane after a grating. (A Sloptical Design extension.)

Two wavelengths are told apart when their images on the detector are about a line width apart. At each wavelength λ of
the range this tab traces the pupil grid (each field, through the same optics: the grating diffracts it by its own λ, the
glasses take their own indices) to this plane, and finds:
  - the linear dispersion dx/dλ (mm/µm): how far the chief ray's image walks per µm, from λ ± a little. Its direction is the
    dispersion direction, e (a grating's smile and a tilted detector turn it with field and wavelength: each is its own);
  - the line width W across it: the spot's line spread function along e (the ray hits projected on e, a histogram) and its
    full width at half maximum. 'measured FWHM' measures that profile itself; 'Gaussian (2.355 × RMS)' takes the Gaussian with the same RMS
    width. With diffraction (the default) the profile is convolved with the diffraction-limited line spread function of
    the beam's numerical aperture along e (NA_e: half the spread of the rays' direction cosines along e, times the index),
    taken as the Gaussian of the same FWHM, 0.5008 λ / NA_e (a uniformly filled round pupil's; a perfect spectrograph
    then gets R ≈ m N, the grating's own limit, for N lines across the beam). Without it a perfect image has no width and
    R is infinite; the profile is then smoothed only by a kernel density estimate's bandwidth (two thirds of Silverman's
    rule: the grid's rays are evenly spread, not random), so its half maximum is found among the rays' scatter (a
    uniformly filled defocused line, FWHM √3 ρ, comes out about 1% wide).
Then Δλ = W / |dx/dλ| and R = λ / Δλ. The image is that of a point on each field: a slit's own width (its image through the
spectrograph) widens the line further and isn't included. On an optic's popup the plane is that surface itself (a tilted
detector's own x, y: the spot and the dispersion are both measured there); on a beam's, the plane across the axis there.
Its values (R and Δλ at the primary wavelength, R's least over the range, the dispersion) can be watched.
"""
import math

NAME = "Resolving power"
DESCRIPTION = "Spectral resolving power R = λ/Δλ against wavelength: Δλ is the line's FWHM along the dispersion over the linear dispersion"
TARGETS = ["beam", "surface"]
AFTER = "grating"  # the tab shows only on planes after a grating
PARAMS = {
    "lmin": {"label": "from (µm, 0 = auto)", "type": "number", "default": 0},
    "lmax": {"label": "to (µm, 0 = auto)", "type": "number", "default": 0},
    "samples": {"label": "samples", "type": "number", "default": 21},
    "width": {"label": "width", "type": "choice", "options": ["measured FWHM", "Gaussian (2.355 × RMS)"],
              "default": "measured FWHM",
              "title": "measured FWHM: the line's own profile along the dispersion, between its half-maximum points. "
                       "Gaussian (2.355 × RMS): the FWHM of a Gaussian with the line's RMS width; the same for a Gaussian "
                       "line, narrower for a flat-topped one (defocus), wider for a sharp core with wings (aberration halos)."},
    "diffraction": {"label": "with diffraction", "type": "bool", "default": True},
    "rays": {"label": "rays across", "type": "number", "default": 31},
}
SIG = 2*math.sqrt(2*math.log(2))  # FWHM / σ of a Gaussian
DIFF = 0.5008                     # a round pupil's line spread function: FWHM = DIFF λ / NA
# (plain Python, no numpy: nothing to fetch, and a few hundred rays per wavelength are quick enough)


def _grid(a, n):
    """Pupil points: an n × n square grid clipped to the circle of radius a (as the app's spots)."""
    v = [a*(2*k/(n - 1) - 1) for k in range(n)] if n > 1 else [0.0]
    pts = [(x, y) for x in v for y in v if x*x + y*y <= a*a*(1 + 1e-9)]
    return [p[0] for p in pts], [p[1] for p in pts]


def _std(u):
    m = sum(u)/len(u)
    return math.sqrt(sum((v - m)**2 for v in u)/len(u))


def _iqr(u):
    """Interquartile range (linear interpolation between order statistics, as numpy's default)."""
    w = sorted(u)
    q = lambda p: (lambda x: w[int(x)] + (x - int(x))*(w[min(int(x) + 1, len(w) - 1)] - w[int(x)]))(p*(len(w) - 1))
    return q(0.75) - q(0.25)


def fwhm(u, sk):
    """Full width at half maximum of the line spread function of 1D ray positions u (equal weights) convolved with a
    Gaussian of σ sk: the outermost half-maximum crossings, interpolated linearly. (Binned at most 2000 across: a spread
    much wider than the kernel is resolved to 1/2000 of itself.)"""
    lo, hi = min(u) - 4*sk, max(u) + 4*sk
    h = max((hi - lo)/2000, sk/16)
    nb = int(math.ceil((hi - lo)/h)) + 1
    hist = [0.0]*nb
    for v in u:
        hist[min(nb - 1, int((v - lo)/h))] += 1
    m = int(math.ceil(4*sk/h))
    k = [math.exp(-0.5*(h*t/sk)**2) for t in range(-m, m + 1)]
    prof = [0.0]*nb
    for b, c in enumerate(hist):
        if c:
            for t in range(max(0, b - m), min(nb, b + m + 1)):
                prof[t] += c*k[t - b + m]
    half = max(prof)/2
    above = [b for b, v in enumerate(prof) if v >= half]
    i, j = above[0], above[-1]
    x = lambda b: lo + (b + 0.5)*h
    left = x(i) if i == 0 else x(i - 1) + (half - prof[i - 1])/(prof[i] - prof[i - 1])*h
    right = x(j) if j == nb - 1 else x(j) + (prof[j] - half)/(prof[j] - prof[j + 1])*h
    return right - left


def run(ctx):
    P = ctx["params"]
    get = lambda k: P.get(k, PARAMS[k]["default"])           # (settings saved before one was added: its default)
    tgt, a = ctx["target"], ctx["pupil"]["semi_diameter"]
    j, s = tgt["segment"], tgt["s"]
    S = ctx["surfaces"]
    if not any(q.get("lines") for q in S[:j]):
        return {"notes": ["No grating before this plane: nothing disperses the light here."]}
    on = tgt["kind"] == "surface"                              # measured on the surface itself (its own x, y)
    i = tgt.get("surface")

    lams = ctx["wavelengths_um"]
    lmin, lmax = float(get("lmin")), float(get("lmax"))
    auto = not (lmin > 0 and lmax > 0)
    if auto:
        lmin, lmax = min(lams), max(lams)
        if lmax - lmin < 1e-9*lmax:                            # one wavelength: ±2% about it
            lmin, lmax = 0.98*lmin, 1.02*lmax
    if lmax < lmin:
        lmin, lmax = lmax, lmin
    n = max(1, min(401, int(get("samples"))))
    L = [lmin + (lmax - lmin)*k/(n - 1) for k in range(n)] if n > 1 else [(lmin + lmax)/2]
    lam0 = ctx["wavelength_um"]
    if lmin <= lam0 <= lmax and min(abs(l - lam0) for l in L) > 1e-12:
        L = sorted(L + [lam0])                                 # (the primary wavelength's own values, for the watch)
    gaussian = "RMS" in str(get("width"))                        # (also the earlier names, "FWHM" and "2.355 × RMS")
    diff = bool(get("diffraction"))
    PX, PY = _grid(a, max(3, min(101, int(get("rays")))))

    def where(f, px, py, lam):
        """Per ray: its position on the plane (or the surface) and its direction on the plane, None where lost; and the
        index there."""
        pl = ctx.plane(j, s, f, px, py, lam)
        xy = [(q["x"], q["y"]) if q else None for q in pl]
        d = [(q["dx"], q["dy"]) if q else None for q in pl]
        nn = next((q["index"] for q in pl if q), 1.0)
        if on:                                                 # (on the surface: where they hit it, in its x, y)
            xy = [tuple(q["loc"]) if q and q.get("loc") else None for q in ctx.trace(f, px, py, lam, i)]
        return xy, d, nn

    def centre(f, lam, chief=True):
        """The chief ray's point (or, it lost, the grid's centroid)."""
        p = where(f, [0.0], [0.0], lam)[0][0] if chief else None
        if p is None:
            hits = [q for q in where(f, PX, PY, lam)[0] if q]
            p = (sum(q[0] for q in hits)/len(hits), sum(q[1] for q in hits)/len(hits)) if hits else None
        return p

    def at(f, lam):
        """{R, dl (nm), W (mm), Wg, Wd, D (mm/µm)} at wavelength lam for field f, or why it has none."""
        dl = 1e-4*lam
        ends = [centre(f, lam + e) for e in (-dl, dl)]
        if None in ends:
            return "lost"
        D = ((ends[1][0] - ends[0][0])/(2*dl), (ends[1][1] - ends[0][1])/(2*dl))   # the linear dispersion, mm/µm
        dm = math.hypot(*D)
        if dm < 1e-9:
            return "no dispersion"
        e = (D[0]/dm, D[1]/dm)
        xy, d, nn = where(f, PX, PY, lam)
        ok = [k for k in range(len(xy)) if xy[k] and d[k]]
        if len(ok) < 3:
            return "lost"
        u = [xy[k][0]*e[0] + xy[k][1]*e[1] for k in ok]       # the hits along the dispersion
        # the diffraction-limited width: from the beam's NA along the dispersion on the plane across the axis; on a tilted
        # surface it stretches as the dispersion does (both are the same sideways walk, projected on it)
        ep, stretch = e, 1.0
        if on:
            pl = [ctx.plane(j, s, f, 0.0, 0.0, lam + ee) for ee in (-dl, dl)]
            if None in pl:
                return "lost"
            Dp = ((pl[1]["x"] - pl[0]["x"])/(2*dl), (pl[1]["y"] - pl[0]["y"])/(2*dl))
            dpm = math.hypot(*Dp)
            if dpm > 1e-12:
                ep, stretch = (Dp[0]/dpm, Dp[1]/dpm), dm/dpm
        c = [d[k][0]*ep[0] + d[k][1]*ep[1] for k in ok]
        na = nn*(max(c) - min(c))/2
        Wd = DIFF*lam*1e-3/na*stretch if diff and na > 0 else 0.0
        sd = _std(u)
        if gaussian:
            Wg = SIG*sd
            W = math.hypot(Wg, Wd)
        else:
            bw = 0.6*min(sd, _iqr(u)/1.34)*len(u)**-0.2         # ⅔ Silverman's bandwidth: smooths the rays' scatter
            Wg = fwhm(u, bw) if bw > 0 else 0.0
            sk = Wd/SIG if diff else bw
            W = fwhm(u, sk) if sk > 0 else 0.0
        if not W > 1e-6*lam*1e-3/max(na, 1e-9):                # (round-off: a millionth of the diffraction width)
            return "a perfect image"
        dlam = W/dm                                            # µm
        return {"R": lam/dlam, "dl": dlam*1e3, "W": W, "Wg": Wg, "Wd": Wd, "D": dm}

    fields = ctx["fields"]
    unit = "°" if ctx["field_unit"] == "deg" else " mm"
    flabel = lambda f: (f"({f[0]:g}, {f[1]:g}){unit}" if isinstance(f, (list, tuple)) else f"{f:g}{unit}")
    series, res0, why = [], [], set()
    for f in fields:
        out = [at(f, lam) for lam in L]
        why |= {o for o in out if isinstance(o, str)}
        series.append({"x": L, "y": [o["R"] if isinstance(o, dict) else None for o in out], "label": flabel(f)})
        k0 = min(range(len(L)), key=lambda k: abs(L[k] - lam0))
        res0.append(out[k0] if abs(L[k0] - lam0) < 1e-12 and isinstance(out[k0], dict) else None)
    Rs = [y for sr in series for y in sr["y"] if y is not None]
    if not Rs and why == {"a perfect image"}:
        return {"notes": ["A perfect image has no geometric width: turn on diffraction to see R."]}
    if not Rs:
        return {"notes": ["No wavelength in the range reaches this plane with a width to measure"
                          + (f" ({', '.join(sorted(why))})." if why else ".")]}

    notes = [f"{'Gaussian (2.355 × RMS)' if gaussian else 'measured FWHM'} line width"
             + (", with diffraction" if diff else ", geometric only") + f"; {lmin:.4g}–{lmax:.4g} µm"
             + (" (the design's wavelengths)" if auto else "")]
    values = {"R, least over the range": min(Rs)}
    r0 = res0[0]
    if r0:
        notes.append(f"at {lam0:g} µm, field {flabel(fields[0])}: R {r0['R']:.4g}, Δλ {r0['dl']*1e3:.4g} pm, "
                     f"dispersion {1e3/r0['D']:.4g} nm/mm")
        notes.append(f"line width {r0['W']*1e3:.4g} µm (geometric {r0['Wg']*1e3:.4g}"
                     + (f", diffraction {r0['Wd']*1e3:.4g}" if diff else "") + ")")
        values.update({"R at the primary wavelength": r0["R"], "Δλ at the primary wavelength (pm)": r0["dl"]*1e3,
                       "dispersion (nm/mm)": 1e3/r0["D"], "line width (µm)": r0["W"]*1e3})
    if why - {"a perfect image"}:
        notes.append("not plotted where " + " or ".join(sorted(w for w in why if w != "a perfect image")))
    if "a perfect image" in why:
        notes.append("a perfect image has no geometric width: turn on diffraction")
    return {
        "series": series,
        "xlabel": "λ (µm)", "ylabel": "R = λ/Δλ",
        "ylim": [0, None],
        "values": values,
        "notes": notes,
    }
