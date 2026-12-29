'use strict';
{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const eurF = n => n.toLocaleString('fr-FR', {style: 'currency', currency: 'EUR'});
const champF = n => n + (Math.abs(n) > 1 ? ' champignons' : ' champignon');

let D = {enfants: [], ops: [], objectifs: [], reglages: {eur: .25, min: 6}, parents: []}, me = null, cur = null, panel = null, loaded = false, lastSolde = {};
const reg = () => D.reglages;

const status = t => { const s = $('#status'); s.textContent = t || ''; s.classList.toggle('hidden', !t); };

async function api(method, url, data) {
  const r = await fetch(url, {method, headers: data ? {'content-type': 'application/json'} : {}, body: data ? JSON.stringify(data) : undefined, credentials: 'same-origin'});
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !url.includes('connexion')) { me = null; showLogin(false); }
  if (!r.ok) throw new Error(j.err || 'Erreur');
  return j;
}

/* ---------- confirmation ---------- */
let onYes = null;
const ask = (txt, fn) => { $('#dlgTxt').textContent = txt; onYes = fn; $('#dlg').showModal(); };
$('#dlgNo').onclick = () => $('#dlg').close();
$('#dlgYes').onclick = async () => { $('#dlg').close(); const f = onYes; onYes = null; if (f) try { await f(); } catch (e) { status(e.message); } };

/* ---------- connexion ---------- */
let premier = false;
function showLogin(first) {
  premier = first;
  for (const v of ['home', 'compte', 'reglages']) $('#v-' + v).classList.add('hidden');
  $('#v-login').classList.remove('hidden');
  $('#lNomWrap').classList.toggle('hidden', !first);
  $('#loginTitle').textContent = first ? 'Bienvenue ! Crée ton accès parent' : 'Connexion des parents';
  $('#loginHelp').textContent = first ? "C'est le premier lancement : ce compte sera le tien. Tu pourras ajouter l'accès de l'autre parent ensuite, dans Réglages." : '';
  $('#lBtn').textContent = first ? 'Créer mon accès' : 'Se connecter';
  $('#lPass').autocomplete = first ? 'new-password' : 'current-password';
}
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    if (premier) await api('POST', '/api/premier', {nom: $('#lNom').value, login: $('#lLogin').value, pass: $('#lPass').value});
    else await api('POST', '/api/connexion', {login: $('#lLogin').value, pass: $('#lPass').value});
    $('#lPass').value = ''; status(''); start();
  } catch (err) { status(err.message); }
});

/* ---------- données + temps réel ---------- */
async function load() {
  try { D = await api('GET', '/api/donnees'); me = D.me; loaded = true; status(''); route(); }
  catch (e) { if (me) status('Connexion au serveur impossible pour le moment.'); }
}
let es = null;
function live() {
  if (es) es.close();
  es = new EventSource('/api/evenements');
  es.onmessage = () => load();
  es.onerror = () => { es.close(); setTimeout(live, 5000); };
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) load(); });

async function start() {
  const e = await api('GET', '/api/etat').catch(() => null);
  if (!e) { status('Serveur injoignable.'); return; }
  if (!e.me) { showLogin(e.premier); return; }
  me = e.me; $('#v-login').classList.add('hidden');
  await load(); live();
}

const solde = id => D.ops.filter(o => o.enfant === id && !o.annule).reduce((a, o) => a + o.champi, 0);

/* ---------- navigation ---------- */
function route() {
  if (!me) return;
  const h = location.hash.slice(1);
  cur = null;
  let view = 'home';
  if (h === 'reglages') view = 'reglages';
  else if (h.startsWith('c-')) {
    cur = D.enfants.find(e => e.carte === h.slice(2)) || null;
    if (cur) view = 'compte'; else if (loaded) status('Carte inconnue ou remplacée par une nouvelle.');
  }
  for (const v of ['home', 'compte', 'reglages']) $('#v-' + v).classList.toggle('hidden', v !== view);
  if (view === 'reglages' && document.activeElement?.tagName !== 'INPUT') { $('#rEur').value = reg().eur; $('#rMin').value = reg().min; prevR(); }
  render();
}
addEventListener('hashchange', () => { status(''); setPanel(null); $('#cardImg').classList.add('hidden'); $('#cardDl').classList.add('hidden'); route(); scrollTo(0, 0); });

