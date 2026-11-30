// Zemax export into the original file (Optics.zemaxEdit): the .zmx a design came from, with only what the design changed
// written into it, so the file's designer can diff the two. Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const mirror = o => surf({ type: 'mirror', ...o });
const dist = (a, b) => Math.hypot(...O.add(a, b, -1));
/** Lines that differ between two texts of the same length in lines (else every line from the first difference). */
const changed = (a, b) => {
  const [x, y] = [a, b].map(t => t.split(/\r?\n/));
  const out = [];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) out.push([x[i], y[i]]);
  return out;
};
/** The design traced against the file imported again: the largest distance between their rays where they end. */
function traceDev(rowsA, rowsB, fields = [0]) {
  const [A, B] = [rowsA, rowsB].map(r => O.build(r));
  let dev = 0;
  for (const f of fields)
    for (const [x, y] of [
      [0, 0],
      [0, 0.7],
      [0.7, 0],
      [-0.5, -0.5],
    ]) {
      const ap = rowsA[0].ap;
      const p = O.trace(A, x * ap, y * ap, f);
      const q = O.trace(B, x * ap, y * ap, f);
      assert.equal(q.length, p.length, 'the file traces the rays the design does');
      dev = Math.max(dev, dist(p.at(-1).p, q.at(-1).p));
    }
  return dev;
}
const solved = rows => {
  const r = JSON.parse(JSON.stringify(rows));
  O.applySolves(r);
  return r;
};

// a doublet-like pair of lenses and a fold: on axis, then off it
const lenses = () => [
  { R: 0, t: 20, ap: 10 },
  surf({ name: 'L1 front', R: 80, n: 1.5168, t: 6 }),
  surf({ name: 'L1 back', R: -80, t: 30 }),
  mirror({ name: 'Fold', tilt: 30, t: 40 }),
  surf({ name: 'L2 front', R: 120, n: 1.5168, t: 5 }),
  surf({ name: 'L2 back', R: -120, t: 90 }),
  surf({ name: 'Image' }),
];
/** A file and the design imported from it, as the app imports it. */
function imported(rows, plane = '3d') {
  const text = O.zemax(rows, { fields: [0, 0.5], lambda: 0.55, name: 'lenses' });
  const im = O.fromZemax(text, { plane });
  return { text, sys: { rows: im.rows, fields: im.fields, lambda: im.lambda } };
}
const rowOf = (rows, name) => rows.find(r => r.name === name);

describe('Zemax export into the original file', () => {
  test('an unchanged design gives the file back as it was', () => {
    const { text, sys } = imported(lenses());
    const out = O.zemaxEdit(text, sys, { plane: '3d' });
    assert.equal(out.text, text);
    assert.deepEqual(out.changes, []);
    assert.deepEqual(out.warnings, []);
  });

  test('a radius changed: its curvature line alone', () => {
    const { text, sys } = imported(lenses());
    rowOf(sys.rows, 'L1_front').R = 75;
    const out = O.zemaxEdit(text, sys, { plane: '3d' });
    const d = changed(text, out.text);
    assert.equal(d.length, 1, JSON.stringify(d));
    assert.match(d[0][1], /^\s+CURV /);
    const v = +d[0][1].trim().split(/\s+/)[1];
    assert.ok(Math.abs(v - 1 / 75) < 1e-17, '1/75 (in the file’s own number format)');
    assert.equal(out.dev, 0);
    assert.equal(O.fromZemax(out.text, { plane: '3d' }).rows.find(r => r.name === 'L1_front').R, 75);
  });

  test('a distance changed: its thickness alone, and the file traces as the design', () => {
    const { text, sys } = imported(lenses());
    rowOf(sys.rows, 'L2_back').t = 95;
    const out = O.zemaxEdit(text, sys, { plane: '3d' });
    const d = changed(text, out.text);
    assert.equal(d.length, 1, JSON.stringify(d));
    assert.match(d[0][1], /^\s+DISZ /);
    const v = +d[0][1].trim().split(/\s+/)[1];
    assert.ok(Math.abs(v + 95) < 1e-12, 'after the fold: negative, as OpticStudio has it');
    assert.ok(out.dev < 1e-9, `${out.dev}`);
  });

  test('a fold turned: the coordinate breaks about it move, and what follows stays on the light', () => {
    const { text, sys } = imported(lenses());
    const f = rowOf(sys.rows, 'Fold');
    f.tilt += 2;
    const out = O.zemaxEdit(text, sys, { plane: '3d' });
    const d = changed(text, out.text);
    assert.ok(d.length > 0 && d.length <= 4, JSON.stringify(d));
    assert.ok(d.every(([a, b]) => /^\s+PARM \d /.test(a) && /^\s+PARM \d /.test(b)), JSON.stringify(d));
    const back = O.fromZemax(out.text, { plane: '3d' });
    assert.ok(traceDev(solved(sys.rows), solved(back.rows), [0, 0.5]) < 1e-9);
  });

  test('a surface added or removed: the file can’t take it (a new file then)', () => {
    const { text, sys } = imported(lenses());
    sys.rows.splice(2, 0, { ...sys.rows[2], id: 'new', name: 'Extra' });
    assert.throws(() => O.zemaxEdit(text, sys, { plane: '3d' }), /export a new file/);
  });

  test('UTF-16 and CRLF as OpticStudio saves: the lines keep their ends', () => {
    const { text, sys } = imported(lenses());
    const crlf = text.replace(/\r?\n/g, '\r\n');
    rowOf(sys.rows, 'L2_back').t = 95;
    const out = O.zemaxEdit(crlf, sys, { plane: '3d' });
    assert.equal(out.text.split('\r\n').length, crlf.split('\r\n').length);
    assert.ok(!/[^\r]\n/.test(out.text));
  });
});

