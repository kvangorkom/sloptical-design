// OpticStudio's own traces of public example files, reproduced: spectrographs, telescopes and a spectropolarimeter.
// A surface whose semi-diameter is automatic (DIAM v 0) carries OpticStudio's largest ray height on it, over every field,
// wavelength and the pupil's rim, measured from its vertex: these tests trace the same rays here and compare. Where a file
// asks for real ray aiming (RAIM) or vignetting factors, the rays are aimed and set as OpticStudio does (this tool has
// neither: its pupil is the paraxial one, filled by every field). The files are third-party, kept out of the repository in
// ref/examples (SOURCES.txt there says where each came from); each test skips without its file. The fixes the files led to
// are checked on small files of their own at the end, which always run.
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const O = require('../src/engine');

const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const REF = path.join(__dirname, '..', 'ref');
const EX = path.join(REF, 'examples');
const LD = 0.5875618; // µm: the d line

/** A file in ref/ (or undefined: its tests skip). */
const file = (...p) => (fs.existsSync(path.join(REF, ...p)) ? path.join(REF, ...p) : undefined);

/** A .zmx file imported as this tool reads it (its saved configuration, dummies kept so every surface has its row), with
 *  what the file says of each surface: { diam, auto, type, stop }; its ray aiming and vignetting factors. */
function load(f, opt = {}) {
  const txt = O.decodeText(new Uint8Array(fs.readFileSync(f)));
  const surf = {};
  for (const b of txt.split(/\r?\n(?=SURF )/)) {
    const m = /^SURF (\d+)/.exec(b);
    const d = /\n\s*DIAM (\S+) (\S+)/.exec(b);
    if (m)
      surf[+m[1]] = {
        diam: d && +d[1],
        auto: d?.[2] === '0',
        type: /\n\s*TYPE (\S+)/.exec(b)?.[1],
        stop: /\n\s*STOP/.test(b),
      };
  }
  const config = +(/^MNUM \d+ (\d+)/m.exec(txt)?.[1] || 1); // (the saved configuration: the one the file's data is)
  const im = O.fromZemax(txt, { keepDummies: true, config, vertices: true, ...opt });
  const list = keys =>
    keys
      .map(k => new RegExp(`^${k} (.*)$`, 'm').exec(txt)?.[1].trim().split(/\s+/).map(Number))
      .find(Boolean) ?? [];
  const vf = [
    ['VDXN', 'ZVDX'],
    ['VDYN', 'ZVDY'],
    ['VCXN', 'ZVCX'],
    ['VCYN', 'ZVCY'],
  ].map(list);
  return {
    surf,
    im,
    S: O.build(im.rows),
    stop: +Object.keys(surf).find(k => surf[k].stop),
    aim: +(/^RAIM \S+ (\d)/m.exec(txt)?.[1] ?? 0) > 0, // (its type: 0 off, else paraxial or real)
    vig: k => vf.map(v => v[k] || 0), // [VDX, VDY, VCX, VCY] of field k
  };
}

/** The row of the file's surface zi. */
const rowOf = (L, zi) => L.im.rows.findIndex((r, i) => i && r._zi === zi);

/** Ray hit on surface zi in that surface's own frame, about the file's vertex; null if lost on the way. */
function on(L, Sx, zi, x, y, f) {
  const ri = rowOf(L, zi);
  const r = O.trace(Sx, x, y, f, ri);
  return r.length < ri ? null : O.toL(Sx[ri - 1], O.add(r.at(-1).p, L.im.vertices[zi], -1));
}

/** OpticStudio's rays: for each wavelength (lams, default the file's) and field, the pupil's centre and n points round its
 *  rim, set by the field's vignetting factors (px → VDX + px (1 − VCX), and so in y); with ray aiming, each moved on the
 *  pupil until it meets the stop where the paraxial pupil puts it (the stop's paraxial size, from the axis). Yields
 *  [surfaces at the wavelength, x, y, field]. */
function* rays(L, { n = 64, lams } = {}) {
  const { im, S } = L;
  const a = im.rows[0].ap;
  const rim = [
    [0, 0],
    ...Array.from({ length: n }, (_, k) => [
      Math.cos((2 * Math.PI * k) / n),
      Math.sin((2 * Math.PI * k) / n),
    ]),
  ];
  const aimed = L.aim && rowOf(L, L.stop) > 0; // (a stop on the pupil itself: nothing to aim)
  const ε = 1e-6 * a;
  const hs = aimed && (on(L, S, L.stop, 0, ε, 0)[1] - on(L, S, L.stop, 0, 0, 0)[1]) / ε; // stop height per pupil height
  for (const l of lams ?? im.lambdas ?? [im.lambda]) {
    const Sl = O.atWavelength(S, im.rows, l, im.lambda);
    for (const [k, f] of im.fields.entries()) {
      const [dx, dy, cx, cy] = L.vig(k);
      for (const [u, v] of rim) {
        let q = [(dx + u * (1 - cx)) * a, (dy + v * (1 - cy)) * a];
        if (aimed) {
          const want = q.map(w => w * hs);
          for (let it = 0; it < 30; it++) {
            const h = on(L, Sl, L.stop, ...q, f);
            const r = [h[0] - want[0], h[1] - want[1]];
            if (Math.hypot(...r) < 1e-10 * (1 + a)) break;
            const hx = on(L, Sl, L.stop, q[0] + ε, q[1], f);
            const hy = on(L, Sl, L.stop, q[0], q[1] + ε, f);
            const J = [(hx[0] - h[0]) / ε, (hy[0] - h[0]) / ε, (hx[1] - h[1]) / ε, (hy[1] - h[1]) / ε];
            const det = J[0] * J[3] - J[1] * J[2];
            q = [q[0] - (J[3] * r[0] - J[1] * r[1]) / det, q[1] - (J[0] * r[1] - J[2] * r[0]) / det];
          }
        }
        yield [Sl, ...q, f];
      }
    }
  }
}