/* ---------- affichage ---------- */
function render() {
  $('#kids').innerHTML = D.enfants.length
    ? D.enfants.map(e => `<a class="kid" href="#c-${esc(e.carte)}"><b>${esc(e.prenom)}</b><span>${solde(e.id)} 🍄 · ${eurF(solde(e.id) * reg().eur)}</span></a>`).join('')
    : '<p class="muted">Aucun compte pour l\'instant : ajoute le prénom de ton enfant ci-dessous.</p>';
  $('#importBox').classList.toggle('hidden', D.enfants.length > 0);
  $('#parents').innerHTML = D.parents.map(p => `${esc(p.nom)} (${esc(p.login)})`).join(' · ');
  if (!cur) return;
  const s = solde(cur.id);
  if (lastSolde[cur.id] !== undefined && s > lastSolde[cur.id]) rain();
  lastSolde[cur.id] = s;
  $('#cName').textContent = 'Compte de ' + cur.prenom;
  $('#cSolde').textContent = s;
  $('#cEur').textContent = 'soit ' + eurF(s * reg().eur);
  const now = Date.now(), lab = {travail: 'Travail', prime: 'Prime', achat: 'Achat'};
  const mine = D.ops.filter(o => o.enfant === cur.id).slice(0, 50);
  $('#hist').innerHTML = mine.length ? mine.map(o => {
    const d = new Date(o.at).toLocaleString('fr-FR', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});
    let det = lab[o.type] || o.type;
    if (o.type === 'travail') det += ' · ' + (o.minutes >= 60 ? Math.floor(o.minutes / 60) + ' h' + (o.minutes % 60 ? ' ' + o.minutes % 60 + ' min' : '') : o.minutes + ' min');
    if (o.type === 'achat' && o.euros) det += ' · ' + eurF(o.euros);
    if (o.note) det += ' — ' + esc(o.note);
    const undo = !o.annule && now - o.at < 5 * 60000 ? `<button type="button" data-undo="${esc(o.id)}">Annuler</button>` : '';
    return `<div class="op${o.annule ? ' off' : ''}"><div><div>${det}</div><div class="muted">${d}${o.parNom ? ' · ' + esc(o.parNom) : ''}${o.annule ? ' · annulé' : ''}</div></div><div class="row" style="align-items:center;flex-wrap:nowrap"><span class="amt ${o.champi >= 0 ? 'p' : 'n'}">${o.champi > 0 ? '+' : ''}${o.champi} 🍄</span>${undo}</div></div>`;
  }).join('') : '<p class="muted">Rien pour l\'instant.</p>';
  renderGoals(s);
  prevAll();
}

