// Worker « cockpit » : sert /api/* ; les pages statiques de public/ sont servies
// directement par Cloudflare (voir `assets.run_worker_first` dans wrangler.jsonc).
//
// Règle de sûreté : les données réelles ne sortent que si, ensemble,
//   1. les secrets nécessaires sont renseignés (clé Supabase, APP_PASSWORD), ET
//   2. la requête porte un cookie de session valide (obtenu avec le mot de passe).
// Sinon : données factices. /api/health ne révèle rien.
import { DEMO } from './demo.js';
import {
  authConfigured, passwordMatches, makeSessionCookie, clearSessionCookie, checkSession,
  isLockedOut, recordFailure, recordSuccess
} from './auth.js';
import { liveBase, readChecks, setCheck, parisDate } from './live.js';
import { notionConfigured, liveSubjects } from './notion.js';
import { cardsConfigured, revVersion, pullSummary, countDue, logicalDay, REV_SITE_URL } from './cards.js';

const BASE_TTL = 120;      // planning
const SUBJECTS_TTL = 600;  // Notion
const REV_TTL = 86400;     // résumé de « rev. » (invalidé par le numéro de version)
const FAIL_DELAY_MS = 800; // ralentit chaque essai raté

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    }, extra || {})
  });
}

function redirect(location, cookie) {
  const headers = { Location: location, 'Cache-Control': 'no-store' };
  if (cookie) headers['Set-Cookie'] = cookie;
  return new Response(null, { status: 303, headers: headers });
}

function liveConfigured(env) {
  return !!(env.SEMAINE_SUPABASE_KEY && env.SEMAINE_SUPABASE_URL && authConfigured(env));
}

// Les écritures et la connexion n'acceptent que des requêtes venues de la page elle-même.
function sameOrigin(request, url) { return request.headers.get('Origin') === url.origin; }

async function smallBody(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > 4096) throw new Error('trop gros');
  const text = await request.text();
  if (text.length > 4096) throw new Error('trop gros');
  return text;
}

// Cache API (par centre de données) : un échec de cache ne doit jamais casser la réponse.
async function cached(ctx, url, name, ttl, bypass, produce) {
  const cache = caches.default;
  const key = new Request(url.origin + '/__cache/' + name);
  if (!bypass) {
    try { const hit = await cache.match(key); if (hit) return await hit.json(); } catch (e) {}
  }
  const value = await produce();
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + ttl }
  })).catch(function () {}));
  return value;
}

// --- Connexion / déconnexion ---------------------------------------------------

async function login(request, env, url) {
  if (request.headers.get('Origin') && !sameOrigin(request, url)) return json({ error: 'refuse' }, 403);
  const ip = request.headers.get('CF-Connecting-IP') || 'inconnue';
  if (isLockedOut(ip)) return redirect('/connexion?e=2');
  let password = '';
  try { password = new URLSearchParams(await smallBody(request)).get('password') || ''; } catch (e) { password = ''; }
  if (await passwordMatches(env, password)) {
    recordSuccess(ip);
    return redirect('/', await makeSessionCookie(env));
  }
  recordFailure(ip);
  await new Promise(function (resolve) { setTimeout(resolve, FAIL_DELAY_MS); });
  return redirect('/connexion?e=1'); // même réponse si APP_PASSWORD n'est pas configuré
}

function logout(request, url) {
  if (!sameOrigin(request, url)) return json({ error: 'refuse' }, 403);
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
}

// --- Données -------------------------------------------------------------------

async function subjectsStatus(env, ctx, url, refresh) {
  if (!notionConfigured(env)) return { status: 'non_configure', value: [] };
  try {
    return { status: 'ok', value: await cached(ctx, url, 'subjects', SUBJECTS_TTL, refresh, function () { return liveSubjects(env); }) };
  } catch (e) { return { status: 'indisponible', value: [] }; }
}

