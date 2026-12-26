const express = require('express');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '32kb' }));
app.use(express.urlencoded({ extended: false }));

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, 'licenses.sqlite'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS licenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  license_key TEXT NOT NULL UNIQUE,
  product TEXT NOT NULL,
  customer TEXT DEFAULT '',
  bound_ip TEXT DEFAULT '',
  bound_port INTEGER DEFAULT NULL,
  expires_at TEXT DEFAULT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_seen TEXT DEFAULT NULL,
  last_server_ip TEXT DEFAULT NULL,
  last_server_port INTEGER DEFAULT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  license_key TEXT,
  event TEXT NOT NULL,
  detail TEXT DEFAULT '',
  created_at TEXT NOT NULL
);`);

const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
if (!ADMIN_TOKEN) console.warn('ATENÇÃO: defina ADMIN_TOKEN nas variáveis de ambiente.');
const now = () => new Date().toISOString();
const clean = v => String(v ?? '').trim();
const validPort = p => Number.isInteger(Number(p)) && Number(p) >= 1 && Number(p) <= 65535;
const makeKey = () => 'FOX-' + crypto.randomBytes(3).toString('hex').toUpperCase() + '-' +
  crypto.randomBytes(3).toString('hex').toUpperCase() + '-' +
  crypto.randomBytes(3).toString('hex').toUpperCase();

function logEvent(key, event, detail='') {
  db.prepare('INSERT INTO events (license_key,event,detail,created_at) VALUES (?,?,?,?)')
    .run(key || '', event, detail, now());
}
function admin(req, res, next) {
  const token = req.get('x-admin-token') || req.query.token || req.body?.admin_token;
  const supplied = Buffer.from(String(token || ''));
  const expected = Buffer.from(String(ADMIN_TOKEN || ''));
  if (!ADMIN_TOKEN || !token || supplied.length !== expected.length ||
      !crypto.timingSafeEqual(supplied, expected)) {
    return res.status(401).json({ ok:false, error:'Não autorizado' });
  }
  next();
}
function publicLicense(row) {
  return {
    id: row.id, key: row.license_key, product: row.product, customer: row.customer,
    bound_ip: row.bound_ip, bound_port: row.bound_port, expires_at: row.expires_at,
    active: !!row.active, created_at: row.created_at, last_seen: row.last_seen
  };
}

app.get('/health', (_req,res) => res.json({ ok:true, service:'Fox Designer Licensing' }));
app.get('/', (_req,res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// Plugin endpoint. IP e porta são declarados na configuração do servidor Minecraft.
app.post('/api/v1/validate', (req,res) => {
  const key = clean(req.body.license_key).toUpperCase();
  const product = clean(req.body.product);
  const ip = clean(req.body.server_ip);
  const port = Number(req.body.server_port);
  if (!key || !product || !ip || !validPort(port))
    return res.status(400).json({ valid:false, message:'Dados de validação incompletos.' });

  const row = db.prepare('SELECT * FROM licenses WHERE license_key=?').get(key);
  if (!row) {
    logEvent(key, 'INVALID_KEY', product);
    return res.status(403).json({ valid:false, message:'Licença não encontrada.' });
  }
  if (!row.active) {
    logEvent(key, 'DISABLED', product);
    return res.status(403).json({ valid:false, message:'Licença desativada.' });
  }
  if (row.product !== product) {
    logEvent(key, 'PRODUCT_MISMATCH', product);
    return res.status(403).json({ valid:false, message:'Licença não pertence a este plugin.' });
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    logEvent(key, 'EXPIRED', ip + ':' + port);
    return res.status(403).json({ valid:false, message:'Licença expirada.' });
  }
  if (!row.bound_ip || !row.bound_port) {
    db.prepare('UPDATE licenses SET bound_ip=?,bound_port=? WHERE id=?').run(ip, port, row.id);
  } else if (row.bound_ip !== ip || Number(row.bound_port) !== port) {
    logEvent(key, 'SERVER_MISMATCH', ip + ':' + port);
    return res.status(403).json({ valid:false, message:'Licença vinculada a outro IP/porta.' });
  }
  db.prepare(`UPDATE licenses SET last_seen=?,last_server_ip=?,last_server_port=? WHERE id=?`)
    .run(now(), ip, port, row.id);
  logEvent(key, 'VALID', ip + ':' + port);
  res.json({ valid:true, message:'Licença Fox Designer validada.', product, server:ip+':'+port });
});

// Todas as rotas abaixo exigem o token administrativo.
app.get('/api/admin/licenses', admin, (_req,res) => {
  const rows = db.prepare('SELECT * FROM licenses ORDER BY id DESC').all();
  res.json({ ok:true, licenses:rows.map(publicLicense) });
});
app.post('/api/admin/licenses', admin, (req,res) => {
  const product = clean(req.body.product);
  const customer = clean(req.body.customer);
  const ip = clean(req.body.bound_ip);
  const port = req.body.bound_port ? Number(req.body.bound_port) : null;
  const expires = clean(req.body.expires_at) || null;
  if (!product) return res.status(400).json({ ok:false, error:'Informe o identificador do plugin.' });
  if ((ip && !validPort(port)) || (!ip && port))
    return res.status(400).json({ ok:false, error:'Para pré-vincular, informe IP e porta válidos.' });
  if (expires && Number.isNaN(Date.parse(expires)))
    return res.status(400).json({ ok:false, error:'Data de validade inválida.' });
  const key = makeKey();
  const info = db.prepare(`INSERT INTO licenses
    (license_key,product,customer,bound_ip,bound_port,expires_at,active,created_at)
    VALUES (?,?,?,?,?,?,1,?)`).run(key, product, customer, ip, port, expires, now());
  logEvent(key, 'CREATED', product);
  res.status(201).json({ ok:true, license:publicLicense(db.prepare('SELECT * FROM licenses WHERE id=?').get(info.lastInsertRowid)) });
});
app.patch('/api/admin/licenses/:id', admin, (req,res) => {
  const row = db.prepare('SELECT * FROM licenses WHERE id=?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ ok:false, error:'Licença não encontrada.' });
  if (typeof req.body.active === 'boolean') {
    db.prepare('UPDATE licenses SET active=? WHERE id=?').run(req.body.active ? 1 : 0, row.id);
    logEvent(row.license_key, req.body.active ? 'REACTIVATED' : 'REVOKED');
  }
  if (req.body.clear_binding === true) {
    db.prepare('UPDATE licenses SET bound_ip="",bound_port=NULL WHERE id=?').run(row.id);
    logEvent(row.license_key, 'BINDING_CLEARED');
  }
  if (req.body.expires_at !== undefined) {
    const expires = clean(req.body.expires_at) || null;
    if (expires && Number.isNaN(Date.parse(expires))) return res.status(400).json({ok:false,error:'Data inválida.'});
    db.prepare('UPDATE licenses SET expires_at=? WHERE id=?').run(expires,row.id);
  }
  res.json({ok:true,license:publicLicense(db.prepare('SELECT * FROM licenses WHERE id=?').get(row.id))});
});
app.get('/api/admin/events', admin, (_req,res) => {
  res.json({ok:true,events:db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT 100').all()});
});

const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => console.log(`Fox Designer Licensing ativo na porta ${port}`));