// two configurations: one with a plate, one without, a fold turned differently
const relay = () => ({
  rows: [],
  configs: {
    active: 0,
    show: [],
    list: [
      { id: 'c1', name: 'Without plate', set: { b: { t: 400 } } },
      { id: 'c2', name: 'With plate', set: { b: { tilt: 22 } } },
    ],
    rows: [
      { id: 'p', R: 0, t: 150, ap: 8 },
      mirror({ id: 'a', name: 'OAP1', R: -600, k: -1, d: 90, t: 300 }),
      mirror({ id: 'b', name: 'Fold', tilt: 20, t: 200 }),
      surf({ id: 'w', name: 'Plate', n: 1.5168, t: 5, tilt: 3, only: ['c2'] }),
      surf({ id: 'w2', name: 'Plate back', t: 195, tilt: 3, only: ['c2'] }),
      mirror({ id: 'c', name: 'OAP2', R: -800, k: -1, d: 110, tilt: 3, t: 420 }),
      surf({ id: 'f', name: 'Focus' }),
    ],
  },
});
function importedConfigs() {
  const src = relay();
  const D = src.configs.list.map((c, ci) => ({ name: c.name, rows: O.solvedConfig(src, ci) }));
  const { text } = O.zemaxConfigs(D, { fields: [0, [0.1, 0.1]], name: 'relay' });
  const im = O.fromZemax(text, { plane: '3d' });
  const sys = {
    rows: O.configRows({ rows: [], configs: im.configs }, im.configs.active),
    configs: im.configs,
    fields: im.fields,
    lambda: im.lambda,
  };
  return { text, sys };
}
const idOf = (sys, name) => sys.configs.rows.find(r => r.name === name).id;
const designs = sys => O.exportDesigns(sys, sys.rows).map(d => d.rows);

