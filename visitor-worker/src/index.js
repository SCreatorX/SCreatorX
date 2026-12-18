const BOT_RE =
  /bot|crawl|spider|slurp|mediapartners|facebookexternalhit|bingpreview|headless|lighthouse|pingdom|uptimerobot|curl|wget|python-requests|go-http-client|axios|node-fetch|postman/i;

const regionNames =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

function resolveCountryName(code) {
  if (!code || code === 'XX' || code === 'T1') return '';
  try {
    return regionNames ? regionNames.of(code) || code : code;
  } catch {
    return code;
  }
}

function getAllowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || 'https://screatorx.github.io')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = getAllowedOrigins(env);
  const allowOrigin = allowed.includes(origin) ? origin : allowed[0] || '*';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(body, status, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
    },
  });
}

function maskIp(ip) {
  if (!ip) return '';
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  }
  if (ip.includes(':')) {
    const parts = ip.split(':').slice(0, 3);
    return `${parts.join(':')}::/48`;
  }
  return '';
}

async function hashText(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function handleVisit(request, env, cors) {
  const origin = request.headers.get('Origin') || '';
  const allowed = getAllowedOrigins(env);
  if (origin && !allowed.includes(origin)) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, cors);
  }

  const ua = request.headers.get('User-Agent') || '';
  if (!ua || BOT_RE.test(ua)) {
    return new Response(null, { status: 204, headers: cors });
  }

  const cf = request.cf || {};
  const countryCode = String(cf.country || '').toUpperCase();
  const countryName = resolveCountryName(countryCode);
  const region = String(cf.region || '').trim();
  const city = String(cf.city || region || countryName || 'Unknown').trim();
  const lat = Number(cf.latitude);
  const lng = Number(cf.longitude);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

  let path = '/';
  let referrer = '';
  try {
    const payload = await request.json();
    if (payload && typeof payload.path === 'string') path = payload.path.slice(0, 120);
    if (payload && typeof payload.referrer === 'string') referrer = payload.referrer.slice(0, 200);
  } catch {
    // Empty or non-JSON body is fine.
  }

  const ip = request.headers.get('CF-Connecting-IP') || '';
  const nowSec = Math.floor(Date.now() / 1000);
  const dedupWindow = Math.max(Number(env.DEDUP_WINDOW_SECONDS) || 600, 0);

  if (ip && dedupWindow > 0) {
    const fp = await hashText(`${ip}|${ua.slice(0, 80)}`);
    const existing = await env.DB.prepare(
      'SELECT seen_at FROM dedup_bucket WHERE fingerprint = ?',
    )
      .bind(fp)
      .first();

    if (existing && nowSec - Number(existing.seen_at) < dedupWindow) {
      return jsonResponse({ ok: true, counted: false }, 202, cors);
    }

    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO dedup_bucket (fingerprint, seen_at) VALUES (?, ?) ON CONFLICT(fingerprint) DO UPDATE SET seen_at = excluded.seen_at',
      ).bind(fp, nowSec),
      env.DB.prepare('DELETE FROM dedup_bucket WHERE seen_at < ?').bind(nowSec - dedupWindow * 2),
    ]);
  }

  const nowIso = new Date().toISOString();
  const statements = [
    env.DB.prepare(
      "INSERT INTO meta (key, value) VALUES ('total_visits', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(meta.value AS INTEGER) + 1 AS TEXT)",
    ),
    env.DB.prepare(
      "INSERT INTO meta (key, value) VALUES ('updated_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).bind(nowIso),
    env.DB.prepare(
      'INSERT INTO visit_logs (visited_at, country_code, country_name, region, city, lat, lng, ip_prefix, path, referrer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(
      nowIso,
      countryCode,
      countryName,
      region,
      city,
      hasCoords ? lat : null,
      hasCoords ? lng : null,
      maskIp(ip),
      path,
      referrer,
    ),
  ];

  if (hasCoords) {
    const locKey = `${city.toLowerCase()}|${countryCode || countryName.toLowerCase()}`;
    statements.push(
      env.DB.prepare(
        `INSERT INTO location_stats (loc_key, city, region, country_code, country_name, lat, lng, visits, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(loc_key) DO UPDATE SET
           visits = location_stats.visits + 1,
           updated_at = excluded.updated_at`,
      ).bind(locKey, city, region, countryCode, countryName, lat, lng, nowIso),
    );
  }

  await env.DB.batch(statements);
  return jsonResponse({ ok: true, counted: true }, 202, cors);
}

async function handleStats(env, cors) {
  const [metaRows, locRows] = await Promise.all([
    env.DB.prepare("SELECT key, value FROM meta WHERE key IN ('total_visits', 'updated_at')").all(),
    env.DB.prepare(
      `SELECT city, country_name AS country, lat, lng, visits AS count
       FROM location_stats
       WHERE visits > 0
       ORDER BY visits DESC, city ASC
       LIMIT 200`,
    ).all(),
  ]);

  const meta = Object.fromEntries((metaRows.results || []).map((r) => [r.key, r.value]));
  const totalVisits = Number(meta.total_visits || 0);
  const updatedAt = meta.updated_at || null;

  return jsonResponse(
    {
      metric: 'page-visits',
      locationBasis: 'IP-derived approximate city via Cloudflare edge',
      totalVisits,
      updatedAt,
      locations: locRows.results || [],
    },
    200,
    {
      ...cors,
      'Cache-Control': 'public, max-age=60',
    },
  );
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === '/visit' && request.method === 'POST') {
      return handleVisit(request, env, cors);
    }

    if (url.pathname === '/stats' && request.method === 'GET') {
      return handleStats(env, { ...cors, 'Access-Control-Allow-Origin': '*' });
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse({ ok: true }, 200, { ...cors, 'Access-Control-Allow-Origin': '*' });
    }

    return jsonResponse({ error: 'Not found' }, 404, cors);
  },
};
