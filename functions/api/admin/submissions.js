// /api/admin/submissions: lists and manages form submissions for the private page at /admin/.
//
// Protected twice: Cloudflare Access (Zero Trust) must cover /admin and /api/admin, and this function checks
// Access's signed token itself, so the data cannot be read through any address Access does not cover
// (such as the .pages.dev address).
//
// Cloudflare Pages settings:
//   DB                  D1 database binding
//   ACCESS_TEAM_DOMAIN  e.g. nerot.cloudflareaccess.com (Zero Trust → Settings → Team domain)
//   ACCESS_AUD          the Access application's "Application Audience (AUD) Tag"
//   ADMIN_EMAILS        comma-separated email addresses allowed to read submissions

const SCHEMA = `CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  form TEXT NOT NULL, name TEXT, email TEXT, phone TEXT, data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', ip_hash TEXT)`;
const FORMS = ['prayer', 'story', 'serve', 'contact', 'updates'];
const STATUSES = ['new', 'done', 'archived'];
const PRAYER_KEEP_DAYS = 180; // prayer requests are deleted automatically after six months (see the privacy policy)

function reply(status, body, headers = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

// ---------------------------------------------------------------- Cloudflare Access token check
let certCache = { at: 0, keys: null };
function b64url(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
async function accessEmail(request, env) {
  const team = (env.ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!team || !env.ACCESS_AUD || !env.ADMIN_EMAILS) return null;
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(b64url(parts[1])));
  } catch { return null; }
  if (header.alg !== 'RS256') return null;
  if (!certCache.keys || Date.now() - certCache.at > 3600e3) {
    const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
    if (!r.ok) return null;
    certCache = { at: Date.now(), keys: (await r.json()).keys || [] };
  }
  const jwk = certCache.keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  const aud = [].concat(claims.aud || []);
  if (!aud.includes(env.ACCESS_AUD) || !(claims.exp > now) || claims.iss !== `https://${team}`) return null;
  const email = String(claims.email || '').toLowerCase();
  const allowed = env.ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(email) ? email : null;
}

// ---------------------------------------------------------------- handlers
async function guard(request, env) {
  if (!env.DB) return { error: reply(503, { ok: false, error: 'The D1 database is not bound to this project (binding name DB).' }) };
  const who = await accessEmail(request, env);
  if (!who) return { error: reply(403, { ok: false, error: 'Not signed in through Cloudflare Access, or this email is not in ADMIN_EMAILS.' }) };
  await env.DB.exec(SCHEMA.replace(/\n\s*/g, ' '));
  await env.DB.prepare("DELETE FROM submissions WHERE form = 'prayer' AND created < strftime('%Y-%m-%dT%H:%M:%SZ','now',?)").bind(`-${PRAYER_KEEP_DAYS} days`).run();
  return { who };
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s;
}

export async function onRequestGet({ request, env }) {
  const g = await guard(request, env);
  if (g.error) return g.error;
  const url = new URL(request.url);
  const form = FORMS.includes(url.searchParams.get('form')) ? url.searchParams.get('form') : null;
  const status = STATUSES.includes(url.searchParams.get('status')) ? url.searchParams.get('status') : null;
  const where = []; const args = [];
  if (form) { where.push('form = ?'); args.push(form); }
  if (status) { where.push('status = ?'); args.push(status); }
  const sql = `SELECT id, created, form, name, email, phone, data, status FROM submissions ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 1000`;
  const { results } = await env.DB.prepare(sql).bind(...args).all();
  const rows = results.map((r) => ({ ...r, data: JSON.parse(r.data || '{}') }));
  if (url.searchParams.get('format') === 'csv') {
    const cols = ['id', 'created', 'form', 'status', 'name', 'email', 'phone', 'details'];
    const lines = [cols.join(',')].concat(rows.map((r) => [r.id, r.created, r.form, r.status, r.name, r.email, r.phone,
      Object.entries(r.data).filter(([k]) => !['name', 'email', 'phone'].includes(k)).map(([k, v]) => `${k}: ${[].concat(v).join(', ')}`).join(' | ')].map(csvCell).join(',')));
    return reply(200, '\uFEFF' + lines.join('\r\n'), { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="nerot-${form || 'all'}-submissions.csv"` });
  }
  const counts = (await env.DB.prepare("SELECT form, COUNT(*) AS n FROM submissions WHERE status = 'new' GROUP BY form").all()).results;
  return reply(200, { ok: true, who: g.who, rows, newCounts: Object.fromEntries(counts.map((c) => [c.form, c.n])) });
}

export async function onRequestPost({ request, env }) {
  const g = await guard(request, env);
  if (g.error) return g.error;
  // only accept requests made by the admin page itself
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return reply(403, { ok: false, error: 'Wrong origin.' });
  let body;
  try { body = await request.json(); } catch { return reply(400, { ok: false, error: 'Bad request.' }); }
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1) return reply(400, { ok: false, error: 'Bad id.' });
  if (body.action === 'status' && STATUSES.includes(body.status)) {
    await env.DB.prepare('UPDATE submissions SET status = ? WHERE id = ?').bind(body.status, id).run();
  } else if (body.action === 'delete') {
    await env.DB.prepare('DELETE FROM submissions WHERE id = ?').bind(id).run();
  } else return reply(400, { ok: false, error: 'Unknown action.' });
  return reply(200, { ok: true });
}
