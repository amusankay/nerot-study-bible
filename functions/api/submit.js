// POST /api/submit: receives the website's forms (prayer requests, stories, volunteering, contact, updates)
// and stores them in the Cloudflare D1 database bound as DB. Optionally emails a notice through Brevo.
//
// Cloudflare Pages settings (Settings → Bindings / Variables and secrets):
//   DB               D1 database binding (required)
//   BREVO_API_KEY    secret, optional: email a notice of each new submission
//   NOTIFY_EMAIL     optional: where notices go (default info@nerot.com.ng)
//   IP_SALT          secret, optional: salt for the hashed IP used to limit repeated submissions

const LIMITS = { name: 80, email: 120, phone: 40, city: 80, church: 120, message: 4000, request: 3000, story: 6000 };
const FORMS = {
  prayer: { label: 'Prayer request', text: ['name', 'email', 'phone', 'request'], one: { share: ['private', 'team'] }, required: ['request'] },
  story: { label: 'Story', text: ['name', 'email', 'phone', 'city', 'story'], one: { publish: ['name', 'first', 'anon', 'no'] }, required: ['name', 'email', 'story', 'publish'] },
  serve: {
    label: 'Volunteer', text: ['name', 'email', 'phone', 'city', 'church', 'message'],
    many: { roles: ['prayer', 'language', 'writer', 'tester', 'ambassador', 'media'], languages: ['english', 'yoruba', 'hausa', 'igbo', 'other'] },
    required: ['name', 'email', 'roles'],
  },
  contact: { label: 'Message', text: ['name', 'email', 'message'], one: { topic: ['feedback', 'leaders', 'partner', 'other'] }, required: ['email', 'message', 'topic'] },
  updates: {
    label: 'Updates', text: ['name', 'email', 'phone'],
    many: { interests: ['devotional', 'studies', 'challenges', 'classes', 'prayer', 'news'] }, required: ['interests'],
  },
};
const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/;
const PER_HOUR = 6;

export const SCHEMA = `CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  form TEXT NOT NULL, name TEXT, email TEXT, phone TEXT, data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', ip_hash TEXT)`;

function reply(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

async function readBody(request) {
  const type = request.headers.get('content-type') || '';
  if (type.includes('application/json')) return await request.json();
  const fd = await request.formData();
  const o = {};
  for (const [k, v] of fd.entries()) {
    if (typeof v !== 'string') continue;
    if (k in o) o[k] = [].concat(o[k], v); else o[k] = v;
  }
  return o;
}

function clean(v, max) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.DB) return reply(503, { ok: false, error: 'Forms are not switched on yet. Please email info@nerot.com.ng instead.' });
  let body;
  try { body = await readBody(request); } catch { return reply(400, { ok: false, error: 'The form could not be read. Please try again.' }); }

  const spec = FORMS[body.form];
  if (!spec) return reply(400, { ok: false, error: 'Unknown form.' });
  // spam checks: a hidden field people never fill in, and forms sent within 3 seconds of the page opening
  if (clean(body.website, 200)) return reply(200, { ok: true });
  const opened = Number(body.t);
  if (opened && Date.now() - opened < 3000) return reply(200, { ok: true });
  if (body.agree !== 'yes' && body.agree !== true) return reply(400, { ok: false, error: 'Please tick the box to agree to how we use your information.' });

  const data = {};
  for (const k of spec.text) { const v = clean(body[k], LIMITS[k] || 200); if (v) data[k] = v; }
  for (const [k, allowed] of Object.entries(spec.one || {})) { const v = clean(body[k], 40); if (allowed.includes(v)) data[k] = v; }
  for (const [k, allowed] of Object.entries(spec.many || {})) {
    const vs = [].concat(body[k] || []).map((x) => clean(x, 40)).filter((x) => allowed.includes(x));
    if (vs.length) data[k] = [...new Set(vs)];
  }
  const missing = spec.required.filter((k) => !data[k]);
  if (missing.length) return reply(400, { ok: false, error: 'Please fill in the required fields.', fields: missing });
  if (data.email && !EMAIL_RE.test(data.email)) return reply(400, { ok: false, error: 'Please check your email address.', fields: ['email'] });
  if (body.form === 'updates' && !data.email && !data.phone) return reply(400, { ok: false, error: 'Please give an email address or a WhatsApp number.', fields: ['email', 'phone'] });

  // limit repeated submissions without storing anyone's IP address
  const ip = request.headers.get('cf-connecting-ip') || '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode((env.IP_SALT || 'nerot') + '|' + ip));
  const ipHash = [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');

  await env.DB.exec(SCHEMA.replace(/\n\s*/g, ' '));
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM submissions WHERE ip_hash = ? AND created > strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 hour')").bind(ipHash).first();
  if (recent && recent.n >= PER_HOUR) return reply(429, { ok: false, error: 'Thank you, we have already received several messages from you. Please try again later.' });

  const { name = null, email = null, phone = null } = data;
  await env.DB.prepare('INSERT INTO submissions (form, name, email, phone, data, ip_hash) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(body.form, name, email, phone, JSON.stringify(data), ipHash).run();

  if (env.BREVO_API_KEY) waitUntil(notify(env, spec.label, data).catch(() => {}));
  return reply(200, { ok: true });
}

export function onRequest() {
  return reply(405, { ok: false, error: 'Use POST.' });
}

async function notify(env, label, data) {
  const to = env.NOTIFY_EMAIL || 'info@nerot.com.ng';
  const who = data.name || data.email || 'someone';
  const lines = Object.entries(data).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\n');
  const msg = {
    sender: { name: 'Nerot website', email: 'info@nerot.com.ng' },
    to: [{ email: to }],
    subject: `[Nerot] ${label} from ${who}`.slice(0, 150),
    textContent: `A new ${label.toLowerCase()} was sent through nerot.com.ng.\n\n${lines}\n\nSee all messages at https://nerot.com.ng/admin/`,
  };
  if (data.email) msg.replyTo = { email: data.email, name: data.name || undefined };
  await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(msg),
  });
}
