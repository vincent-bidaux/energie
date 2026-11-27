// Connexion sans mot de passe : code à 6 chiffres envoyé par email (binding send_email).
// Même schéma que kallax-api : codes hachés, limites de débit, session en cookie HttpOnly.
export const COOKIE = 'tp_session';
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const SESSION_MS = 180 * 864e5;
const CODE_MS = 10 * 60e3;

export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
});

async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function token(n = 32) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function code6() {
  const a = new Uint32Array(1);
  for (;;) { crypto.getRandomValues(a); if (a[0] < 4294e6) return String(a[0] % 1e6).padStart(6, '0'); }
}
function safeEq(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
function readCookie(req, name) {
  for (const part of (req.headers.get('cookie') || '').split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}
const setCookie = (v, maxAge) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

export async function readBody(req, max = 32 * 1024) {
  if (Number(req.headers.get('content-length') || 0) > max) return null;
  const t = await req.text();
  if (t.length > max) return null;
  try { return JSON.parse(t); } catch { return null; }
}

export async function currentUser(req, env) {
  const t = readCookie(req, COOKIE);
  if (!t) return null;
  const r = await env.DB.prepare('SELECT u.id, u.email, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?')
    .bind(await sha256(t)).first();
  return r && r.expires_at > Date.now() ? { id: r.id, email: r.email } : null;
}

function codeEmail(code, origin) {
  const subject = `${code} — votre code Tempo`;
  const text = `Voici votre code de connexion :\n\n${code}\n\nIl expire dans 10 minutes. Si vous n'avez rien demandé, ignorez cet email.\n\nTempo — ${origin}`;
  const spaced = code.split('').join('&#8202;');
  const html = `<!doctype html><html><body style="margin:0;background:#000;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Helvetica,Arial,sans-serif;color:#f5f5f7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:36px 12px"><tr><td align="center">
<table role="presentation" width="420" cellpadding="0" cellspacing="0" style="max-width:420px;background:#1c1c1e;border-radius:20px;padding:28px">
<tr><td style="font-size:13px;font-weight:600;letter-spacing:.08em;color:#8e8e93">TEMPO</td></tr>
<tr><td style="padding-top:18px;font-size:16px;line-height:1.45">Voici votre code de connexion :</td></tr>
<tr><td style="padding:18px 0;font-size:38px;font-weight:700;letter-spacing:.16em;font-variant-numeric:tabular-nums;color:#fff">${spaced}</td></tr>
<tr><td style="font-size:13px;line-height:1.5;color:#8e8e93">Il expire dans 10 minutes. Si vous n’avez rien demandé, ignorez cet email.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

export async function requestCode(req, env) {
  const body = await readBody(req);
  const email = String(body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) return json({ error: 'invalid_email' }, 400);
  const ip = req.headers.get('cf-connecting-ip') || '';
  const t = Date.now(), hourAgo = t - 36e5;
  const c = await env.DB.prepare('SELECT COUNT(*) n, MAX(created_at) last FROM code_requests WHERE email = ? AND created_at > ?').bind(email, hourAgo).first();
  if (c?.last && t - c.last < 30e3) return json({ error: 'rate_limited', retryAfter: Math.ceil((30e3 - (t - c.last)) / 1e3) }, 429);
  if (c?.n >= 5) return json({ error: 'rate_limited', retryAfter: 3600 }, 429);
  if (ip) {
    const r = await env.DB.prepare('SELECT COUNT(*) n FROM code_requests WHERE ip = ? AND created_at > ?').bind(ip, hourAgo).first();
    if (r?.n >= 20) return json({ error: 'rate_limited', retryAfter: 3600 }, 429);
  }
  const code = code6();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO code_requests (email, ip, created_at) VALUES (?, ?, ?)').bind(email, ip, t),
    env.DB.prepare(`INSERT INTO login_codes (email, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, 0, ?)
      ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, created_at = excluded.created_at`)
      .bind(email, await sha256(`${email}:${code}`), t + CODE_MS, t),
    env.DB.prepare('DELETE FROM code_requests WHERE created_at < ?').bind(t - 864e5),
  ]);
  const m = codeEmail(code, env.APP_ORIGIN);
  try {
    await env.EMAIL.send({ to: email, from: { email: env.MAIL_FROM, name: 'Tempo' }, subject: m.subject, text: m.text, html: m.html });
  } catch (e) {
    console.error('email send failed', String(e));
    return json({ error: 'send_failed' }, 502);
  }
  return json({ ok: true });
}

export async function verifyCode(req, env) {
  const body = await readBody(req);
  const email = String(body?.email || '').trim().toLowerCase();
  const code = String(body?.code || '').replace(/\D/g, '');
  if (!EMAIL_RE.test(email) || code.length !== 6) return json({ error: 'invalid_code', attemptsLeft: 5 }, 400);
  const row = await env.DB.prepare('SELECT code_hash, expires_at, attempts FROM login_codes WHERE email = ?').bind(email).first();
  const t = Date.now();
  if (!row) return json({ error: 'expired' }, 410);
  if (row.expires_at < t) { await env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(email).run(); return json({ error: 'expired' }, 410); }
  if (row.attempts >= 5) return json({ error: 'too_many_attempts' }, 429);
  if (!safeEq(await sha256(`${email}:${code}`), row.code_hash)) {
    const n = row.attempts + 1;
    if (n >= 5) { await env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(email).run(); return json({ error: 'too_many_attempts' }, 429); }
    await env.DB.prepare('UPDATE login_codes SET attempts = ? WHERE email = ?').bind(n, email).run();
    return json({ error: 'invalid_code', attemptsLeft: 5 - n }, 400);
  }
  let user = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (!user) {
    user = { id: crypto.randomUUID() };
    await env.DB.prepare('INSERT INTO users (id, email, created_at, last_login) VALUES (?, ?, ?, ?)').bind(user.id, email, t, t).run();
  }
  const tok = token();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(email),
    env.DB.prepare('UPDATE users SET last_login = ? WHERE id = ?').bind(t, user.id),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(tok), user.id, t, t + SESSION_MS),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t),
  ]);
  return json({ user: { email } }, 200, { 'set-cookie': setCookie(tok, SESSION_MS / 1e3) });
}

export async function logout(req, env) {
  const t = readCookie(req, COOKIE);
  if (t) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(t)).run();
  return json({ ok: true }, 200, { 'set-cookie': setCookie('', 0) });
}

export async function deleteAccount(req, env, user) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM prefs WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM alert_log WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
  return json({ ok: true }, 200, { 'set-cookie': setCookie('', 0) });
}

/** Préférences : objet JSON libre (≤ 8 Ko), fusion côté client */
export async function prefs(req, env, user) {
  if (req.method === 'GET') {
    const r = await env.DB.prepare('SELECT data, updated_at FROM prefs WHERE user_id = ?').bind(user.id).first();
    return json({ prefs: r ? JSON.parse(r.data) : null, updatedAt: r?.updated_at || null });
  }
  if (req.method === 'PUT') {
    const body = await readBody(req, 8 * 1024);
    if (!body || typeof body.prefs !== 'object' || Array.isArray(body.prefs)) return json({ error: 'invalid_prefs' }, 400);
    const data = JSON.stringify(body.prefs);
    if (data.length > 8192) return json({ error: 'too_large' }, 413);
    const t = Date.now();
    await env.DB.prepare('INSERT INTO prefs (user_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
      .bind(user.id, data, t).run();
    return json({ ok: true, updatedAt: t });
  }
  return json({ error: 'method_not_allowed' }, 405);
}
