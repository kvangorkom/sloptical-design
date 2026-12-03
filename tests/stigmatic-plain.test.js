// Stigmatic on mirrors that are conics again, and on beams that aren't perfect. A mirror whose asphere terms, freeform
// or toroid were cleared is its conic alone (Optics.bare): it images perfectly, takes an angle and a lock, and once
// locked it is the row it would be had it never had them. A mirror's shape is fixed by its incoming focus, its image and
// where the axis ray meets it, so an aberrated beam in (a plate in a diverging beam) only moves the focus it images:
// the paraxial one, in the mirror's own fold plane (an astigmatic beam has a line focus in each); its image is then
// exactly where that focus goes, and the plate's aberration passes on.
// Run: node --test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const surf = o => ({ name: '', type: 'refract', R: 0, k: 0, d: 0, tilt: 0, t: 0, n: 1, ap: 0, ...o });
const mirror = o => surf({ type: 'mirror', ...o });
const dist = (a, b) => Math.hypot(...O.add(a, b, -1));
const nearV = (a, b, tol, msg) => assert.ok(dist(a, b) <= tol, `${msg}: ${dist(a, b)} off`);
/** The same values, keys and all, numbers to 1e-9 (relative). */
function same(a, b, msg, at = '') {
  if (typeof a === 'number' && typeof b === 'number')
    return assert.ok(Math.abs(a - b) <= 1e-9 * (1 + Math.abs(b)), `${msg}: ${at} ${a} vs ${b}`);
  if (!a || !b || typeof a !== 'object') return assert.equal(a, b, `${msg}: ${at}`);
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), `${msg}: ${at} keys`);
  for (const k of Object.keys(a)) same(a[k], b[k], msg, `${at}.${k}`);
}

/** Lock row ri as Stigmatic holding foci does (canvas.js stigLock): its incoming focus and its image now, both in its own
 *  fold plane, what cleared terms left dropped; F2 on the image held, or (collimated out) a paraboloid's beam out. */
function lockStig(rows, ri, collimate) {
  const S = O.build(rows);
  const i = ri - 1;
  const fin = O.inFocus(S, i, i);
  const img = collimate ? null : O.inFocus(S, i + 1, i);
  O.bare(rows[ri], true);
  if (fin && img) O.offAxisAs(rows, ri, 'angle');
  const three = O.is3D(rows);
  const pin = Q => ({ at: 'pt', p: three ? Q : [Q[1], Q[2]] });
  if (!fin) rows[ri] = Object.assign(rows[ri], { k: -1, tilt: 0 });
  else if (!img) rows[ri].k = -1;
  rows[ri].lock = !fin
    ? { f1: pin(img), f2: { at: 'inf' } }
    : { f1: { at: 'in' }, f2: img ? pin(img) : { at: 'inf', u: [...S[i].uOut] } };
  rows[ri].lock.vary = O.stigVary(rows, ri);
  assert.equal(O.applySolves(rows).size, 0, 'the lock holds');
  assert.ok(O.stigmatic(O.build(rows), i), 'imaging perfectly');
  return { fin, img };
}