const MUSH = '<svg viewBox="0 0 40 40" width="56" height="56" aria-hidden="true"><rect x="14" y="18" width="12" height="18" rx="5" fill="#f4ead8"/><path d="M2 21A18 16 0 0 1 38 21Z" fill="#d23a2e"/><circle cx="12" cy="15" r="3" fill="#fff"/><circle cx="22" cy="9" r="3.5" fill="#fff"/><circle cx="29" cy="16" r="2.5" fill="#fff"/></svg>';
function renderGoals(s) {
  const list = D.objectifs.filter(o => o.enfant === cur.id);
  $('#goals').innerHTML = list.length ? list.map(o => {
    const need = Math.ceil(o.prix / reg().eur - 1e-9);
    const pct = Math.min(100, Math.floor(s / need * 100)), ok = s >= need;
    const img = o.photo ? `<img src="/photos/${esc(o.photo)}" alt="">` : `<div class="ph">${MUSH}</div>`;
    const info = ok ? `Il a assez de champignons ! (${champF(need)})` : `Encore ${champF(need - s)} à gagner, soit ${eurF((need - s) * reg().eur)}`;
    return `<div class="goal${ok ? ' ok' : ''}">${img}<div>
      <h3>${esc(o.nom)}</h3>
      <div class="muted">${eurF(o.prix)} · ${champF(need)}</div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap"><span class="pct">${pct} %</span><span class="muted">${info}</span></div>
      <div class="row" style="margin-top:8px">${ok ? `<button class="primary" type="button" data-buy="${esc(o.id)}">Il l'achète !</button>` : ''}<button type="button" data-del="${esc(o.id)}">Retirer</button></div>
    </div></div>`;
  }).join('') : '<p class="muted" style="margin:0">Pas encore d\'objectif. Ajoute le jouet ou le jeu qu\'il veut s\'offrir.</p>';
}

function rain() {
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  for (let i = 0; i < 14; i++) {
    const s = document.createElement('span');
    s.textContent = '🍄'; s.style.left = Math.random() * 95 + 'vw'; s.style.animationDelay = Math.random() * .5 + 's';
    $('#rain').appendChild(s); setTimeout(() => s.remove(), 2400);
  }
}

/* ---------- opérations ---------- */
function setPanel(p) {
  panel = panel === p ? null : p;
  document.querySelectorAll('.acts button').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === panel));
  for (const x of ['travail', 'prime', 'achat']) $('#p-' + x).classList.toggle('hidden', x !== panel);
}
document.querySelectorAll('.acts button').forEach(b => b.onclick = () => setPanel(b.dataset.p));
document.querySelectorAll('[data-min]').forEach(b => b.onclick = () => { $('#minutes').value = b.dataset.min; prevAll(); });
document.querySelectorAll('[data-eur]').forEach(b => b.onclick = () => { $('#primeEur').value = b.dataset.eur; prevAll(); });
for (const id of ['minutes', 'primeEur', 'prix']) $('#' + id).addEventListener('input', prevAll);

const num = id => parseFloat(String($(id).value).replace(',', '.'));
const calcT = () => { const m = Math.round(num('#minutes')); return m > 0 ? {m, c: Math.round(m / reg().min)} : null; };
const calcP = () => { const e = num('#primeEur'); return e > 0 ? {e, c: Math.round(e / reg().eur)} : null; };
const calcA = () => { const e = num('#prix'); return e > 0 ? {e, c: Math.ceil(e / reg().eur - 1e-9)} : null; };

function prevAll() {
  const t = calcT(), p = calcP(), a = calcA();
  $('#prevT').textContent = t ? `= ${champF(t.c)} (${eurF(t.c * reg().eur)})` : '';
  $('#prevP').textContent = p ? `= ${champF(p.c)}` : '';
  const pa = $('#prevA'); pa.classList.remove('bad');
  if (!a || !cur) { pa.textContent = ''; return; }
  const s = solde(cur.id);
  if (a.c > s) { pa.textContent = `Il faut ${champF(a.c)}. Encore ${champF(a.c - s)} à gagner !`; pa.classList.add('bad'); }
  else pa.textContent = `= ${champF(a.c)} · il lui restera ${champF(s - a.c)}`;
}

$('#okT').onclick = () => {
  const t = calcT(); if (!t || !cur) return;
  if (t.c < 1) { status('Pas assez de minutes pour gagner un champignon.'); return; }
  const note = $('#noteT').value.trim(), enfant = cur.id;
  ask(`Ajouter ${champF(t.c)} à ${cur.prenom} pour ${t.m} min de travail ?`, async () => {
    await api('POST', '/api/ops', {enfant, type: 'travail', minutes: t.m, note});
    $('#minutes').value = ''; $('#noteT').value = ''; setPanel(null);
  });
};
$('#okP').onclick = () => {
  const p = calcP(); if (!p || !cur || p.c < 1) return;
  const note = $('#noteP').value.trim(), enfant = cur.id;
  ask(`Donner une prime de ${champF(p.c)} (${eurF(p.c * reg().eur)}) à ${cur.prenom} ?`, async () => {
    await api('POST', '/api/ops', {enfant, type: 'prime', euros: p.e, note});
    $('#primeEur').value = ''; $('#noteP').value = ''; setPanel(null);
  });
};
$('#okA').onclick = () => {
  const a = calcA(); if (!a || !cur) return;
  if (a.c > solde(cur.id)) { prevAll(); return; }
  const note = $('#noteA').value.trim(), enfant = cur.id;
  ask(`${cur.prenom} paie ${eurF(a.e)}, soit ${champF(a.c)} ?`, async () => {
    await api('POST', '/api/ops', {enfant, type: 'achat', euros: a.e, note});
    $('#prix').value = ''; $('#noteA').value = ''; setPanel(null);
  });
};
$('#hist').addEventListener('click', e => {
  const b = e.target.closest('[data-undo]'); if (!b) return;
  ask('Annuler cette opération ?', () => api('POST', `/api/ops/${encodeURIComponent(b.dataset.undo)}/annuler`));
});

/* ---------- objectifs ---------- */
$('#goals').addEventListener('click', e => {
  const b = e.target.closest('[data-buy],[data-del]'); if (!b || !cur) return;
  const o = D.objectifs.find(x => x.id === (b.dataset.buy || b.dataset.del)); if (!o) return;
  if (b.dataset.del) { ask(`Retirer l'objectif « ${o.nom} » ?`, () => api('DELETE', '/api/objectifs/' + encodeURIComponent(o.id))); return; }
  const need = Math.ceil(o.prix / reg().eur - 1e-9);
  ask(`${cur.prenom} achète « ${o.nom} » pour ${eurF(o.prix)}, soit ${champF(need)} ?`, async () => {
    await api('POST', `/api/objectifs/${encodeURIComponent(o.id)}/acheter`); rain();
  });
});
const shrink = file => createImageBitmap(file).then(bmp => {
  const k = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = bmp.width * k | 0; c.height = bmp.height * k | 0;
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', .85);
});
$('#gOk').onclick = async () => {
  const nom = $('#gNom').value.trim(), prix = num('#gPrix');
  if (!nom || !(prix > 0) || !cur) { status("Indique le nom et le prix de l'objectif."); return; }
  const btn = $('#gOk'); btn.disabled = true; btn.textContent = 'Ajout…';
  try {
    const f = $('#gPhoto').files[0];
    await api('POST', '/api/objectifs', {enfant: cur.id, nom, prix, photo: f ? await shrink(f) : null});
    $('#gNom').value = ''; $('#gPrix').value = ''; $('#gPhoto').value = ''; $('#addGoal').open = false; status('');
  } catch (e) { status(e.message || "L'objectif n'a pas pu être ajouté."); }
  btn.disabled = false; btn.textContent = "Ajouter l'objectif";
};

/* ---------- enfants ---------- */
$('#addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const p = $('#prenom').value.trim(); if (!p) return;
  try { const r = await api('POST', '/api/enfants', {prenom: p}); $('#prenom').value = ''; await load(); location.hash = 'c-' + r.carte; }
  catch (err) { status(err.message); }
});
$('#newCard').onclick = () => {
  if (!cur) return;
  const id = cur.id;
  ask(`Faire une nouvelle carte pour ${cur.prenom} ? L'ancienne ne marchera plus (le solde est conservé).`, async () => {
    const r = await api('POST', `/api/enfants/${id}/nouvelle-carte`); await load(); location.hash = 'c-' + r.carte;
  });
};

