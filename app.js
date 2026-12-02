import * as pdfjs from './pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = './pdf.worker.min.mjs';

/* ---------- tiny IndexedDB key/value store (everything stays on this phone) ---------- */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('eep-brief', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => {
    const t = db.transaction('kv', mode); const st = t.objectStore('kv'); const q = fn(st);
    t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
  return { get: k => tx('readonly', s => s.get(k)), set: (k, v) => tx('readwrite', s => s.put(v, k)), del: k => tx('readwrite', s => s.delete(k)) };
})();

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const S = { pack: null, hasManual: false, manualRev: null, doc: null, route: null, brief: null,
            scen: localStorage.getItem('eep_scen') || 'DEPRESS', here: null, open: {}, view: 'home' };

/* ---------- PDF helpers ---------- */
async function pdfTextFromBytes(bytes, maxPages = 80) {
  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  const out = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const pg = await doc.getPage(i); const tc = await pg.getTextContent();
    const lines = new Map();
    for (const it of tc.items) { if (!('str' in it)) continue; const y = Math.round(it.transform[5] / 2); if (!lines.has(y)) lines.set(y, []); lines.get(y).push(it); }
    for (const y of [...lines.keys()].sort((a, b) => b - a)) {
      let s = '', lx = null;
      for (const it of lines.get(y).sort((a, b) => a.transform[4] - b.transform[4])) {
        if (lx !== null && it.transform[4] - lx > 1) s += ' ';
        s += it.str; lx = it.transform[4] + it.width;
      }
      out.push(s);
    }
    out.push('');
  }
  doc.destroy();
  return out.join('\n');
}
async function manualDoc() {
  if (S.doc) return S.doc;
  const buf = await DB.get('manual');
  if (!buf) return null;
  S.doc = await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
  return S.doc;
}

/* ---------- loading files ---------- */
function pick(id) { return new Promise(res => { const el = $(id); el.value = ''; el.onchange = () => res(el.files[0]); el.click(); }); }

async function loadPack() {
  const f = await pick('#pickPack'); if (!f) return;
  try {
    const p = JSON.parse(await f.text());
    if (p.kind !== 'eep-pack') throw new Error('Not an EEP pack');
    await DB.set('pack', p); S.pack = p; toast('EEP pack loaded (' + p.manual.revision + ')');
    if (S.route) S.brief = EEPCore.buildBrief(S.pack, S.route);
  } catch (e) { alert('That file is not an EEP pack.\n' + e.message); }
  render();
}
async function loadManual() {
  const f = await pick('#pickManual'); if (!f) return;
  try {
    const buf = await f.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
    const p1 = await doc.getPage(1); const tc = await p1.getTextContent();
    const txt = tc.items.map(i => i.str).join(' ');
    if (!/EMERGENCY ESCAPE PROCEDURES/i.test(txt)) { if (!confirm('This PDF does not look like the EEP manual. Use it anyway?')) return; }
    await DB.set('manual', buf); await DB.set('manualPages', doc.numPages);
    S.doc = doc; S.hasManual = true; S.manualPages = doc.numPages;
    if (S.pack && doc.numPages !== S.pack.manual.pages) alert('Heads up: this manual has ' + doc.numPages + ' pages, the pack expects ' + S.pack.manual.pages + '. Page links may be off — the manual may have been revised.');
    toast('Manual saved on this phone');
  } catch (e) { alert('Could not open that PDF.\n' + e.message); }
  render();
}
async function loadOFP() {
  const f = await pick('#pickOFP'); if (!f) return;
  toast('Reading OFP…');
  try {
    const txt = await pdfTextFromBytes(new Uint8Array(await f.arrayBuffer()));
    const r = OFP.parseOFP(txt);
    if (!r.waypoints.length) throw new Error('No route found in this PDF');
    await setRoute(r);
  } catch (e) { alert('Could not read that OFP.\n' + e.message); }
}
async function useText() {
  const t = $('#routeText').value.trim(); if (!t) return;
  const r = OFP.parseRouteText(t);
  r.flight = 'Route'; r.dep = $('#depSel').value === 'OUT' ? 'OMAA' : null; r.arr = $('#depSel').value === 'IN' ? 'OMAA' : null;
  if (!r.waypoints.length) return alert('No waypoints found.');
  await setRoute(r);
}
async function setRoute(r) {
  S.route = r; S.here = null; S.open = {};
  S.brief = EEPCore.buildBrief(S.pack, r);
  await DB.set('route', r);
  const rec = (await DB.get('recent')) || [];
  const label = label4(r);
  const nr = [{ label, r }, ...rec.filter(x => x.label !== label)].slice(0, 6);
  await DB.set('recent', nr);
  S.view = 'brief'; render(); window.scrollTo(0, 0);
}
const label4 = r => [r.flight, r.date, (r.depIata || r.dep || '') + (r.arrIata || r.arr ? '–' + (r.arrIata || r.arr) : ''), r.type].filter(Boolean).join(' · ');

