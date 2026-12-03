// Fixed hardware: optics that configurations share stay where the first configuration (in the list) that has them puts
// them, and each other configuration meets them there along its own light (sys.configs.fixed; src/engine/configs.js).
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const DEF = { name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0 };
const mirror = o => ({ ...DEF, type: 'mirror', ...o });
/** A collimated beam through a prism whose glass differs by configuration (as a Wollaston's two polarisations see two
 *  indices), so each configuration's light leaves it at its own angle, then an OAP and a detector that both share. */
function design({ exit = 10, n2 = 1.6, after = 100, oap = { R: -400, k: -1, d: 60 } } = {}) {
  const sys = {
    fields: [0],
    rows: [
      { R: 0, t: 20, ap: 5 },
      { ...DEF, name: 'Prism in', n: 1.5, t: 5 },
      { ...DEF, name: 'Prism out', tilt: exit, t: after },
      mirror({ name: 'OAP', ...oap, t: 150 }),
      { ...DEF, name: 'Detector' },
    ],
  };
  O.addConfig(sys);
  O.setVariesByConfig(sys, sys.rows[1].id, 'n', true);
  sys.rows[1].n = n2; // (configuration 2, active)
  O.writeBack(sys);
  return sys;
}
const id = (sys, name) => sys.configs.rows.find(r => r.name === name).id;
/** Surface `name` of configuration ci as built (its solves applied): vertex and normal. */
function surf(sys, ci, name) {
  const rows = O.solvedConfig(sys, ci);
  const i = rows.findIndex(r => r.name === name);
  return O.build(rows)[i - 1];
}
const apart = (a, b) => Math.hypot(...a.V.map((v, k) => v - b.V[k]));
const turned = (a, b) => Math.acos(Math.min(1, O.dot(a.ez, b.ez)));

