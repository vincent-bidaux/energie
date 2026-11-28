import { json, requestCode, verifyCode, logout, currentUser, prefs, deleteAccount } from './auth.js';
import { run, buildSnapshot, getMeta } from './ingest.js';
import { LABEL, addDays, parisNow, activeTempoDate, tempoPeriod, seasonStart, FROM_CHAR, diffDays } from './rules.js';
import { tariffAt, TARIFFS } from './tariffs.js';
import { FORECAST_SOURCES } from './sources.js';
import { ics } from './ics.js';
import { MODEL } from './model.js';
import { energieApi, energieCron } from './energie/api.js';

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS' };
const pub = (data, maxAge = 60) => json(data, 200, { ...CORS, 'cache-control': `public, max-age=${maxAge}` });

async function snapshot(env) {
  const s = await getMeta(env, 'snapshot');
  return s ? JSON.parse(s) : buildSnapshot(env);
}

function colorOn(snap, date) {
  if (snap.official[date]) return snap.official[date];
  const season = snap.seasons.find((s) => date >= seasonStart(s.id) && date <= `${s.id.slice(5)}-08-31`);
  if (!season) return null;
  return FROM_CHAR[season.str[diffDays(seasonStart(season.id), date)]] || null;
}

/** Bloc « maintenant » : couleur du jour, de demain, période et prix en cours */
function nowBlock(snap) {
  const paris = parisNow();
  const today = paris.date, tomorrow = addDays(today, 1);
  const active = activeTempoDate(paris);
  const activeColor = colorOn(snap, active);
  const period = tempoPeriod(paris.hour);
  const tariff = tariffAt(active);
  let nextChange;
  if (period === 'HP') nextChange = `${today}T22:00`;
  else nextChange = paris.hour >= 22 ? `${tomorrow}T06:00` : `${today}T06:00`;
  const fc = snap.forecast.find((f) => f.date === tomorrow);
  const todayColor = colorOn(snap, today), tomorrowColor = colorOn(snap, tomorrow);
  return {
    date: today,
    time: `${String(paris.hour).padStart(2, '0')}:${String(paris.minute).padStart(2, '0')}`,
    today: { date: today, color: todayColor, label: LABEL[todayColor] || null, pp: snap.pp[today] ?? null },
    tomorrow: {
      date: tomorrow,
      color: tomorrowColor,
      label: LABEL[tomorrowColor] || null,
      publishedAt: tomorrowColor ? snap.tomorrowPublishedAt : null,
      pp: snap.pp[tomorrow] ?? null,
      forecast: !tomorrowColor && fc ? { color: fc.color, p: fc.p, basis: fc.basis } : null,
    },
    current: {
      tempoDate: active,
      color: activeColor,
      period,
      price: activeColor ? tariff[activeColor][period] : null,
      nextChange,
    },
    remaining: snap.seasons.at(-1)?.counts?.remaining || null,
  };
}

function seasonPayload(s) {
  const days = {};
  for (let i = 0; i < s.str.length; i++) { const c = FROM_CHAR[s.str[i]]; if (c) days[addDays(seasonStart(s.id), i)] = c; }
  return { id: s.id, complete: s.complete, counts: s.counts, facts: s.facts, days };
}

const META = {
  sources: {
    official: { name: 'RTE — Portail Services', url: 'https://www.services-rte.com/fr/visualisez-les-donnees-publiees-par-rte/calendrier-des-offres-de-fourniture-de-type-tempo.html' },
    pp: { name: 'RTE — Signaux PP', url: 'https://www.services-rte.com/fr/visualisez-les-donnees-publiees-par-rte/signaux-pp.html' },
    fallback: { name: 'Jour Tempo (RTE, via Jour Tempo)', url: 'https://jourtempo.fr/api/' },
    forecasts: Object.fromEntries(Object.entries(FORECAST_SOURCES).map(([k, v]) => [k, { name: v.name, url: v.url, license: v.license, weight: v.weightLabel }])),
  },
  tariffs: TARIFFS,
  model: { version: MODEL.version, trainedThrough: MODEL.trainedThrough, skill: MODEL.skill },
};

