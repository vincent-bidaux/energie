// API du tableau de bord énergie : /api/energie/*
import { json, currentUser, readBody } from '../auth.js';
import { getMeta, setMeta } from '../ingest.js';
import { addDays, parisNow } from '../rules.js';
import { getSettings, saveSettings } from './settings.js';
import { realDashboard, demoDashboard, rebuild, curves, profile, statusBlock } from './dashboard.js';
import { syncLinky, linkyCredentials, prmFromToken, tokenExpiry } from './linky.js';
import { syncWeather } from './weather.js';
import { ingest } from './ingest.js';
import { ensureSchema } from './schema.js';

async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeEq(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
const bearer = (req) => req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Qui demande ? propriétaire (email dans DASHBOARD_EMAILS), écran (clé), ou visiteur (aperçu fictif) */
export async function access(req, env) {
  // Tolère guillemets, chevrons, « mailto: », espaces : on extrait toutes les adresses du secret
  const owners = (String(env.DASHBOARD_EMAILS || '').toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) || []);
  const user = await currentUser(req, env);
  if (user && owners.includes(user.email)) return { owner: true, read: true, email: user.email };
  const key = req.headers.get('x-energie-key');
  if (key) {
    const stored = await getMeta(env, 'e:screen_key');
    if (stored && safeEq(await sha256(key), stored)) return { owner: false, read: true, screen: true };
  }
  return { owner: false, read: false, email: user?.email || null, reason: !owners.length ? 'no_owner' : user ? 'not_owner' : 'anonymous' };
}

/** Une passe complète : météo, Linky, recalcul */
export async function syncAll(env, { force = false, budget = 8 } = {}) {
  await ensureSchema(env);
  const settings = await getSettings(env);
  const linky = await syncLinky(env, { force, budget });
  const first = await env.DB.prepare('SELECT MIN(d) d FROM (SELECT MIN(date) d FROM e_elec UNION ALL SELECT MIN(date) FROM e_gas)').first();
  const weather = await syncWeather(env, settings, { since: first?.d || addDays(parisNow().date, -30), force });
  const data = await rebuild(env);
  return { linky, weather, end: data?.end || null };
}