describe('Zemax export into the original file: configurations', () => {
  test('unchanged: the same file', () => {
    const { text, sys } = importedConfigs();
    const out = O.zemaxEdit(text, sys, { plane: '3d' });
    assert.equal(out.text, text);
  });

  test('a value one configuration has of its own: its operand alone', () => {
    const { text, sys } = importedConfigs();
    const id = idOf(sys, 'Fold');
    const c2 = sys.configs.list[1];
    const was = O.configRows(sys, 1).find(r => r.id === id).tilt;
    c2.set[id] = { ...c2.set[id], tilt: was + 0.5 };
    const out = O.zemaxEdit(text, sys, { plane: '3d' });
    const back = O.fromZemax(out.text, { plane: '3d' });
    const A = designs(sys);
    const B = designs({ rows: back.rows, configs: back.configs });
    A.forEach((rows, ci) => assert.ok(traceDev(rows, B[ci]) < 1e-9, `configuration ${ci + 1}`));
    assert.deepEqual(out.warnings, []);
    // (configuration 1's light meets every surface as it did: its values untouched)
    const was1 = O.fromZemax(text, { plane: '3d', config: 1 }).rows;
    const now1 = O.fromZemax(out.text, { plane: '3d', config: 1 }).rows;
    assert.deepEqual(now1, was1);
    assert.ok(out.changes.length <= 5, out.changes.join('; '));
  });

  test('a value made to differ between configurations: operands for it, the rest as it was', () => {
    const { text, sys } = importedConfigs();
    const id = idOf(sys, 'OAP2');
    const c2 = sys.configs.list[1];
    const r = O.configRows(sys, 1).find(r => r.id === id);
    c2.set[id] = { ...c2.set[id], R: r.R * 1.01 };
    const out = O.zemaxEdit(text, sys, { plane: '3d' });
    assert.match(out.text, /^CRVT\s+\d+\s+1 /m);
    assert.match(out.text, /^CRVT\s+\d+\s+2 /m);
    const back = O.fromZemax(out.text, { plane: '3d' });
    const A = designs(sys);
    const B = designs({ rows: back.rows, configs: back.configs });
    A.forEach((rows, ci) => assert.ok(traceDev(rows, B[ci]) < 1e-9, `configuration ${ci + 1}`));
  });

  test('configurations that aren’t the file’s: refused', () => {
    const { text, sys } = importedConfigs();
    sys.configs.list.push({ ...sys.configs.list[1], id: 'c3', name: 'Another' });
    assert.throws(() => O.zemaxEdit(text, sys, { plane: '3d' }), /configurations aren’t the file’s/);
  });
});

