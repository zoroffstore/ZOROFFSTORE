'use strict';
/* Zoro FF Store — deployable store server.
   Stack: Node.js (>=22.5) built-ins only for core (http + node:sqlite).
   Optional: nodemailer for SMTP email (installed via package.json). */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'store.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, level TEXT DEFAULT '', rank TEXT DEFAULT '',
  details TEXT DEFAULT '', price INTEGER NOT NULL,
  cover TEXT DEFAULT '', category TEXT DEFAULT 'Premium',
  delivery_id TEXT DEFAULT '', delivery_password TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'available',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE, listing_id INTEGER NOT NULL,
  email TEXT NOT NULL, utr TEXT NOT NULL, screenshot TEXT DEFAULT '',
  amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  reject_reason TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
);
`);

const getSetting = (k) => { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r ? r.value : null; };
const setSetting = (k, v) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);

/* ---------- PIN (scrypt hash, never stored in plain text) ---------- */
function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, salt, 64).toString('hex');
  return salt + ':' + hash;
}
function verifyPin(pin, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const calc = crypto.scryptSync(pin, salt, 64);
  const orig = Buffer.from(hash, 'hex');
  return calc.length === orig.length && crypto.timingSafeEqual(calc, orig);
}

/* Login rate-limit: 5 fails -> 15 minute lockout (per IP, in-memory) */
const loginAttempts = new Map();
function loginLocked(ip) {
  const a = loginAttempts.get(ip);
  return a && a.lockUntil > Date.now();
}
function loginFailed(ip) {
  const a = loginAttempts.get(ip) || { fails: 0, lockUntil: 0 };
  a.fails += 1;
  if (a.fails >= 5) { a.lockUntil = Date.now() + 15 * 60 * 1000; a.fails = 0; }
  loginAttempts.set(ip, a);
}

/* ---------- Sessions ---------- */
function createSession(res, req) {
  const token = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  db.prepare('INSERT INTO sessions(token_hash, expires_at) VALUES(?,?)')
    .run(hash, Date.now() + 7 * 24 * 3600 * 1000);
  const secure = (req.headers['x-forwarded-proto'] === 'https') ? '; Secure' : '';
  res.setHeader('Set-Cookie',
    `zoro_admin=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 24 * 3600}${secure}`);
}
function isAdmin(req) {
  const cookie = req.headers.cookie || '';
  const m = cookie.match(/zoro_admin=([a-f0-9]{64})/);
  if (!m) return false;
  const hash = crypto.createHash('sha256').update(m[1]).digest('hex');
  const row = db.prepare('SELECT expires_at FROM sessions WHERE token_hash=?').get(hash);
  return !!row && row.expires_at > Date.now();
}

/* ---------- Helpers ---------- */
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}
/* Save a base64 data-URL image; returns filename or '' */
function saveImage(dataUrl, prefix) {
  if (!dataUrl || typeof dataUrl !== 'string') return '';
  const m = dataUrl.match(/^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return '';
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) throw new Error('Image 5MB se badi hai');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const name = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return name;
}
const publicListing = (r) => ({
  id: r.id, title: r.title, level: r.level, rank: r.rank, details: r.details,
  price: r.price, cover: r.cover, category: r.category, status: r.status,
});
const orderCode = () => 'ZORO-' + crypto.randomBytes(4).toString('hex').toUpperCase();

/* ---------- Optional SMTP email (only if env configured; never faked) ---------- */
async function sendEmail(to, subject, text) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    console.log('[email] SMTP configured nahi hai, email nahi bheja gaya:', subject, '->', to);
    return false;
  }
  try {
    const nodemailer = require('nodemailer');
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST, port: Number(SMTP_PORT || 587),
      secure: Number(SMTP_PORT || 587) === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });
    await transporter.sendMail({ from: SMTP_FROM || SMTP_USER, to, subject, text });
    return true;
  } catch (e) {
    console.error('[email] bhejne mein error:', e.message);
    return false;
  }
}

/* ---------- Routes ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
  try {
    /* ----- Public API ----- */
    if (p === '/api/listings' && req.method === 'GET') {
      const rows = db.prepare("SELECT * FROM listings WHERE status != 'hidden' ORDER BY id DESC").all();
      return sendJson(res, 200, { listings: rows.map(publicListing) });
    }
    if (p === '/api/payment-info' && req.method === 'GET') {
      return sendJson(res, 200, { upi: getSetting('upi_id') || '', qr: getSetting('qr_image') || '' });
    }
    if (p === '/api/orders' && req.method === 'POST') {
      const b = await readJson(req);
      const email = String(b.email || '').trim().toLowerCase();
      const utr = String(b.utr || '').trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return sendJson(res, 400, { error: 'Sahi email daalo' });
      if (utr.length < 6) return sendJson(res, 400, { error: 'Sahi UTR / Transaction ID daalo' });
      if (!b.screenshot) return sendJson(res, 400, { error: 'Payment screenshot upload karo' });
      const listing = db.prepare('SELECT * FROM listings WHERE id=?').get(Number(b.listing_id));
      if (!listing) return sendJson(res, 404, { error: 'ID nahi mili' });
      if (listing.status !== 'available') return sendJson(res, 409, { error: 'Ye ID ab available nahi hai' });
      const shot = saveImage(b.screenshot, 'shot');
      if (!shot) return sendJson(res, 400, { error: 'Screenshot image sahi nahi hai' });
      const code = orderCode();
      db.prepare('INSERT INTO orders(code, listing_id, email, utr, screenshot, amount) VALUES(?,?,?,?,?,?)')
        .run(code, listing.id, email, utr, shot, listing.price);
      db.prepare("UPDATE listings SET status='reserved' WHERE id=?").run(listing.id);
      sendEmail(email, `Zoro FF Store — Order ${code} mil gaya`,
        `Aapka order ${code} mil gaya hai. Payment check hone ke baad ID & password isi email par bheja jayega. Order code sambhal kar rakho: ${code}`);
      return sendJson(res, 201, { code, status: 'pending' });
    }
    if (p === '/api/orders/lookup' && req.method === 'POST') {
      const b = await readJson(req);
      const code = String(b.code || '').trim().toUpperCase();
      const email = String(b.email || '').trim().toLowerCase();
      const order = db.prepare('SELECT * FROM orders WHERE code=? AND email=?').get(code, email);
      if (!order) return sendJson(res, 404, { error: 'Order nahi mila — code aur email check karo' });
      const out = { code: order.code, status: order.status, amount: order.amount,
        reject_reason: order.reject_reason || '' };
      if (order.status === 'approved') {
        const l = db.prepare('SELECT delivery_id, delivery_password, title FROM listings WHERE id=?').get(order.listing_id);
        out.title = l.title; out.delivery_id = l.delivery_id; out.delivery_password = l.delivery_password;
      }
      return sendJson(res, 200, out);
    }

    /* ----- Admin auth ----- */
    if (p === '/api/admin/status' && req.method === 'GET') {
      return sendJson(res, 200, { pin_set: !!getSetting('admin_pin_hash'), logged_in: isAdmin(req) });
    }
    if (p === '/api/admin/setup-pin' && req.method === 'POST') {
      if (getSetting('admin_pin_hash')) return sendJson(res, 409, { error: 'PIN pehle se set hai' });
      const b = await readJson(req);
      const pin = String(b.pin || '');
      if (!/^\d{6,8}$/.test(pin)) return sendJson(res, 400, { error: 'PIN 6 se 8 digit ka rakho' });
      setSetting('admin_pin_hash', hashPin(pin));
      createSession(res, req);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/admin/login' && req.method === 'POST') {
      if (loginLocked(ip)) return sendJson(res, 429, { error: 'Bahut galat try ho gayi. 15 minute baad try karo.' });
      const b = await readJson(req);
      if (!verifyPin(String(b.pin || ''), getSetting('admin_pin_hash'))) {
        loginFailed(ip);
        return sendJson(res, 401, { error: 'Galat PIN' });
      }
      loginAttempts.delete(ip);
      createSession(res, req);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/admin/logout' && req.method === 'POST') {
      res.setHeader('Set-Cookie', 'zoro_admin=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
      return sendJson(res, 200, { ok: true });
    }

    /* ----- Admin APIs (PIN session zaroori) ----- */
    if (p.startsWith('/api/admin/')) {
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'Pehle Admin login karo' });

      if (p === '/api/admin/listings' && req.method === 'GET') {
        return sendJson(res, 200, { listings: db.prepare('SELECT * FROM listings ORDER BY id DESC').all() });
      }
      if (p === '/api/admin/listings' && req.method === 'POST') {
        const b = await readJson(req);
        if (!String(b.title || '').trim()) return sendJson(res, 400, { error: 'Title daalo' });
        const price = Math.round(Number(b.price));
        if (!price || price < 1) return sendJson(res, 400, { error: 'Sahi price daalo' });
        let cover = String(b.cover_url || '').trim();
        if (b.cover_upload) cover = '/uploads/' + saveImage(b.cover_upload, 'cover');
        const info = db.prepare(`INSERT INTO listings(title,level,rank,details,price,cover,category,delivery_id,delivery_password)
          VALUES(?,?,?,?,?,?,?,?,?)`).run(
          String(b.title).trim(), String(b.level || ''), String(b.rank || ''),
          String(b.details || ''), price, cover, String(b.category || 'Premium'),
          String(b.delivery_id || ''), String(b.delivery_password || ''));
        return sendJson(res, 201, { id: Number(info.lastInsertRowid) });
      }
      const listingMatch = p.match(/^\/api\/admin\/listings\/(\d+)$/);
      if (listingMatch && req.method === 'PUT') {
        const b = await readJson(req);
        const cur = db.prepare('SELECT * FROM listings WHERE id=?').get(Number(listingMatch[1]));
        if (!cur) return sendJson(res, 404, { error: 'Listing nahi mili' });
        let cover = b.cover_url !== undefined ? String(b.cover_url).trim() : cur.cover;
        if (b.cover_upload) cover = '/uploads/' + saveImage(b.cover_upload, 'cover');
        db.prepare(`UPDATE listings SET title=?,level=?,rank=?,details=?,price=?,cover=?,category=?,
          delivery_id=?,delivery_password=?,status=? WHERE id=?`).run(
          String(b.title ?? cur.title), String(b.level ?? cur.level), String(b.rank ?? cur.rank),
          String(b.details ?? cur.details), Math.round(Number(b.price ?? cur.price)) || cur.price,
          cover, String(b.category ?? cur.category),
          String(b.delivery_id ?? cur.delivery_id), String(b.delivery_password ?? cur.delivery_password),
          String(b.status ?? cur.status), cur.id);
        return sendJson(res, 200, { ok: true });
      }
      if (listingMatch && req.method === 'DELETE') {
        db.prepare('DELETE FROM listings WHERE id=?').run(Number(listingMatch[1]));
        return sendJson(res, 200, { ok: true });
      }
      if (p === '/api/admin/settings' && req.method === 'POST') {
        const b = await readJson(req);
        if (b.upi_id !== undefined) setSetting('upi_id', String(b.upi_id).trim());
        if (b.qr_upload) setSetting('qr_image', '/uploads/' + saveImage(b.qr_upload, 'qr'));
        return sendJson(res, 200, { ok: true, upi: getSetting('upi_id') || '', qr: getSetting('qr_image') || '' });
      }
      if (p === '/api/admin/orders' && req.method === 'GET') {
        const rows = db.prepare(`SELECT o.*, l.title FROM orders o
          JOIN listings l ON l.id=o.listing_id ORDER BY o.id DESC`).all();
        return sendJson(res, 200, { orders: rows });
      }
      const shotMatch = p.match(/^\/api\/admin\/orders\/(\d+)\/screenshot$/);
      if (shotMatch && req.method === 'GET') {
        const o = db.prepare('SELECT screenshot FROM orders WHERE id=?').get(Number(shotMatch[1]));
        if (!o || !o.screenshot) return sendJson(res, 404, { error: 'Screenshot nahi hai' });
        const file = path.join(UPLOAD_DIR, path.basename(o.screenshot));
        if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'Screenshot file nahi mili' });
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        return res.end(fs.readFileSync(file));
      }
      const orderMatch = p.match(/^\/api\/admin\/orders\/(\d+)\/(approve|reject)$/);
      if (orderMatch && req.method === 'POST') {
        const b = await readJson(req).catch(() => ({}));
        const order = db.prepare('SELECT * FROM orders WHERE id=?').get(Number(orderMatch[1]));
        if (!order) return sendJson(res, 404, { error: 'Order nahi mila' });
        if (order.status !== 'pending') return sendJson(res, 409, { error: 'Order pehle se ' + order.status + ' hai' });
        if (orderMatch[2] === 'approve') {
          db.prepare("UPDATE orders SET status='approved' WHERE id=?").run(order.id);
          db.prepare("UPDATE listings SET status='sold' WHERE id=?").run(order.listing_id);
          const l = db.prepare('SELECT * FROM listings WHERE id=?').get(order.listing_id);
          const emailed = await sendEmail(order.email,
            `Zoro FF Store — Payment approved! Order ${order.code}`,
            `Badhaai ho! Aapka payment approve ho gaya hai.\n\nID: ${l.delivery_id}\nPassword: ${l.delivery_password}\n\nOrder code: ${order.code}`);
          return sendJson(res, 200, { ok: true, emailed });
        }
        db.prepare("UPDATE orders SET status='rejected', reject_reason=? WHERE id=?")
          .run(String(b.reason || 'Payment confirm nahi hua'), order.id);
        db.prepare("UPDATE listings SET status='available' WHERE id=? AND status='reserved'").run(order.listing_id);
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 404, { error: 'Not found' });
    }

    /* ----- Public uploads (cover/QR only; screenshots are admin-only) ----- */
    if (p.startsWith('/uploads/') && req.method === 'GET') {
      const name = path.basename(p);
      if (name.startsWith('shot-')) return sendJson(res, 403, { error: 'Forbidden' });
      const file = path.join(UPLOAD_DIR, name);
      if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=86400' });
      return res.end(fs.readFileSync(file));
    }

    /* ----- Static frontend ----- */
    if (req.method === 'GET') {
      const rel = p === '/' ? 'index.html' : p.slice(1);
      let file = path.join(__dirname, 'public', rel);
      if (!fs.existsSync(file)) file = path.join(__dirname, rel);
      if ((file.startsWith(path.join(__dirname, 'public')) || file.startsWith(__dirname)) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        return res.end(fs.readFileSync(file));
      }
      /* SPA fallback */
      let index = path.join(__dirname, 'public', 'index.html');
      if (!fs.existsSync(index)) index = path.join(__dirname, 'index.html');
      const html = fs.readFileSync(index);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    return sendJson(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    return sendJson(res, 500, { error: e.message || 'Server error' });
  }
});

server.listen(PORT, () => console.log(`Zoro FF Store chal raha hai: http://localhost:${PORT}`));
