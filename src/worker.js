/**
 * Fox Designer Licensing - Cloudflare Workers + D1
 *
 * Online 24/7 no plano gratuito da Cloudflare (sem hibernar e com banco SQL D1 permanente).
 * Mantém as mesmas rotas e respostas do src/server.js original.
 */

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };
const MAX_BODY_BYTES = 32 * 1024;
let schemaReady = false;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

const now = () => new Date().toISOString();
const clean = (v) => String(v ?? '').trim();

function validPort(p) {
  const n = Number(p);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

function randomHex3() {
  const bytes = new Uint8Array(3);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function makeKey() {
  return `FOX-${randomHex3()}-${randomHex3()}-${randomHex3()}`;
}

function publicLicense(row) {
  return {
    id: row.id,
    key: row.license_key,
    product: row.product,
    customer: row.customer,
    bound_ip: row.bound_ip,
    bound_port: row.bound_port,
    expires_at: row.expires_at,
    active: !!row.active,
    created_at: row.created_at,
    last_seen: row.last_seen,
  };
}

async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS licenses (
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
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      license_key TEXT,
      event TEXT NOT NULL,
      detail TEXT DEFAULT '',
      created_at TEXT NOT NULL
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_licenses_key ON licenses(license_key)'),
  ]);
  schemaReady = true;
}

async function logEvent(db, key, event, detail = '') {
  await db
    .prepare('INSERT INTO events (license_key, event, detail, created_at) VALUES (?, ?, ?, ?)')
    .bind(key || '', event, detail, now())
    .run();
}

async function sha256Bytes(text) {
  const encoded = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return new Uint8Array(digest);
}

async function isAuthorized(request, url, body, adminToken) {
  if (!adminToken) return false;
  const suppliedToken =
    request.headers.get('x-admin-token') ||
    url.searchParams.get('token') ||
    body?.admin_token;
  if (!suppliedToken) return false;

  const [a, b] = await Promise.all([
    sha256Bytes(suppliedToken),
    sha256Bytes(adminToken),
  ]);
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function parseBody(request) {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') return {};

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_BODY_BYTES) {
    throw Object.assign(new Error('Corpo da requisição muito grande.'), { status: 413 });
  }

  const raw = await request.text();
  if (!raw) return {};
  if (raw.length > MAX_BODY_BYTES) {
    throw Object.assign(new Error('Corpo da requisição muito grande.'), { status: 413 });
  }

  const ct = (request.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(raw));
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('JSON inválido.'), { status: 400 });
  }
}

async function handleValidate(db, body) {
  const key = clean(body.license_key).toUpperCase();
  const product = clean(body.product);
  const ip = clean(body.server_ip);
  const port = Number(body.server_port);

  if (!key || !product || !ip || !validPort(port)) {
    return json({ valid: false, message: 'Dados de validação incompletos.' }, 400);
  }

  const row = await db
    .prepare('SELECT * FROM licenses WHERE license_key = ?')
    .bind(key)
    .first();

  if (!row) {
    await logEvent(db, key, 'INVALID_KEY', product);
    return json({ valid: false, message: 'Licença não encontrada.' }, 403);
  }
  if (!row.active) {
    await logEvent(db, key, 'DISABLED', product);
    return json({ valid: false, message: 'Licença desativada.' }, 403);
  }
  if (row.product !== product) {
    await logEvent(db, key, 'PRODUCT_MISMATCH', product);
    return json({ valid: false, message: 'Licença não pertence a este plugin.' }, 403);
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    await logEvent(db, key, 'EXPIRED', `${ip}:${port}`);
    return json({ valid: false, message: 'Licença expirada.' }, 403);
  }

  const timestamp = now();
  if (!row.bound_ip || !row.bound_port) {
    await db
      .prepare(
        'UPDATE licenses SET bound_ip = ?, bound_port = ?, last_seen = ?, last_server_ip = ?, last_server_port = ? WHERE id = ?'
      )
      .bind(ip, port, timestamp, ip, port, row.id)
      .run();
  } else if (row.bound_ip !== ip || Number(row.bound_port) !== port) {
    await logEvent(db, key, 'SERVER_MISMATCH', `${ip}:${port}`);
    return json({ valid: false, message: 'Licença vinculada a outro IP/porta.' }, 403);
  } else {
    await db
      .prepare(
        'UPDATE licenses SET last_seen = ?, last_server_ip = ?, last_server_port = ? WHERE id = ?'
      )
      .bind(timestamp, ip, port, row.id)
      .run();
  }

  await logEvent(db, key, 'VALID', `${ip}:${port}`);
  return json({
    valid: true,
    message: 'Licença Fox Designer validada.',
    product,
    server: `${ip}:${port}`,
  });
}

async function handleListLicenses(db) {
  const { results } = await db
    .prepare('SELECT * FROM licenses ORDER BY id DESC')
    .all();
  return json({ ok: true, licenses: (results || []).map(publicLicense) });
}

