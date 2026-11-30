// files.js — files: Open / Save / Save as (JSON), per design. Where the browser can write files (Chrome, Edge: the File System
// Access API), Save writes back to the design's own file, silently once it has one (the file handle is kept in IndexedDB,
// so this survives a reload; the browser may ask once to allow editing), and Save as always asks where. Elsewhere
// (Firefox, Safari) a browser can't write to a file it opened: Save downloads the design under its name, Save as asks for
// a name first. Embedded in another page (the hosted viewer), downloads may be blocked, so the text is also offered to copy.
const file = { name: 'untitled.json', handle: null, saved: null, base: null, path: null, versions: undefined }; // the active design's file (base: a never-saved design as it started; path: on disk, in the desktop app; versions: its saved versions, undefined until read from IndexedDB)
const framed = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();
/** Save a blob as a download. Firefox only follows a link that is in the page; a generic type keeps Safari from showing the
 *  file in a tab instead of saving it. Call it from the user's click (Safari and Firefox may ignore it later). */
const download = (name, blob) => {
  if (host.api) return hostSave(name, blob);
  const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name, rel: 'noopener' });
  a.style.cssText = 'position:fixed;left:-9999px';
  document.body.append(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 6e4);
};
// A dialog's Cancel button doesn't submit its form, so Enter in a field takes the main action (it was the first button, so
// Enter used to cancel: Save as asked for a name and then did nothing).
document
  .querySelectorAll('dialog .dlgCancel')
  .forEach(b => (b.onclick = () => b.closest('dialog').close('cancel')));
