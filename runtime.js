/* Version « sur le téléphone » : toutes les données restent dans ce téléphone, rien n'est envoyé sur Internet.
   L'appli appelle window.claude.use('db' | 'user' | 'downloads' | 'mcp') comme dans claude.ai. */
(function(){
  window.__PWA = true; window.__LOCAL = true;
  const KEY = 'tournee.db';

  /* ---------- stockage ---------- */
  let DATA = {};
  try { DATA = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch(e){ DATA = {}; }
  let saveT = null;
  function persist(){
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(DATA)); } catch(e){ alertFull(); } }, 50);
  }
  window.addEventListener('pagehide', () => { clearTimeout(saveT); try { localStorage.setItem(KEY, JSON.stringify(DATA)); } catch(e){} });
  function alertFull(){ const t = document.getElementById('toast'); if(t){ t.textContent = 'Mémoire du téléphone pleine : exportez une sauvegarde.'; t.hidden = false; } }
  /* une seule fois (28/12/2026) : les patients « inactifs » deviennent absents sans date de retour ; du:'' = depuis toujours, comme quand ils étaient inactifs */
  try {
    if(!localStorage.getItem('tournee.absmig')){
      for(const [k, p] of Object.entries(DATA)) if(k.startsWith('patients/') && p && p.inactif){
        p.inactif = false;
        if(!(p.abs || []).some(a => !a.au)) p.abs = (p.abs || []).concat({du:'', au:'', motif:'Autre absence'});
      }
      localStorage.setItem(KEY, JSON.stringify(DATA)); localStorage.setItem('tournee.absmig', '1');
    }
  } catch(e){}
  /* demande au téléphone de ne jamais effacer ces données tout seul */
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch(e){}

  const clone = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));
  const err = (code, message) => ({code, message});
  const parent = p => p.split('/').slice(0, -1).join('/');
  function merge(a, b){
    for(const k in b){
      const v = b[k];
      if(v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) merge(a[k], v);
      else a[k] = clone(v);
    }
    return a;
  }

  /* ---------- abonnements (mise à jour de l'écran) ---------- */
  const subs = new Set();
  let notifyQ = false;
  function notify(){ if(notifyQ) return; notifyQ = true; Promise.resolve().then(() => { notifyQ = false; subs.forEach(s => s()); }); }
  const META = {fromCache:false, hasPendingWrites:false};
  function dsnap(path){ const d = DATA[path]; return {id: path.split('/').pop(), exists: d !== undefined, data: () => clone(d), metadata: META}; }
  function qsnap(col, filters){
    const docs = Object.keys(DATA).filter(p => parent(p) === col).sort().map(dsnap)
      .filter(s => filters.every(([f, op, v]) => { const x = s.data()[f];
        return op === '==' ? x === v : op === '!=' ? x !== v : op === '<' ? x < v : op === '<=' ? x <= v : op === '>' ? x > v : op === '>=' ? x >= v : op === 'in' ? v.includes(x) : true; }));
    return {docs, size: docs.length, empty: !docs.length, metadata: META, docChanges: () => []};
  }
  function watch(make, next){
    let last = null;
    const run = () => { const s = make(), sig = JSON.stringify(s.docs ? s.docs.map(d => [d.id, d.data()]) : [s.exists, s.data()]); if(sig !== last){ last = sig; next(s); } };
    subs.add(run); Promise.resolve().then(run);
    return () => subs.delete(run);
  }

  function docW(path){
    return {
      id: path.split('/').pop(), path,
      get: async () => dsnap(path),
      set: async d => { DATA[path] = clone(d); persist(); notify(); },
      update: async d => { if(DATA[path] === undefined) throw err('invalid_argument', 'document absent'); merge(DATA[path], d); persist(); notify(); },
      delete: async () => { delete DATA[path]; persist(); notify(); },
      onSnapshot: next => watch(() => dsnap(path), next),
      collection: c => colW(path + '/' + c)
    };
  }
  function qW(col, filters){
    return {
      where: (f, op, v) => qW(col, filters.concat([[f, op, v]])),
      orderBy: () => qW(col, filters), limit: () => qW(col, filters),
      get: async () => qsnap(col, filters),
      onSnapshot: next => watch(() => qsnap(col, filters), next)
    };
  }
  const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  function colW(col){ const w = qW(col, []); w.path = col; w.doc = id => docW(col + '/' + (id || newId())); w.add = async d => { const r = w.doc(); await r.set(d); return r; }; return w; }
  const DB = { doc: docW, collection: colW };

  /* ---------- fichiers : partage Android (Gmail, Drive…) ou téléchargement ---------- */
  function saveFile(file){
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  async function shareOrSave(file, title, text){
    if(navigator.canShare && navigator.canShare({files:[file]})){
      try { await navigator.share({files:[file], title, text}); return 'shared'; }
      catch(e){ if(e && e.name === 'AbortError') throw {code:'declined'}; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    return 'saved';
  }
  const b64ToBlob = (b64, type) => { const bin = atob(b64), u = new Uint8Array(bin.length); for(let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], {type}); };

  const caps = {
    db: () => Promise.resolve(DB),
    user: () => Promise.resolve({ can: () => true, canEdit: () => true, isOwner: () => true, id: async () => 'local', me: async () => ({name:''}) }),
    downloads: () => Promise.resolve({ save: async ({filename, data}) => { saveFile(new File([data], filename, {type: data.type || 'application/octet-stream'})); return 'saved'; } }),
    mcp: () => Promise.resolve({
      callTool: async (server, tool, a) => {
        if(tool !== 'send_message') throw {code:'tool_error', message:'indisponible'};
        const at = (a.attachments || [])[0], to = (a.to || []).join(',');
        /* Android ne laisse pas partager un fichier Excel : on joint un seul PDF, avec une nouvelle page par journée */
        let files = [];
        try {
          const wb = XLSX.read(at.content, {type:'base64'});
          /* tout le texte s'affiche, les cellules longues passent à la ligne */
          const tables = wb.SheetNames.map(n => {
            const t = XLSX.utils.sheet_to_json(wb.Sheets[n], {header:1, defval:'', blankrows:true});
            const head = (t[2]||[]).map(String), W = {'Patient':26,'Matin':8,'Midi':8,'Soir':8,'Passages':10,'Soins / Observations':44,'Date':12,'Tournée':16,'Remplaçant(e)':18,'Patients':10,'dont exceptionnels':16,'Bilans':9};
            const rows = t.slice(3).filter(r => r.some(c => String(c).trim())).map(r => r.map(String)), ni = rows.findIndex(r => r[0] === 'Notes de la journée');
            return {title: String((t[0]||[])[0]||n), subtitle: String((t[1]||[])[0]||''),
              head, rows: ni < 0 ? rows : rows.slice(0, ni), notes: ni < 0 ? [] : rows.slice(ni + 1).map(r => r[0]),
              widths: head.map(h => W[h] || 12)};
          });
          files = [new File([window.makeTablePdf(tables)], at.filename.replace(/\.xlsx$/, '.pdf'), {type:'application/pdf'})];
        } catch(_){}
        if(files.length && navigator.canShare && navigator.canShare({files})){
          try { await navigator.share({files, title: a.subject, text: a.body}); return {payload:{how:'shared'}}; }
          catch(e){ if(e && e.name === 'AbortError') throw {code:'declined'}; }
        }
        /* sinon : le mail s'ouvre avec destinataire, objet et résumé ; le fichier Excel est téléchargé pour le joindre */
        saveFile(new File([b64ToBlob(at.content, at.mimeType)], at.filename, {type: at.mimeType}));
        setTimeout(() => { location.href = 'mailto:' + (to ? encodeURIComponent(to) : '') + '?subject=' + encodeURIComponent(a.subject) +
          '&body=' + encodeURIComponent(a.body + '\n\n(Fichier Excel joint : ' + at.filename + ', dans Téléchargements.)'); }, 400);
        return {payload:{how:'mailto'}};
      }
    })
  };
  window.claude = { use: name => (caps[name] ? caps[name]() : Promise.resolve(null)) };

  /* ---------- sauvegarde complète compressée ----------
     Format : gzip( "TRN1" + longueur du JSON sur 4 octets + JSON + photos à la suite ).
     Compression gzip native du navigateur : aucune appli tierce pour compresser ni décompresser.
     Extension .txt car Android refuse de partager un .gz ou un .json. */
  const MAGIC = 'TRN1';
  const gz = (blob, pack) => new Response(blob.stream().pipeThrough(pack ? new CompressionStream('gzip') : new DecompressionStream('gzip'))).blob();
  /* photos réduites à 2500 px, JPEG 0,9 : différence invisible à l'œil ; les originales restent sur l'appareil */
  async function shrink(b){
    try {
      const im = await createImageBitmap(b), k = Math.min(1, 2500 / Math.max(im.width, im.height));
      if(k === 1 && b.size < 1.5e6){ im.close(); return b; }
      const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); im.close();
      const o = await new Promise(r => c.toBlob(r, 'image/jpeg', .9));
      return o && o.size < b.size ? o : b;
    } catch(_){ return b; }
  }
  window.packBackup = async (obj, name) => {
    const docs = window.DOCS_ALL ? await window.DOCS_ALL() : [], parts = [];
    obj.docs = [];
    for(const d of docs){ const b = await shrink(d.blob), m = Object.assign({}, d); delete m.blob; m.size = b.size; m.type = b.type; obj.docs.push(m); parts.push(b); }
    const head = new TextEncoder().encode(JSON.stringify(obj)), len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, head.length);
    return new File([await gz(new Blob([MAGIC, len, head, ...parts]), true)], name, {type:'text/plain'});
  };
  /* lit une sauvegarde compressée, ou un ancien fichier JSON en clair */
  async function unpack(buf){
    let u = new Uint8Array(buf);
    if(u[0] === 0x1f && u[1] === 0x8b) u = new Uint8Array(await (await gz(new Blob([u]), false)).arrayBuffer());
    if(String.fromCharCode(...u.subarray(0, 4)) !== MAGIC) return JSON.parse(new TextDecoder().decode(u));
    const n = new DataView(u.buffer, u.byteOffset).getUint32(4), obj = JSON.parse(new TextDecoder().decode(u.subarray(8, 8 + n)));
    let o = 8 + n;
    for(const d of obj.docs || []){ d.blob = new Blob([u.subarray(o, o + d.size)], {type: d.type}); delete d.size; delete d.type; o += d.blob.size; }
    if(o !== u.length) throw 0; /* fichier tronqué */
    return obj;
  }
  window.unpackBackup = unpack;

  /* ---------- sauvegarde / restauration (onglet Patients) ---------- */
  const LAST = 'tournee.lastbackup';
  const daysSince = () => { const t = +localStorage.getItem(LAST) || 0; return t ? Math.floor((Date.now() - t) / 864e5) : null; };
  window.pwaTools = () => {
    const n = daysSince(), late = n === null || n >= 7;
    return `<section class="card pwatools"><h2>Sauvegarde</h2>
    <span style="font-size:.8rem;color:var(--muted)">Version de l'appli : ${window.__BUILD||'?'}</span>
    <span style="font-size:.9rem;${late ? 'color:var(--warn);font-weight:700' : 'color:var(--muted)'}">${n === null ? 'Aucune sauvegarde faite pour l\'instant.' : n === 0 ? 'Dernière sauvegarde : aujourd\'hui.' : 'Dernière sauvegarde : il y a ' + n + ' jour' + (n > 1 ? 's' : '') + '.'}
    Les données ne sont que dans ce téléphone : pensez à exporter une sauvegarde chaque semaine (Drive, Gmail…).</span>
    <div class="formbtns" style="justify-content:flex-start">
      <button class="btn ${late ? '' : 'ghost'}" data-act="pwa-export">Exporter une sauvegarde</button>
      <label class="btn ghost" style="cursor:pointer">Importer une sauvegarde<input type="file" id="pwa_import" hidden></label>
    </div></section>`;
  };
  const toastMsg = m => { const t = document.getElementById('toast'); if(!t) return; t.textContent = m; t.hidden = false; clearTimeout(toastMsg.t); toastMsg.t = setTimeout(() => t.hidden = true, 3500); };
  /* tout ce que contient l'appli : fiches, soins, bilans, journées (coches, transmissions, remplacements), archives, notes, réglages */
  window.backupData = () => { const o = {}; Object.keys(DATA).forEach(p => { const [c, id] = p.split('/'); if(id && p.split('/').length === 2){ (o[c] = o[c] || {})[id] = DATA[p]; } }); return o; };
  document.addEventListener('click', async e => {
    const el = e.target.closest && e.target.closest('[data-act="pwa-export"]'); if(!el) return;
    const out = {app:'tournee', exported: new Date().toISOString(), data: window.backupData()};
    const name = 'tournee-sauvegarde-' + new Date().toISOString().slice(0, 10) + '.txt';
    toastMsg('Préparation de la sauvegarde (photos comprises)…');
    try { await shareOrSave(await window.packBackup(out, name), name, 'Sauvegarde de la tournée');
      localStorage.setItem(LAST, String(Date.now())); toastMsg('Sauvegarde prête.'); notify(); } catch(_){}
  });
  const nb = (n, un, des) => n + ' ' + (n > 1 ? des : un);
  /* l'appareil contient déjà des données : proposer de les effacer avant l'import. Renvoie 'replace', 'add' ou null */
  function askImport(data, j){
    const count = c => Object.keys(DATA).filter(p => parent(p) === c).length;
    if(!Object.keys(DATA).some(p => parent(p) !== 'config')) return Promise.resolve('add');
    const here = nb(count('patients'), 'patient', 'patients') + ' et ' + nb(count('archives'), 'journée archivée', 'journées archivées');
    const np = Object.keys(data.patients || {}).length, day = new Date(j.exported || NaN);
    const file = nb(np, 'patient', 'patients') + ', ' + nb(Object.keys(data.archives || {}).length, 'journée archivée', 'journées archivées') + ' et ' + nb((j.docs || []).length, 'photo', 'photos');
    const o = document.createElement('div'); document.body.appendChild(o);
    return new Promise(done => {
      const show = (title, txt, btns) => {
        o.innerHTML = `<div class="overlay" style="z-index:45;align-items:center"><div class="sheet" style="border-radius:20px;max-width:420px;gap:12px" role="alertdialog" aria-modal="true" aria-label="${title}">
          <b style="font-size:1.05rem">${title}</b>${txt.map(t => `<span>${t}</span>`).join('')}
          <div class="formbtns" style="flex-direction:column;align-items:stretch">${btns.map(b => `<button class="btn ${b[1]}">${b[0]}</button>`).join('')}</div></div></div>`;
        const els = o.querySelectorAll('button'); els.forEach((el, i) => el.onclick = btns[i][2]); els[els.length - 1].focus();
      };
      const end = v => { o.remove(); done(v); }, cancel = ['Annuler', 'ghost', () => end(null)];
      const sure = () => show('Effacer définitivement ?', ['Seront effacés de cet appareil : ' + here + ', avec les soins, bilans, coches et toutes les photos.', 'Ils seront remplacés par le fichier : ' + file + '.'],
        [['Oui, tout effacer et importer', 'danger', () => end('replace')], cancel]);
      show('Enlever d\'abord les patients fictifs ?', ['Cet appareil contient déjà ' + here + '. Si ce sont des données de test, effacez-les, sinon elles se mélangeront aux vrais patients.',
        'Le fichier' + (isNaN(day) ? '' : ' du ' + day.toLocaleDateString('fr-FR')) + ' contient ' + file + '.'],
        [...(np ? [['Tout effacer, puis importer', 'danger', sure]] : []), ['Garder et ajouter le fichier', 'ghost', () => end('add')], cancel]);
    });
  }
  /* fichier d'avant la rotation vide par défaut : l'appli lui remettra la rotation d'Annabelle */
  const oldRot = (o, data) => { const c = o['config/app']; if(c && data.patients && !((data.config || {}).app || {}).rot0) delete c.rot0; };
  /* en cas d'échec, les anciennes données sont remises : jamais d'appareil à moitié vidé */
  async function replaceAll(data, docs){
    const old = DATA, next = {};
    for(const c of Object.keys(data)) for(const [id, d] of Object.entries(data[c] || {})) next[c + '/' + id] = clone(d);
    if(!data.config && old['config/app']) next['config/app'] = clone(old['config/app']); /* fichier sans rotation : garder celle de l'appareil */
    oldRot(next, data);
    clearTimeout(saveT);
    try { localStorage.setItem(KEY, JSON.stringify(next)); DATA = next; await window.DOCS_REPLACE(docs); }
    catch(e){ DATA = old; persist(); toastMsg('Import impossible : mémoire insuffisante. Rien n\'a été effacé.'); return; }
    window.CACHE_RESET(); location.reload();
  }
  async function importText(buf){
    try{
      const j = await unpack(buf), data = j.data || j;
      if(!data || typeof data !== 'object' || !(data.patients || data.soins)) throw 0;
      const mode = await askImport(data, j);
      if(!mode) return;
      if(mode === 'replace'){ await replaceAll(data, j.docs || []); return; }
      let n = 0;
      for(const c of Object.keys(data)){ for(const [id, d] of Object.entries(data[c] || {})){ DATA[c + '/' + id] = clone(d); n++; } }
      oldRot(DATA, data);
      const ph = (j.docs || []).length;
      if(ph && window.DOCS_PUT) await window.DOCS_PUT(j.docs);
      persist(); notify();
      toastMsg(n + ' éléments importés' + (ph ? ' et ' + ph + ' photo' + (ph > 1 ? 's' : '') : '') + '.');
    } catch(err2){ toastMsg('Import impossible : fichier non reconnu.'); }
  }
  document.addEventListener('change', async e => {
    if(e.target.id !== 'pwa_import' || !e.target.files[0]) return;
    await importText(await e.target.files[0].arrayBuffer());
    e.target.value = '';
  });
  /* fichier reçu par « Partager → Ordeto » (WhatsApp, Gmail…) */
  if(/[?&]partage=1/.test(location.search)){
    history.replaceState(null, '', location.pathname);
    window.addEventListener('load', async () => {
      try{
        const c = await caches.open('partage'), r = await c.match('fichier');
        if(r){ const buf = await r.arrayBuffer(); await c.delete('fichier'); setTimeout(() => importText(buf), 400); }
        else toastMsg('Aucun fichier reçu.');
      } catch(_){ toastMsg('Import impossible.'); }
    });
  }

  /* ---------- fonctionnement hors ligne ---------- */
  /* mises à jour : vérifiées à chaque retour dans l'appli, appliquées toutes seules */
  if('serviceWorker' in navigator){
    const hadCtrl = !!navigator.serviceWorker.controller; let reloading = false, pendingReload = false;
    const busy = () => { const a = document.activeElement; return (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || !!document.querySelector('.overlay'); };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if(!hadCtrl || reloading) return;
      if(busy()){ pendingReload = true; toastMsg('Nouvelle version prête : elle s\'applique à la prochaine ouverture.'); return; }
      reloading = true; location.reload();
    });
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').then(reg => {
      document.addEventListener('visibilitychange', () => {
        if(document.visibilityState !== 'visible') return;
        if(pendingReload){ reloading = true; location.reload(); return; }
        reg.update().catch(() => {});
      });
    }).catch(() => {}));
  }
})();
