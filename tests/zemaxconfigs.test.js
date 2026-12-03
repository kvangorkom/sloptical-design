// Zemax export of several configurations in one .zmx (OpticStudio's multi-configuration editor) and of double passes
// (the way back written out as surfaces), checked by importing the file again. Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const mirror = o => surf({ type: 'mirror', ...o });
const near = (a, b, tol, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} got ${a}, expected ${b} ± ${tol}`);
const dist = (a, b) => Math.hypot(...O.add(a, b, -1));

/** A design with configurations: rows in the pool, each configuration's values (set) and members (only). */
function withConfigs(pool, list, only = {}) {
  const rows = pool.map(r => ({ ...r }));
  for (const [id, ids] of Object.entries(only)) rows.find(r => r.id === id).only = ids;
  return { rows: [], configs: { active: 0, show: [], list, rows } };
}
const designsOf = sys => sys.configs.list.map((c, ci) => ({ name: c.name, rows: O.solvedConfig(sys, ci) }));
const importedRows = (im, ci) => O.configRows({ rows: [], configs: im.configs }, ci);

// an OAP relay with a fold, out of the plane at the second OAP; a plate in one configuration only
const relay = () =>
  withConfigs(
    [
      { id: 'p', R: 0, t: 150, ap: 8 },
      mirror({ id: 'a', name: 'OAP1', R: -600, k: -1, d: 90, t: 300 }),
      mirror({ id: 'b', name: 'Fold', tilt: 20, t: 200 }),
      surf({ id: 'w', name: 'Plate', n: 1.5168, t: 5, tilt: 3 }),
      surf({ id: 'w2', name: 'Plate back', t: 195, tilt: 3 }),
      mirror({ id: 'c', name: 'OAP2', R: -800, k: -1, d: 110, tilt: 3, tiltY: 12, clock: 40, t: 420 }),
      surf({ id: 'f', name: 'Focus' }),
    ],
    [
      { id: 'c1', name: 'Without plate', set: { b: { t: 400 } } },
      { id: 'c2', name: 'With plate', set: { b: { tilt: 22 } } },
    ],
    { w: ['c2'], w2: ['c2'] },
  );

describe('Zemax: several configurations in one file', () => {
  test('re-imported, every configuration has its surfaces where they were', () => {
    const sys = relay();
    const D = designsOf(sys);
    const { text, warnings } = O.zemaxConfigs(D, { fields: [0, [0.1, 0.1]], name: 'relay' });
    assert.deepEqual(warnings, []);
    assert.match(text, /^MNUM 2 1$/m);
    assert.match(text, /^MOFF 0 2 "With plate"/m);
    const im = O.fromZemax(text, { plane: '3d' });
    assert.equal(im.configs.list.length, 2);
    D.forEach((d, ci) => {
      const A = O.build(d.rows);
      const rows = importedRows(im, ci);
      const B = O.build(rows);
      assert.deepEqual(
        rows.slice(1).map(r => r.name),
        d.rows.slice(1).map(r => r.name.replace(/\s+/g, '_')),
        `${d.name}: the same surfaces (names as the export writes them)`,
      );
      A.forEach((s, i) => {
        near(dist(s.V, B[i].V), 0, 1e-8, `${d.name} ${d.rows[i + 1].name}: vertex`);
        near(dist(s.ez, B[i].ez), 0, 1e-10, `${d.name} ${d.rows[i + 1].name}: axis`);
      });
    });
  });

  test('only what differs goes in the editor: the plate ignored in one, the fold’s break and spacing', () => {
    const { text } = O.zemaxConfigs(designsOf(relay()));
    const ops = text.split('\r\n').filter(l => /^(IGNM|THIC|PRAM|CRVT|CONN|MCOM)/.test(l));
    const ign = ops.filter(l => l.startsWith('IGNM'));
    assert.equal(ign.length, 4, 'two plate surfaces (each with its break), in two configurations');
    assert.ok(ign.some(l => /^IGNM \d+ 1 1 /.test(l)) && ign.some(l => /^IGNM \d+ 2 0 /.test(l)));
    assert.ok(!ops.some(l => /^(CRVT|CONN|MCOM)/.test(l)), 'curvatures, conics and names are shared');
    // the shared surfaces after the fork agree to round-off: nothing written for them
    const surfs = text.split(/SURF \d+/).length - 1;
    assert.ok(
      ops.every(l => +l.split(' ')[1] < surfs - 4),
      'OAP2 and the focus are written once',
    );
  });

  test('a single design writes no editor', () => {
    const { text } = O.zemaxConfigs([designsOf(relay())[0]]);
    assert.doesNotMatch(text, /^MNUM/m);
  });
});

describe('Zemax: a double pass written out', () => {
  // a paraboloid focusing a collimated beam onto a caliball centred on its focus
  const ball = () => {
    const rows = [
      { R: 0, t: 100, ap: 10 },
      mirror({ name: 'OAP', R: -400, k: -1, d: 50, t: 203.125 }),
      mirror({ name: 'Ball', R: 10, dp: true, ball: true }),
    ];
    rows[1].solve = { t: { type: 'centre' } };
    O.applySolves(rows);
    return rows;
  };

  test('the way back becomes surfaces of its own: the same optics, then the pupil plane; every ray as traced', () => {
    const rows = ball();
    const S = O.build(rows);
    const txt = O.zemax(rows);
    assert.match(txt, /COMM OAP_\(back\)/);
    assert.match(txt, /COMM Pupil_\(back\)/);
    const im = O.fromZemax(txt, { plane: '3d' });
    assert.deepEqual(
      im.rows.slice(1).map(r => r.name),
      ['OAP', 'Ball', 'OAP_(back)', 'Pupil_(back)'],
    );
    const B = O.build(im.rows);
    near(dist(B[2].V, S[0].V), 0, 1e-8, 'the OAP met again where it is');
    near(dist(B[3].V, [0, 0, 0]), 0, 1e-8, 'back on the pupil');
    for (const [x, y] of [
      [0, 0],
      [6, 0],
      [0, -7],
      [5, 5],
    ]) {
      const a = O.traceDP(S, x, y, 0).at(-1);
      const b = O.trace(B, x, y, 0).at(-1);
      near(dist(a.p, b.p), 0, 1e-8, `ray (${x}, ${y}) on the pupil`);
      near(a.L, b.L, 1e-8, `ray (${x}, ${y}) path`);
    }
  });

  test('a slightly 3D design (tilts of 1e-4°) with a caliball: the way back still re-imports as traced', () => {
    // near a retro-reflection the frame carried past the mirror used to hang on round-off, so the import read the
    // optics after it differently from the tracer
    const rows = [
      { R: 0, t: 138.37291967811, ap: 1.8671621766439 },
      surf({ name: 'Plane', t: 93.779211556732, tiltY: -0.00016108697008183 }),
      mirror({
        name: 'OAP',
        R: -400,
        k: -1,
        d: 70.545239066225,
        tiltY: -0.00016108697002458,
        clock: 0.012982311569901,
        t: 200,
      }),
      mirror({ name: 'Ball', R: 6.35, dp: true, ball: true }),
    ];
    rows[2].solve = { t: { type: 'centre' } };
    O.applySolves(rows);
    const S = O.build(rows);
    const B = O.build(O.fromZemax(O.zemax(rows), { plane: '3d' }).rows);
    for (const [x, y] of [
      [0, 0],
      [1, 0.5],
    ]) {
      const a = O.traceDP(S, x, y, 0).at(-1);
      const b = O.trace(B, x, y, 0).at(-1);
      near(dist(a.p, b.p), 0, 1e-7, `ray (${x}, ${y})`);
    }
  });

  test('configurations with different ways back: each re-imported traces as its double pass', () => {
    const sys = withConfigs(
      [
        { id: 'p', R: 0, t: 100, ap: 10 },
        mirror({ id: 'o1', name: 'OAP1', R: -400, k: -1, d: 50, t: 400 }),
        mirror({ id: 'cb', name: 'Ball', R: 10, dp: true, ball: true, solve: { t: undefined } }),
        mirror({ id: 'o2', name: 'OAP2', R: -800, k: -1, d: 100, t: 300 }),
        mirror({ id: 'ff', name: 'Flat', dp: true }),
      ],
      [
        { id: 'c1', name: 'Caliball', set: { o1: { t: 193.125 } } },
        { id: 'c2', name: 'Flat', set: {} },
      ],
      { cb: ['c1'], o2: ['c2'], ff: ['c2'] },
    );
    delete sys.configs.rows.find(r => r.id === 'cb').solve;
    const D = designsOf(sys);
    const { text } = O.zemaxConfigs(D);
    const im = O.fromZemax(text, { plane: '3d' });
    D.forEach((d, ci) => {
      const S = O.build(d.rows);
      assert.ok(S.dp, `${d.name}: a double pass`);
      const B = O.build(importedRows(im, ci));
      assert.equal(B.length, 2 * S.length, `${d.name}: out, back, and the pupil`);
      for (const [x, y] of [
        [0, 0],
        [4, -3],
      ]) {
        const a = O.traceDP(S, x, y, 0).at(-1);
        const b = O.trace(B, x, y, 0).at(-1);
        near(dist(a.p, b.p), 0, 1e-7, `${d.name}: ray (${x}, ${y})`);
        near(a.L, b.L, 1e-7, `${d.name}: path`);
      }
    });
  });
});

describe('Zemax: what differs between configurations, as OpticStudio would hold it', () => {
  /** Every ray of a small grid traced through rows a and b agrees where it ends (in the room). */
  function sameRays(a, b, tol, msg) {
    const [A, B] = [a, b].map(rs => O.build(rs));
    const ap = a[0].ap;
    for (const [x, y] of [
      [0, 0],
      [0, 0.9],
      [0.9, 0],
      [-0.6, -0.6],
    ]) {
      const p = O.trace(A, x * ap, y * ap, 0);
      const q = O.trace(B, x * ap, y * ap, 0);
      assert.ok(p.length === A.length && q.length === B.length, `${msg}: ray (${x}, ${y}) reaches the end`);
      near(dist(p.at(-1).p, q.at(-1).p), 0, tol, `${msg}: ray (${x}, ${y})`);
    }
  }

  // a Wollaston of a (made-up) catalogue crystal, axes crossed (y, then x) and across the beam, then a focusing mirror:
  // ordinary then extraordinary in configuration 1, the other way round in 2 (as a spectropolarimeter's two beams)
  const agf = [
    'CC Test crystals',
    'NM XTAL 2 0 1.53 70 0 0 0',
    'CD 0.5 0.005 0.4 0.01 2.0 500 0 0 0 0',
    'NM XTAL-E 2 0 1.55 68 0 0 0',
    'CD 0.52 0.005 0.41 0.01 2.1 500 0 0 0 0',
  ].join('\n');
  const glasses = Object.fromEntries(
    Object.entries(O.parseAGF(agf)).map(([k, g]) => [k, { ...g, cat: 'TESTCAT' }]),
  );
  const zmx = (head, surfs) =>
    [...head, ...surfs.flatMap((s, i) => [`SURF ${i}`, ...s.map(l => '  ' + l)])].join('\r\n');
  const wollaston = zmx(
    [
      ...['ENPD 4', 'FTYP 0 0 1 1', 'YFLN 0', 'WAVM 1 0.5875618 1', 'PWAV 1', 'GCAT SCHOTT TESTCAT', 'MNUM 2 1'],
      'MOFF 0 1 "o then e" 0 0 0 1 1 0 0.0 "" 0',
      'MOFF 0 2 "e then o" 0 0 0 1 1 0 0.0 "" 0',
      'PRAM 2 1 0.0E+00 0 1 0 1 1 1 0 0 "" 0',
      'PRAM 2 2 1.0E+00 0 1 0 1 1 1 0 0 "" 0',
      'PRAM 6 1 1.0E+00 0 1 0 1 1 1 0 0 "" 0',
      'PRAM 6 2 0.0E+00 0 1 0 1 1 1 0 0 "" 0',
    ],
    [
      ['DISZ INFINITY'],
      ['STOP', 'DISZ 10'],
      ['COMM W1', 'TYPE BIRE__IN', 'PARM 3 1', 'GLAS XTAL 0 0 1.53 70', 'DISZ 5'],
      ['TYPE COORDBRK', 'PARM 3 35', 'DISZ 0'],
      ['COMM W1 out', 'TYPE BIRE_OUT', 'GLAS XTAL 0 0 1.53 70', 'DISZ 0'],
      ['COMM Gap', 'DISZ 0'],
      ['COMM W2', 'TYPE BIRE__IN', 'PARM 1 1', 'PARM 2 1', 'GLAS XTAL 0 0 1.53 70', 'DISZ 0'],
      ['TYPE COORDBRK', 'PARM 3 -35', 'DISZ 5'],
      ['COMM W2 out', 'TYPE BIRE_OUT', 'DISZ 50'],
      ['COMM Mirror', 'CURV -0.005', 'GLAS MIRROR', 'DISZ -100'],
      ['COMM Image'],
    ],
  );

  test('a crystal by its catalogue name as birefringent surfaces, only its mode differing: each configuration traced', () => {
    const im = O.fromZemax(wollaston, { plane: '3d', glasses });
    const D = designsOf({ rows: [], configs: im.configs });
    const ex = rs => rs.filter(r => r.cax).map(r => r.name);
    assert.deepEqual([0, 1].map(ci => ex(D[ci].rows)), [['W2'], ['W1']], 'the extraordinary ray in each');
    const { text, warnings } = O.zemaxConfigs(D, { lambda: 0.5875618, glasses });
    assert.deepEqual(warnings, []);
    assert.match(text, /^GCAT SCHOTT TESTCAT$/m);
    const types = text.match(/TYPE BIRE_[_A-Z]+/g);
    assert.deepEqual(types, ['TYPE BIRE__IN', 'TYPE BIRE_OUT', 'TYPE BIRE__IN', 'TYPE BIRE_OUT']);
    assert.ok(!/___BLANK/.test(text), 'no model glasses');
    assert.ok(/GLAS XTAL 0 0 1\.53/.test(text), 'the crystal by name, its n_d and V_d as the catalogue has them');
    // the mode (parameter 1) in the editor, the axis (parameters 2 to 4) in the lens data: one crystal for both
    const surfs = text.split(/\r\nSURF \d+\r\n/).slice(1);
    const bire = surfs.map((s, i) => [i, s]).filter(([, s]) => /TYPE BIRE__IN/.test(s));
    const modes = bire.map(([i]) =>
      text.match(new RegExp(`^PRAM ${i} \\d \\S+ 0 1 `, 'gm')).map(l => +l.split(' ')[3]),
    );
    assert.deepEqual(modes, [
      [0, 1],
      [1, 0],
    ]);
    const ax = bire.map(([, s]) =>
      [2, 3, 4].map(p => Math.abs(+(s.match(new RegExp(`^  PARM ${p} (\\S+)$`, 'm'))?.[1] ?? 0))),
    );
    ax.forEach(a => a.forEach((v, k) => near(v, Math.round(v), 1e-12, `axis ${k}`)));
    assert.deepEqual(ax.map(a => a.map(Math.round)), [
      [0, 1, 0],
      [1, 0, 0],
    ]);
    const back = O.fromZemax(text, { plane: '3d', glasses });
    D.forEach((d, ci) => sameRays(d.rows, importedRows(back, ci), 1e-9, d.name));
  });

  test('a crystal straight into another (no surface between): the first closed by a BIRE_OUT where the second begins', () => {
    const lam = 0.5875618;
    const [o, e] = [glasses.XTAL.sell, glasses['XTAL-E'].sell];
    const [no, ne] = [o, e].map(s => O.sellN(s, lam));
    const X = { n: no, sell: o };
    const E = cax => ({ n: ne, sell: e, no, sellO: o, cax });
    const DEF = { name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, n: 1, ap: 0 };
    const rows = (w1, w2) => [
      { R: 0, t: 10, ap: 2, lam, id: 'p' },
      { ...DEF, name: 'W1', ...w1, t: 5, id: 'w1' },
      { ...DEF, name: 'W2', ...w2, tiltY: 35, t: 5, id: 'w2' }, // (the interface: W1's crystal straight into W2's)
      { ...DEF, name: 'Back', t: 50, id: 'w3' },
      { ...DEF, name: 'Mirror', type: 'mirror', R: -200, t: 100, id: 'm' },
      { ...DEF, name: 'Image', id: 'im' },
    ];
    const D = [
      { name: 'o then e', rows: rows(X, E([0, 1, 0])) },
      { name: 'e then o', rows: rows(E([1, 0, 0]), X) },
    ];
    const { text, warnings } = O.zemaxConfigs(D, { lambda: lam, glasses });
    assert.deepEqual(warnings, []);
    // (coordinate breaks may come between them: only the order of the crystal's surfaces matters)
    const types = text.match(/TYPE BIRE\w+/g);
    assert.deepEqual(types, ['TYPE BIRE__IN', 'TYPE BIRE_OUT', 'TYPE BIRE__IN', 'TYPE BIRE_OUT']);
    const back = O.fromZemax(text, { plane: '3d', glasses });
    D.forEach((d, ci) => sameRays(d.rows, importedRows(back, ci), 1e-9, d.name));
  });

  test('without the catalogue, this tool’s own crystal by its name (OpticStudio’s BIREFRINGENT)', () => {
    const im = O.fromZemax(wollaston.replace(/XTAL/g, 'MGF2'), { plane: '3d' });
    const { text, warnings } = O.zemaxConfigs(designsOf({ rows: [], configs: im.configs }), { lambda: 0.5875618 });
    assert.deepEqual(warnings, []);
    assert.match(text, /^GCAT SCHOTT BIREFRINGENT$/m);
    assert.equal(text.match(/TYPE BIRE__IN/g).length, 2);
  });

  test('a crystal no catalogue names: isotropic nₑ, said so; its model glass per configuration (MIND, MABB)', () => {
    const im = O.fromZemax(wollaston, { plane: '3d', glasses });
    const D = designsOf({ rows: [], configs: im.configs });
    for (const d of D)
      for (const r of d.rows) for (const k of ['sell', 'sellO', 'glass', 'abbe', 'abbeO']) delete r[k];
    const { text, warnings } = O.zemaxConfigs(D, { lambda: 0.5875618 });
    assert.ok(warnings.length && warnings.every(w => /no catalogue names/.test(w)), warnings.join('; '));
    assert.ok(!/BIRE/.test(text));
    assert.equal(text.match(/^MIND /gm).length, 4, 'the glasses that differ (n_d), in the editor');
    assert.ok(!/^MABB /m.test(text), 'their Abbe numbers (none) alike');
    const back = O.fromZemax(text, { plane: '3d' });
    const iso = rows => rows.map(r => (({ cax, no, ...q }) => q)(r)); // (as written: isotropic, of nₑ)
    D.forEach((d, ci) => sameRays(iso(d.rows), importedRows(back, ci), 1e-9, d.name));
  });

  test('a catalogue glass by its name in a single design too', () => {
    const rows = [
      { R: 0, t: 10, ap: 4 },
      surf({ name: 'Plate', n: 0, t: 5 }),
      surf({ name: 'Back', t: 20 }),
    ];
    rows[1].sell = glasses.XTAL.sell;
    rows[1].n = O.sellN(rows[1].sell, 0.5);
    const txt = O.zemax(rows, { lambda: 0.5, glasses });
    assert.match(txt, /GLAS XTAL 0 0/);
    assert.match(txt, /^GCAT SCHOTT TESTCAT$/m);
  });
});

describe('Zemax: fixed hardware written as one surface', () => {
  const DEF = { name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0 };
  /** A prism whose glass differs by configuration, turned out of the plane, so each configuration's light reaches the OAP
   *  (a freeform) clocked its own way; the OAP and detector are fixed hardware. */
  function clocked() {
    const sys = {
      fields: [0],
      rows: [
        { R: 0, t: 20, ap: 5 },
        { ...DEF, name: 'Prism in', n: 1.5, t: 5 },
        { ...DEF, name: 'Prism out', tilt: 10, tiltY: 6, t: 100 },
        {
          ...DEF,
          type: 'mirror',
          name: 'OAP',
          R: -400,
          k: -1,
          d: 60,
          t: 150,
          ff: { type: 'xy', norm: 10, c: { '2,1': 2e-4, '3,0': 1e-4, '0,3': -1e-4 } },
        },
        { ...DEF, name: 'Detector' },
      ],
    };
    O.addConfig(sys);
    O.setVariesByConfig(sys, sys.rows[1].id, 'n', true);
    sys.rows[1].n = 1.6;
    O.writeBack(sys);
    O.setFixed(sys, true);
    return sys;
  }

  test('a placed freeform: its frame and terms the placing configuration’s, only the breaks around it differ', () => {
    const sys = clocked();
    const D = O.exportDesigns(sys);
    assert.ok(D[1].placed.size > 0, 'configuration 2 has placed rows');
    const { text, warnings } = O.zemaxConfigs(D, { glasses: {} });
    assert.ok(!warnings.some(w => /terms differ/.test(w)), warnings.join('; '));
    const back = O.fromZemax(text, { plane: '3d' });
    D.forEach((d, ci) => {
      const rows = importedRows(back, ci);
      const ap = d.rows[0].ap;
      const [A, B] = [d.rows, rows].map(rs => O.build(rs));
      for (const [x, y] of [
        [0, 0],
        [0, 0.8],
        [0.8, 0],
        [-0.5, 0.5],
      ]) {
        const p = O.trace(A, x * ap, y * ap, 0).at(-1);
        const q = O.trace(B, x * ap, y * ap, 0).at(-1);
        near(dist(p.p, q.p), 0, 1e-7, `${d.name}: ray (${x}, ${y})`);
      }
    });
  });

  test('a placed surface keeps its own name in each configuration (MCOM)', () => {
    const sys = clocked();
    const id = sys.rows[4].id;
    O.setVariesByConfig(sys, id, 'name', true);
    sys.configs.list[1].set[id].name = 'Camera';
    const D = O.exportDesigns(sys);
    assert.ok(D[1].placed.has(id), 'the detector is placed by configuration 1');
    const { text } = O.zemaxConfigs(D, { glasses: {} });
    const mcom = text.split(/\r?\n/).filter(l => l.startsWith('MCOM'));
    assert.deepEqual(
      mcom.map(l => l.match(/"([^"]*)"/)[1]),
      ['Detector', 'Camera'],
    );
  });
});