async function cardsStatus(env, ctx, url, now) {
  if (!cardsConfigured(env)) return { status: 'non_configure', value: null };
  try {
    const ver = await revVersion(env);
    if (!ver) return { status: 'indisponible', value: null };
    let summary = null;
    const cache = caches.default;
    const key = new Request(url.origin + '/__cache/rev');
    try { const hit = await cache.match(key); if (hit) { const j = await hit.json(); if (j.ver === ver) summary = j.summary; } } catch (e) {}
    if (!summary) {
      summary = await pullSummary(env);
      ctx.waitUntil(cache.put(key, new Response(JSON.stringify({ ver: ver, summary: summary }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + REV_TTL }
      })).catch(function () {}));
    }
    return { status: 'ok', value: { due: countDue(summary, logicalDay(now)), url: REV_SITE_URL } };
  } catch (e) { return { status: 'indisponible', value: null }; }
}

async function checksStatus(env, base) {
  try { return { status: 'ok', done: await readChecks(env, base.items, base.date) }; }
  catch (e) { return { status: 'indisponible', done: new Set() }; }
}

async function today(request, env, ctx) {
  const session = await checkSession(request, env);
  if (!liveConfigured(env) || !session.valid) return json(Object.assign({ mode: 'demo' }, DEMO));
  const url = new URL(request.url);
  const refresh = url.searchParams.has('refresh');
  const now = new Date();
  let base;
  try {
    base = await cached(ctx, url, 'base-' + parisDate(now), BASE_TTL, refresh, function () { return liveBase(env, now); });
  } catch (e) {
    return json({ error: 'source_indisponible' }, 502); // aucun détail
  }
  const [checks, subjects, cards] = await Promise.all([
    checksStatus(env, base), subjectsStatus(env, ctx, url, refresh), cardsStatus(env, ctx, url, now)
  ]);
  const data = {
    mode: 'live',
    generatedAt: now.toISOString(),
    examDate: base.examDate,
    today: base.items.map(function (x) {
      return { id: x.id, time: x.allday ? 'Journée' : x.time, title: x.title, subject: x.subject, label: x.label, done: checks.done.has(x.id) };
    }),
    subjects: subjects.value,
    cards: cards.value,
    nextWeek: base.nextWeek,
    status: { checks: checks.status, subjects: subjects.status, cards: cards.status }
  };
  return json(data, 200, session.renew ? { 'Set-Cookie': await makeSessionCookie(env) } : {});
}

// Coche / décoche un élément du jour. Écrit uniquement dans cockpit_checks.
async function check(request, env, ctx, url) {
  if (!sameOrigin(request, url)) return json({ error: 'refuse' }, 403);
  const session = await checkSession(request, env);
  if (!liveConfigured(env) || !session.valid) return json({ error: 'non_autorise' }, 401);
  let body;
  try { body = JSON.parse(await smallBody(request)); } catch (e) { return json({ error: 'requete_invalide' }, 400); }
  if (!body || typeof body.id !== 'string' || body.id.length > 600 || typeof body.done !== 'boolean') {
    return json({ error: 'requete_invalide' }, 400);
  }
  try {
    const now = new Date();
    const base = await cached(ctx, url, 'base-' + parisDate(now), BASE_TTL, false, function () { return liveBase(env, now); });
    const item = base.items.find(function (x) { return x.id === body.id; }); // seuls les éléments du jour sont cochables
    if (!item) return json({ error: 'introuvable' }, 404);
    await setCheck(env, item, base.date, body.done);
    return json({ ok: true, id: item.id, done: body.done });
  } catch (e) {
    return json({ error: 'ecriture_impossible' }, 502); // aucun détail
  }
}

const ROUTES = {
  '/api/health': { methods: ['GET', 'HEAD'] },
  '/api/today': { methods: ['GET', 'HEAD'] },
  '/api/login': { methods: ['POST'] },
  '/api/logout': { methods: ['POST'] },
  '/api/check': { methods: ['POST'] }
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const route = ROUTES[url.pathname];
    if (!route) return json({ error: 'introuvable' }, 404);
    if (route.methods.indexOf(request.method) === -1) {
      return json({ error: 'methode_non_autorisee' }, 405, { Allow: route.methods.join(', ') });
    }
    switch (url.pathname) {
      case '/api/health': return json({ ok: true });
      case '/api/today': return today(request, env, ctx);
      case '/api/login': return login(request, env, url);
      case '/api/logout': return logout(request, url);
      default: return check(request, env, ctx, url);
    }
  }
};