describe('fixed hardware', () => {
  test('off (as before): the shared optics after the prism are placed along each configuration’s own light', () => {
    const sys = design();
    assert.ok(apart(surf(sys, 0, 'OAP'), surf(sys, 1, 'OAP')) > 1); // ~1° apart over 100 mm
    const json = JSON.stringify(sys);
    O.placeConfigs(sys); // (nothing to do)
    assert.equal(JSON.stringify(sys), json);
    assert.ok(sys.configs.list.every(c => !c.placed));
  });

  test('a design without configurations is untouched', () => {
    const sys = { fields: [0], rows: design().configs.rows.map(({ id, only, ...r }) => r) };
    const json = JSON.stringify(sys);
    O.placeConfigs(sys);
    O.setFixed(sys, true);
    assert.equal(JSON.stringify(sys), json);
  });

  test('on: each other configuration meets the first one’s optics where it has them', () => {
    const sys = design();
    const before = JSON.stringify(sys);
    O.setFixed(sys, true);
    for (const name of ['OAP', 'Detector']) {
      const [a, b] = [surf(sys, 0, name), surf(sys, 1, name)];
      assert.ok(apart(a, b) < 1e-9, `${name} ${apart(a, b)}`);
      assert.ok(turned(a, b) < 1e-9);
    }
    // the second configuration's own values for them are where it meets them: the OAP off-centre, the detector tilted
    const r1 = O.configRows(sys, 1);
    const oap = r1.find(r => r.name === 'OAP');
    assert.ok(Math.abs(oap.d - 60) > 0.1);
    assert.ok(sys.configs.list[1].placed[id(sys, 'OAP')]);
    assert.deepEqual([...O.placedBy(sys, 1).keys()], [1, 2, 3, 4].map(i => sys.configs.rows[i].id));
    assert.equal(O.placedBy(sys, 0).size, 0);
    // the active configuration's rows are as placed; the pool keeps the first one's values
    assert.equal(sys.rows.find(r => r.name === 'OAP').d, oap.d);
    assert.equal(sys.configs.rows.find(r => r.name === 'OAP').d, 60);
    // off again: exactly as it was
    O.setFixed(sys, false);
    assert.equal(JSON.stringify(sys), before);
  });

  test('placing again is stable (a saved design reads back the same)', () => {
    const sys = design();
    O.setFixed(sys, true);
    const json = JSON.stringify(sys);
    const back = JSON.parse(json);
    O.placeConfigs(back);
    O.writeBack(back);
    assert.equal(JSON.stringify(back), json);
  });

  test('a row marked to follow each beam, or posed otherwise on purpose, follows its own configuration’s light', () => {
    const sys = design();
    O.setFixed(sys, true);
    const det = id(sys, 'Detector');
    O.setFollow(sys, det, true);
    assert.equal(O.placedBy(sys, 1).has(det), false);
    const r1 = O.configRows(sys, 1);
    const di = r1.findIndex(r => r.id === det);
    assert.equal(r1[di - 1].t, 150); // its own distance in, along its own light
    assert.ok(apart(surf(sys, 0, 'Detector'), surf(sys, 1, 'Detector')) > 1e-3);
    assert.ok(apart(surf(sys, 0, 'OAP'), surf(sys, 1, 'OAP')) < 1e-9); // (the OAP still shared)
    O.setFollow(sys, det, false);
    assert.equal(O.placedBy(sys, 1).has(det), true);
    // a tilt given another value in the second configuration: that OAP is posed on its light there (a flip mount)
    const oap = id(sys, 'OAP');
    O.setVariesByConfig(sys, oap, 'tilt', true);
    sys.rows.find(r => r.id === oap).tilt = 1;
    O.writeBack(sys);
    assert.equal(O.placedBy(sys, 1).has(oap), false);
    assert.equal(O.configRows(sys, 1).find(r => r.id === oap).tilt, 1);
    // the same value again: shared hardware again
    sys.rows.find(r => r.id === oap).tilt = 0;
    O.writeBack(sys);
    assert.equal(O.placedBy(sys, 1).has(oap), true);
  });

  test('a refocused detector: its distance in set otherwise here, or solved here, follows this configuration’s focus', () => {
    const sys = design();
    O.setFixed(sys, true);
    const det = id(sys, 'Detector');
    const oap = id(sys, 'OAP');
    // a focus solve on the OAP's distance out: the first configuration's, while the detector is placed
    O.setActive(sys, 0);
    sys.rows.find(r => r.id === oap).solve = { t: { type: 'focus' } };
    O.applySolves(sys.rows);
    O.writeBack(sys);
    O.setActive(sys, 1);
    assert.equal(sys.rows.find(r => r.id === oap).solve, undefined); // (here, where it is placed)
    assert.ok(apart(surf(sys, 0, 'Detector'), surf(sys, 1, 'Detector')) < 1e-9);
    // marked to follow: the solve is this configuration's own again, and finds its own focus
    O.setFollow(sys, det, true);
    assert.deepEqual(sys.rows.find(r => r.id === oap).solve, { t: { type: 'focus' } });
    const t0 = O.solvedConfig(sys, 0).find(r => r.id === oap).t;
    const t1 = O.solvedConfig(sys, 1).find(r => r.id === oap).t;
    assert.ok(Math.abs(t0 - t1) > 1e-4, `${t0} ${t1}`);
  });

  test('an edit to placed hardware in another configuration moves it for every configuration', () => {
    const sys = design();
    O.setFixed(sys, true);
    const a0 = surf(sys, 0, 'OAP');
    // turned half a degree here (the second configuration, active)
    sys.rows.find(r => r.name === 'OAP').tilt += 0.5;
    O.writeBack(sys);
    const [a, b] = [surf(sys, 0, 'OAP'), surf(sys, 1, 'OAP')];
    assert.ok(Math.abs(turned(a, a0) - (0.5 * Math.PI) / 180) < 1e-9); // the first configuration's OAP turned too
    assert.ok(apart(a, b) < 1e-9 && turned(a, b) < 1e-9);
    assert.ok(apart(surf(sys, 0, 'Detector'), surf(sys, 1, 'Detector')) < 1e-9);
    // moved 5 mm further along this configuration's light (its distance in)
    const i = sys.rows.findIndex(r => r.name === 'OAP');
    const v0 = surf(sys, 0, 'OAP').V;
    sys.rows[i - 1].t += 5;
    O.writeBack(sys);
    const [c, d] = [surf(sys, 0, 'OAP'), surf(sys, 1, 'OAP')];
    assert.ok(apart(c, d) < 1e-9 && turned(c, d) < 1e-9);
    assert.ok(Math.abs(apart(c, { V: v0 }) - 5) < 1e-9); // (moved rigidly, 5 mm along this configuration's light)
    // a shared value that isn't a pose (its radius) is shared as always
    sys.rows[i].R = -410;
    O.writeBack(sys);
    assert.equal(O.configRows(sys, 0)[i].R, -410);
  });

  test('the list order decides who places shared hardware', () => {
    const sys = design();
    O.setFixed(sys, true);
    const second = sys.configs.list[1];
    const before = surf(sys, 1, 'OAP');
    O.moveConfig(sys, 1, 0);
    assert.equal(sys.configs.list[0], second);
    assert.equal(sys.configs.list[sys.configs.active], second); // (still the active one)
    assert.equal(O.placedBy(sys, 0).size, 0);
    // the OAP is now where the (formerly second) configuration's own light puts it, and the other meets it there
    const [a, b] = [surf(sys, 0, 'OAP'), surf(sys, 1, 'OAP')];
    assert.ok(apart(a, b) < 1e-9);
    assert.ok(apart(a, before) > 1);
  });

  test('a row the other light misses there follows its own, and is listed', () => {
    // a sphere 800 mm on: the second index throws the light ~18° further, past the sphere altogether
    const sys = design({ exit: 35, n2: 1.7, after: 800, oap: { R: -100, k: 0, d: 0 } });
    O.setFixed(sys, true);
    assert.deepEqual(O.unplaced(sys, 1), [id(sys, 'OAP')]);
    assert.deepEqual(O.unplaced(sys, 0), []);
    const own = O.configRows(sys, 1, { placed: false }).find(r => r.name === 'OAP');
    const got = O.configRows(sys, 1).find(r => r.name === 'OAP');
    assert.equal(got.tilt, own.tilt);
    assert.equal(got.d, own.d);
  });

  test('a placed optic’s aperture stays where the first configuration has it (apAt, off where this light lands)', () => {
    const sys = design({ oap: { R: -400, k: -1, d: 60, ap: 20 } });
    O.setFixed(sys, true);
    const centre = ci => {
      const s = surf(sys, ci, 'OAP');
      return O.onSurf(s, [[s.apAt?.[0] ?? 0, s.apAt?.[1] ?? 0]])[0];
    };
    const at = O.configRows(sys, 1).find(r => r.name === 'OAP').apAt;
    assert.ok(Math.hypot(...at) > 1); // (this light lands ~2 mm off the first one's)
    assert.ok(Math.hypot(...centre(0).map((v, k) => v - centre(1)[k])) < 1e-9);
    assert.equal(O.configRows(sys, 0).find(r => r.name === 'OAP').apAt, undefined);
  });

  test('apAt moves an aperture off the segment centre (the tracer)', () => {
    const rows = [{ R: 0, t: 10, ap: 2 }, { ...DEF, ap: 3, t: 10 }, { ...DEF }];
    const S = O.build(rows);
    assert.equal(O.trace(S, 0, 1.5, 0).length, S.length); // inside
    const off = O.build([rows[0], { ...rows[1], apAt: [0, 4] }, rows[2]]);
    assert.equal(O.trace(off, 0, 1.5, 0).length, S.length); // 2.5 from the moved centre: inside
    assert.ok(O.trace(off, 0, -1.5, 0).length < S.length); // 5.5 from it: stopped there
    const rect = O.build([rows[0], { ...rows[1], apX: 1, apAt: [1.5, 0] }, rows[2]]);
    assert.equal(O.trace(rect, 1.5, 0, 0).length, S.length);
    assert.ok(O.trace(rect, -0.5, 0, 0).length < S.length);
  });

  test('adding or removing a configuration places the rest again', () => {
    const sys = design();
    O.setFixed(sys, true);
    O.addConfig(sys); // a copy of the second: it meets the first one's hardware too
    assert.ok(apart(surf(sys, 0, 'OAP'), surf(sys, 2, 'OAP')) < 1e-9);
    O.removeConfig(sys, 0); // the second places it now, on its own light
    assert.equal(O.placedBy(sys, 0).size, 0);
    assert.ok(apart(surf(sys, 0, 'OAP'), surf(sys, 1, 'OAP')) < 1e-9);
    O.removeConfig(sys, 0); // one left: no configurations, as a plain design
    assert.equal(sys.configs, undefined);
    assert.ok(sys.rows.every(r => !r.id));
  });
});

