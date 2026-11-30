"""Resolving power: R = λ / Δλ (or the spectral resolution Δλ itself) against wavelength at a plane after a grating. (A
Sloptical Design extension.)

Two wavelengths are told apart when their images on the detector are about a line width apart. At each wavelength λ of
the range this tab takes the app's own spot measures (ctx.spots: what a Spot tab plots as its size against wavelength,
"along the dispersion"), each field traced through the same optics (the grating diffracts it by its own λ, the glasses
take their own indices) to this plane:
  - the linear dispersion dx/dλ (mm/µm): how far the chief ray's image walks per µm, from λ ± a little. Its direction is the
    dispersion direction, e (a grating's smile and a tilted detector turn it with field and wavelength: each is its own);
  - the line width W across it: the spot's line spread function along e and its full width at half maximum. 'measured
    FWHM' measures that profile itself; 'Gaussian (2.355 × RMS)' takes the Gaussian with the same RMS width. With
    diffraction (the default) the profile is convolved with the diffraction-limited line spread function of the beam's
    numerical aperture along e (NA_e: half the spread of the rays' direction cosines along e, times the index), taken as
    the Gaussian of the same FWHM, 0.5008 λ / NA_e (a uniformly filled round pupil's; a perfect spectrograph then gets
    R ≈ m N, the grating's own limit, for N lines across the beam). Without it a perfect image has no width and R is
    infinite; the profile is then smoothed only by a kernel density estimate's bandwidth (rays evenly spread over the
    pupil: a uniformly filled defocused line, FWHM √3 ρ, comes out about 1% wide).
  - an extra blur (its FWHM: a detector's charge diffusion, seeing, a guiding error, …), added to W in quadrature. In the
    spot sizes' unit (File ▸ Options ▸ Units): a length on this plane, the same along every direction; or an angle on
    the sky, through the plate scale along e at each wavelength and field (|Jᵀ e|, J the image's walk per radian of field
    angle in x and y: a grating's anamorphic magnification is in it).
Then Δλ = W / |dx/dλ| and R = λ / Δλ; 'show' plots either. The image is that of a point on each field: a slit's own width
(its image through the spectrograph) widens the line further and isn't included. On an optic's popup the plane is that
surface itself (a tilted detector's own x, y: the spot, the dispersion and the NA are all measured there); on a beam's,
the plane across the axis there. Its values (R and Δλ at the primary wavelength, R's least over the range, the
dispersion) can be watched.
"""
import math

NAME = "Resolving power"
DESCRIPTION = "Spectral resolving power R = λ/Δλ (or Δλ) against wavelength: Δλ is the line's FWHM along the dispersion over the linear dispersion"
TARGETS = ["beam", "surface"]
AFTER = "grating"  # the tab shows only on planes after a grating
PARAMS = {
    "show": {"label": "show", "type": "choice", "options": ["resolving power R", "spectral resolution Δλ"],
             "default": "resolving power R",
             "title": "R = λ/Δλ, or Δλ itself: the smallest wavelength difference told apart (the line width over the "
                      "linear dispersion)"},
    "lmin": {"label": "from (µm, 0 = auto)", "type": "number", "default": 0},
    "lmax": {"label": "to (µm, 0 = auto)", "type": "number", "default": 0},
    "samples": {"label": "samples", "type": "number", "default": 21},
    "width": {"label": "width", "type": "choice", "options": ["measured FWHM", "Gaussian (2.355 × RMS)"],
              "default": "measured FWHM",
              "title": "measured FWHM: the line's own profile along the dispersion, between its half-maximum points. "
                       "Gaussian (2.355 × RMS): the FWHM of a Gaussian with the line's RMS width; the same for a Gaussian "
                       "line, narrower for a flat-topped one (defocus), wider for a sharp core with wings (aberration halos)."},
    "diffraction": {"label": "with diffraction", "type": "bool", "default": True},
    "blur": {"label": "extra blur FWHM ({spot_unit})", "type": "number", "default": 0,
             "title": "A blur the trace doesn't see (charge diffusion, seeing, guiding, …), as its FWHM, added to the line "
                      "width in quadrature. In the spot sizes' unit (File ▸ Options ▸ Units): a length on this plane, or an "
                      "angle on the sky through the plate scale along the dispersion."},
    "rays": {"label": "rays across", "type": "number", "default": 31},
}
SIG = 2*math.sqrt(2*math.log(2))  # FWHM / σ of a Gaussian
ANG = {"deg": math.pi/180, "arcmin": math.pi/10800, "arcsec": math.pi/648000, "rad": 1.0}  # rad per unit
LEN = {"mm": 1.0, "um": 1e-3, "m": 1e3}                                                     # mm per unit
SYM = {"deg": "°", "arcmin": "′", "arcsec": "″", "rad": " rad", "mm": " mm", "um": " µm", "m": " m"}


