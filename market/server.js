// Run:      node server.js
// Needs Node.js 22.13 or newer. No npm install.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const UPLOADS = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const db = new DatabaseSync(path.join(__dirname, 'market.db'));
db.exec(`
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, usn TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  branch TEXT NOT NULL, year INTEGER NOT NULL, phone TEXT NOT NULL,
  password TEXT NOT NULL, approved INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY, seller_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL, price INTEGER NOT NULL, category TEXT NOT NULL,
  description TEXT NOT NULL, images TEXT NOT NULL, sold INTEGER NOT NULL DEFAULT 0);
`);

const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
const matches = (pw, saved) =>
  crypto.timingSafeEqual(Buffer.from(hash(pw, saved.split(':')[0])), Buffer.from(saved));

class Oops extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
const need = (ok, msg, code) => { if (!ok) throw new Oops(msg, code); };
const text = (v, max) => { v = String(v ?? '').trim(); need(v && v.length <= max, 'Please fill every field properly'); return v; };

async function body(req) {
  need((req.headers['content-type'] || '').startsWith('application/json'), 'Send JSON');
  const parts = []; let size = 0;
  for await (const c of req) { size += c.length; need(size < 3e6, 'Photos are too big', 413); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts)) || {}; } catch { throw new Oops('Bad data'); }
}

const tries = new Map(); // slows down password guessing
function startSession(req, res, id) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES (?, ?)').run(token, id);
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${secure}`);
}

async function api(req, res, url) {
  const token = /(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1] || '';
  const me = db.prepare('SELECT u.* FROM users u JOIN sessions s ON s.user_id = u.id WHERE s.token = ?').get(token);
  const route = req.method + ' ' + url;

  if (route === 'GET /api/me') return { me: me ? { name: me.name } : null };
  if (route === 'POST /api/register') {
    const b = await body(req);
    const name = text(b.name, 40);
    const loginName = name.toLowerCase();
    need(String(b.password).length >= 8, 'Password needs 8 or more characters');
    need(!db.prepare('SELECT 1 FROM users WHERE lower(usn) = ? OR name = ? COLLATE NOCASE').get(loginName, name), 'That name is already registered');
    // Keep the legacy columns so existing demo databases remain usable.
    const r = db.prepare('INSERT INTO users (usn,name,branch,year,phone,password,approved) VALUES (?,?,?,?,?,?,1)')
      .run(loginName, name, '', 1, '', hash(String(b.password)));
    startSession(req, res, r.lastInsertRowid);
    return {};
  }
  if (route === 'POST /api/login') {
    const b = await body(req), name = text(b.name, 40), loginName = name.toLowerCase();
    const t = tries.get(loginName);
    const count = t && Date.now() - t.at < 600000 ? t.n : 0;
    need(count < 5, 'Too many tries. Wait 10 minutes.', 429);
    // This also lets existing demo accounts sign in with their old USN.
    const u = db.prepare('SELECT * FROM users WHERE lower(usn) = ? OR name = ? COLLATE NOCASE').get(loginName, name);
    if (!u || !matches(String(b.password), u.password)) {
      tries.set(loginName, { n: count + 1, at: Date.now() });
      throw new Oops('Wrong name or password', 401);
    }
    tries.delete(loginName);
    startSession(req, res, u.id);
    return {};
  }
  if (route === 'POST /api/logout') { db.prepare('DELETE FROM sessions WHERE token = ?').run(token); return {}; }

  // Listing actions need a signed-in account.
  need(me, 'Please log in', 401);

  if (route === 'GET /api/listings') {
    const rows = db.prepare(`SELECT l.*, u.name, u.branch, u.year, u.phone FROM listings l
      JOIN users u ON u.id = l.seller_id ORDER BY l.id DESC`).all();
    return rows.map(({ name, branch, year, phone, seller_id, images, ...l }) =>
      ({ ...l, images: JSON.parse(images), own: seller_id === me.id, profiles: { name, branch, year, phone } }));
  }
  if (route === 'POST /api/listings') {
    const b = await body(req);
    const title = text(b.title, 60), description = text(b.description, 400), category = text(b.category, 20);
    const price = Number(b.price);
    need(Number.isInteger(price) && price >= 0 && price <= 200000, 'Check the price');
    const images = (Array.isArray(b.images) ? b.images : []).slice(0, 3).map(src => {
      const data = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(src)?.[1];
      need(data, 'Bad photo');
      const file = crypto.randomUUID() + '.jpg';
      fs.writeFileSync(path.join(UPLOADS, file), Buffer.from(data, 'base64'));
      return '/uploads/' + file;
    });
    db.prepare('INSERT INTO listings (seller_id,title,price,category,description,images) VALUES (?,?,?,?,?,?)')
      .run(me.id, title, price, category, description, JSON.stringify(images));
    return {};
  }
  const id = /^\/api\/listings\/(\d+)$/.exec(url)?.[1];
  if (id) {
    const row = db.prepare('SELECT * FROM listings WHERE id = ? AND seller_id = ?').get(+id, me.id);
    need(row, 'Not your listing', 403);
    if (req.method === 'PATCH') {
      db.prepare('UPDATE listings SET sold = ? WHERE id = ?').run((await body(req)).sold ? 1 : 0, +id);
      return {};
    }
    if (req.method === 'DELETE') {
      db.prepare('DELETE FROM listings WHERE id = ?').run(+id);
      for (const u of JSON.parse(row.images)) fs.rmSync(path.join(UPLOADS, path.basename(u)), { force: true });
      return {};
    }
  }
  if (req.method === 'GET' && /^\/uploads\/[a-f0-9-]+\.jpg$/.test(url)) {
    const file = path.join(UPLOADS, path.basename(url));
    need(fs.existsSync(file), 'Not found', 404);
    res.writeHead(200, { 'Content-Type': 'image/jpeg' });
    res.end(fs.readFileSync(file));
    return;
  }
  throw new Oops('Not found', 404);
}

http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  try {
    if (url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html')));
    }
    const out = await api(req, res, url);
    if (out !== undefined) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out)); }
  } catch (e) {
    if (!e.code || typeof e.code !== 'number') console.error(e);
    res.writeHead(typeof e.code === 'number' ? e.code : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e instanceof Oops ? e.message : 'Server error' }));
  }
}).listen(process.env.PORT || 3000, () => console.log('Open http://localhost:3000'));