describe('fixed hardware: freeforms and the optimizer', () => {
  /** The design with its prism turned out of the plane (each configuration's light reaches the OAP clocked its own way)
   *  and a freeform on the OAP. */
  function clocked() {
    const sys = design();
    const pool = name => sys.configs.rows.find(r => r.name === name);
    pool('Prism out').tiltY = 6;
    pool('OAP').ff = { type: 'xy', norm: 10, c: { '2,1': 2e-4, '3,0': 1e-4, '0,3': -1e-4 } };
    sys.rows = O.configRows(sys, sys.configs.active);
    return sys;
  }
  /** The OAP's freeform in the room: its centre and its u axis. */
  function ffAt(rows) {
    const j = rows.findIndex(r => r.name === 'OAP');
    const s = O.build(rows)[j - 1];
    const ff = rows[j].ff;
    const [x0, y0] = ff.at ?? [0, rows[j].d];
    const a = ((ff.rot ?? 0) * Math.PI) / 180;
    const ex = s.ex ?? O.cross(s.ey, s.ez);
    return {
      c: s.V.map((v, k) => v + x0 * ex[k] + y0 * s.ey[k]),
      u: ex.map((v, k) => Math.cos(a) * v + Math.sin(a) * s.ey[k]),
    };
  }
  const gap = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));

  test('a placed freeform stays on the hardware: its centre and turn, turned once into this configuration’s frame', () => {
    const sys = clocked();
    O.setFixed(sys, true);
    const [one, two] = [0, 1].map(ci => ffAt(O.solvedConfig(sys, ci)));
    const rot = O.configRows(sys, 1).find(r => r.name === 'OAP').ff.rot;
    assert.ok(Math.abs(rot) > 0.1, `turned (${rot}°)`); // (its light comes in clocked)
    assert.ok(gap(one.c, two.c) < 1e-6, 'its centre'); // (as placement finds it; turned on each pass, mm off)
    assert.ok(gap(one.u, two.u) < 1e-9, 'its axes');
  });

  test('a curved optic with a rectangular aperture turns about its axis to meet light landing off it (not re-centred)', () => {
    const sys = clocked();
    const pool = name => sys.configs.rows.find(r => r.name === name);
    Object.assign(pool('OAP'), { ap: 20, apX: 12 });
    Object.assign(pool('Detector'), { ap: 8, apX: 5 });
    sys.rows = O.configRows(sys, sys.configs.active);
    O.setFixed(sys, true);
    assert.equal(O.unplaced(sys).flat().length, 0);
    assert.ok(apart(surf(sys, 0, 'OAP'), surf(sys, 1, 'OAP')) < 1e-6, 'one parent'); // (as placement settles with a freeform)
    const [one, two] = [0, 1].map(ci => ffAt(O.solvedConfig(sys, ci)));
    assert.ok(gap(one.c, two.c) < 1e-6 && gap(one.u, two.u) < 1e-9, 'one freeform on it');
    // its aperture's centre stays put (its sides turn with it); a flat one slides instead, its sides kept
    const cen = ci => {
      const s = surf(sys, ci, 'OAP');
      return O.onSurf(s, [[s.apAt?.[0] ?? 0, s.apAt?.[1] ?? 0]])[0];
    };
    assert.ok(gap(cen(0), cen(1)) < 1e-6, 'its aperture where the first has it');
    const [d0, d1] = [0, 1].map(ci => surf(sys, ci, 'Detector'));
    assert.ok(gap(d0.ex ?? O.cross(d0.ey, d0.ez), d1.ex ?? O.cross(d1.ey, d1.ez)) < 1e-9, 'the detector not turned');
  });

  test('the optimizer measures the other configurations as the app then places them (rows of their own on their beam)', () => {
    const sys = clocked();
    O.setFixed(sys, true);
    O.setFollow(sys, id(sys, 'Detector'), true); // (refocused for each)
    const rows = O.solvedConfig(sys, 0);
    const ri = rows.findIndex(r => r.name === 'OAP');
    const run = own =>
      O.optimizeAsph(rows, {
        vary: [{ ri, ff: ['2,1', '3,0', '0,3', '4,0'] }],
        fields: [0],
        iters: 3,
        configs: [{ rows: O.solvedConfig(sys, 1), own }],
        fixedHardware: true,
      });
    const det = rs => O.build(rs)[rs.findIndex(r => r.name === 'Detector') - 1];
    const res = run([id(sys, 'Detector')]);
    const shown = structuredClone(sys); // (committed as the Asph popover does)
    shown.rows[ri].ff = res.rows[ri].ff;
    O.writeBack(shown);
    assert.ok(apart(det(res.configs[0]), det(O.solvedConfig(shown, 1))) < 1e-6, 'with own: the detector it measured on');
    const forced = run([]).configs[0];
    assert.ok(apart(det(forced), det(O.solvedConfig(shown, 1))) > 0.5, 'without: the optimized configuration’s detector');
  });
});