async function handleCreateLicense(db, body) {
  const product = clean(body.product);
  const customer = clean(body.customer);
  const ip = clean(body.bound_ip);
  const port = body.bound_port ? Number(body.bound_port) : null;
  const expires = clean(body.expires_at) || null;

  if (!product) {
    return json({ ok: false, error: 'Informe o identificador do plugin.' }, 400);
  }
  if ((ip && !validPort(port)) || (!ip && port)) {
    return json({ ok: false, error: 'Para pré-vincular, informe IP e porta válidos.' }, 400);
  }
  if (expires && Number.isNaN(Date.parse(expires))) {
    return json({ ok: false, error: 'Data de validade inválida.' }, 400);
  }

  const key = makeKey();
  const info = await db
    .prepare(
      `INSERT INTO licenses
        (license_key, product, customer, bound_ip, bound_port, expires_at, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
    )
    .bind(key, product, customer, ip, port, expires, now())
    .run();

  await logEvent(db, key, 'CREATED', product);

  const created = await db
    .prepare('SELECT * FROM licenses WHERE id = ?')
    .bind(info.meta.last_row_id)
    .first();

  return json({ ok: true, license: publicLicense(created) }, 201);
}

async function handleUpdateLicense(db, id, body) {
  if (!Number.isInteger(id) || id < 1) {
    return json({ ok: false, error: 'ID inválido.' }, 400);
  }

  const row = await db.prepare('SELECT * FROM licenses WHERE id = ?').bind(id).first();
  if (!row) {
    return json({ ok: false, error: 'Licença não encontrada.' }, 404);
  }

  if (typeof body.active === 'boolean') {
    await db
      .prepare('UPDATE licenses SET active = ? WHERE id = ?')
      .bind(body.active ? 1 : 0, row.id)
      .run();
    await logEvent(db, row.license_key, body.active ? 'REACTIVATED' : 'REVOKED');
  }

  if (body.clear_binding === true) {
    await db
      .prepare("UPDATE licenses SET bound_ip = '', bound_port = NULL WHERE id = ?")
      .bind(row.id)
      .run();
    await logEvent(db, row.license_key, 'BINDING_CLEARED');
  }

  if (body.expires_at !== undefined) {
    const expires = clean(body.expires_at) || null;
    if (expires && Number.isNaN(Date.parse(expires))) {
      return json({ ok: false, error: 'Data inválida.' }, 400);
    }
    await db
      .prepare('UPDATE licenses SET expires_at = ? WHERE id = ?')
      .bind(expires, row.id)
      .run();
  }

  const updated = await db
    .prepare('SELECT * FROM licenses WHERE id = ?')
    .bind(row.id)
    .first();

  return json({ ok: true, license: publicLicense(updated) });
}

async function handleListEvents(db) {
  const { results } = await db
    .prepare('SELECT * FROM events ORDER BY id DESC LIMIT 100')
    .all();
  return json({ ok: true, events: results || [] });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    if (method === 'GET' && pathname === '/health') {
      return json({ ok: true, service: 'Fox Designer Licensing' });
    }

    if (!pathname.startsWith('/api/')) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return json({ ok: false, error: 'Rota não encontrada.' }, 404);
    }

    if (!env.DB) {
      return json(
        { ok: false, error: 'Banco D1 não configurado (binding DB ausente).' },
        500
      );
    }

    let body = {};
    try {
      body = await parseBody(request);
    } catch (err) {
      return json({ ok: false, error: err.message }, err.status || 400);
    }

    try {
      await ensureSchema(env.DB);

      if (method === 'POST' && pathname === '/api/v1/validate') {
        return await handleValidate(env.DB, body);
      }

      if (pathname.startsWith('/api/admin/')) {
        const authorized = await isAuthorized(request, url, body, env.ADMIN_TOKEN);
        if (!authorized) {
          return json({ ok: false, error: 'Não autorizado' }, 401);
        }

        if (method === 'GET' && pathname === '/api/admin/licenses') {
          return await handleListLicenses(env.DB);
        }
        if (method === 'POST' && pathname === '/api/admin/licenses') {
          return await handleCreateLicense(env.DB, body);
        }
        const patchMatch = pathname.match(/^\/api\/admin\/licenses\/(\d+)$/);
        if (method === 'PATCH' && patchMatch) {
          return await handleUpdateLicense(env.DB, Number(patchMatch[1]), body);
        }
        if (method === 'GET' && pathname === '/api/admin/events') {
          return await handleListEvents(env.DB);
        }
      }

      return json({ ok: false, error: 'Rota não encontrada.' }, 404);
    } catch (err) {
      console.error('Erro interno:', err);
      return json({ ok: false, error: 'Erro interno do servidor.' }, 500);
    }
  },
};
