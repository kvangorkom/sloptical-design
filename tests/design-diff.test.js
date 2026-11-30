// Optics.designDiff: what a design changes from its saved version (File ▸ Compare with saved).
// Run: node --test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../src/engine');

const keyed = D => D.map(d => `${d.where}|${d.key}|${JSON.stringify(d.was)}|${JSON.stringify(d.now)}`);
const base = () => ({
  lambda: 0.55,
  fields: [0, 1],
  rows: [
    { R: 0, t: 100, ap: 10 },
    { name: 'M1', type: 'mirror', R: -400, t: -150 },
    { name: '', type: 'refract', t: 10, n: 1.5 },
    { name: '', type: 'refract', t: 50 },
    { name: 'Image' },
  ],
});

test('the same design: no changes', () => {
  assert.deepEqual(O.designDiff(base(), base()), []);
});

test('values, nested values and whole arrays; rows without ids matched by name and type around an insert', () => {
  const a = base();
  const b = base();
  b.fields = [0];
  b.rows[1].R = -420;
  b.rows[1].ff = { type: 'xy', c: { '2,0': 1e-4 } };
  a.rows[1].ff = { type: 'xy', c: { '2,0': 2e-4 } };
  b.rows.splice(2, 0, { name: 'Fold', type: 'mirror', tilt: 45, t: 20 }); // (inserted: the rows after it are the same)
  b.rows[4].t = 55;
  assert.deepEqual(keyed(O.designDiff(a, b)), [
    'Design|fields|[0,1]|[0]',
    'Row 1 · M1|R|-400|-420',
    'Row 1 · M1|ff.c.2,0|0.0002|0.0001',
    'Row 2 · Fold|null|undefined|"added"',
    'Row 4|t|50|55',
  ]);
  // and the other way: removed
  assert.ok(keyed(O.designDiff(b, a)).includes('Row 2 · Fold|null|"removed"|undefined'));
});

test('a changed row between unchanged ones pairs with its old self, not a removal and an addition', () => {
  const a = base();
  const b = base();
  b.rows[1].name = 'Primary';
  assert.deepEqual(keyed(O.designDiff(a, b)), ['Row 1 · Primary|name|"M1"|"Primary"']);
});

test('rows with ids: matched by id, a move noted', () => {
  const a = base();
  a.rows.forEach((r, i) => (r.id = 'r' + i));
  const b = structuredClone(a);
  b.rows.splice(3, 0, ...b.rows.splice(2, 1)); // (r2 after r3)
  b.rows[3].n = 1.6;
  assert.deepEqual(keyed(O.designDiff(a, b)), [
    'Row 2|#|3|2',
    'Row 3|#|2|3',
    'Row 3|n|1.5|1.6',
  ]);
});

test('configurations: the pool and each one’s own values by row name, not sys.rows or what solves work out', () => {
  const rows = [{ id: 'r0', t: 100 }, { id: 'r1', name: 'Pickoff', type: 'mirror', tilt: 45 }, { id: 'r2', name: 'Image' }];
  const a = {
    rows: structuredClone(rows),
    configs: {
      active: 0,
      rows: structuredClone(rows),
      list: [
        { id: 'c1', name: 'Science', set: { r1: { tilt: 44 } }, solved: { r2: { t: 3 } } },
        { id: 'c2', name: 'Guider' },
      ],
    },
  };
  const b = structuredClone(a);
  b.rows[1].tilt = 99; // (sys.rows: the active configuration, made from the pool: not compared)
  b.configs.list[0].set.r1.tilt = 43;
  b.configs.list[0].solved.r2.t = 4;
  b.configs.list[0].placed = { r2: { t: 1 } };
  b.configs.rows[2].name = 'Detector';
  b.configs.list.push({ id: 'c3', name: 'Flat' });
  assert.deepEqual(keyed(O.designDiff(a, b)), [
    'Row 2 · Detector|name|"Image"|"Detector"',
    'Configuration Science|Row 1 · Pickoff: tilt|44|43',
    'Configuration Flat|null|undefined|"added"',
  ]);
});
