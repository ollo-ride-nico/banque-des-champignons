// Banque des Champignons — serveur sans dépendance (Node 22+, SQLite intégré)
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = +process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUB = path.join(__dirname, 'public');
const PHOTOS = path.join(DATA, 'photos');
fs.mkdirSync(PHOTOS, { recursive: true });

const db = new DatabaseSync(path.join(DATA, 'banque.sqlite'));
db.exec(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, nom TEXT, login TEXT UNIQUE, hash TEXT, salt TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS enfants(id TEXT PRIMARY KEY, prenom TEXT, carte TEXT UNIQUE, at INTEGER);
CREATE TABLE IF NOT EXISTS ops(id TEXT PRIMARY KEY, enfant TEXT, type TEXT, champi INTEGER, minutes INTEGER, euros REAL, note TEXT, annule INTEGER DEFAULT 0, at INTEGER, par TEXT);
CREATE TABLE IF NOT EXISTS objectifs(id TEXT PRIMARY KEY, enfant TEXT, nom TEXT, prix REAL, photo TEXT, fait INTEGER DEFAULT 0, at INTEGER);
CREATE TABLE IF NOT EXISTS reglages(k TEXT PRIMARY KEY, v TEXT);
`);

const rid = (n = 10) => { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (const x of crypto.randomBytes(n)) s += a[x % a.length]; return s; };
const q = (sql, ...p) => db.prepare(sql).all(...p);
const one = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
const hash = (pass, salt) => crypto.scryptSync(pass, salt, 64).toString('hex');
const reglages = () => { const r = { eur: 0.25, min: 6 }; for (const x of q('SELECT k,v FROM reglages')) r[x.k] = +x.v; return r; };
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const solde = id => one('SELECT COALESCE(SUM(champi),0) s FROM ops WHERE enfant=? AND annule=0', id).s;

/* ---------- import d'une sauvegarde (base vide uniquement) ---------- */
function importData(d) {
  db.exec('BEGIN');
  try {
    for (const e of d.enfants || []) run('INSERT INTO enfants VALUES(?,?,?,?)', str(e.id, 20), str(e.prenom, 40), str(e.carte, 20), +e.at || Date.now());
    for (const o of d.ops || []) run('INSERT INTO ops VALUES(?,?,?,?,?,?,?,?,?,?)', str(o.id, 40), str(o.enfant, 20), str(o.type, 10), o.champi | 0, o.minutes ?? null, o.euros ?? null, str(o.note), o.annule ? 1 : 0, +o.at || Date.now(), null);
    for (const o of d.objectifs || []) if (!o.fait) run('INSERT INTO objectifs VALUES(?,?,?,?,?,0,?)', str(o.id, 40), str(o.enfant, 20), str(o.nom, 80), +o.prix || 0, null, +o.at || Date.now());
    if (d.reglages) for (const k of ['eur', 'min']) if (+d.reglages[k] > 0) run('INSERT OR REPLACE INTO reglages VALUES(?,?)', k, String(+d.reglages[k]));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/* ---------- copie quotidienne de la base (30 gardées) ---------- */
const COPIES = path.join(DATA, 'sauvegardes');
function copieDuJour() {
  try {
    if (!one('SELECT 1 x FROM enfants')) return;
    fs.mkdirSync(COPIES, { recursive: true });
    const f = path.join(COPIES, `banque-${new Date().toISOString().slice(0, 10)}.sqlite`);
    if (!fs.existsSync(f)) run('VACUUM INTO ?', f);
    for (const x of fs.readdirSync(COPIES).filter(x => /^banque-[\d-]+\.sqlite$/.test(x)).sort().slice(0, -30)) fs.rmSync(path.join(COPIES, x));
  } catch (e) { console.error('Copie quotidienne impossible :', e.message); }
}
copieDuJour();
setInterval(copieDuJour, 3600000).unref();

/* ---------- mots de passe faux : 8 essais par quart d'heure et par adresse ---------- */
const essais = new Map();
const adresse = req => String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress;
const echecs = ip => { const l = (essais.get(ip) || []).filter(t => Date.now() - t < 900000); l.length ? essais.set(ip, l) : essais.delete(ip); return l; };
setInterval(() => { for (const ip of essais.keys()) echecs(ip); }, 900000).unref();

/* ---------- temps réel (SSE) ---------- */
const clients = new Set();
const notify = () => { for (const c of clients) c.write('data: change\n\n'); };
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 25000);

/* ---------- utilitaires HTTP ---------- */
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const body = req => new Promise((ok, ko) => {
  let n = 0; const chunks = [];
  req.on('data', c => { n += c.length; if (n > 8e6) { ko(new Error('trop gros')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}); } catch (e) { ko(e); } });
});
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(s => s.trim().split('=')).filter(x => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const userOf = req => {
  const t = cookies(req).sid; if (!t) return null;
  return one('SELECT u.id,u.nom,u.login FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?', t) || null;
};
const login = (req, res, u) => {
  const t = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO sessions VALUES(?,?,?)', t, u.id, Date.now());
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('set-cookie', `sid=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`);
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const serveFile = (res, file, extra = {}) => fs.readFile(file, (err, buf) => {
  if (err) { res.writeHead(404); res.end('Introuvable'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', ...extra });
  res.end(buf);
});

/* ---------- routes ---------- */
async function api(req, res, url) {
  const m = req.method, p = url.pathname;
  const me = userOf(req);
  const noUsers = !one('SELECT 1 x FROM users');

  if (p === '/api/etat' && m === 'GET') return send(res, 200, { me, premier: noUsers });

  if (p === '/api/premier' && m === 'POST') {
    if (!noUsers) return send(res, 403, { err: 'Déjà configuré' });
    const b = await body(req);
    const nom = str(b.nom, 40), lg = str(b.login, 40).toLowerCase(), pw = String(b.pass || '');
    if (!nom || !lg || pw.length < 6) return send(res, 400, { err: 'Nom, identifiant et mot de passe (6 caractères min.) requis' });
    const salt = rid(16), u = { id: rid() };
    run('INSERT INTO users VALUES(?,?,?,?,?,?)', u.id, nom, lg, hash(pw, salt), salt, Date.now());
    login(req, res, u); return send(res, 200, { ok: true });
  }

  if (p === '/api/connexion' && m === 'POST') {
    const b = await body(req), ip = adresse(req);
    if (echecs(ip).length >= 8) return send(res, 429, { err: 'Trop d\'essais. Réessaie dans un quart d\'heure.' });
    const u = one('SELECT * FROM users WHERE login=?', str(b.login, 40).toLowerCase());
    const ok = u && crypto.timingSafeEqual(Buffer.from(hash(String(b.pass || ''), u.salt), 'hex'), Buffer.from(u.hash, 'hex'));
    if (!ok) { essais.set(ip, [...echecs(ip), Date.now()]); await new Promise(r => setTimeout(r, 1200)); return send(res, 401, { err: 'Identifiant ou mot de passe incorrect' }); }
    essais.delete(ip); login(req, res, u); return send(res, 200, { ok: true });
  }

  if (!me) return send(res, 401, { err: 'Non connecté' });

  if (p === '/api/deconnexion' && m === 'POST') {
    run('DELETE FROM sessions WHERE token=?', cookies(req).sid);
    res.setHeader('set-cookie', 'sid=; Path=/; Max-Age=0'); return send(res, 200, { ok: true });
  }

  if (p === '/api/evenements' && m === 'GET') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no', connection: 'keep-alive' });
    res.write(': ok\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
  }

  if (p === '/api/donnees' && m === 'GET') return send(res, 200, {
    me,
    enfants: q('SELECT * FROM enfants ORDER BY at'),
    ops: q("SELECT o.*, u.nom AS parNom FROM ops o LEFT JOIN users u ON u.id=o.par ORDER BY o.at DESC"),
    objectifs: q('SELECT * FROM objectifs WHERE fait=0 ORDER BY at'),
    reglages: reglages(),
    parents: q('SELECT id,nom,login FROM users ORDER BY at'),
  });

  if (p === '/api/enfants' && m === 'POST') {
    const b = await body(req); const prenom = str(b.prenom, 40);
    if (!prenom) return send(res, 400, { err: 'Prénom requis' });
    const e = { id: rid(6), carte: rid(8) };
    run('INSERT INTO enfants VALUES(?,?,?,?)', e.id, prenom, e.carte, Date.now());
    notify(); return send(res, 200, e);
  }

  let mm;
  if ((mm = p.match(/^\/api\/enfants\/([a-z0-9]+)\/nouvelle-carte$/)) && m === 'POST') {
    const carte = rid(8);
    if (!run('UPDATE enfants SET carte=? WHERE id=?', carte, mm[1]).changes) return send(res, 404, { err: 'Inconnu' });
    notify(); return send(res, 200, { carte });
  }

  if (p === '/api/ops' && m === 'POST') {
    const b = await body(req);
    const e = one('SELECT * FROM enfants WHERE id=?', str(b.enfant));
    if (!e) return send(res, 404, { err: 'Enfant inconnu' });
    const r = reglages();
    const type = b.type;
    let champi, minutes = null, euros = null;
    if (type === 'travail') { minutes = Math.round(+b.minutes); champi = Math.round(minutes / r.min); }
    else if (type === 'prime') { euros = +b.euros; champi = Math.round(euros / r.eur); }
    else if (type === 'achat') { euros = +b.euros; champi = -Math.ceil(euros / r.eur - 1e-9); }
    else return send(res, 400, { err: 'Type inconnu' });
    if (!Number.isFinite(champi) || champi === 0 || (minutes !== null && minutes <= 0) || (euros !== null && !(euros > 0)))
      return send(res, 400, { err: 'Montant invalide' });
    if (champi < 0 && solde(e.id) + champi < 0) return send(res, 400, { err: 'Pas assez de champignons' });
    const id = Date.now() + '-' + rid(4);
    run('INSERT INTO ops VALUES(?,?,?,?,?,?,?,0,?,?)', id, e.id, type, champi, minutes, euros, str(b.note), Date.now(), me.id);
    notify(); return send(res, 200, { id, champi });
  }

  if ((mm = p.match(/^\/api\/ops\/([\w-]+)\/annuler$/)) && m === 'POST') {
    const o = one('SELECT * FROM ops WHERE id=?', mm[1]);
    if (!o || o.annule) return send(res, 404, { err: 'Inconnu' });
    if (Date.now() - o.at > 5 * 60000) return send(res, 400, { err: 'Trop tard pour annuler' });
    if (o.champi > 0 && solde(o.enfant) - o.champi < 0) return send(res, 400, { err: 'Déjà dépensé : impossible d\'annuler' });
    run('UPDATE ops SET annule=1 WHERE id=?', o.id);
    notify(); return send(res, 200, { ok: true });
  }

  if (p === '/api/objectifs' && m === 'POST') {
    const b = await body(req);
    const e = one('SELECT id FROM enfants WHERE id=?', str(b.enfant));
    const nom = str(b.nom, 80), prix = +b.prix;
    if (!e || !nom || !(prix > 0)) return send(res, 400, { err: 'Nom et prix requis' });
    let photo = null;
    const mt = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.photo || ''));
    if (mt) { photo = rid() + '.jpg'; fs.writeFileSync(path.join(PHOTOS, photo), Buffer.from(mt[1], 'base64')); }
    run('INSERT INTO objectifs VALUES(?,?,?,?,?,0,?)', Date.now() + '-' + rid(4), e.id, nom, prix, photo, Date.now());
    notify(); return send(res, 200, { ok: true });
  }

  if ((mm = p.match(/^\/api\/objectifs\/([\w-]+)$/)) && m === 'DELETE') {
    const o = one('SELECT * FROM objectifs WHERE id=?', mm[1]);
    if (!o) return send(res, 404, { err: 'Inconnu' });
    run('DELETE FROM objectifs WHERE id=?', o.id);
    if (o.photo) fs.rm(path.join(PHOTOS, o.photo), () => {});
    notify(); return send(res, 200, { ok: true });
  }

  if ((mm = p.match(/^\/api\/objectifs\/([\w-]+)\/acheter$/)) && m === 'POST') {
    const o = one('SELECT * FROM objectifs WHERE id=? AND fait=0', mm[1]);
    if (!o) return send(res, 404, { err: 'Inconnu' });
    const need = Math.ceil(o.prix / reglages().eur - 1e-9);
    if (solde(o.enfant) < need) return send(res, 400, { err: 'Pas assez de champignons' });
    db.exec('BEGIN');
    run('INSERT INTO ops VALUES(?,?,?,?,?,?,?,0,?,?)', Date.now() + '-' + rid(4), o.enfant, 'achat', -need, null, o.prix, o.nom, Date.now(), me.id);
    run('UPDATE objectifs SET fait=1 WHERE id=?', o.id);
    db.exec('COMMIT');
    notify(); return send(res, 200, { ok: true });
  }

  if (p === '/api/reglages' && m === 'PUT') {
    const b = await body(req); const eur = +b.eur, min = Math.round(+b.min);
    if (!(eur > 0) || !(min > 0)) return send(res, 400, { err: 'Valeurs invalides' });
    run('INSERT OR REPLACE INTO reglages VALUES(?,?)', 'eur', String(eur));
    run('INSERT OR REPLACE INTO reglages VALUES(?,?)', 'min', String(min));
    notify(); return send(res, 200, { ok: true });
  }

  if (p === '/api/parents' && m === 'POST') {
    const b = await body(req);
    const nom = str(b.nom, 40), lg = str(b.login, 40).toLowerCase(), pw = String(b.pass || '');
    if (!nom || !lg || pw.length < 6) return send(res, 400, { err: 'Nom, identifiant et mot de passe (6 caractères min.) requis' });
    if (one('SELECT 1 x FROM users WHERE login=?', lg)) return send(res, 400, { err: 'Identifiant déjà pris' });
    const salt = rid(16);
    run('INSERT INTO users VALUES(?,?,?,?,?,?)', rid(), nom, lg, hash(pw, salt), salt, Date.now());
    notify(); return send(res, 200, { ok: true });
  }

  if (p === '/api/sauvegarde' && m === 'GET') {
    res.setHeader('content-disposition', `attachment; filename="champignons-${new Date().toISOString().slice(0, 10)}.json"`);
    return send(res, 200, { version: 1, enfants: q('SELECT * FROM enfants'), ops: q('SELECT * FROM ops'), objectifs: q('SELECT id,enfant,nom,prix,fait,at FROM objectifs'), reglages: reglages() });
  }

  if (p === '/api/import' && m === 'POST') {
    if (one('SELECT 1 x FROM enfants')) return send(res, 400, { err: "Import possible seulement quand il n'y a encore aucun compte enfant" });
    importData(await body(req));
    notify(); return send(res, 200, { ok: true });
  }

  if (p === '/api/mot-de-passe' && m === 'PUT') {
    const b = await body(req); const pw = String(b.pass || '');
    if (pw.length < 6) return send(res, 400, { err: '6 caractères minimum' });
    const salt = rid(16);
    run('UPDATE users SET hash=?, salt=? WHERE id=?', hash(pw, salt), salt, me.id);
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { err: 'Introuvable' });
}

http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-robots-tag', 'noindex, nofollow');
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); }   // adresse mal formée
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname.startsWith('/photos/')) {
      if (!userOf(req)) { res.writeHead(401); return res.end(); }
      const f = path.basename(url.pathname);
      if (!/^[a-z0-9]+\.jpg$/.test(f)) { res.writeHead(404); return res.end(); }
      return serveFile(res, path.join(PHOTOS, f), { 'cache-control': 'private, max-age=31536000' });
    }
    let f = path.normalize(path.join(PUB, decodeURIComponent(url.pathname)));
    if (!f.startsWith(PUB)) { res.writeHead(403); return res.end(); }
    if (url.pathname === '/' || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
    serveFile(res, f, { 'cache-control': f.endsWith('index.html') || f.endsWith('sw.js') ? 'no-cache' : 'public, max-age=86400' });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { err: 'Erreur serveur' });
  }
}).listen(PORT, () => console.log('Banque des Champignons sur le port', PORT));