/* ---------- réglages ---------- */
function prevR() {
  const e = num('#rEur'), m = parseInt($('#rMin').value, 10);
  $('#rPrev').textContent = e > 0 && m > 0 ? `2 h de travail = ${champF(Math.round(120 / m))} = ${eurF(Math.round(120 / m) * e)}` : '';
}
$('#rEur').addEventListener('input', prevR); $('#rMin').addEventListener('input', prevR);
$('#rSave').onclick = async () => {
  try { await api('PUT', '/api/reglages', {eur: num('#rEur'), min: parseInt($('#rMin').value, 10)}); status('Barème enregistré.'); }
  catch (e) { status(e.message); }
};
$('#pOk').onclick = async () => {
  try {
    await api('POST', '/api/parents', {nom: $('#pNom').value, login: $('#pLogin').value, pass: $('#pPass').value});
    $('#pNom').value = $('#pLogin').value = $('#pPass').value = ''; status('Accès créé.');
  } catch (e) { status(e.message); }
};
$('#mOk').onclick = async () => {
  try { await api('PUT', '/api/mot-de-passe', {pass: $('#mPass').value}); $('#mPass').value = ''; status('Mot de passe changé.'); }
  catch (e) { status(e.message); }
};
$('#impFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { await api('POST', '/api/import', JSON.parse(await f.text())); status('Sauvegarde reprise.'); location.hash = ''; }
  catch (err) { status(err.message || 'Fichier illisible.'); }
});
$('#logout').onclick = async () => { await api('POST', '/api/deconnexion').catch(() => {}); me = null; if (es) es.close(); location.hash = ''; showLogin(false); };