/** The largest distance of the rays from the file's vertex of surface zi, across it (OpticStudio's automatic
 *  semi-diameter); throws if a ray is lost before it. With `x`, the largest |x| alone. The rim is sampled at L.rim
 *  points (default 64): OpticStudio sometimes takes only the four at the ends of the pupil's x and y axes (L.rim = 4; the
 *  spectropolarimeter files, whose single on-axis field leaves the skewed beam after the Wollaston reaching farther
 *  between them: 64 points find 5e-3 more there), and elsewhere the whole rim (the TIM forward model, fields off the y
 *  axis: 4 points fall short by 2e-2). Which setting chooses isn't known here (those files' RAIM has a tenth value, 1). */
function semi(L, zi, opt = {}) {
  let max = 0;
  for (const [Sl, x, y, f] of rays(L, { n: L.rim ?? 64, ...opt })) {
    const q = on(L, Sl, zi, x, y, f);
    if (!q) throw Error(`a ray is lost before surface ${zi}`);
    max = Math.max(max, opt.x ? Math.abs(q[0]) : Math.hypot(q[0], q[1]));
  }
  return max;
}

/** Every automatic semi-diameter of the file's surfaces that have a row here (an object surface or a non-sequential
 *  group has none; of those in `only`, if given) against the rays here, to tol × D (at least tol mm). Returns the
 *  surfaces compared. */
function autos(L, tol, only) {
  const zs = Object.keys(L.surf)
    .map(Number)
    .filter(zi => L.surf[zi].auto && L.surf[zi].diam > 0 && rowOf(L, zi) > 0 && (!only || only.includes(zi)));
  assert.ok(zs.length, 'surfaces to compare');
  for (const zi of zs) {
    const D = L.surf[zi].diam;
    near(semi(L, zi), D, tol * Math.max(1, D), `surface ${zi} (${L.surf[zi].type})`);
  }
  return zs;
}