/* ---------- views ---------- */
function render() {
  $('#scen').hidden = S.view !== 'brief';
  document.querySelectorAll('#scen button').forEach(b => b.classList.toggle('on', b.dataset.scen === S.scen));
  const chip = $('#flightChip');
  if (S.view === 'brief' && S.route) { chip.hidden = false; chip.innerHTML = '<b>' + esc(S.route.flight || 'Route') + '</b> ' + esc((S.route.depIata || '') + (S.route.arrIata ? '→' + S.route.arrIata : '')) + '<br>' + esc(S.route.type || ''); }
  else chip.hidden = true;
  if (S.view === 'brief' && S.brief) return renderBrief();
  renderHome();
}

async function renderHome() {
  const rec = (await DB.get('recent')) || [];
  const p = S.pack;
  $('#view').innerHTML = `
    <h2>Setup (once)</h2>
    <button class="big" data-act="pack">1 · EEP pack ${p ? '<span class="ok">✓</span>' : ''}
      <small>${p ? 'Manual rev ' + esc(p.manual.revision) + ' · tap to replace' : 'Load the EEP-pack file'}</small></button>
    <button class="big" data-act="manual">2 · EEP manual PDF ${S.hasManual ? '<span class="ok">✓</span>' : ''}
      <small>${S.hasManual ? 'Saved on this phone · tap to replace' : 'For the chart pages. Optional but recommended'}</small></button>
    <h2>Brief a flight</h2>
    <button class="big pri" data-act="ofp" ${p ? '' : 'disabled'}>Load OFP (PDF)<small>Reads the route, aircraft and FIRs</small></button>
    <details class="card"><summary>Or paste a route</summary>
      <p class="mut" style="font-size:13px">Paste the route string or the waypoints in order.</p>
      <textarea id="routeText" placeholder="PG G325 PURPA W112 TUSLI W187 DNH W621 NIXUK W271 BOTKI W270 DKO"></textarea>
      <div class="row" style="margin-top:8px">
        <select id="depSel" style="flex:1;min-height:44px;background:var(--card2);color:var(--tx);border:1px solid var(--line);border-radius:12px;padding:0 10px">
          <option value="OUT">Outbound from AUH</option><option value="IN">Inbound to AUH</option><option value="">Other</option></select>
        <button data-act="usetext" ${p ? '' : 'disabled'}>Brief</button>
      </div>
    </details>
    ${rec.length ? '<h2>Recent</h2>' + rec.map((x, i) => `<button class="big recent" data-act="recent" data-i="${i}">${esc(x.label)}<span class="mut">›</span></button>`).join('') : ''}
    <p class="disc">Briefing aid only. The EEP manual (current revision) is the authority. Nothing leaves this phone.</p>`;
}