/* ---------- scanner en direct ---------- */
let stream = null, scanning = false;
const detector = 'BarcodeDetector' in window ? new BarcodeDetector({formats: ['qr_code']}) : null;
const cvs = document.createElement('canvas'), ctx = cvs.getContext('2d', {willReadFrequently: true});
async function openScanner() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}, audio: false});
  } catch (e) { status("Impossible d'ouvrir la caméra : autorise l'accès à l'appareil photo pour ce site."); return; }
  const v = $('#video'); v.srcObject = stream; await v.play();
  $('#scanner').classList.remove('hidden'); scanning = true; tick();
}
function closeScanner() {
  scanning = false; $('#scanner').classList.add('hidden');
  if (stream) stream.getTracks().forEach(t => t.stop()); stream = null;
}
async function tick() {
  if (!scanning) return;
  const v = $('#video'); let txt = null;
  if (v.readyState >= 2) {
    try {
      if (detector) { const r = await detector.detect(v); txt = r[0]?.rawValue || null; }
      else {
        const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
        cvs.width = v.videoWidth * k | 0; cvs.height = v.videoHeight * k | 0;
        ctx.drawImage(v, 0, 0, cvs.width, cvs.height);
        txt = jsQR(ctx.getImageData(0, 0, cvs.width, cvs.height).data, cvs.width, cvs.height, {inversionAttempts: 'dontInvert'})?.data || null;
      }
    } catch (e) {}
  }
  const m = txt && /c-([a-z0-9]+)/.exec(txt);
  if (m) { if (navigator.vibrate) navigator.vibrate(80); closeScanner(); location.hash = 'c-' + m[1]; return; }
  setTimeout(tick, 150);
}
$('#scanBtn').onclick = openScanner;
$('#scanClose').onclick = closeScanner;

/* ---------- carte à imprimer ---------- */
function mush(g, x, y, s) {
  g.save(); g.translate(x, y); g.scale(s, s);
  g.fillStyle = '#f4ead8'; g.beginPath(); g.roundRect(-26, -62, 52, 92, 20); g.fill();
  g.fillStyle = '#d23a2e'; g.beginPath(); g.ellipse(0, -58, 96, 72, 0, Math.PI, 0); g.closePath(); g.fill();
  g.fillStyle = '#fff';
  for (const [a, b, r] of [[-52, -80, 14], [-2, -108, 16], [46, -78, 12], [-16, -70, 9], [72, -96, 8], [-78, -100, 7]]) { g.beginPath(); g.arc(a, b, r, 0, 7); g.fill(); }
  g.restore();
}
$('#mkCard').onclick = async () => {
  if (!cur) return;
  try { await document.fonts.load('700 120px Fredoka'); } catch (e) {}
  const W = 1011, H = 638, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#1f4d33'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#2e6b45'; g.beginPath(); g.moveTo(0, H); g.lineTo(0, H * .72); g.quadraticCurveTo(W * .3, H * .5, W * .62, H * .78); g.quadraticCurveTo(W * .85, H * .95, W, H * .72); g.lineTo(W, H); g.fill();
  g.fillStyle = 'rgba(255,255,255,.12)';
  for (let i = 0; i < 40; i++) { g.beginPath(); g.arc((i * 137) % W, (i * 89) % (H * .5), 2 + (i % 3), 0, 7); g.fill(); }
  mush(g, 150, 560, 1.25); mush(g, 330, 590, .7); mush(g, 470, 600, .45);
  g.fillStyle = '#fff';
  g.font = '600 40px Fredoka, sans-serif'; g.fillText('Banque des Champignons', 56, 96);
  let fs = 120; g.font = `700 ${fs}px Fredoka, sans-serif`;
  while (g.measureText(cur.prenom).width > 520 && fs > 50) { fs -= 6; g.font = `700 ${fs}px Fredoka, sans-serif`; }
  g.fillText(cur.prenom, 52, 110 + fs + 20);
  const qr = qrcode(0, 'M'); qr.addData(location.origin + '/#c-' + cur.carte); qr.make();
  const n = qr.getModuleCount(), box = 340, x0 = W - box - 56, y0 = (H - box) / 2;
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(x0 - 18, y0 - 18, box + 36, box + 36, 26); g.fill();
  const cell = box / n; g.fillStyle = '#18281e';
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) g.fillRect(x0 + col * cell, y0 + r * cell, Math.ceil(cell), Math.ceil(cell));
  const url = c.toDataURL('image/png');
  $('#cardImg').src = url; $('#cardImg').classList.remove('hidden');
  $('#dlCard').href = url; $('#dlCard').download = 'carte-' + cur.prenom.replace(/[^\p{L}\d -]/gu, '') + '.png';
  $('#cardDl').classList.remove('hidden');
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
start();
}