describe('OpticStudio example files: their automatic semi-diameters, traced here', () => {
  test(
    'TIM Cassegrain telescope (2 m, f/2 primary), real ray aiming: every surface to 1e-8',
    { skip: !file('examples', 'tim_cass_tele.zmx') },
    () => {
      const L = load(file('examples', 'tim_cass_tele.zmx'));
      assert.ok(L.aim);
      assert.deepEqual(
        L.im.warnings.map(w => w.split(':')[0]),
        ['real ray aiming not done'],
        'the aiming emulated here, said so in the import',
      );
      assert.equal(autos(L, 1e-8).length, 8);
    },
  );

  test(
    'TIM forward model in 3D (telescope, Offner relay with Lyot stop, grating spectrometer with Zernike and XY freeform mirrors; configuration 2 of 3): to 2e-4, 4e-4 past its freeforms',
    { skip: !file('examples', 'tim_forward_model.zmx') },
    () => {
      const L = load(file('examples', 'tim_forward_model.zmx'), { plane: '3d' });
      assert.ok(!L.im.warnings.some(w => /SZERNSAG|XPOLYNOM/.test(w)), 'its freeforms read');
      assert.deepEqual(
        L.im.rows.filter(r => r.ff).map(r => [r._zi, r.ff.type]),
        [
          [54, 'zern'],
          [60, 'zern'],
          [76, 'xy'],
        ],
      );
      const free = Math.min(
        ...Object.keys(L.surf)
          .filter(k => /SZERNSAG|XPOLYNOM/.test(L.surf[k].type))
          .map(Number),
      );
      const all = Object.keys(L.surf).map(Number);
      const zs = autos(
        L,
        2e-4,
        all.filter(zi => zi < free),
      );
      assert.ok(
        [3, 6, 19, 20, 21].every(zi => zs.includes(zi)),
        'the mirrors: primary, secondary, Offner M1, M2 (asphere), M3',
      );
      // past them, apertures off: several rectangular apertures there are off their surfaces' vertices (OBDC), which rows
      // can't say (the import centres them on the beam, with a note), and centred so they clip it. Their semi-diameters:
      // the fold 5e-5, the collimator 6e-5, the grating 3e-4, the camera (XPOLYNOM) 1e-5 and the detector after it 1e-5.
      for (const r of L.im.rows.slice(1)) ((r.ap = 0), delete r.apX);
      L.S = O.build(L.im.rows);
      assert.deepEqual(
        autos(
          L,
          4e-4,
          all.filter(zi => zi >= free),
        ),
        [54, 60, 68, 76, 78],
      );
    },
  );

  test(
    'grating spectrographs (OpticStudio short course: a plane grating, then a lens or a plate; 3 wavelengths): to 1e-9',
    { skip: !file('examples', 'sc_spec1.zmx') },
    () => {
      // (BK7 at 0.7–0.9 µm by its Sellmeier terms, as the catalogue has it: two Cauchy terms from n_d and V_d gave 1e-4)
      for (const f of ['sc_dgrat1.zmx', 'sc_spec1.zmx']) {
        const L = load(file('examples', f));
        assert.ok(
          L.im.rows.some(r => r.lines === 250),
          `${f}: the grating`,
        );
        assert.equal(autos(L, 1e-9).length, 4);
      }
    },
  );

  test(
    'ZEBASE M_020: three concentric mirrors (an Offner), F/# aperture with object heights: to 1e-6',
    { skip: !file('examples', 'zebase_M_020.ZMX') },
    () => {
      const L = load(file('examples', 'zebase_M_020.ZMX'));
      assert.deepEqual(L.im.warnings, []);
      assert.deepEqual(L.im.fields, [-49, -50, -51]);
      assert.equal(autos(L, 1e-6).length, 4);
    },
  );

  test(
    'ZEBASE Z_011: a transmission grating at the stop, used at −30°: the image spread of 0.2 nm, and the beam on the grating',
    { skip: !file('examples', 'zebase_Z_011.ZMX') },
    () => {
      const L = load(file('examples', 'zebase_Z_011.ZMX'));
      assert.ok(L.im.rows[1].lines, 'the grating, at the stop, kept');
      autos(L, 1e-6, [3]);
      // OpticStudio's pupil lies across its z axis, this tool's across the beam: the same 12.7 mm across x, which both leave
      near(semi(L, 1, { x: true }), L.surf[1].diam, 1e-9, 'x');
    },
  );

  test(
    'ZEBASE Z_034: f/1.67 Maksutov–Cassegrain spectrograph camera; with its vignetting factors the beams just fill the secondary and the field flattener',
    { skip: !file('examples', 'zebase_Z_034.zmx') },
    () => {
      const L = load(file('examples', 'zebase_Z_034.zmx'));
      assert.ok(L.im.warnings.some(w => /vignetting factors/.test(w)));
      // (factors OpticStudio set at the primary wavelength; what's left is this tool's index of UBK7 there, 1.52637 for 1.52625)
      for (const zi of [7, 8])
        near(semi(L, zi, { lams: [L.im.lambda] }), L.surf[zi].diam, 5e-5 * L.surf[zi].diam, `surface ${zi}`);
    },
  );

  test(
    'ZEBASE Z_023: a grating spectrograph in four passes; every ray inside the file’s apertures',
    { skip: !file('examples', 'zebase_Z_023.ZMX') },
    () => {
      const L = load(file('examples', 'zebase_Z_023.ZMX'));
      assert.deepEqual(L.im.warnings, []);
      const zs = Object.keys(L.surf)
        .map(Number)
        .filter(zi => L.surf[zi].diam > 0 && rowOf(L, zi) > 0);
      assert.ok(zs.length > 30);
      for (const zi of zs) assert.ok(semi(L, zi, { n: 16 }) < L.surf[zi].diam, `surface ${zi}`);
    },
  );

  const pol = 'Tele1.2 Pol3.5 Cam1.3 OFD3.3.zmx';
  test(
    'spectropolarimeter (telescope, Wollaston prisms, grating, camera; saved configuration SpectroPol 1)',
    { skip: !file(pol) },
    () => {
      const L = load(file(pol), { plane: '3d' });
      L.rim = 4; // (OpticStudio's four rays: see semi)
      assert.ok(
        L.im.rows.some(r => r.cax),
        'an extraordinary ray',
      );
      assert.ok(
        L.im.rows.some(r => r.lines),
        'the grating',
      );
      // the telescope, to the half-wave plate: 1e-9. The plate, the Wollastons and all after them are MgF2, which the file
      // takes from its own catalogue (MGF2_LI: Li's fit) and this tool by Dodge's: at 0.18–0.32 µm they differ enough to
      // show through the plate and the first prism (2e-5), and through the second, whose 35° faces turn the light by the
      // difference of its indices, 1.5e-3 (it was 2e-3 by two Cauchy terms; the e-ray itself barely shows: the beam is
      // collimated there). With the file's own MgF2 every surface agrees to 1e-11 (below).
      const zs = Object.keys(L.surf).map(Number);
      assert.ok(
        autos(
          L,
          1e-9,
          zs.filter(zi => zi <= 12),
        ).includes(9),
        'the slit',
      );
      assert.ok(
        autos(
          L,
          2e-5,
          zs.filter(zi => zi > 12 && zi <= 22),
        ).includes(22),
        'into the second prism',
      );
      assert.ok(
        autos(
          L,
          1.5e-3,
          zs.filter(zi => zi > 22),
        ).includes(29),
        'the grating',
      );
      assert.deepEqual(L.im.missing, ['MGF2_LI'], 'the glass it doesn’t have, named for the import window');
    },
  );

  const hk = 'BIREFRINGENT_HK.agf';
  test(
    'spectropolarimeter, with the file’s own MgF2 (a catalogue the user loads: ref/BIREFRINGENT_HK.agf)',
    { skip: !file(pol) || !file(hk) },
    () => {
      const glasses = O.parseAGF(fs.readFileSync(file(hk), 'utf8'));
      assert.ok(glasses['MGF2_LI'].sell && glasses['MGF2_LI-E'].sell);
      const L = load(file(pol), { plane: '3d', glasses });
      L.rim = 4;
      assert.deepEqual(L.im.missing, []);
      assert.ok(!L.im.warnings.some(w => /MGF2/.test(w)), L.im.warnings.join('; '));
      // every surface, the Wollaston's exit face to the grating too (once 1e-3 off: the full rim's reach, not the rays)
      assert.ok(autos(L, 1e-9).includes(29), 'the grating');
    },
  );

  const pol2 = 'Tele1.4 Pol3.6 Cam1.3 OFD3.5a.zmx';
  test(
    'spectropolarimeter, the Wollaston’s faces tilted by their own Tilt/Decenter data: every surface to 1e-9, and its two configurations split by 1°',
    { skip: !file(pol2) || !file(hk) },
    () => {
      const glasses = O.parseAGF(fs.readFileSync(file(hk), 'utf8'));
      const L = load(file(pol2), { plane: '3d', glasses });
      L.rim = 4;
      assert.deepEqual(
        L.im.warnings.filter(w => /tilt\/decenter/.test(w)),
        [],
      );
      assert.ok(autos(L, 1e-9).includes(21), 'the Wollaston’s 35° interface');
      // SpectroPol 1 and 2 trace each polarisation (o then e, e then o): the beams leave the second prism
      // ±(nₑ − nₒ) tan 35° apart
      const im = O.fromZemax(O.decodeText(new Uint8Array(fs.readFileSync(file(pol2)))), {
        plane: 'auto',
        glasses,
      });
      assert.equal(im.plane, '3d');
      const out = ci => {
        const rows = O.solvedConfig({ rows: im.rows, configs: im.configs }, ci);
        const i = rows.findIndex(r => r.name === 'Grating');
        return O.trace(O.build(rows), 0, 0, 0)[i - 2].u; // (leaving the Wollaston)
      };
      const [u1, u2] = [out(1), out(2)];
      const ne = glasses['MGF2_LI-E'];
      const n = l => O.sellN(l.sell, im.lambda);
      const split = Math.acos(O.dot(u1, u2));
      near(split, 2 * (n(ne) - n(glasses['MGF2_LI'])) * Math.tan((35 * Math.PI) / 180), 2e-4, 'the split');
      // the camera's chief-ray solves (CBs 32, 35) re-aim it at each polarisation's beam, as OpticStudio does: both focus
      // to ≈ 1 µm RMS on the detector (the saved configuration's values in SpectroPol 2 left 24 µm and a 1.75 mm shift)
      assert.ok(im.warnings.some(w => /^chief-ray solves on surfaces 17, 32, 35: worked out again/.test(w)));
      for (const ci of [1, 2]) {
        const S = O.build(O.solvedConfig({ rows: im.rows, configs: im.configs }, ci));
        const a = S[0].ap ?? im.rows[0].ap;
        const pts = [];
        for (let i = -8; i <= 8; i++)
          for (let j = -8; j <= 8; j++) {
            const [x, y] = [(i / 8) * a, (j / 8) * a];
            const t = Math.hypot(x, y) <= a && O.trace(S, x, y, 0);
            if (t?.length === S.length) pts.push(O.toL(S.at(-1), O.add(t.at(-1).p, S.at(-1).P, -1)));
          }
        assert.ok(O.spot(pts).rms < 1.2e-3, `${im.configs.list[ci].name}: ${O.spot(pts).rms}`);
      }
    },
  );
});