export async function energieApi(req, env, url, ctx) {
  const path = url.pathname.replace(/\/+$/, '');
  const m = req.method;

  // Import depuis l'extérieur (script Gazpar…) : jeton dédié
  if (path === '/api/energie/ingest') {
    if (!env.INGEST_TOKEN || !safeEq(bearer(req), env.INGEST_TOKEN)) return json({ error: 'unauthorized' }, 401);
    await ensureSchema(env);
    if (m === 'GET') {
      const r = await env.DB.prepare('SELECT (SELECT MAX(date) FROM e_gas) gas, (SELECT MIN(date) FROM e_gas) gasFrom, (SELECT MAX(date) FROM e_elec) elec').first();
      return json({ gas: r?.gas || null, gasFrom: r?.gasFrom || null, elec: r?.elec || null });
    }
    if (m === 'POST') {
      const body = await readBody(req, 4 * 1024 * 1024);
      if (!body) return json({ error: 'invalid_body' }, 400);
      const out = await ingest(env, body);
      const job = (async () => {
        const settings = await getSettings(env);
        const first = await env.DB.prepare('SELECT MIN(date) d FROM e_gas').first();
        await syncWeather(env, settings, { since: first?.d });
        await rebuild(env);
      })().catch((e) => console.error('ingest rebuild', String(e)));
      if (ctx?.waitUntil) ctx.waitUntil(job); else await job;
      return json({ ok: true, ...out });
    }
  }

  // Relance manuelle (propriétaire ou ADMIN_TOKEN)
  if (path === '/api/energie/sync' && m === 'POST') {
    const a = await access(req, env);
    if (!a.owner && !(env.ADMIN_TOKEN && safeEq(bearer(req), env.ADMIN_TOKEN))) return json({ error: 'unauthorized' }, 401);
    return json({ ok: true, ...(await syncAll(env, { force: true, budget: 25 })), status: await statusBlock(env) });
  }

  const a = await access(req, env);

  if (path === '/api/energie/dashboard' && m === 'GET') {
    let data = null, reason = a.reason || null;
    if (a.read && url.searchParams.get('demo') !== '1') {
      data = await realDashboard(env);
      if (!data) reason = 'no_data';
    } else if (a.read) reason = 'demo_requested';
    if (!data) data = await demoDashboard(env);
    if (!a.owner) data = { ...data, settings: { ...data.settings, gas: undefined } };
    return json({ ...data, access: { owner: a.owner, screen: !!a.screen, email: a.email || null, reason } });
  }

  if (path === '/api/energie/curves' && m === 'GET') {
    const from = url.searchParams.get('from');
    const days = Math.min(31, Math.max(1, +url.searchParams.get('days') || 1));
    if (!ISO.test(from || '')) return json({ error: 'bad_date' }, 400);
    const demo = !a.read || url.searchParams.get('demo') === '1';
    return json({ days: await curves(env, { from, days, demo }), demo });
  }

  if (path === '/api/energie/profile' && m === 'GET') {
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!ISO.test(from || '') || !ISO.test(to || '') || to < from) return json({ error: 'bad_date' }, 400);
    const demo = !a.read || url.searchParams.get('demo') === '1';
    return json({ ...(await profile(env, { from, to: to > addDays(from, 400) ? addDays(from, 400) : to, demo })), demo });
  }

  // ——— Réservé au propriétaire ———
  if (!path.startsWith('/api/energie/')) return null;
  if (!a.owner) return json({ error: 'unauthorized', reason: a.reason }, 401);

  if (path === '/api/energie/settings') {
    if (m === 'GET') {
      const stored = JSON.parse((await getMeta(env, 'e:linky_token')) || 'null');
      const cred = await linkyCredentials(env);
      return json({
        settings: await getSettings(env),
        linky: {
          configured: !!cred,
          source: env.CONSO_TOKEN ? 'secret' : stored ? 'app' : null,
          prm: cred?.prm ? cred.prm.replace(/^(\d{4})\d+(\d{4})$/, '$1••••••$2') : null,
          expires: cred ? tokenExpiry(cred.token) : null,
        },
        ingest: { configured: !!env.INGEST_TOKEN },
        screenKey: !!(await getMeta(env, 'e:screen_key')),
        status: await statusBlock(env),
      });
    }
    if (m === 'PUT') {
      const body = await readBody(req);
      if (!body?.settings) return json({ error: 'invalid_body' }, 400);
      const s = await saveSettings(env, body.settings);
      await rebuild(env);
      return json({ ok: true, settings: s });
    }
  }

  if (path === '/api/energie/linky') {
    if (m === 'PUT') {
      const body = await readBody(req);
      const token = String(body?.token || '').trim();
      if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return json({ error: 'invalid_token' }, 400);
      const prm = String(body?.prm || '').replace(/\D/g, '') || prmFromToken(token);
      if (!prm || prm.length !== 14) return json({ error: 'invalid_prm' }, 400);
      await setMeta(env, 'e:linky_token', { token, prm, at: Date.now() });
      await setMeta(env, 'e:linky', {}); // repart de zéro : historique complet
      const job = syncAll(env, { force: true, budget: 20 }).catch((e) => console.error('linky first sync', String(e)));
      if (ctx?.waitUntil) ctx.waitUntil(job); else await job;
      return json({ ok: true, prm: prm.replace(/^(\d{4})\d+(\d{4})$/, '$1••••••$2'), expires: tokenExpiry(token) });
    }
    if (m === 'DELETE') {
      await env.DB.prepare("DELETE FROM meta WHERE key IN ('e:linky_token', 'e:linky')").run();
      return json({ ok: true });
    }
  }

  if (path === '/api/energie/screen-key') {
    if (m === 'POST') {
      const b = crypto.getRandomValues(new Uint8Array(18));
      const key = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      await setMeta(env, 'e:screen_key', await sha256(key));
      return json({ key });
    }
    if (m === 'DELETE') {
      await env.DB.prepare("DELETE FROM meta WHERE key = 'e:screen_key'").run();
      return json({ ok: true });
    }
  }

  return json({ error: 'not_found' }, 404);
}

/** Cron horaire */
export async function energieCron(env) {
  await syncAll(env, { budget: 8 });
}