function aptLine(codes) {
  if (!codes.length) return '<span class="icao" style="color:var(--mut)">See chart</span>';
  return codes.map(c => { const a = S.pack.airports[c]; const nm = a ? (a.n || '').replace(/\s*(International\s*)?(Airport|Airfield)\s*$/i, '').replace(/ International$/i, '') : '';
    return `<span class="icao">${esc(c)}</span><span class="city">${esc(nm)}</span>`; }).join('<span class="city">or</span>');
}
function optHTML(o, segAt, key) {
  const cls = EEPCore.classify(o, S.route, segAt);
  const vcls = cls.kind === 'turn' ? (cls.dir === 'LEFT' ? 'turnL' : 'turnR') : cls.kind === 'back' ? 'back' : '';
  const goTxt = cls.kind === 'turn' ? (cls.dir === 'LEFT' ? '⟲ LEFT turn' : '⟳ RIGHT turn') : cls.text;
  const obst = o.steps.some(s => /OBSTACLE/i.test(s));
  const lvl = o.scenario === 'ENG' ? 'Obstacle strategy' : (o.first_fl ? '↘ ' + o.first_fl : '—');
  const open = S.open[key];
  return `<div class="opt">
    <div class="apt">${aptLine(o.airports)}</div>
    <div class="grid">
      <div class="cell"><div class="k">${o.scenario === 'ENG' ? 'Profile' : o.scenario === 'DEPRESS' ? 'Descend to' : 'Emer descent to'}</div><div class="v">${esc(lvl)}</div></div>
      <div class="cell"><div class="k">Go</div><div class="v ${vcls}">${esc(goTxt)}</div></div>
    </div>
    ${open ? `<ul class="steps">${o.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
    <button class="more" data-act="toggle" data-k="${key}">${open ? 'Hide steps' : 'All steps (' + o.steps.length + ')'}${obst && o.scenario !== 'ENG' ? ' · obstacle strategy' : ''}</button>
  </div>`;
}
function segHTML(x, i, kind) {
  const s = x.sec;
  const opts = s.options.filter(o => o.scenario === S.scen);
  const type = (S.route && S.route.type) || '';
  const notes = s.notes.filter(n => { const m = n.match(/only for (A3\d\d|B?777[-\w]*)/i); return !m || type.includes(m[1].replace(/-.*/, '').replace(/^B/, '')); });
  const name = (s.seg || s.name).replace(/\s*-\s*/g, ' → ').replace(/^→\s*/, '');
  const tag = s.area || (s.group.startsWith('PAKISTAN') ? 'PK' : s.region.split(' ')[0]);
  const here = S.here === s.id;
  return `<section class="seg ${here ? 'here' : ''}" id="s${s.id}">
    <div class="seghd"><span class="nm">${esc(kind === 'area' ? s.group + ' · ' + s.name : name)}</span><span class="tag">${esc(tag)}</span>
      ${kind === 'route' ? `<button class="herebtn" data-act="here" data-id="${s.id}">${here ? 'Here' : 'Set here'}</button>` : ''}</div>
    ${notes.map(n => `<div class="note" style="margin-top:12px">${esc(n.replace(/^The following note is applicable only for [\w-]+\s*/i, ''))}</div>`).join('')}
    ${opts.length ? opts.map((o, j) => optHTML(o, x.at, s.id + '_' + S.scen + '_' + j)).join('') :
      `<div class="none">${s.options.length ? 'No ' + esc(S.scen) + ' instruction printed for this segment — check the pages.' : 'Chart / text only — check the pages.'}</div>`}
    <div class="pages">${s.pages.map(p => `<button data-act="page" data-p="${p}" data-sec="${s.id}">p.${p}</button>`).join('')}
      <span class="mut" style="font-size:12px;align-self:center">${esc(s.dates.join(', '))}</span></div>
  </section>`;
}

function renderBrief() {
  const b = S.brief, r = S.route;
  let h = '';
  if (b.covered === false) h += `<div class="banner red">${esc(r.type)} is not covered by this manual (A320, A321, A350, 777-300ER only). Showing what matches the route anyway.</div>`;
  if (S.pack.manual.revision) h += `<div class="banner" style="background:#0f1d2b;border-color:#1f3b57;color:#9fd0ff">Pack built from manual rev <b>${esc(S.pack.manual.revision)}</b>. If DocuNet shows a newer revision, rebuild the pack.</div>`;
  h += `<h2>Route segments · ${b.segments.length}</h2>`;
  h += b.segments.length ? b.segments.map((x, i) => segHTML(x, i, 'route')).join('') : '<div class="card mut">No route-based escape segments match this route.</div>';
  const areas = b.areas.filter(a => !a.isMap);
  const maps = b.areas.filter(a => a.isMap);
  if (areas.length) {
    h += `<h2>Area procedures (FIRs crossed)</h2>`;
    h += areas.map(a => segHTML({ sec: a.sec, at: null }, 0, 'area') + (a.hits.length ? '' : '')).join('');
  }
  const ov = [...b.overviews, ...maps.map(m => m.sec)];
  if (ov.length) {
    h += `<h2>Overviews · weight & min fuel</h2><div class="card"><div class="row">` +
      ov.map(s => s.pages.map(p => `<button data-act="page" data-p="${p}" data-sec="${s.id}">${esc((s.area || s.group).replace('CHINA AREA', 'China').replace(/\s+/g, ' '))} p.${p}</button>`).join('')).join('') + `</div></div>`;
  }
  h += `<p class="disc">Route matched on ${r.waypoints.length} waypoints. Briefing aid only — the EEP manual is the authority. Turn direction is shown only where the manual prints it; otherwise check the chart.</p>`;
  $('#view').innerHTML = h;
  if (S.here) { const el = document.getElementById('s' + S.here); if (el) el.scrollIntoView({ block: 'start' }); }
}

/* ---------- page viewer ---------- */
let V = { page: 1, zoom: 1, list: [] };
async function showPage(p, list) {
  const doc = await manualDoc();
  if (!doc) { alert('Load the EEP manual PDF on the home screen to see pages.'); return; }
  V.page = p; if (list) V.list = list;
  $('#viewer').hidden = false; document.body.style.overflow = 'hidden';
  $('#vlabel').textContent = 'Page ' + p;
  const body = $('#vbody'); body.innerHTML = '';
  const pg = await doc.getPage(p);
  const w = body.clientWidth * V.zoom, vp1 = pg.getViewport({ scale: 1 });
  const scale = (w / vp1.width) * Math.min(window.devicePixelRatio || 2, 3);
  const vp = pg.getViewport({ scale });
  const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
  c.style.width = (w) + 'px'; body.appendChild(c);
  await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  if (!$('#viewer').querySelector('.vzoom')) {
    const z = document.createElement('div'); z.className = 'vzoom';
    z.innerHTML = '<button data-act="zout">−</button><button data-act="zin">+</button>'; $('#viewer').appendChild(z);
  }
}
function closeViewer() { $('#viewer').hidden = true; document.body.style.overflow = ''; document.querySelectorAll('.vzoom').forEach(e => e.remove()); }

/* ---------- events ---------- */
let toastT;
function toast(m) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.style.cssText = 'position:fixed;left:50%;top:calc(env(safe-area-inset-top) + 60px);transform:translateX(-50%);background:#223244;color:#fff;padding:10px 16px;border-radius:12px;z-index:30;font-size:14px'; document.body.appendChild(t); }
  t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2200);
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act],[data-scen]'); if (!b) return;
  if (b.dataset.scen) { S.scen = b.dataset.scen; localStorage.setItem('eep_scen', S.scen); render(); return; }
  const a = b.dataset.act;
  if (a === 'home') { S.view = 'home'; render(); window.scrollTo(0, 0); }
  else if (a === 'pack') loadPack();
  else if (a === 'manual') loadManual();
  else if (a === 'ofp') loadOFP();
  else if (a === 'usetext') useText();
  else if (a === 'recent') { const rec = (await DB.get('recent')) || []; const x = rec[+b.dataset.i]; if (x) setRoute(x.r); }
  else if (a === 'toggle') { S.open[b.dataset.k] = !S.open[b.dataset.k]; const y = window.scrollY; render(); window.scrollTo(0, y); }
  else if (a === 'here') { S.here = S.here === +b.dataset.id ? null : +b.dataset.id; await DB.set('here', S.here); render(); }
  else if (a === 'page') { const sec = S.pack.sections.find(s => s.id === +b.dataset.sec); showPage(+b.dataset.p, sec ? sec.pages : [+b.dataset.p]); }
  else if (a === 'vclose') closeViewer();
  else if (a === 'vnext' || a === 'vprev') { const n = V.page + (a === 'vnext' ? 1 : -1); if (n >= 1 && n <= (S.manualPages || 9999)) showPage(n); }
  else if (a === 'zin') { V.zoom = Math.min(V.zoom * 1.5, 4); showPage(V.page); }
  else if (a === 'zout') { V.zoom = Math.max(V.zoom / 1.5, 1); showPage(V.page); }
});

/* ---------- start ---------- */
(async () => {
  try {
    S.pack = (await DB.get('pack')) || null;
    S.manualPages = await DB.get('manualPages');
    S.hasManual = !!S.manualPages;
    const r = await DB.get('route');
    S.here = (await DB.get('here')) || null;
    if (S.pack && r) { S.route = r; S.brief = EEPCore.buildBrief(S.pack, r); S.view = 'brief'; }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  } catch (e) { console.error(e); }
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})();
