// Saved versions of a design (engine versions.js): patches, the history in the file, rebuilding, merging and dropping.
// Run: node --test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const O = require('../src/engine');

const ctx = {};
vm.createContext(ctx);
vm.runInContext(
  fs.readFileSync(path.join(__dirname, '../src/app/presets.js'), 'utf8') + ';this.PRESETS = PRESETS',
  ctx,
);
const designs = Object.entries(ctx.PRESETS).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]);
const extra = path.join(__dirname, '../ref/2026_11_28/Tele1.4 Pol5.7 Cam2.3 OFD5.9 1200gr ffimager kvg telmod.json');
if (fs.existsSync(extra)) designs.push(['telmod (ref)', JSON.parse(fs.readFileSync(extra, 'utf8'))]); // (untracked)
const eq = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);

// a small seeded generator, so a failure repeats
const rng = seed => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
/** One random edit of design o (in place): a value, a row inserted, removed or moved, a key added or dropped, a nested
 *  value, the fields; in the configurations' pool and their own values too. */
function edit(o, r) {
  const pick = L => L[Math.floor(r() * L.length)];
  const rows = o.configs && r() < 0.5 ? o.configs.rows : o.rows;
  const k = Math.floor(r() * 8);
  const i = 1 + Math.floor(r() * (rows.length - 1));
  if (k === 0) rows[i].t = +(r() * 100).toFixed(3);
  else if (k === 1) rows.splice(i, 0, { name: 'New ' + i, type: 'mirror', tilt: 45, t: 10, ...(rows[0].id && { id: 'n' + Math.floor(r() * 1e6) }) });
  else if (k === 2 && rows.length > 3) rows.splice(i, 1);
  else if (k === 3 && rows.length > 3) rows.splice(1 + Math.floor(r() * (rows.length - 1)), 0, ...rows.splice(i, 1));
  else if (k === 4) rows[i].ff = { type: 'xy', norm: 20, c: { '2,0': r() * 1e-4, '0,3': r() * 1e-6 } };
  else if (k === 5) delete rows[i][pick(Object.keys(rows[i]).filter(x => x !== 'id'))];
  else if (k === 6) o.fields = [0, +r().toFixed(2)];
  else if (o.configs) {
    const c = pick(o.configs.list);
    c.set = { ...c.set, [pick(o.configs.rows).id]: { tilt: +r().toFixed(4) } };
  } else o.lambda = +(0.4 + r() * 0.3).toFixed(4);
}

test('designPatch / applyPatch: every example and the reference design back exactly under random edits', () => {
  const r = rng(7);
  let n = 0;
  for (const [name, d0] of designs) {
    let a = d0;
    for (let s = 0; s < 40; s++) {
      const b = JSON.parse(JSON.stringify(a));
      for (let e = 1 + Math.floor(r() * 3); e--; ) edit(b, r);
      const p = O.designPatch(a, b);
      eq(O.applyPatch(a, p), b, `${name}, step ${s}`);
      a = b;
      n++;
    }
  }
  assert.ok(n >= 40 * designs.length);
});

test('designPatch: an inserted row is one splice, not a change to every row after it; equal designs no operations', () => {
  const a = ctx.PRESETS[Object.keys(ctx.PRESETS)[0]];
  assert.deepEqual(O.designPatch(a, a), []);
  const b = JSON.parse(JSON.stringify(a));
  b.rows.splice(2, 0, { name: 'Fold', type: 'mirror', tilt: 45, t: 5 });
  b.rows.at(-1).t = 7;
  const p = O.designPatch(a, b);
  assert.deepEqual(p[0], ['r', ['rows'], 2, 0, { name: 'Fold', type: 'mirror', tilt: 45, t: 5 }]);
  assert.deepEqual(p.slice(1), [['s', ['rows', b.rows.length - 1, 't'], 7]]);
  // and removing two rows in a run: one splice
  const c = JSON.parse(JSON.stringify(b));
  c.rows.splice(1, 2);
  const q = O.designPatch(b, c);
  assert.deepEqual(q, [['r', ['rows'], 1, 2]]);
});

test('designHash: the same design whatever its keys’ order; any value changes it', () => {
  const a = { lambda: 0.5, rows: [{ R: 0, t: 1 }, { name: 'M', R: -2 }] };
  const b = { rows: [{ t: 1, R: 0 }, { R: -2, name: 'M' }], lambda: 0.5 };
  assert.equal(O.designHash(a), O.designHash(b));
  assert.match(O.designHash(a), /^[0-9a-f]{16}$/);
  assert.notEqual(O.designHash(a), O.designHash({ ...b, lambda: 0.50001 }));
  assert.notEqual(O.designHash(a), O.designHash({ ...b, rows: [b.rows[1], b.rows[0]] }));
});