async function api(req, env, url, ctx) {
  const path = url.pathname.replace(/\/+$/, '');
  const m = req.method;
  if (m === 'OPTIONS') return new Response(null, { headers: { ...CORS, 'access-control-max-age': '86400' } });

  // Écriture : même origine uniquement
  if (m !== 'GET' && m !== 'HEAD') {
    const origin = req.headers.get('origin');
    if (origin && origin !== env.APP_ORIGIN && origin !== url.origin) return json({ error: 'forbidden' }, 403);
  }

  // Tableau de bord énergie
  if (path.startsWith('/api/energie/')) {
    const r = await energieApi(req, env, url, ctx);
    if (r) return r;
  }

  if (path === '/api/v1/app' && m === 'GET') {
    const snap = await snapshot(env);
    return pub({ ...snap, now: nowBlock(snap), meta: META }, 60);
  }
  if (path === '/api/v1/now' && m === 'GET') {
    const n = nowBlock(await snapshot(env));
    if (url.searchParams.get('format') === 'txt') {
      const line = [n.today.color || 'UNKNOWN', n.tomorrow.color || 'UNKNOWN', n.current.period, n.current.color || 'UNKNOWN', n.current.price ?? ''].join(';');
      return new Response(`${line}\n`, { headers: { ...CORS, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=60' } });
    }
    return pub(n, 60);
  }
  if (path === '/api/v1/forecast' && m === 'GET') {
    const snap = await snapshot(env);
    const today = parisNow().date;
    return pub({ generated_at: snap.generated_at, days: snap.forecast.filter((f) => f.date > today), trend: snap.trend, sources: META.sources.forecasts }, 300);
  }
  const sm = path.match(/^\/api\/v1\/season(?:\/(\d{4}-\d{4}))?$/);
  if (sm && m === 'GET') {
    const snap = await snapshot(env);
    const s = sm[1] ? snap.seasons.find((x) => x.id === sm[1]) : snap.seasons.at(-1);
    return s ? pub(seasonPayload(s), 300) : json({ error: 'not_found' }, 404, CORS);
  }
  if (path === '/api/v1/seasons' && m === 'GET') {
    const snap = await snapshot(env);
    return pub({ seasons: snap.seasons.map(({ id, complete, counts, facts }) => ({ id, complete, counts, facts })) }, 3600);
  }
  if ((path === '/api/v1/calendar.ics' || path === '/calendar.ics') && m === 'GET') {
    const snap = await snapshot(env);
    return new Response(ics(snap, { forecast: url.searchParams.get('previsions') !== '0', origin: env.APP_ORIGIN }), {
      headers: { ...CORS, 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'public, max-age=900', 'content-disposition': 'inline; filename="tempo.ics"' },
    });
  }

  // Comptes
  if (path === '/api/auth/request' && m === 'POST') return requestCode(req, env);
  if (path === '/api/auth/verify' && m === 'POST') return verifyCode(req, env);
  if (path === '/api/auth/logout' && m === 'POST') return logout(req, env);
  if (path === '/api/me') {
    const u = await currentUser(req, env);
    if (!u) return json({ error: 'unauthorized' }, 401);
    if (m === 'GET') return json({ user: { email: u.email } });
    if (m === 'DELETE') return deleteAccount(req, env, u);
  }
  if (path === '/api/prefs') {
    const u = await currentUser(req, env);
    if (!u) return json({ error: 'unauthorized' }, 401);
    return prefs(req, env, u);
  }

  // Administration : récupération de données météo (Open-Meteo uniquement) pour l'entraînement du modèle
  if (path === '/api/admin/fetch' && m === 'GET') {
    const tok = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    if (!env.ADMIN_TOKEN || tok !== env.ADMIN_TOKEN) return json({ error: 'unauthorized' }, 401);
    let target;
    try { target = new URL(url.searchParams.get('url') || ''); } catch { return json({ error: 'bad_url' }, 400); }
    if (target.protocol !== 'https:' || !/(^|\.)open-meteo\.com$/.test(target.hostname)) return json({ error: 'forbidden_host' }, 400);
    const r = await fetch(target, { headers: { 'user-agent': 'tempo.abpq.cc' } });
    return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
  }

  // Administration : relance manuelle de l'ingestion
  if (path === '/api/admin/run' && m === 'POST') {
    const tok = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    if (!env.ADMIN_TOKEN || tok !== env.ADMIN_TOKEN) return json({ error: 'unauthorized' }, 401);
    if (url.searchParams.get('model') === '1') await env.DB.prepare("DELETE FROM meta WHERE key = 'model_run_at'").run();
    const snap = await run(env, { full: true });
    return json({ ok: true, seasons: snap?.seasons.map((s) => [s.id, s.str.length, s.complete]), status: snap?.status });
  }
  return json({ error: 'not_found' }, 404);
}

// Ancien domaine : l'app Tempo vit désormais sous energie.abpq.cc/tempo/.
// L'API et le calendrier restent servis tels quels pour les intégrations existantes.
const LEGACY_HOSTS = new Set(['tempo.abpq.cc']);

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const isApi = url.pathname.startsWith('/api/') || url.pathname === '/calendar.ics';
    if (isApi) {
      try { return await api(req, env, url, ctx); } catch (e) {
        console.error(String(e?.stack || e));
        return json({ error: 'server_error' }, 500);
      }
    }
    const origin = env.APP_ORIGIN || url.origin;
    if (LEGACY_HOSTS.has(url.hostname)) {
      const rest = url.pathname === '/' || url.pathname === '/index.html' ? '' : url.pathname.replace(/^\/(tempo\/)?/, '');
      return Response.redirect(`${origin}/tempo/${rest}${url.search}`, 301);
    }
    if (url.pathname === '/' || url.pathname === '/index.html') return Response.redirect(`${url.origin}/dashboard/`, 302);
    return env.ASSETS.fetch(req);
  },
  async scheduled(event, env, ctx) {
    // "*/5 8-11 * * *" : guette la publication de demain ; "7 * * * *" : rafraîchissement complet
    const full = event.cron !== '*/5 8-11 * * *';
    ctx.waitUntil(run(env, { full }).catch((e) => console.error('cron', String(e?.stack || e))));
    // Tableau de bord énergie : Linky, météo, recalcul (une fois par heure)
    if (full) ctx.waitUntil(energieCron(env).catch((e) => console.error('cron energie', String(e?.stack || e))));
  },
};