describe('cleared terms leave a conic (Optics.bare)', () => {
  // what the popover leaves: terms typed then cleared, a freeform with no terms (in the tangent frame, which builds a
  // surface still), the Toroid box ticked (Rx = R: the same sphere), and the Vary marks
  const leftovers = {
    'asphere terms cleared': { asph: { 3: 0, 4: 0, 6: 0 }, asphVary: true },
    'even terms saved as a list, zero': { asph: [0, 0, 0] },
    'a freeform without terms': { ff: { type: 'xy', norm: 10, c: {} }, ffVary: ['2,0'] },
    'a tangent-frame freeform, terms zero': {
      ff: { type: 'xy', frame: 'tangent', norm: 10, c: { '2,0': 0 } },
    },
    'a toroid sweeping the sphere into itself': { Rx: -300, RxVary: true, RVary: true },
  };
  const beams = {
    'a diverging beam (an ellipsoid)': { R: -100, d: 0 },
    'a collimated beam (a paraboloid)': { R: 0, d: 20 },
  };
  for (const [bk, b] of Object.entries(beams)) {
    const make = extra => [
      { t: 100, ap: 5, R: b.R },
      mirror({ R: -300, tilt: 10, d: b.d, t: -250, ...structuredClone(extra) }),
      surf(),
    ];
    const clean = make({});
    lockStig(clean, 1);
    for (const [k, extra] of Object.entries(leftovers))
      test(`${bk}, ${k}: stigmatic, lockable, and exactly the mirror that never had them`, () => {
        const rows = make(extra);
        assert.ok(O.bare(rows[1]), 'its conic alone');
        nearV(O.build(rows)[1].P, O.build(make({}))[1].P, 1e-9, 'met where the plain mirror is met');
        lockStig(rows, 1);
        for (const key of ['asph', 'asphVary', 'ff', 'ffVary', 'Rx', 'RxVary', 'RVary'])
          assert.ok(!(key in rows[1]), key);
        same(rows, clean, 'the same rows'); // (to rounding: its image was found through the surface as it was)
      });
  }

  test('a mirror with leftovers is stigmatic before it is tidied, and the solves take it as a conic', () => {
    // a sphere centred on the source (a caliball) images it onto itself; leftovers on it don't change that
    const ball = extra => [{ t: 100, ap: 5, R: -100 }, mirror({ R: -200, t: -50, ...extra }), surf()];
    for (const extra of Object.values(leftovers)) {
      const rows = ball({ ...structuredClone(extra), ...('Rx' in extra && { Rx: -200 }) });
      assert.equal(O.stigmatic(O.build(rows), 0), true, JSON.stringify(extra));
    }
    // toroids that do shape it: a cylinder (Rx 0), another radius of rotation; and Rx = R on a conic that isn't a sphere
    for (const extra of [{ Rx: 0 }, { Rx: -400 }]) {
      const rows = ball(extra);
      assert.ok(!O.bare(rows[1]), `${JSON.stringify(extra)}: a toroid`);
      assert.equal(O.stigmatic(O.build(rows), 0), false, JSON.stringify(extra));
    }
    assert.ok(!O.bare({ R: -200, k: -0.5, Rx: -200 }));
    // a real term
    const termed = ball({ asph: { 4: 1e-9 } });
    assert.ok(!O.bare(termed[1]));
    assert.equal(O.stigmatic(O.build(termed), 0), false);
    assert.equal(O.offAxisAs(termed, 1, 'angle'), false, 'no angle with terms');
    // both foci pinned, solved outright (conjugateMirror) with leftovers as without
    const pair = extra => {
      const rows = [{ t: 100, ap: 5, R: -100 }, mirror({ R: -300, tilt: 10, t: -250, ...extra }), surf()];
      rows[1].lock = { f1: { at: 'src' }, f2: { at: 'pt', p: [-150, -400] }, vary: ['R', 'k', 'd', 'tilt'] };
      return rows;
    };
    const a = pair({});
    assert.ok(O.conjugateMirror(a, 1));
    for (const extra of Object.values(leftovers)) {
      const rows = pair(structuredClone(extra));
      assert.ok(O.conjugateMirror(rows, 1), JSON.stringify(extra));
      for (const k of ['R', 'k', 'd', 'tilt'])
        assert.ok(
          Math.abs(rows[1][k] - a[1][k]) <= 1e-12 * (1 + Math.abs(a[1][k])),
          `${JSON.stringify(extra)}: ${k}`,
        );
    }
  });
});