test('addVersion / versionDesign: a line of saves rebuilt exactly, whole designs at least every 25, an unchanged save not kept', () => {
  const r = rng(11);
  let st = null;
  let d = JSON.parse(JSON.stringify(designs[0][1]));
  const saved = [];
  for (let s = 0; s < 60; s++) {
    st = O.addVersion(st, d, { at: new Date(Date.UTC(2026, 10, 29, 0, s)).toISOString() });
    saved.push([st.head, JSON.parse(JSON.stringify(d))]);
    d = JSON.parse(JSON.stringify(d));
    edit(d, r);
  }
  assert.equal(st.list.length, 60);
  for (const [id, o] of saved) eq(O.versionDesign(st, id), o, id);
  const whole = st.list.filter(v => v.full).length;
  assert.ok(whole >= 3 && whole <= 4, `${whole} whole`);
  assert.ok(st.list.slice(1).every(v => v.parent), 'a line');
  // saving the head's design again adds nothing; with a note it does
  const same = O.addVersion(st, saved.at(-1)[1]);
  assert.equal(same.list.length, 60);
  assert.equal(same.head, st.head);
  assert.equal(O.addVersion(st, saved.at(-1)[1], { note: 'sent' }).list.length, 61);
  // patches are small beside the design
  const big = JSON.stringify(designs[0][1]).length;
  const pat = st.list.filter(v => v.patch).map(v => JSON.stringify(v.patch).length);
  assert.ok(Math.max(...pat) < big, `patches ${Math.max(...pat)} vs ${big}`);
});

test('a damaged history says so; a version whose parent is gone too', () => {
  const a = designs[0][1];
  const b = { ...a, lambda: 0.7 };
  let st = O.addVersion(null, a);
  st = O.addVersion(st, b);
  const bad = { ...st, list: [st.list[0], { ...st.list[1], patch: [['s', ['lambda'], 0.8]] }] };
  assert.throws(() => O.versionDesign(bad, st.head), /doesn’t rebuild/);
  assert.throws(() => O.versionDesign({ ...st, list: [st.list[1]] }, st.head), /missing/);
});

test('mergeVersions: two tabs saving from the same version keep both lines; dropVersions makes the survivors whole', () => {
  const a0 = designs[0][1];
  let st = O.addVersion(null, a0, { at: '2026-11-29T10:00:00Z' });
  const base = st.head;
  const tab1 = O.addVersion(st, { ...a0, lambda: 0.6 }, { at: '2026-11-29T10:05:00Z' });
  const tab2 = O.addVersion(st, { ...a0, lambda: 0.7 }, { at: '2026-11-29T10:03:00Z' });
  const m = O.mergeVersions(tab1, tab2);
  assert.deepEqual(m.list.map(v => v.at.slice(11, 16)), ['10:00', '10:03', '10:05']);
  assert.equal(m.head, tab2.head);
  assert.equal(O.versionDesign(m, tab1.head).lambda, 0.6);
  assert.equal(O.versionDesign(m, tab2.head).lambda, 0.7);
  assert.ok(m.list.slice(1).every(v => v.parent === base));
  // a note added in b (the tab) is kept over a's copy of the same version (the file on disk)
  const noted = { ...tab2, list: tab2.list.map(v => (v.id === base ? { ...v, note: 'start' } : v)) };
  assert.equal(O.mergeVersions(tab1, noted).list.find(v => v.id === base).note, 'start');
  // dropping the first: both branches made whole and rebuilt as before
  const d = O.dropVersions(m, [base]);
  assert.equal(d.list.length, 2);
  assert.ok(d.list.every(v => v.full && v.parent === null));
  assert.equal(O.versionDesign(d, tab1.head).lambda, 0.6);
  // keep the newest n
  assert.deepEqual(
    O.dropVersions(m, 1).list.map(v => v.id),
    [m.list.at(-1).id],
  );
});

test('designFile / splitDesign: the design as Save wrote it, then one version a line; read back the same', () => {
  const a = designs[0][1];
  let st = O.addVersion(null, a);
  st = O.addVersion(st, { ...a, lambda: 0.6 }, { note: 'first try' });
  const d = { ...a, lambda: 0.6 };
  const txt = O.designFile(d, st);
  assert.ok(txt.startsWith(JSON.stringify(d, null, 1).replace(/\n}$/, '')), 'the design first, as before');
  const lines = txt.split('\n');
  assert.equal(lines.filter(l => /^ {3}\{"id":/.test(l)).length, 2, 'a line per version');
  const { design, versions } = O.splitDesign(JSON.parse(txt));
  eq(design, d);
  eq(versions, st);
  assert.ok(O.atHead(versions, design));
  assert.ok(!O.atHead(versions, { ...d, lambda: 0.65 }), 'changed outside');
  // no history: the file as before; an unreadable one is left out
  assert.equal(O.designFile(d, null), JSON.stringify(d, null, 1));
  assert.deepEqual(O.splitDesign({ ...d, versions: { v: 2 } }).versions, null);
  assert.equal('versions' in O.splitDesign({ ...d, versions: { v: 2 } }).design, false);
});