/** File handles by design id (IndexedDB; structured-cloneable), so Save keeps writing to the same file after a reload. */
const idb = (() => {
  let p = null;
  const db = () =>
    (p ??= new Promise((res, rej) => {
      const r = indexedDB.open('optic_sketch', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('handles');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  const tx = (mode, f) =>
    db().then(
      d =>
        new Promise((res, rej) => {
          const t = d.transaction('handles', mode);
          const q = f(t.objectStore('handles'));
          t.oncomplete = () => res(q.result);
          t.onerror = () => rej(t.error);
        }),
    );
  return {
    get: k => tx('readonly', s => s.get(k)).catch(() => null),
    set: (k, v) => tx('readwrite', s => s.put(v, k)).catch(() => {}),
    del: k => tx('readwrite', s => s.delete(k)).catch(() => {}),
  };
})();
/** Ask for a file name (ext: as .json) or a URL. onOk(name) runs right in the click or Enter that confirms it, so a download
 *  it starts counts as the user's own (Safari and Firefox can drop downloads started later); the promise gives the name too. */
const askName = (def, title = 'Save as', ext = true, onOk) =>
  new Promise(res => {
    const d = $('nameDlg');
    const f = d.querySelector('form');
    const val = () => {
      const v = $('nameIn').value.trim();
      return v ? (ext ? v.replace(/(\.json)?$/i, '.json') : v) : null;
    };
    $('nameH').textContent = title;
    $('nameOk').textContent = ext ? 'Save' : 'Watch';
    $('nameIn').value = def;
    d.returnValue = '';
    d.showModal();
    $('nameIn').select();
    let done = false;
    f.onsubmit = e => {
      const v = val();
      if (!v) {
        e.preventDefault();
        return;
      }
      done = true;
      onOk?.(v);
    }; // still within the user's gesture
    d.onclose = () => {
      f.onsubmit = null;
      res(done && d.returnValue === 'ok' ? val() : null);
    };
  });
/** Unsaved changes: since the last save, or for a design never saved, since it was created (file.base); or a version's
 *  note changed (vdirty), which only a save writes. */
const isDirty = (json, f) => json !== (f.saved ?? f.base) || !!f.vdirty;

// ── Saved versions (engine versions.js): each design's history travels with its file (the `versions` key after the design)
// and, between saves, with its tab (IndexedDB 'v:' + design id, beside the file handles: localStorage holds every tab's
// design and has little room). File ▸ Options can leave it out of saved files ("Keep versions"; at most `max` kept).
const vKey = id => 'v:' + id;
const keepVersions = () => pref('optic_versions') !== 'off';
const maxVersions = () => Math.max(1, +pref('optic_vmax') || 200);
/** Design d's history (null: none), read from IndexedDB the first time it is asked for. */
async function versionsOf(d = doc) {
  const f = d === doc ? file : d.file;
  if (f.versions === undefined) {
    const v = await idb.get(vKey(d.id));
    if (f.versions === undefined) f.versions = v ?? null;
  }
  return f.versions;
}
/** Set design d's history (null: none) and keep it in IndexedDB. */
function setVersions(st, d = doc) {
  (d === doc ? file : d.file).versions = st ?? null;
  if (st) idb.set(vKey(d.id), st);
  else idb.del(vKey(d.id));
}
/** Design file text split: the design (o, without its history) and the history; throws if it isn't JSON. */
const readDesign = text => {
  const { design, versions } = Optics.splitDesign(JSON.parse(text));
  return { o: design, versions };
};
/** The history to write with this design (sys, as `snap`): this tab's, merged with the one in the file as it is on disk
 *  (`disk`, its text, when it could be read), whose design is kept as a version of its own if no version is it (it was
 *  written outside Sloptical, or by another tab: by 'outside'; a file saved before versions were kept: 'first'), then this
 *  design after the version it came from. meta: { by, from }. f: the design's file record (its diskHash: the file's design
 *  as this tab last read or wrote it). → { st, outside (the file had changed since: that design was kept) }. */
function nextVersions(st, disk, snap, meta, f = file) {
  const mine = st?.head ?? null;
  const cut = st?.cut; // (Versions ▸ Forget older: versions saved before it are left out, the file's on disk too)
  let outside = false;
  if (disk)
    try {
      const { o, versions } = readDesign(disk);
      if (o?.rows?.length) {
        st = Optics.mergeVersions(versions, st);
        const h = Optics.designHash(o);
        if (!st?.list.some(v => v.hash === h)) {
          st = Optics.addVersion(st, o, { by: versions ? 'outside' : 'first', parent: versions?.head ?? mine });
          outside = !!f.diskHash && f.diskHash !== h; // (not as this tab last read or wrote it)
        }
      }
    } catch {} // (not a design: it is overwritten, as before)
  if (cut && st) st = Optics.dropVersions(st, st.list.filter(v => v.at < cut).map(v => v.id));
  const now = JSON.parse(snap);
  const rv = f.revert;
  const back = rv && st?.list.some(v => v.id === rv && v.hash === Optics.designHash(now));
  st = Optics.addVersion(st, now, {
    parent: mine ?? st?.head ?? null,
    by: back ? 'revert' : meta.by,
    from: back ? rv : meta.from,
  });
  if (st.list.length > maxVersions()) st = Optics.dropVersions(st, maxVersions());
  return { st, outside };
}
/** The open design's name in the top bar (and the window's title), * when it has unsaved changes; the tabs too. A click
 *  on it opens its versions. */
const showName = () => {
  const d = $('docName');
  const dirty = isDirty(JSON.stringify(sys), file);
  const name = file.name.replace(/\.json$/i, '');
  d.textContent = name + (dirty ? '*' : '');
  d.title = `${file.path ?? file.name}${dirty ? ' (* unsaved changes)' : ''}: click for its saved versions`;
  d.classList.toggle('dirty', dirty);
  d.classList.toggle('live', live.on && live.doc === doc?.id);
  if (!VIEWER) document.title = `${name}${dirty ? '*' : ''} · Sloptical Design`;
  renderTabs();
};
$('docName').onclick = () => !VIEWER && versionsDialog();

/** The open design's saved version: { text, from (where it was read), disk (read from the file itself now) }. The desktop
 *  app and a browser holding the file (Chrome, Edge) read the file on disk as it is now; otherwise it is what this tab
 *  last opened or saved (a download can't be read back), or for a design never saved, the design as it started. Null if
 *  there is none; { missing } if its file is gone. */
async function savedText() {
  if (host.api && file.path) {
    const r = await host.api.changed(file.path, 0);
    return r?.missing ? { missing: file.path } : { text: r.text, from: file.path, disk: true };
  }
  if (file.handle)
    try {
      const h = file.handle;
      if (((await h.queryPermission?.({ mode: 'read' })) ?? 'granted') !== 'granted')
        await h.requestPermission?.({ mode: 'read' });
      return { text: await (await h.getFile()).text(), from: h.name, disk: true };
    } catch {} // (not allowed, or gone: what this tab saved)
  if (file.saved != null) return { text: file.saved, from: `${file.name} as this tab last opened or saved it` };
  if (file.base != null) return { text: file.base, from: 'the design as it started (never saved)' };
  return null;
}
const cmpFmt = v =>
  v === undefined
    ? '—'
    : typeof v === 'number'
      ? String(+v.toPrecision(10))
      : typeof v === 'string'
        ? v
        : (t => (t.length > 80 ? t.slice(0, 79) + '…' : t))(JSON.stringify(v));
const escH = t => String(t).replace(/[&<"]/g, c => `&#${c.charCodeAt(0)};`);
/** File ▸ Versions (or a click on the name in the top bar): every version of this design saved in its file, newest first
 *  — its history merged with the file's as it is on disk, where that can be read (another tab's saves are there too) —
 *  and, when the file's design is none of them (changed outside Sloptical since), that too. For the one picked: what
 *  changed from it to now, or what it changed from the version before (Optics.designDiff, both as load() takes them in);
 *  its note; open it in a tab of its own, revert to it (one undo step; the next save says so), or forget the versions
 *  saved before it (from the next save on). A design with no versions yet compares with what this tab last saved. */
async function versionsDialog() {
  let got = null;
  try {
    got = await savedText();
  } catch (e) {
    toast(`Couldn’t read the saved file: ${hostErr(e)}`);
  }
  if (got?.missing) toast(`${got.missing} is no longer there`);
  let disk = null;
  if (got?.disk)
    try {
      disk = readDesign(got.text);
      if (!disk.o?.rows?.length) disk = null;
    } catch {}
  let st = await versionsOf();
  if (disk?.versions) {
    const cut = st?.cut;
    st = Optics.mergeVersions(disk.versions, st);
    if (cut) st = { ...st, cut };
    setVersions(st);
  }
  const list = (st?.list ?? []).filter(v => !st.cut || v.at >= st.cut);
  const num = new Map(list.map((v, k) => [v.id, k + 1]));
  const dh = disk && Optics.designHash(disk.o);
  const when = at => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const how = v =>
    ({
      save: 'saved',
      'save as': `saved as${v.from ? ', from ' + v.from : ''}`,
      outside: 'changed outside Sloptical',
      first: 'as the file was before versions were kept',
      revert: `reverted to ${num.has(v.from) ? 'v' + num.get(v.from) : 'an earlier version'}`,
    })[v.by] ?? v.by;
  const get = v => () => Optics.versionDesign(st, v.id);
  const E = list
    .map(v => ({
      key: v.id,
      v,
      title: `v${num.get(v.id)} · ${when(v.at)}`,
      sub: how(v),
      tag: dh === v.hash ? 'the file now' : v.id === st.head ? 'last saved here' : '',
      design: get(v),
      prev: v.parent && st.list.some(p => p.id === v.parent) ? get({ id: v.parent }) : null,
    }))
    .reverse();
  if (disk && !list.some(v => v.hash === dh))
    E.unshift({
      key: 'disk',
      title: 'On disk now',
      sub: 'changed outside Sloptical since this tab last read or saved it: the next save keeps it as a version',
      out: true,
      design: () => disk.o,
      prev: disk.versions?.head && list.some(v => v.id === disk.versions.head) ? get({ id: disk.versions.head }) : null,
    });
  if (!E.length && got && !got.missing)
    E.push({ key: 'saved', title: 'Saved', sub: got.from, design: () => readDesign(got.text).o, prev: null });
  if (!E.length) return toast('Nothing saved to compare with');
  const base = file.name.replace(/\.json$/i, '');
  $('verH').textContent = `${base} · versions`;
  const outside = E[0].key === 'disk';
  $('verNote').className = outside ? 'warn' : '';
  $('verNote').textContent = [
    outside
      ? 'The file on disk has changed since this tab opened or last saved it (another tab, a script, an editor): saving here keeps those changes as a version.'
      : '',
    list.length ? '' : 'No versions saved yet: each Save adds one.',
    got && !got.disk && list.length ? 'The file itself can’t be read here: these are the versions this tab knows.' : '',
    keepVersions() ? '' : 'Keeping versions is off (File ▸ Options): saving writes the design alone.',
  ]
    .filter(Boolean)
    .join(' ');
  const now = JSON.parse(JSON.stringify(sys));
  const norm = o => asLoaded(o, sys);
  let sel = E.find(e => e.key === 'disk') ?? E.find(e => e.tag === 'the file now') ?? E.find(e => e.tag) ?? E[0];
  let arm = false; // (Forget older: a second click does it)
  const show = () => {
    $('verList').innerHTML = E.map(
      e =>
        `<button type="button" role="option" data-k="${escH(e.key)}" aria-selected="${e === sel}"><span${e.out ? ' class="out"' : ''}>${escH(e.title)}</span>` +
        (e.tag ? ` <span class="tag">${escH(e.tag)}</span>` : '') +
        `<small>${escH(e.sub)}${e.v?.note ? ' · ' + escH(e.v.note) : ''}</small></button>`,
    ).join('');
    $('verNoteIn').value = sel.v?.note ?? '';
    $('verNoteIn').disabled = !sel.v;
    const older = sel.v ? list.filter(v => v.at < sel.v.at).length : 0;
    $('verForget').disabled = !older;
    $('verForget').textContent = arm ? `Forget ${older} older version${older > 1 ? 's' : ''}? Click again` : 'Forget older';
    const vs = $('verVs').value;
    let D;
    let msg;
    try {
      const o = sel.design();
      $('verOpen').disabled = $('verRevert').disabled = false;
      if (vs === 'now') {
        D = Optics.designDiff(norm(o), norm(now));
        msg = D.length
          ? `${D.length} change${D.length > 1 ? 's' : ''} from ${sel.title.split(' · ')[0]} to now:`
          : `No changes: now is as ${sel.title.split(' · ')[0]}.`;
      } else if (sel.prev) {
        D = Optics.designDiff(norm(sel.prev()), norm(o));
        msg = D.length ? `${D.length} change${D.length > 1 ? 's' : ''} it made:` : 'No changes from the version before.';
      } else {
        D = [];
        msg = 'The first version kept: nothing before it.';
      }
    } catch (e) {
      D = [];
      msg = `This version can’t be rebuilt (${e.message}).`;
      $('verOpen').disabled = $('verRevert').disabled = true;
    }
    $('verSum').textContent = msg;
    const [l, r] = vs === 'now' ? ['it', 'now'] : ['before', 'it'];
    let at = null;
    $('verBody').innerHTML = D.length
      ? `<table><tr><td></td><td class="was">${l}</td><td>${r}</td></tr>` +
        D.map(d => {
          const h = d.where !== at ? `<tr><th colspan="3">${escH((at = d.where))}</th></tr>` : '';
          if (d.key === null)
            return `${h}<tr><td colspan="3">${d.now === 'added' ? '(added)' : d.was === 'removed' ? '(removed)' : ''}</td></tr>`;
          return `${h}<tr><td>${escH(d.key)}</td><td class="was">${escH(cmpFmt(d.was))}</td><td>${escH(cmpFmt(d.now))}</td></tr>`;
        }).join('') +
        '</table>'
      : '';
  };
  $('verList').onclick = e => {
    const b = e.target.closest('button[data-k]');
    if (!b) return;
    sel = E.find(x => x.key === b.dataset.k);
    arm = false;
    show();
  };
  $('verList').onkeydown = e => {
    if (!/Arrow(Up|Down)/.test(e.key)) return;
    e.preventDefault();
    sel = E[Math.max(0, Math.min(E.length - 1, E.indexOf(sel) + (e.key === 'ArrowDown' ? 1 : -1)))];
    arm = false;
    show();
    $('verList').querySelector('[aria-selected="true"]')?.focus();
  };
  $('verVs').onchange = show;
  $('verNoteIn').onchange = () => {
    if (!sel.v) return;
    const note = $('verNoteIn').value.trim();
    st = { ...st, list: st.list.map(v => (v.id === sel.v.id ? { ...v, note: note || undefined } : v)) };
    if (!note) delete st.list.find(v => v.id === sel.v.id).note;
    sel.v = st.list.find(v => v.id === sel.v.id);
    setVersions(st);
    file.vdirty = true; // (written with the next save)
    showName();
    show();
  };
  $('verForget').onclick = () => {
    if (!arm) return ((arm = true), show());
    const ids = list.filter(v => v.at < sel.v.at).map(v => v.id);
    st = { ...Optics.dropVersions(st, ids), cut: sel.v.at }; // (cut: versions the file on disk still has, left out when saving)
    setVersions(st);
    file.vdirty = true;
    showName();
    $('verDlg').close();
    toast(`${ids.length} older version${ids.length > 1 ? 's' : ''} left out from the next save on`);
  };
  $('verOpen').onclick = () => {
    $('verDlg').close();
    openText(JSON.stringify(sel.design()), freeName(`${base} ${sel.v ? 'v' + num.get(sel.v.id) : '(saved)'}`));
  };
  $('verRevert').onclick = () => {
    const o = sel.design();
    $('verDlg').close();
    commit();
    load(o, true);
    file.revert = sel.v?.id; // (the next save: "reverted to vN")
    commit();
    update();
    toast(`Reverted to ${sel.title.split(' · ')[0]} (undo brings the changes back)`);
  };
  show();
  if (!$('verDlg').open) $('verDlg').showModal();
  $('verList').querySelector('[aria-selected="true"]')?.focus();
}
async function save(as) {
  const d = doc;
  const snap = JSON.stringify(sys);
  const keep = keepVersions();
  const st0 = keep ? await versionsOf(d) : null;
  const meta = as ? { by: 'save as', from: file.name } : { by: 'save' };
  let outside = false;
  /** The file's text with its history (disk: the file as it is on disk now, when read). */
  const textFor = disk => {
    if (!keep) return { txt: Optics.designFile(sys, null), st: null };
    const r = nextVersions(st0, disk, snap, meta, d === doc ? file : d.file);
    outside = r.outside;
    return { txt: Optics.designFile(sys, r.st), st: r.st };
  };
  const done = (f, st, extra) => {
    f.diskHash = Optics.designHash(JSON.parse(snap)); // (what the file now holds)
    if (keep) setVersions(st, d);
    else if (st0 !== null) setVersions(null, d);
    f.vdirty = false;
    delete f.revert;
    update();
    const v = st?.list.length;
    toast(
      `Saved ${extra}` +
        (outside ? ` · the file had changed elsewhere: those changes are kept as version ${v - 1} (File ▸ Versions)` : ''),
    );
  };
  if (host.api)
    try {
      // the desktop app: real files (Save reads the file first, so changes made to it elsewhere become a version)
      let disk = null;
      if (!as && file.path && keep)
        try {
          const r = await host.api.changed(file.path, 0);
          disk = r && !r.missing ? r.text : null;
        } catch {}
      const { txt, st } = textFor(disk);
      const r =
        !as && file.path
          ? await host.api.write(file.path, txt)
          : await host.api.save_as(file.name, txt, file.path ? dirOf(file.path) : host.dir);
      if (!r) return; // cancelled
      const f = d === doc ? file : d.file;
      Object.assign(f, { name: r.name, path: r.path, handle: null, saved: snap });
      host.dir = r.dir;
      return done(f, st, r.path);
    } catch (e) {
      return toast(`Couldn’t save: ${hostErr(e)}`);
    }
  if (window.showSaveFilePicker && !framed)
    try {
      let h = as ? null : file.handle; // Save: the design's own file, if it has one and may be written
      if (
        h &&
        ((await h.queryPermission?.({ mode: 'readwrite' })) ?? 'granted') !== 'granted' &&
        (await h.requestPermission?.({ mode: 'readwrite' })) !== 'granted'
      )
        h = null;
      let disk = null;
      if (h && keep)
        try {
          disk = await (await h.getFile()).text();
        } catch {}
      h ??= await showSaveFilePicker({
        suggestedName: file.name,
        types: [{ description: 'Sloptical Design system', accept: { 'application/json': ['.json'] } }],
      });
      const { txt, st } = textFor(disk);
      const w = await h.createWritable();
      await w.write(txt);
      await w.close();
      const f = d === doc ? file : d.file;
      Object.assign(f, { name: h.name, handle: h, saved: snap });
      idb.set(d.id, h);
      return done(f, st, `${h.name}${as ? '' : ' (to the file itself)'}`);
    } catch (e) {
      if (e.name === 'AbortError') return;
      file.handle = null;
    } // cancelled; otherwise fall back to a download
  const { txt, st } = textFor(null); // (a download: the file itself can't be read here)
  const get = as || file.saved === null; // never saved, or Save as: ask, then download from that click
  const name = get
    ? await askName(file.name, 'Save as', true, n =>
        download(n, new Blob([txt], { type: 'application/json' })),
      )
    : file.name;
  if (!name) return;
  if (!get) download(name, new Blob([txt], { type: 'application/json' }));
  Object.assign(file, { name, saved: snap, diskHash: Optics.designHash(JSON.parse(snap)) });
  if (keep) setVersions(st, d);
  file.vdirty = false;
  delete file.revert;
  update();
  if (framed)
    return showText(`Save ${name}`, name, txt, [
      'This page is embedded in another one, which may block downloads. If no file arrived, copy the text below into a file named ' +
        name +
        ', or open Sloptical Design on its own (index.html, or its GitHub Pages site) to save files directly.',
    ]);
  toast(`Downloaded ${name}`);
}
/** Show text to copy or download, in the export dialog (used where a file can't be written). */
function showText(title, filename, text, notes = []) {
  xCur = { el: $('xDlg'), e: { params: {} }, out: { filename, text } };
  $('xH').textContent = title;
  $('xDesc').textContent = filename;
  $('xDlg').querySelector('.popE').innerHTML = '';
  $('xDlg').querySelector('.popE').dataset.k = '';
  $('xNotes').className = '';
  $('xNotes').innerHTML = notes
    .map(n => `<li>${n.replace(/[&<]/g, c => `&#${c.charCodeAt(0)};`)}</li>`)
    .join('');
  $('xText').value = text;
  if (!$('xDlg').open) $('xDlg').showModal();
}
/** Open design text in a tab (a new one unless the current is untouched): from a file, a handle, or a path in the app. */
function openText(text, name, { handle = null, path = null } = {}) {
  let o, versions;
  try {
    ({ o, versions } = readDesign(text));
    if (!o?.rows?.length) throw 0;
  } catch {
    return toast(`${name} is not a Sloptical Design system (JSON with rows)`);
  }
  const same = path && docs.find(d => (d === doc ? file.path : d.file.path) === path); // already open: switch to it
  if (same) {
    activate(same);
    return toast(`${name} is already open`);
  }
  fresh();
  load(o);
  Object.assign(file, { name, handle, path, saved: JSON.stringify(sys), vdirty: false, diskHash: Optics.designHash(o) });
  setVersions(versions);
  resetHist();
  if (handle) idb.set(doc.id, handle);
  update();
  toast(`Opened ${path ?? name}`);
}
async function openSystem() {
  // (not `open`: that would shadow window.open)
  if (host.api) {
    try {
      const f = await host.api.open(file.path ? dirOf(file.path) : host.dir);
      if (f) {
        host.dir = f.dir;
        openText(f.text, f.name, { path: f.path });
      }
    } catch (e) {
      toast(`Couldn’t open: ${hostErr(e)}`);
    }
    return;
  }
  const read = async (f, handle) => openText(await f.text(), f.name, { handle });
  if (window.showOpenFilePicker)
    try {
      const [h] = await showOpenFilePicker({
        types: [{ description: 'Sloptical Design system', accept: { 'application/json': ['.json'] } }],
      });
      return read(await h.getFile(), h);
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  $('openFile').onchange = e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) read(f, null);
  };
  $('openFile').click();
}
// ── Desktop app (optic_app.py): the page in a native window (pywebview), which provides window.pywebview.api for real
// files. Then Save writes the design's own file on disk with no questions, Save as / Open / exports use the native dialogs
// (remembering the last folder), Watch follows a file on disk, extensions come from the extensions folder next to the
// app, designs named on its command line open in tabs, and closing with unsaved changes asks first. In a browser, host.api
// stays null and nothing here runs.
const host = { api: null, dir: '', unsaved: null };
const dirOf = p => p.replace(/[\\/][^\\/]*$/, '');
const hostErr = e => String(e?.message ?? e).replace(/^Error:\s*/, '');
/** Save an export's bytes with the app's save dialog. */
async function hostSave(name, blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  try {
    const r = await host.api.save_bytes(name, btoa(s), file.path ? dirOf(file.path) : host.dir);
    if (r) {
      host.dir = r.dir;
      toast(`Saved ${r.path}`);
    }
  } catch (e) {
    toast(`Couldn’t save ${name}: ${hostErr(e)}`);
  }
}
async function hostReady() {
  const api = window.pywebview?.api;
  if (!api || host.api || !docs.length) return;
  host.api = api;
  document.documentElement.classList.add('app');
  try {
    const ext = await api.extensions();
    if (Object.keys(ext).length) syncFolder(ext);
  } catch {}
  for (const d of [...docs]) {
    // designs whose file changed on disk since last time (and no unsaved edits here): reread
    const f = d === doc ? file : d.file;
    const dirty = d === doc ? isDirty(JSON.stringify(sys), file) : d.dirty;
    if (!f.path || dirty) continue;
    try {
      const r = await api.changed(f.path, 0);
      if (!r || r.missing) continue;
      const { o, versions } = readDesign(r.text);
      if (!o?.rows?.length || JSON.stringify(o) === JSON.stringify(JSON.parse(f.saved ?? 'null'))) continue;
      if (d === doc) {
        load(o, true);
        file.saved = JSON.stringify(sys);
        update();
      } else {
        d.sys = o;
        d.file.saved = JSON.stringify(o);
        d.dirty = false;
      }
      (d === doc ? file : d.file).diskHash = Optics.designHash(o);
      setVersions(Optics.mergeVersions(await versionsOf(d), versions), d);
    } catch {}
  }
  try {
    for (const f of await api.startup_files()) {
      host.dir = f.dir;
      openText(f.text, f.name, { path: f.path });
    }
  } catch (e) {
    toast(`Couldn’t open: ${hostErr(e)}`);
  }
  host.unsaved = null;
  renderTabs();
}
window.addEventListener('pywebviewready', hostReady);
/** Uncaught errors are shown (a toast) rather than failing silently, and in the app also printed in its terminal. */
function reportError(msg, where = '') {
  const t = `Error: ${msg}${where ? ` (${where})` : ''}`;
  try {
    toast(t);
  } catch {}
  try {
    host.api?.log?.(t).catch?.(() => {});
  } catch {}
}
window.addEventListener('error', e => reportError(e.message, e.lineno ? `line ${e.lineno}` : ''));
window.addEventListener('unhandledrejection', e => reportError(String(e.reason?.message ?? e.reason)));