describe('Zemax import: what the example files needed', () => {
  const zmx = (head, surfs) =>
    [...head, ...surfs.flatMap((s, i) => [`SURF ${i}`, ...s.map(l => '  ' + l)])].join('\r\n');
  const lens = [
    ['DISZ INFINITY'],
    ['STOP', 'DISZ 10'],
    ['CURV 0.02', 'GLAS N-BK7 0 0 1.5168 64.17', 'DISZ 3'],
    ['DISZ 80'],
    [],
  ];

  test('older files: wavelengths as WAVL (WWGT), fields as XFLD / YFLD and FTYP the field type alone', () => {
    const im = O.fromZemax(
      zmx(
        [
          'ENPD 10',
          'FTYP 0',
          'XFLD 0 0 0',
          'YFLD 0 2 3',
          'FWGT 1 1 1',
          'WAVL 0.55 0.45 0.65',
          'WWGT 1 1 1',
          'PWAV 2',
        ],
        lens,
      ),
    );
    assert.deepEqual(im.fields, [0, 2, 3]);
    assert.equal(im.lambda, 0.45);
    assert.deepEqual(im.lambdas, [0.45, 0.55, 0.65]);
    const both = O.fromZemax(
      zmx(['ENPD 10', 'FTYP 0 0 2 1', 'YFLD 0 5', 'YFLN 0 1', 'WAVL 0.7', 'WAVM 1 0.6 1', 'PWAV 1'], lens),
    );
    assert.deepEqual([both.fields, both.lambda], [[0, 1], 0.6], 'both written: the newer');
  });

  test('a surface’s own tilt (SCBD 1 before it, SCBD 2 after it) places it as coordinate breaks around it would', () => {
    // a 10° wedge: its back face tilted by the face's own Tilt/Decenter data, and again by breaks (as the
    // spectropolarimeter's Wollaston interface is: before, it was read as untilted and both polarisations ran alike)
    const head = ['ENPD 10', 'FTYP 0 0 1 1', 'YFLN 0', 'WAVM 1 0.5875618 1', 'PWAV 1'];
    const front = ['GLAS N-BK7 0 0 1.5168 64.17', 'DISZ 5'];
    const own = O.fromZemax(
      zmx(head, [
        ['DISZ INFINITY'],
        ['STOP', 'DISZ 10'],
        front,
        ['SCBD 1 0 0 0 0 10 0 0', 'SCBD 2 0 0 0 0 -10 0 0', 'DISZ 50'],
        [],
      ]),
    );
    const brk = O.fromZemax(
      zmx(head, [
        ['DISZ INFINITY'],
        ['STOP', 'DISZ 10'],
        front,
        ['TYPE COORDBRK', 'PARM 3 10', 'DISZ 0'],
        ['DISZ 0'],
        ['TYPE COORDBRK', 'PARM 3 -10', 'DISZ 50'],
        [],
      ]),
    );
    const out = im => {
      const S = O.build(im.rows);
      return O.trace(S, 0, 0, 0).at(-1);
    };
    const [a, b] = [out(own), out(brk)];
    for (const k of [0, 1, 2]) {
      near(a.u[k], b.u[k], 1e-12, `direction ${k}`);
      near(a.p[k], b.p[k], 1e-9, `image ${k}`);
    }
    const n = own.rows[1].n;
    const t = (10 * Math.PI) / 180;
    near(Math.acos(a.u[2]), Math.asin(n * Math.sin(t)) - t, 1e-12, 'the wedge’s deviation, by Snell');
    assert.deepEqual(own.warnings, []);
  });

  test('a rectangular aperture’s own decenter (OBDC) is its centre; ray aiming and the environment are named', () => {
    const head = ['ENPD 10', 'FTYP 0 0 1 1', 'YFLN 0', 'WAVM 1 0.5875618 1', 'PWAV 1'];
    const surfs = obdc => [
      ['DISZ INFINITY'],
      ['STOP', 'DISZ 10'],
      ['TYPE COORDBRK', 'PARM 2 -3', 'DISZ 0'], // (the beam lands 3 mm up the next surface's y)
      ['COMM Window', 'SQAP 4 4 0', ...(obdc ? ['OBDC 0 3'] : []), 'DISZ 20'],
      [],
    ];
    const ap = im => im.rows.find(r => r.name === 'Window');
    const off = O.fromZemax(zmx(head, surfs(false)));
    assert.deepEqual([ap(off).apX, ap(off).ap], [4, 4]);
    assert.deepEqual(ap(off).apAt, [0, -3], 'about the vertex, 3 mm below where the beam lands: apAt');
    const S = O.build(off.rows);
    const thru = py => O.trace(S, 0, py, 0).length === S.length;
    assert.deepEqual([thru(0), thru(0.9), thru(1.1), thru(-5)], [true, true, false, true], 'it cuts 1 mm up the beam');
    assert.deepEqual(off.warnings, []);
    const on = O.fromZemax(zmx(head, surfs(true)));
    assert.deepEqual([ap(on).apX, ap(on).ap, ap(on).apAt], [4, 4, undefined], 'decentered onto the beam: centred there');
    assert.deepEqual(on.warnings, []);
    const more = O.fromZemax(zmx([...head, 'RAIM 0 2 1 1 0 1 0 0 0', 'ENVD 0 0 0'], surfs(true)));
    assert.ok(more.warnings.some(w => /^real ray aiming not done/.test(w)));
    assert.ok(more.warnings.some(w => /environment \(0 °C, 0 atm\)/.test(w)));
  });

  test('solves that OpticStudio works out again in each configuration are named; pickups are worked out again too', () => {
    const cfg = (op, s, vals, extra = '') =>
      vals.map((v, k) => `${op} ${s} ${k + 1} ${v} 0 ${extra} 0 1 1 1 0 0 "" 0`);
    const txt = zmx(
      [
        'MNUM 2 1',
        'ENPD 10',
        'FTYP 0 0 1 1',
        'YFLN 0',
        'MOFF 0 1 "One" 0 0 0 1 1 0 0.0 "" 0',
        'MOFF 0 2 "Two" 0 0 0 1 1 0 0.0 "" 0',
        ...cfg('THIC', 2, [5, 6], 0),
      ],
      [
        ['DISZ INFINITY'],
        ['STOP', 'DISZ 10'],
        ['GLAS N-BK7 0 0 1.5168 64.17', 'DISZ 5'],
        ['DISZ 10'],
        ['TYPE COORDBRK', 'PARM 2 0', 'PPAR 2 -1 1 0', 'DISZ 0'],
        ['GLAS N-BK7 0 0 1.5168 64.17', 'PZUP 2 1 0 0', 'DISZ 5'],
        ['DISZ 20'],
        [],
      ],
    );
    const w = O.fromZemax(txt).warnings;
    assert.ok(
      w.some(x => /^chief-ray solves on surfaces 4: worked out again/.test(x)),
      w.join('; '),
    );
    assert.ok(!w.some(x => /^pickups/.test(x)), w.join('; '));
    // surface 5 picks up surface 2's thickness, which configuration 2 changes: as OpticStudio, it follows
    const t5 = k => O.fromZemax(txt, { config: k }).rows.find(r => r._zi === 5).t;
    assert.deepEqual([t5(1), t5(2)], [5, 6]);
  });

  test('a chief-ray solve is worked out again in each configuration, as OpticStudio does: the file’s value in the saved one', () => {
    // a plate tilted 10° shifts the beam by t cos θ tan θ′; a decenter solved on the chief ray centres what follows on it.
    // Configuration 2 thickens the plate, so its solve moves; the file has the saved configuration's value (or a wrong one)
    const th = (10 * Math.PI) / 180;
    const dy = t => t * Math.cos(th) * Math.tan(Math.asin(Math.sin(th) / 1.5));
    const cfg = vals => vals.map((v, k) => `THIC 3 ${k + 1} ${v} 0 0 0 1 1 1 0 0 "" 0`);
    const txt = v =>
      zmx(
        ['MNUM 2 1', 'ENPD 10', 'FTYP 0 0 1 1', 'YFLN 0', 'WAVM 1 0.5875618 1', ...cfg([5, 12])],
        [
          ['DISZ INFINITY'],
          ['STOP', 'DISZ 10'],
          ['TYPE COORDBRK', 'PARM 3 10', 'DISZ 0'],
          ['GLAS ___BLANK 1 0 1.5 50', 'DISZ 5'],
          ['DISZ 0'],
          ['TYPE COORDBRK', 'PARM 3 -10', 'DISZ 0'],
          ['TYPE COORDBRK', `PARM 2 ${v}`, 'PPAR 2 -1 1 0', 'DISZ 20'],
          ['CURV 0.01', 'DISZ 30'],
          [],
        ],
      );
    const off = (v, config) => {
      const im = O.fromZemax(txt(v), { config, vertices: true, keepDummies: true });
      const t = O.trace(O.build(im.rows), 0, 0, 0);
      const i = im.rows.findIndex(r => r._zi === 7) - 1; // (the trace starts after the pupil row)
      return Math.hypot(...O.add(t[i].p, im.vertices[7], -1));
    };
    assert.ok(off(dy(5), 1) < 1e-12, 'the saved configuration: the file’s value, on the chief ray');
    assert.ok(off(-dy(5), 1) > 1, 'kept as the file has it, wrong or not');
    assert.ok(off(dy(5), 2) < 1e-12, 'configuration 2: solved again');
    assert.ok(off(-dy(5), 2) < 1e-12, 'whatever the saved value');
    near(dy(12) - dy(5), 0.803, 1e-3, '(what keeping the saved value would have left)');
  });

  test('a catalogue glass’s index is its index at the primary wavelength, by its Sellmeier terms; written back by name', () => {
    const im = O.fromZemax(
      zmx(['ENPD 10', 'FTYP 0 0 1 2', 'YFLN 0', 'WAVM 1 0.4 1', 'WAVM 2 0.7 1', 'PWAV 1'], lens),
    );
    const r = im.rows[1]; // (the stop, flat in air before the lens, is the pupil)
    near(r.n, 1.5308485, 1e-7, 'N-BK7 at 0.4 µm, as Schott gives it');
    assert.equal(r.glass, 'N-BK7');
    assert.equal(r.abbe, 64.17);
    const S7 = O.atWavelength(O.build(im.rows), im.rows, 0.7, 0.4);
    near(S7[0].n, 1.513064, 1e-6, 'and at 0.7 µm, by its terms (the two-term law gave 1.5126)');
    const out = O.zemax(im.rows, { lambda: im.lambda, lambdas: im.lambdas });
    assert.match(out, /GLAS N-BK7 0 0 1\.5168/);
    near(O.fromZemax(out).rows[1].n, r.n, 1e-12, 'and read back');
    const none = O.fromZemax(zmx(['ENPD 10', 'FTYP 0 0 1 1', 'YFLN 0'], lens));
    assert.equal(none.rows[1].n, 1.5168, 'no wavelengths in the file: n_d as it is');
  });

  test('an older glass is written as the N- glass with its very terms, or else as a model glass of its n_d', () => {
    const glass = g => lens.map((s, i) => (i === 2 ? ['CURV 0.02', `GLAS ${g} 0 0 0 0`, 'DISZ 3'] : s));
    const head = ['ENPD 10', 'FTYP 0 0 1 2', 'YFLN 0', 'WAVM 1 0.45 1', 'WAVM 2 0.65 1', 'PWAV 1'];
    const bk7 = O.fromZemax(zmx(head, glass('BK7')));
    assert.match(O.zemax(bk7.rows, { lambda: 0.45, lambdas: bk7.lambdas }), /GLAS N-BK7 0 0/);
    const sf5 = O.fromZemax(zmx(head, glass('SF5')));
    const out = O.zemax(sf5.rows, { lambda: 0.45, lambdas: sf5.lambdas });
    const nd = +/GLAS ___BLANK 1 0 (\S+) (\S+)/.exec(out)[1];
    near(nd, O.sellN(O.SELL.SF5, LD), 1e-12, 'n_d by its terms');
    near(nd, 1.6727, 1e-4);
    const edited = bk7.rows.map((r, i) => (i === 1 ? { ...r, n: r.n + 0.01 } : r));
    assert.doesNotMatch(
      O.zemax(edited, { lambda: 0.45 }),
      /GLAS N-BK7/,
      'an edited index is no longer the catalogue’s',
    );
  });

  test('a grating at the stop, in air and flat, is kept (not taken for the pupil plane)', () => {
    const im = O.fromZemax(
      zmx(
        ['ENPD 10', 'FTYP 0 0 1 1', 'YFLN 0', 'WAVM 1 0.5 1', 'PWAV 1'],
        [
          ['DISZ INFINITY'],
          ['STOP', 'TYPE DGRATING', 'PARM 1 0.6', 'PARM 2 1', 'DISZ 0'],
          ['TYPE PARAXIAL', 'PARM 1 100', 'DISZ 100'],
          [],
        ],
      ),
    );
    assert.equal(im.rows[1].lines, 600);
    const r = O.trace(O.build(im.rows), 0, 0, 0)[0];
    near(Math.abs(r.u[1]), 0.3, 1e-12, 'the axis ray diffracted there: sin θ = λ / d');
  });

  test('F/# with a finite object: the entrance pupil from the focal length (image space F/# = EFL / EPD)', () => {
    const im = O.fromZemax(
      zmx(
        ['FNUM 4 0', 'FTYP 1 0 2 1', 'YFLN 0 5', 'WAVM 1 0.55 1', 'PWAV 1'],
        [['DISZ 300'], ['STOP', 'TYPE PARAXIAL', 'PARM 1 100', 'DISZ 150'], []],
      ),
    );
    assert.ok(!im.warnings.some(w => /aperture/.test(w)), im.warnings.join('; '));
    near(im.rows[0].ap, 100 / 8, 1e-9);
    near(im.rows[0].R, -300, 1e-9);
  });

  test('vignetting factors and an object space telecentric are named', () => {
    const vig = O.fromZemax(
      zmx(
        ['ENPD 10', 'FTYP 0 0 2 1', 'YFLN 0 3', 'VDYN 0 -0.1', 'VCYN 0 0.1', 'WAVM 1 0.55 1', 'PWAV 1'],
        lens,
      ),
    );
    assert.ok(vig.warnings.some(w => /vignetting factors ignored/.test(w)));
    // a lens with the stop at its back focus: the chief rays leave the object parallel
    const tel = O.fromZemax(
      zmx(
        ['OBNA 0.1', 'FTYP 1 0 2 1', 'YFLN 0 5', 'WAVM 1 0.55 1', 'PWAV 1'],
        [
          ['DISZ 100'],
          ['TYPE PARAXIAL', 'PARM 1 50', 'DISZ 50'],
          ['STOP', 'DISZ 50'],
          ['TYPE PARAXIAL', 'PARM 1 50', 'DISZ 50'],
          [],
        ],
      ),
    );
    assert.ok(
      tel.warnings.some(w => /telecentric in object space/.test(w)),
      tel.warnings.join('; '),
    );
  });

  test('vertices: each file surface’s vertex in this tool’s frame, where a flat’s row has none', () => {
    // a plane grating then a plate square to the file's z: the axis leaves the grating at an angle and meets the plate
    // away from its vertex, which stays on the file's z axis
    const im = O.fromZemax(
      zmx(
        ['ENPD 10', 'FTYP 0 0 1 1', 'YFLN 0', 'WAVM 1 0.5 1', 'PWAV 1'],
        [['DISZ INFINITY'], ['STOP', 'TYPE DGRATING', 'PARM 1 0.5', 'PARM 2 1', 'DISZ 100'], ['DISZ 10'], []],
      ),
      { vertices: true, keepDummies: true },
    );
    const S = O.build(im.rows);
    near(Math.hypot(...im.vertices[1]), 0, 1e-12, 'the grating at the pupil');
    near(Math.hypot(...O.add(im.vertices[2], [0, 0, 100], -1)), 0, 1e-9, 'the plate’s vertex: on z');
    near(S[1].P[1], 100 * Math.tan(Math.asin(0.25)), 1e-9, 'where the axis meets it: off it');
    assert.equal(O.fromZemax(zmx(['ENPD 10'], lens)).vertices, undefined, 'only when asked');
  });

  test('a glass catalogue (.agf) the user gives: its Sellmeier glasses, before this tool’s own; a crystal as NAME and NAME-E', () => {
    const agf = [
      'CC test catalogue',
      'NM MYGLASS 2 0 1.55 50 0 0 0',
      'CD 1.1 0.006 0.2 0.02 1.0 100 0 0 0 0',
      'LD 0.3 2.5',
      'NM N-BK7 2 0 1.6 40 0 0 0', // (its own N-BK7: taken before this tool's)
      'CD 1.2 0.006 0.2 0.02 1.0 100 0 0 0 0',
      'NM X4 9 0 1.5 60 0 0 0', // (Sellmeier 4: n² = A + Bλ²/(λ² − C) + Dλ²/(λ² − E))
      'CD 1.3 0.9 0.01 0.1 50 0 0 0 0 0',
      'NM OLD 1 0 1.6 45 0 0 0', // (Schott's formula: by n_d and V_d)
      'CD 2.5 -0.01 0.02 0 0 0 0 0 0 0',
      'NM XT 2 0 1.5 70 0 0 -1',
      'CD 1.2 0.01 0.1 0.03 0 0 0 0 0 0',
      'NM XT-E 2 0 1.52 68 0 0 -1',
      'CD 1.26 0.01 0.1 0.03 0 0 0 0 0 0',
    ].join('\r\n');
    const G = O.parseAGF(agf);
    assert.deepEqual(G.MYGLASS.sell, [1.1, 0.006, 0.2, 0.02, 1.0, 100]);
    assert.deepEqual(G.MYGLASS.range, [0.3, 2.5]);
    assert.deepEqual(G.X4.sell, [1.3 - 1, 0, 0.9, 0.01, 0.1, 50]);
    near(
      O.sellN(G.X4.sell, 0.6),
      Math.sqrt(1.3 + (0.9 * 0.36) / (0.36 - 0.01) + (0.1 * 0.36) / (0.36 - 50)),
      1e-15,
    );
    assert.equal(G.OLD.sell, undefined);
    const head = ['ENPD 10', 'FTYP 0 0 1 2', 'YFLN 0', 'WAVM 1 0.5 1', 'WAVM 2 0.7 1', 'PWAV 1'];
    const glass = g => lens.map((s, i) => (i === 2 ? ['CURV 0.02', `GLAS ${g} 0 0 0 0`, 'DISZ 3'] : s));
    for (const [g, sell] of [
      ['MYGLASS', G.MYGLASS.sell],
      ['N-BK7', G['N-BK7'].sell],
    ]) {
      const without = O.fromZemax(zmx(head, glass(g)));
      const im = O.fromZemax(zmx(head, glass(g)), { glasses: G });
      assert.deepEqual(im.missing, [], g);
      assert.deepEqual(im.rows[1].sell, sell, g);
      near(im.rows[1].n, O.sellN(sell, 0.5), 1e-15, g);
      if (g === 'MYGLASS') assert.deepEqual(without.missing, ['MYGLASS']);
      else assert.deepEqual(without.missing, [], 'this tool has N-BK7');
    }
    const old = O.fromZemax(zmx(head, glass('OLD')), { glasses: G });
    near(old.rows[1].n, O.nAt(1.6, 45, 0.5, LD), 1e-12, 'Schott formula: n_d and V_d');
    // a crystal: NAME the ordinary, NAME-E the extraordinary
    const bire = O.fromZemax(
      zmx(head, [
        ['DISZ INFINITY'],
        ['STOP', 'DISZ 10'],
        ['TYPE BIRE__IN', 'PARM 1 1', 'PARM 2 1', 'GLAS XT 0 0 1.5 40', 'DISZ 5'],
        ['TYPE BIRE_OUT', 'DISZ 50'],
        [],
      ]),
      { glasses: G },
    );
    const r = bire.rows.find(r => r.cax);
    assert.deepEqual([r.sell, r.sellO], [G['XT-E'].sell, G.XT.sell]);
    near(r.n, O.sellN(G['XT-E'].sell, 0.5), 1e-15);
    near(r.no, O.sellN(G.XT.sell, 0.5), 1e-15);
    assert.deepEqual(bire.missing, []);
    assert.deepEqual(
      O.fromZemax(zmx(['GCAT SCHOTT MYCAT', ...head], glass('MYGLASS'))).catalogues,
      ['SCHOTT', 'MYCAT'],
      'the catalogues the file names',
    );
  });
});
