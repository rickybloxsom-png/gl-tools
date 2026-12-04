// Shared versions: a team library of versions, kept with the Claude artifact the tools are
// published as. Each person's own versions stay in their browser (localStorage, untouched by
// this file); sharing copies one into the library, and anyone opening the link can add a shared
// version to their own list. Uploaded images, videos and models travel with it as artifact assets.
//
// Outside a Claude artifact (the hosted site, a local server) window.claude doesn't exist, the
// capabilities resolve null, and none of this appears.
//
// Storage: one db document per person, shared/<their id>, holding every version they've shared
// as { versions: { [id]: entry } }. Everyone reads the library; each person writes only their
// own document (the owner and editors can tidy anyone's).

import { el } from './util.js';

const cap = (name) => (typeof window !== 'undefined' && window.claude?.use ? window.claude.use(name).catch(() => null) : Promise.resolve(null));

const ASSET_TYPES = /^(image\/(png|jpeg|gif|webp|svg\+xml)|video\/(mp4|webm)|text\/plain)$/;
const MAP_KEY = 'gimlet-studio:shared-assets'; // asset id -> local media id, so a file is fetched once

export function initShared(app) {
  const S = {
    db: null, user: null, assets: null, me: null,
    library: [], // [{ owner, id, entry }]
    names: {},
    canWrite: false,
    status: 'loading', // loading | ready | off | slow
    tab: 'mine',
    thumbs: new Map(),
  };
  let tabs, teamList, renderMine;

  // ---------- capabilities
  (async () => {
    const [db, user, assets] = await Promise.all([cap('db'), cap('user'), cap('assets')]);
    if (!db) { S.status = 'off'; return; }
    S.db = db; S.user = user; S.assets = assets;
    S.me = user ? await user.id().catch(() => null) : null;
    const can = user ? await user.can('data.write').catch(() => null) : null;
    S.canWrite = !!S.me && can !== false;
    S.editor = user ? !!(await user.canEdit().catch(() => false)) : false;
    mountTabs();
    subscribe();
  })();

  function subscribe() {
    const timer = setTimeout(() => { if (S.status === 'loading') { S.status = 'slow'; renderTeam(); } }, 10000);
    S.db.collection('shared').onSnapshot((snap) => {
      if (!snap.metadata.fromCache) clearTimeout(timer);
      if (S.status !== 'ready' && !snap.metadata.fromCache) S.status = 'ready';
      const lib = [];
      for (const d of snap.docs) {
        const vs = d.data()?.versions || {};
        for (const [id, entry] of Object.entries(vs)) if (entry && typeof entry === 'object') lib.push({ owner: d.id, id, entry });
      }
      lib.sort((a, b) => (b.entry.sharedAt || 0) - (a.entry.sharedAt || 0));
      S.library = lib;
      resolveNames();
      renderTeam();
      renderMine?.();
    }, () => { clearTimeout(timer); S.status = 'off'; renderTeam(); });
  }

  async function resolveNames() {
    if (!S.user) return;
    const ids = [...new Set(S.library.map((x) => x.owner))];
    try {
      const ps = await S.user.profiles(ids);
      for (const id of ids) S.names[id] = ps?.[id]?.name || '';
      renderTeam();
    } catch { /* names are a nicety */ }
  }

  // ---------- UI: Mine / Team tabs above the versions list
  function mountTabs() {
    const list = app.versionList;
    tabs = el('div', 'version-tabs segmented');
    tabs.setAttribute('role', 'tablist');
    tabs.style.setProperty('--n', 2);
    tabs.append(el('i', 'seg-bar'));
    for (const [k, label] of [['mine', 'Mine'], ['team', 'Team']]) {
      const b = el('button', '', label);
      b.type = 'button';
      b.dataset.k = k;
      b.setAttribute('role', 'tab');
      b.onclick = () => setTab(k);
      tabs.append(b);
    }
    teamList = el('div', 'version-list team-list');
    teamList.hidden = true;
    list.before(tabs);
    list.after(teamList);
    setTab('mine');
  }

  function setTab(k) {
    S.tab = k;
    tabs.style.setProperty('--i', k === 'team' ? 1 : 0);
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('is-on', b.dataset.k === k));
    app.versionList.hidden = k === 'team';
    teamList.hidden = k !== 'team';
    if (k === 'team') renderTeam();
  }

  function renderTeam() {
    if (!teamList || teamList.hidden) return;
    const tl = app.tool();
    teamList.replaceChildren();
    if (S.canWrite) {
      const all = el('button', 'btn-quiet share-all');
      all.type = 'button';
      all.textContent = 'Share all my versions';
      all.title = `Share every version you've made or edited in ${tl.name}`;
      all.onclick = () => shareAll();
      teamList.append(all);
    }
    if (S.status === 'loading' || S.status === 'slow') {
      teamList.append(el('p', 'note team-note', S.status === 'slow' ? 'The team library can’t be reached yet.' : 'Loading the team library…'));
      return;
    }
    if (S.status === 'off') { teamList.append(el('p', 'note team-note', 'The team library isn’t available here.')); return; }
    const mine = S.library.filter((x) => x.entry.tool === tl.id);
    if (!mine.length) {
      teamList.append(el('p', 'note team-note', `Nothing shared in ${tl.name} yet. Share a version from Mine with its share button.`));
      return;
    }
    for (const x of mine) teamList.append(teamCard(x));
  }

  function teamCard(x) {
    const { entry } = x;
    const card = el('div', 'version team-version');
    const thumb = el('div', 'version-thumb');
    const img = new Image();
    img.alt = '';
    if (entry.thumb && /^[a-f0-9]{32}$/i.test(entry.thumb)) img.src = `/_blob/${entry.thumb}`;
    else if (typeof entry.thumbData === 'string' && entry.thumbData.startsWith('data:image/jpeg;base64,')) img.src = entry.thumbData;
    thumb.append(img);
    const meta = el('span', 'version-num');
    meta.textContent = entry.label || 'Untitled';
    const by = el('span', 'version-by');
    by.textContent = x.owner === S.me ? 'You' : S.names[x.owner] || 'Someone';
    const hit = el('button', 'version-hit');
    hit.type = 'button';
    hit.setAttribute('aria-label', `Add ${entry.label || 'this version'} to your versions`);
    hit.title = 'Add to my versions';
    hit.onclick = () => adopt(x);
    card.append(thumb, meta, by, hit);
    if (x.owner === S.me || S.editor) {
      const del = el('button', 'version-del', '<svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3 3 9" stroke="currentColor" stroke-width="1.4"/></svg>');
      del.type = 'button';
      del.setAttribute('aria-label', 'Stop sharing');
      del.title = 'Stop sharing';
      del.onclick = async (e) => {
        e.stopPropagation();
        if (await app.ask(`Stop sharing “${entry.label || 'this version'}”? Your own copy stays in Mine.`, 'Stop sharing')) unshare(x);
      };
      card.append(del);
    }
    return card;
  }

  // ---------- sharing
  const sharedIdsOf = () => new Set(S.library.filter((x) => x.owner === S.me).map((x) => x.id));

  /** Labels and buttons the versions list adds to each of your own cards. */
  function decorate(card, v) {
    if (!S.db || !S.canWrite) return;
    const shared = sharedIdsOf().has(v.id);
    card.classList.toggle('is-shared', shared);
    const b = el('button', 'thumb-share', '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="8" r="1.8" fill="currentColor"/><circle cx="12" cy="4" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><path d="M5.6 7.2 10.4 4.8M5.6 8.8l4.8 2.4" stroke="currentColor" stroke-width="1.3"/></svg>');
    b.type = 'button';
    b.title = shared ? 'Update the shared copy' : 'Share with the team';
    b.setAttribute('aria-label', b.title);
    b.onclick = (e) => { e.stopPropagation(); share([v], app.tool()); };
    card.append(b);
  }

  async function share(versions, tl, quiet = false) {
    if (!S.canWrite) { app.toast('You can view the team library but not add to it.'); return 0; }
    const ref = S.db.doc(`shared/${S.me}`);
    let cur = {};
    try { const snap = await ref.get(); cur = snap.exists ? { ...(snap.data().versions || {}) } : {}; } catch { /* start fresh */ }
    let skipped = 0, done = 0;
    for (const v of versions) {
      if (!quiet) app.toast(`Sharing ${v.label || `V${v.n}`}…`);
      const { media, missing } = await uploadMedia(tl, v.params);
      skipped += missing;
      const entry = {
        tool: tl.id,
        label: v.label ? (v.touched ? `${v.label} (edited)` : v.label) : `V${v.n}`,
        params: stripMedia(tl, v.params),
        media,
        created: v.created || Date.now(),
        sharedAt: Date.now(),
      };
      Object.assign(entry, await thumbFor(v, tl));
      cur[v.id] = entry;
      done++;
    }
    try {
      await ref.set({ versions: cur });
    } catch (e) {
      app.toast(e?.code === 'quota_exceeded' ? 'The team library is full. Remove some shared versions first.' : 'Couldn’t share right now. Try again.');
      return 0;
    }
    app.toast(done === 1 ? `Shared “${versions[0].label || `V${versions[0].n}`}” with the team` : `Shared ${done} versions with the team`
      + (skipped ? ` · ${skipped} uploaded file${skipped > 1 ? 's' : ''} couldn’t go with ${skipped > 1 ? 'them' : 'it'}` : ''));
    renderMine?.();
    return done;
  }

  async function shareAll() {
    const all = [];
    for (const tl of app.tools()) {
      if (tl.locked) continue;
      const ts = app.state.tools[tl.id];
      // Your own versions, and presets you've changed. Untouched presets are already everyone's.
      const vs = (ts?.versions || []).filter((v) => !v.label || v.touched);
      if (vs.length) all.push([tl, vs]);
    }
    const count = all.reduce((n, [, vs]) => n + vs.length, 0);
    if (!count) { app.toast('You have no versions of your own to share yet.'); return; }
    if (!(await app.ask(`Share all ${count} of your versions across every tool with the team? Shared copies don’t change when you keep editing.`, 'Share all'))) return;
    let n = 0;
    app.toast(`Sharing ${count} versions…`);
    for (const [tl, vs] of all) n += await share(vs, tl, true);
    app.toast(`Shared ${n} versions with the team`);
  }

  async function unshare(x) {
    const ref = S.db.doc(`shared/${x.owner}`);
    try {
      const snap = await ref.get();
      const vs = { ...(snap.data()?.versions || {}) };
      delete vs[x.id];
      await ref.set({ versions: vs });
      app.toast('Stopped sharing');
    } catch { app.toast('Couldn’t change the team library right now.'); }
  }

  // ---------- media and thumbnails
  const mediaKeys = (tl) => tl.schema.filter((p) => p.type === 'media').map((p) => p.key);
  const isLocalMedia = (id) => typeof id === 'string' && id.startsWith('m_');

  function stripMedia(tl, P) {
    const out = { ...P };
    for (const k of mediaKeys(tl)) if (isLocalMedia(out[k])) out[k] = null; // filled from `media` on the way back in
    return out;
  }

  async function uploadMedia(tl, P) {
    const media = {};
    let missing = 0;
    for (const k of mediaKeys(tl)) {
      const id = P[k];
      if (!isLocalMedia(id)) continue;
      const known = Object.entries(readMap()).find(([, local]) => local === id);
      if (known) { media[k] = { asset: known[0], name: app.media(id)?.name || '' }; continue; }
      if (!S.assets) { missing++; continue; }
      const m = await waitMedia(id);
      if (!m) { missing++; continue; }
      try {
        const blob = await (await fetch(m.url)).blob();
        let type = blob.type;
        if (m.kind === 'model') type = /\.obj$/i.test(m.name || '') ? 'text/plain' : '';
        if (!ASSET_TYPES.test(type)) { missing++; continue; }
        const up = await S.assets.upload(blob, { type });
        writeMap({ ...readMap(), [up.id]: id });
        media[k] = { asset: up.id, name: m.name || '', type };
      } catch { missing++; }
    }
    return { media, missing };
  }

  function waitMedia(id) {
    return new Promise((res) => {
      const t0 = performance.now();
      (function poll() {
        const m = app.media(id);
        if (m?.status === 'ready') return res(m);
        if (!m || m.status === 'missing' || performance.now() - t0 > 8000) return res(null);
        setTimeout(poll, 100);
      })();
    });
  }

  async function thumbFor(v, tl) {
    let url = v.thumb;
    if (!url) { try { url = app.thumbOf(v, tl); } catch { url = null; } }
    if (!url) return {};
    if (S.assets) {
      try {
        const blob = await (await fetch(url)).blob();
        const up = await S.assets.upload(blob, { type: 'image/jpeg' });
        return { thumb: up.id };
      } catch { /* fall through to an inline copy */ }
    }
    // Small inline copy when files can't be uploaded.
    return { thumbData: await shrink(url, 200) };
  }

  function shrink(url, maxW) {
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, maxW / img.width);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * k));
        c.height = Math.max(1, Math.round(img.height * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', 0.6));
      };
      img.onerror = () => res(null);
      img.src = url;
    });
  }

  function readMap() { try { return JSON.parse(localStorage.getItem(MAP_KEY)) || {}; } catch { return {}; } }
  function writeMap(m) { try { localStorage.setItem(MAP_KEY, JSON.stringify(m)); } catch { /* fine */ } }

  // ---------- taking a shared version into Mine
  async function adopt(x) {
    const { entry } = x;
    const tl = app.tools().find((t) => t.id === entry.tool);
    if (!tl) { app.toast('That tool isn’t in this version of the page.'); return; }
    const P = { ...(entry.params || {}) };
    const map = readMap();
    let missing = 0;
    for (const [k, m] of Object.entries(entry.media || {})) {
      if (!m || !/^[a-f0-9]{32}$/i.test(m.asset || '')) continue;
      if (map[m.asset] && app.media(map[m.asset])?.status !== 'missing') { P[k] = map[m.asset]; continue; }
      try {
        app.toast('Fetching the shared file…');
        const r = await fetch(`/_blob/${m.asset}`);
        if (!r.ok) throw new Error(String(r.status));
        const blob = await r.blob();
        const file = new File([blob], m.name || 'shared', { type: m.type === 'text/plain' ? '' : blob.type });
        const id = await app.addMedia(file);
        writeMap({ ...readMap(), [m.asset]: id });
        P[k] = id;
      } catch { missing++; }
    }
    const who = x.owner === S.me ? '' : ` · ${S.names[x.owner] || 'team'}`;
    app.adoptVersion(tl, P, `${entry.label || 'Shared'}${who}`);
    if (missing) app.toast('Added to your versions, but a shared file couldn’t be loaded.');
  }

  return {
    decorate,
    onRender(fn) { renderMine = fn; },
    onToolChange() { renderTeam(); },
  };
}