def run(ctx):
    P = ctx["params"]
    get = lambda k: P.get(k, PARAMS[k]["default"])           # (settings saved before one was added: its default)
    tgt = ctx["target"]
    j, s = tgt["segment"], tgt["s"]
    S = ctx["surfaces"]
    if not any(q.get("lines") for q in S[:j]):
        return {"notes": ["No grating before this plane: nothing disperses the light here."]}
    on = tgt["kind"] == "surface"                              # measured on the surface itself (its own x, y)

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
    gaussian = "RMS" in str(get("width"))                      # (also the earlier names, "FWHM" and "2.355 × RMS")
    diff = bool(get("diffraction"))
    dl_plot = "Δλ" in str(get("show"))
    fields = ctx["fields"]
    bu = ctx.get("spot_unit") or "um"
    if bu in ANG and ctx["field_unit"] != "deg":
        bu = "um"                                            # (fields as heights: no plate scale to an angle)
    blur = abs(float(get("blur") or 0))
    if bu not in ANG and bu not in LEN:
        bu = "um"

    def image(f, lam):
        """Where the chief ray of field f (a pair, degrees) lands at wavelength lam: x, y on this plane."""
        if on:
            h = ctx.trace(f, 0, 0, lam, tgt["surface"])
            return h and h["loc"][:2]
        q = ctx.plane(j, s, f, 0, 0, lam)
        return q and (q["x"], q["y"])

    def blur_e(f, lam, e):
        """The extra blur's FWHM along e on this plane (mm), or None if the chief ray is lost."""
        if bu in LEN:
            return blur*LEN[bu]
        fx, fy = (float(f[0]), float(f[1])) if isinstance(f, (list, tuple)) else (0.0, float(f))
        d = 1e-5                                               # rad
        g = math.degrees(d)
        P = [image(h, lam) for h in ([fx + g, fy], [fx - g, fy], [fx, fy + g], [fx, fy - g])]
        if not all(P):
            return None
        J = [[(a - b)/(2*d) for a, b in zip(P[k], P[k + 1])] for k in (0, 2)]   # the image's walk per radian of θx, θy
        return blur*ANG[bu]*math.hypot(*(e[0]*c[0] + e[1]*c[1] for c in J))

    # the app's own measures: the spot along the dispersion at each wavelength, each field
    sp = ctx.spots(j, s, L, fields, max(3, min(101, int(get("rays")))), surface=tgt.get("surface") if on else None,
                   fwhm=["e"], diffraction=diff, dispersion=True)

    def at(q, lam, f):
        """{R, dl (µm), W (mm), Wg, Wd, Wb, D (mm/µm)} from the spot q of field f at wavelength lam, or why it has none."""
        if not q or q["n"] < 3:
            return "lost"
        if "D" not in q:
            return "lost"                                      # (the chief ray, and the grid, lost at λ ± a little)
        if not q.get("e"):
            return "no dispersion"
        dm = math.hypot(*q["D"])
        na = (q.get("na") or {}).get("e", 0.0)
        Wd = (q.get("wd") or {}).get("e", 0.0) if diff else 0.0
        if gaussian:
            Wg = SIG*q["re"]
            W = math.hypot(Wg, Wd)
        else:
            W = q["fw"]["e"]
            Wg = (q.get("fg") or {}).get("e", W)
        Wb = 0.0
        if blur:
            Wb = blur_e(f, lam, q["e"])
            if Wb is None:
                return "lost"
            W = math.hypot(W, Wb)
        if not W > 1e-6*lam*1e-3/max(na, 1e-9):               # (round-off: a millionth of the diffraction width)
            return "a perfect image"
        dlam = W/dm                                            # µm
        return {"R": lam/dlam, "dl": dlam, "W": W, "Wg": Wg, "Wd": Wd, "Wb": Wb, "D": dm}

    unit = "°" if ctx["field_unit"] == "deg" else " mm"
    flabel = lambda f: (f"({f[0]:g}, {f[1]:g}){unit}" if isinstance(f, (list, tuple)) else f"{f:g}{unit}")
    res, res0, why = [], [], set()
    k0 = min(range(len(L)), key=lambda k: abs(L[k] - lam0))
    for fi, f in enumerate(fields):
        out = [at(sp[k][fi], lam, f) for k, lam in enumerate(L)]
        why |= {o for o in out if isinstance(o, str)}
        res.append(out)
        res0.append(out[k0] if abs(L[k0] - lam0) < 1e-12 and isinstance(out[k0], dict) else None)
    Rs = [o["R"] for out in res for o in out if isinstance(o, dict)]
    if not Rs and why == {"a perfect image"}:
        return {"notes": ["A perfect image has no geometric width: turn on diffraction to see R."]}
    if not Rs:
        return {"notes": ["No wavelength in the range reaches this plane with a width to measure"
                          + (f" ({', '.join(sorted(why))})." if why else ".")]}

    # Δλ in pm, or nm when it reaches one
    dls = [o["dl"] for out in res for o in out if isinstance(o, dict)]
    fu, un = (1e3, "nm") if max(dls) >= 1e-3 else (1e6, "pm")
    series = [{"x": L, "label": flabel(f),
               "y": [(o["dl"]*fu if dl_plot else o["R"]) if isinstance(o, dict) else None for o in out]}
              for f, out in zip(fields, res)]

    notes = [f"{'Gaussian (2.355 × RMS)' if gaussian else 'measured FWHM'} line width"
             + (", with diffraction" if diff else ", geometric only")
             + (f", extra blur {blur:g}{SYM[bu]} FWHM" if blur else "") + f"; {lmin:.4g}–{lmax:.4g} µm"
             + (" (the design's wavelengths)" if auto else "")]
    values = {"R, least over the range": min(Rs)}
    r0 = res0[0]
    if r0:
        notes.append(f"at {lam0:g} µm, field {flabel(fields[0])}: R {r0['R']:.4g}, Δλ {r0['dl']*1e6:.4g} pm, "
                     f"dispersion {1e3/r0['D']:.4g} nm/mm")
        notes.append(f"line width {r0['W']*1e3:.4g} µm (geometric {r0['Wg']*1e3:.4g}"
                     + (f", diffraction {r0['Wd']*1e3:.4g}" if diff else "")
                     + (f", blur {r0['Wb']*1e3:.4g}" if blur else "") + ")")
        values.update({"R at the primary wavelength": r0["R"], "Δλ at the primary wavelength (pm)": r0["dl"]*1e6,
                       "dispersion (nm/mm)": 1e3/r0["D"], "line width (µm)": r0["W"]*1e3})
    if why - {"a perfect image"}:
        notes.append("not plotted where " + " or ".join(sorted(w for w in why if w != "a perfect image")))
    if "a perfect image" in why:
        notes.append("a perfect image has no geometric width: turn on diffraction")
    return {
        "series": series,
        "xlabel": "λ (µm)", "ylabel": f"Δλ ({un})" if dl_plot else "R = λ/Δλ",
        "ylim": [0, None],
        "values": values,
        "notes": notes,
    }