// the reference design (untracked: skipped when absent) and its re-optimized copy
const REF = path.join(__dirname, '..', 'ref', 'Tele1.4 Pol5.7 Cam2.3 OFD5.9.zmx');
const KVG = path.join(__dirname, '..', 'ref', 'Tele1.4 Pol5.7 Cam2.3 OFD5.9 - kvg_1200gr_ff.json');
const AGF = path.join(__dirname, '..', 'ref', 'BIREFRINGENT_HK.agf');
const TELMOD = path.join(
  __dirname,
  '..',
  'ref',
  '2026_11_28',
  'Tele1.4 Pol5.7 Cam2.3 OFD5.9 1200gr ffimager kvg telmod.json',
);
describe('Zemax export into the original file: the reference design', { skip: !fs.existsSync(REF) }, () => {
  const src = fs.existsSync(REF) && O.decodeText(new Uint8Array(fs.readFileSync(REF)));
  const glasses = fs.existsSync(AGF) ? O.parseAGF(O.decodeText(new Uint8Array(fs.readFileSync(AGF)))) : {};

  test('imported and unchanged: byte for byte', () => {
    const im = O.fromZemax(src, { glasses, plane: 'auto' }); // (as the app imports it, and the edit takes it)
    const { rows, configs, fields, lambda, lambdas } = im;
    const sys = { rows, configs, fields, lambda, lambdas };
    assert.equal(O.zemaxEdit(src, sys, { glasses }).text, src);
  });

  const noKvg = { skip: !fs.existsSync(KVG) };
  test('without the catalogue its crystals came in with: refused, naming them', noKvg, () => {
    const sys = JSON.parse(fs.readFileSync(KVG, 'utf8'));
    assert.throws(
      () => O.zemaxEdit(src, sys, {}),
      e => /MGF2_LI/.test(e.message) && e.needGlasses?.includes('MGF2_LI'),
    );
  });

  test(
    're-optimized (grating, OAP2 freeform, fixed detector): the SpectroPols and the lens guider trace as designed',
    { skip: !fs.existsSync(KVG) || !fs.existsSync(AGF) },
    () => {
      const sys = JSON.parse(fs.readFileSync(KVG, 'utf8'));
      const out = O.zemaxEdit(src, sys, { glasses });
      for (const k of [2, 3, 4]) assert.ok(out.devs[k] < 1e-6, `configuration ${k}: ${out.devs[k]} mm`);
      // (the detector the design fixes where SpectroPol has it: Telescope's slit and the OAP guider can't reach it)
      assert.ok(out.warnings.some(w => /HWK4123.*configurations 1, 5/.test(w)));
      // the file's own structure: as many surfaces, the freeform written as an Extended Polynomial into OAP2's
      assert.equal(out.text.match(/^SURF /gm).length, src.match(/^SURF /gm).length);
      assert.match(out.changes.join('\n'), /surface 40 \(OAP2 Imager\): .*TYPE, XDAT 1/);
    },
  );

  test(
    'the telescope moved (M2), OAP1 reshaped before a chief-ray solve, OAP2 a tangent-frame freeform: as designed once ' +
      'OpticStudio works the solves out again',
    { skip: !fs.existsSync(TELMOD) || !fs.existsSync(AGF) },
    () => {
      const sys = JSON.parse(fs.readFileSync(TELMOD, 'utf8'));
      O.replaceConfigs(sys); // (as the app opens it)
      const out = O.zemaxEdit(src, sys, { rows: sys.rows, glasses });
      for (const k of [2, 3, 4]) assert.ok(out.devs[k] < 1e-5, `configuration ${k}: ${out.devs[k]} mm`);
      assert.ok(!out.warnings.some(w => /OAP2/.test(w)), 'OAP2 written');
      // OAP2 an Off-Axis Conic Freeform, written once (its centre on its parent's y axis in both SpectroPols)
      const s40 = out.text.split(/\r?\n(?=SURF )/).find(b => /^SURF 40\b/.test(b));
      assert.match(s40, /TYPE OFFAXISCF/);
      assert.ok(!/^(PRAM|XDAT) +40 /m.test(out.text), 'OAP2 alike in every configuration');
      // their round apertures (CLAP about OBDC) moved with the light: OAP1's beam lands ~22 mm further out on its new parent
      assert.ok(!out.warnings.some(w => /CLAP/.test(w)), 'no ray stopped');
      const obdc = zi => {
        const lines = out.text.split(/\r?\n/);
        const at = lines.findIndex(l => l === `SURF ${zi}`);
        return +lines.slice(at, at + 40).find(l => /^\s*OBDC/.test(l)).trim().split(/\s+/)[2];
      };
      assert.ok(Math.abs(obdc(22) + 59.55) < 0.05, `OAP1 OBDC ${obdc(22)}`);
      // the saved configuration's solved breaks are what OpticStudio will work out: nothing moves when they are
      for (const k of [1, 2, 3, 4, 5]) {
        const opt = { config: k, frames: true, plane: '3d', keepDummies: true, glasses, fixed: false };
        const [a, b] = [false, true].map(resolve => O.fromZemax(out.text, { ...opt, resolve }).frames);
        for (const zi of Object.keys(a)) assert.ok(dist(a[zi].O, b[zi].O) < 1e-9, `configuration ${k}, surface ${zi}`);
      }
      // the shared imager in one place in both SpectroPols (placed by turning it about its axis: it has a rectangular
      // aperture)
      const F = [2, 3].map(k => O.fromZemax(out.text, { config: k, frames: true, glasses, fixed: false }).frames[40]);
      assert.ok(dist(F[0].O, F[1].O) < 1e-6 && dist(F[0].Z, F[1].Z) < 1e-9);
    },
  );
});