describe('Stigmatic with an aberrated beam in', () => {
  const T = 20; // the plate's thickness, index
  const N = 1.6;
  const shift = T * (1 - 1 / N); // how far it moves the paraxial focus of a beam through it, along the axis
  /** A beam diverging from 100 mm before the pupil, a plate (or nothing) 30 mm on, then a curved mirror 50 mm past it. */
  const design = (plate, beam = -100) => [
    { t: 30, ap: 5, R: beam },
    ...(plate ? [surf({ t: T, n: N }), surf({ t: 50 })] : [surf({ t: T }), surf({ t: 50 })]),
    mirror({ R: -300, tilt: 10, t: -250 }),
    surf(),
  ];
  for (const [kind, collimate] of [
    ['an ellipsoid', false],
    ['a paraboloid collimating', true],
  ]) {
    test(`a plate in a diverging beam before ${kind}: it solves, its focus on the paraxial one`, () => {
      const rows = design(true);
      const { fin } = lockStig(rows, 3, collimate);
      const S = O.build(rows);
      nearV(fin, [0, 0, -100 + shift], 1e-6, 'the incoming focus: the source moved by t(1 − 1/n)');
      const F = O.foci(S[2]);
      nearV(F[0], fin, 1e-6, 'F1 on it');
      if (!collimate) {
        nearV(F[1], O.inFocus(S, 3), 1e-6, 'F2 where the light (paraxially) converges after it');
        // near-axis rays pass F2, the rim's don't: the plate's spherical aberration goes on
        const miss = py => {
          const r = O.trace(S, 0, py, 0, 3)[2];
          const q = O.add(F[1], r.p, -1);
          return Math.hypot(...O.cross(q, r.u));
        };
        assert.ok(miss(5e-3) < 1e-6, `a near-axis ray: ${miss(5e-3)}`);
        assert.ok(miss(4) > 1e-4, `the rim: ${miss(4)}`);
      } else assert.equal(O.inFocus(S, 3), null, 'collimated out');
      // nudged, the lock follows the plate
      rows[1].n = 1.7;
      assert.equal(O.applySolves(rows).size, 0);
      assert.ok(O.stigmatic(O.build(rows), 2), 'still imaging perfectly');
      nearV(O.foci(O.build(rows)[2])[0], [0, 0, -100 + T * (1 - 1 / 1.7)], 1e-6, 'the new focus');
    });

    test(`without the plate, a source at its focus gives ${kind} the same shape`, () => {
      const a = design(true);
      lockStig(a, 3, collimate);
      const b = design(false, -100 + shift);
      O.offAxisAs(b, 3, a[3].oa ?? 'height');
      if (collimate) b[3].k = -1; // (as the lock starts it)
      b[3].lock = structuredClone(a[3].lock); // (the same image)
      assert.equal(O.applySolves(b).size, 0);
      for (const k of ['R', 'k', 'd', 'tilt'])
        assert.ok(
          Math.abs(a[3][k] - b[3][k]) <= 1e-8 * (1 + Math.abs(a[3][k])),
          `${k}: ${a[3][k]} vs ${b[3][k]}`,
        );
    });
  }

  /** Face j turned parallel to face i (the plate's two faces; a row's tilts are from the arriving ray). */
  function parallel(rows, i, j) {
    for (let k = 0; k < 12; k++) {
      const S = O.build(rows);
      const [a, b] = [S[i - 1].ez, S[j - 1].ez];
      rows[j].tilt += ((Math.atan2(a[1], a[2]) - Math.atan2(b[1], b[2])) * 180) / Math.PI;
      rows[j].tiltY =
        (rows[j].tiltY ?? 0) + ((Math.atan2(a[0], a[2]) - Math.atan2(b[0], b[2])) * 180) / Math.PI;
    }
  }
  test('an astigmatic beam (a plate tilted out of the plane): each mirror images its own line focus, F2 where it goes', () => {
    const rows = [
      { t: 20, ap: 5, R: -100 },
      surf({ t: 30, n: 1.8, tiltY: 20 }),
      surf({ t: 50 }),
      mirror({ R: -300, tilt: 10, t: -250 }),
      mirror({ R: 300, tilt: 10, t: 250 }),
      surf(),
    ];
    parallel(rows, 1, 2);
    const S0 = O.build(rows);
    // the two line foci: in the plate's fold plane (x–z) and in the mirror's (y–z)
    const split = dist(O.inFocus(S0, 2), O.inFocus(S0, 2, 2));
    assert.ok(split > 0.1, `astigmatic: ${split} mm between the line foci`);
    lockStig(rows, 3);
    let S = O.build(rows);
    const F = O.foci(S[2]);
    nearV(F[0], O.inFocus(S, 2, 2), 1e-6, 'F1 on the line focus in its own fold plane');
    nearV(F[1], O.inFocus(S, 3), 1e-6, 'F2 where that focus goes (the next mirror’s incoming focus)'); // (was 20 mm off)
    lockStig(rows, 4);
    S = O.build(rows);
    nearV(O.foci(S[3])[0], F[1], 1e-6, 'the next mirror images the first’s image');
    assert.ok(O.stigmatic(S, 2) && O.stigmatic(S, 3));
  });
});