describe('fixed hardware on import (fixAsBuilt)', () => {
  const zmx = (head, surfs) =>
    [...head, ...surfs.flatMap((s, i) => [`SURF ${i}`, ...s.map(l => '  ' + l)])].join('\r\n');
  const mce = (op, s, vals) => vals.map((v, k) => `${op} ${s} ${k + 1} ${v} 0 0 0 1 1 1 0 0 "" 0`);
  // a tilted plate whose glass configuration 2 changes (its light comes out shifted), then a mirror and a detector the
  // file keeps in one place, but for configuration 3's detector, refocused
  const glss = ['N-BK7', 'N-SF11', 'N-BK7'].map((g, k) => `GLSS 3 ${k + 1} 0 0 0 0 1 1 1 0 0 "${g}" 0`);
  const txt = zmx(
    [
      ...['MNUM 3 1', 'ENPD 10', 'FTYP 0 0 1 1', 'YFLN 0', 'WAVM 1 0.5875618 1'],
      ...glss,
      ...mce('THIC', 6, [-50, -50, -45]),
    ],
    [
      ['DISZ INFINITY'],
      ['STOP', 'DISZ 10'],
      ['TYPE COORDBRK', 'PARM 3 10', 'DISZ 0'],
      ['COMM Plate', 'GLAS N-BK7', 'DISZ 5'],
      ['COMM Back', 'DISZ 0'],
      ['TYPE COORDBRK', 'PARM 3 -10', 'DISZ 20'],
      ['COMM Mirror', 'CURV -0.01', 'GLAS MIRROR', 'DISZ -50'],
      ['COMM Detector'],
    ],
  );
  const where = (sys, ci, name) => {
    const rows = O.configRows(sys, ci);
    O.applySolves(rows);
    return O.build(rows)[rows.findIndex(r => r.name === name) - 1];
  };

  test('a file whose shared surfaces coincide comes in as fixed hardware, every configuration as the file has it', () => {
    const im = O.fromZemax(txt);
    const raw = O.fromZemax(txt, { fixed: false });
    assert.equal(im.configs.fixed, true);
    assert.equal(raw.configs.fixed, undefined);
    assert.ok(im.warnings.some(w => /Fixed hardware: each optic they share/.test(w)), im.warnings.join('; '));
    const sys = { rows: im.rows, configs: im.configs };
    const plain = { rows: raw.rows, configs: raw.configs };
    for (const ci of [0, 1, 2])
      for (const name of ['Plate', 'Back', 'Mirror', 'Detector']) {
        const [a, b] = [where(sys, ci, name), where(plain, ci, name)];
        const D = a.V.map((v, k) => v - b.V[k]);
        const plane = Math.hypot(...a.ez.map((v, k) => v - b.ez[k])) < 1e-12 && Math.abs(O.dot(D, b.ez)) < 1e-9;
        assert.ok(plane && (!b.c || apart(a, b) < 1e-9), `${name}, configuration ${ci + 1}`); // (a flat: its plane)
      }
    const by = ci => [...O.placedBy(sys, ci).keys()].map(k => sys.configs.rows.find(r => r.id === k).name);
    assert.deepEqual(by(1), ['Plate', 'Back', 'Mirror', 'Detector'], 'the mirror and detector, met off-centre');
    assert.deepEqual(by(2), ['Plate', 'Back', 'Mirror'], 'its detector refocused: it follows its beam');
    assert.ok(apart(where(sys, 1, 'Mirror'), where(sys, 0, 'Mirror')) < 1e-9);
  });

  test('rows the configurations give the same values but that sit apart follow their beam', () => {
    const sys = design(); // (its OAP and detector, posed alike, are elsewhere in each configuration's light)
    const before = [0, 1].map(ci => ['OAP', 'Detector'].map(n => where(sys, ci, n)));
    assert.deepEqual(O.fixAsBuilt(sys), [id(sys, 'OAP'), id(sys, 'Detector')]);
    assert.equal(sys.configs.fixed, true);
    [0, 1].forEach(ci =>
      ['OAP', 'Detector'].forEach((n, j) => assert.ok(apart(where(sys, ci, n), before[ci][j]) < 1e-9, n)),
    );
  });

  test('a grating met out of its plane keeps its grooves: the file’s turn of them is the placing configuration’s', () => {
    // a Wollaston-like interface: the first configuration's light goes straight on, the second's leaves out of the
    // plane of the fold and the grating, so its own frame there is clocked and its import turns the grooves to match
    const sys = {
      fields: [0],
      rows: [
        { R: 0, t: 20, ap: 5, lam: 0.5 },
        { ...DEF, name: 'In', n: 1.5, t: 5 },
        { ...DEF, name: 'Interface', n: 1.5, tiltY: 30, t: 5 },
        { ...DEF, name: 'Out', t: 100 },
        mirror({ name: 'Fold', tilt: 5, t: 100 }),
        mirror({ name: 'Grating', lines: 600, tilt: 15, t: 120 }),
        { ...DEF, name: 'Detector' },
      ],
    };
    O.addConfig(sys);
    O.setVariesByConfig(sys, sys.rows[2].id, 'n', true);
    sys.rows[2].n = 1.6;
    O.writeBack(sys);
    O.setFixed(sys, true);
    const { text } = O.zemaxConfigs(O.exportDesigns(sys, sys.rows), { lambda: 0.5 });
    const im = O.fromZemax(text, { plane: '3d' });
    assert.equal(im.configs.fixed, true);
    for (const ci of [0, 1]) {
      const A = O.build(O.configRows(sys, ci));
      const B = O.build(O.configRows({ configs: im.configs }, ci));
      for (const [x, y] of [[0, 0], [3, 0], [0, -4], [-2, 2]]) {
        const [p, q] = [A, B].map(S => O.trace(S, x, y, 0).at(-1).p);
        assert.ok(Math.hypot(...p.map((v, k) => v - q[k])) < 1e-9, `configuration ${ci + 1}, pupil ${x}, ${y}`);
      }
    }
  });

  test('nothing placed: it stays off and the design as it was', () => {
    const sys = design();
    O.setFollow(sys, id(sys, 'Prism out'), true);
    for (const n of ['Prism in', 'OAP', 'Detector']) sys.configs.rows.find(r => r.name === n).follow = true;
    const json = JSON.stringify(sys);
    assert.equal(O.fixAsBuilt(sys), null);
    assert.equal(JSON.stringify(sys), json);
  });
});