describe('Zemax export into the original file: what OpticStudio works out again', () => {
  /** A collimated beam onto an OAP (decentred on its parent by a break), then a break whose decenter y and tilt x are
   *  chief-ray solves (PPAR p −1 1 0), and the detector: the solved values as given (OpticStudio's, in a saved file). */
  const file = (p2, p3, oap = []) =>
    [
      'VERS 190513 80 123457',
      'MODE SEQ',
      'UNIT MM X W X CM MR CPMM',
      'ENPD 16',
      'FTYP 0 0 2 1 0 0 0',
      'XFLN 0 0',
      'YFLN 0 0.5',
      'WAVM 1 0.55 1',
      'PWAV 1',
      ...[
        ['TYPE STANDARD', 'CURV 0', 'DISZ INFINITY'],
        ['STOP', 'TYPE STANDARD', 'CURV 0', 'DISZ 60'],
        ['TYPE COORDBRK', 'PARM 2 -40', 'DISZ 0'],
        ['COMM OAP', 'TYPE STANDARD', 'CURV -0.005', 'CONI -1', 'GLAS MIRROR 0 0 1.5 40 0 0 0 0 0 0', 'DISZ 0', ...oap],
        ['TYPE COORDBRK', `PARM 2 ${p2}`, 'PPAR 2 -1 1 0', `PARM 3 ${p3}`, 'PPAR 3 -1 1 0', 'DISZ -90'],
        ['COMM Det', 'TYPE STANDARD', 'CURV 0', 'DISZ 0'],
      ].flatMap((l, i) => [`SURF ${i}`, ...l.map(x => '  ' + x)]),
    ].join('\n');
  const solvedFile = (oap = []) => {
    const s = O.fromZemax(file(0, 0, oap), { plane: '3d', frames: true, resolve: true }).solved[4];
    return file(s[2], s[3], oap);
  };

  test('a mirror reshaped before a chief-ray solve: the moves made with its new shape, the solve written as it then is', () => {
    const src = solvedFile();
    const im = O.fromZemax(src, { plane: '3d' });
    const rows = structuredClone(im.rows);
    rows.find(r => r.name === 'OAP').R *= 1.05; // (its light turns otherwise: the solve aims the break anew)
    const ed = O.zemaxEdit(src, { ...im, rows }, { plane: '3d' });
    assert.deepEqual(ed.warnings, []);
    assert.ok(ed.dev < 1e-9, `dev ${ed.dev}`);
    const [a, b] = [false, true].map(resolve => O.fromZemax(ed.text, { plane: '3d', frames: true, resolve }).frames);
    for (const zi of Object.keys(a)) assert.ok(dist(a[zi].O, b[zi].O) < 1e-9, `surface ${zi}`);
  });

  test('a round aperture decentred on the light (CLAP, OBDC) stays on it when the light lands elsewhere on the parent', () => {
    // (the import doesn't read CLAP: OpticStudio would stop every ray there, the trace wouldn't see it)
    const src = solvedFile(['CLAP 0 10 0', 'OBDC 0.000000000000E+00 4.000000000000E+01']);
    const im = O.fromZemax(src, { plane: '3d' });
    const rows = structuredClone(im.rows);
    const m = rows.find(r => r.name === 'OAP');
    m.d += 15; // (the segment 15 mm further out on its parent: the light lands there)
    const ed = O.zemaxEdit(src, { ...im, rows }, { plane: '3d' });
    assert.deepEqual(ed.warnings, []);
    const y = +/^\s*OBDC \S+ (\S+)/m.exec(ed.text)[1];
    assert.ok(Math.abs(y - 55) < 1e-6, `OBDC y ${y}`);
    assert.match(ed.changes.join('\n'), /surface 3 \(OAP\): .*OBDC/);
  });

  test('a tangent-frame freeform on a surface the file has at its parent’s vertex: moved to its tangent frame, an OFFAXISCF', () => {
    const src = solvedFile();
    const im = O.fromZemax(src, { plane: '3d' });
    const rows = structuredClone(im.rows);
    const m = rows.find(r => r.name === 'OAP');
    m.ff = { type: 'xy', frame: 'tangent', norm: 10, c: { '2,0': 2e-3, '0,2': -1e-3, '2,1': 5e-4 } };
    const ed = O.zemaxEdit(src, { ...im, rows }, { plane: '3d' });
    assert.deepEqual(ed.warnings, []);
    assert.ok(ed.dev < 1e-9, `dev ${ed.dev}`); // (exact: no refit)
    assert.match(ed.text, /TYPE OFFAXISCF/);
    assert.doesNotMatch(ed.text, /TYPE XPOLYNOM/);
    // its Y0 the segment centre on the parent (40 mm out), its frame there: the break before it no longer decentres 40
    assert.ok(Math.abs(+/^\s*XDAT 1 (\S+)/m.exec(ed.text)[1] - 40) < 1e-9);
  });
});
