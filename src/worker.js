// Worker « cockpit » : sert /api/* ; les pages statiques de public/ sont servies
// directement par Cloudflare (voir `assets.run_worker_first` dans wrangler.jsonc).
//
// Règle de sûreté : les données réelles ne sortent que si, ensemble,
//   1. les secrets sont renseignés (clé Supabase, équipe et AUD d'Access), ET
//   2. la requête porte un jeton Cloudflare Access valide.
// Sinon : données factices. /api/health ne révèle rien.
import { DEMO } from './demo.js';
import { verifyAccess } from './access.js';
import { liveToday } from './live.js';

const CACHE_SECONDS = 120;

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }, extra || {})
  });
}

function liveConfigured(env) {
  return !!(env.SEMAINE_SUPABASE_KEY && env.SEMAINE_SUPABASE_URL && env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD);
}

async function today(request, env, ctx) {
  if (!(liveConfigured(env) && await verifyAccess(request, env))) {
    return json(Object.assign({ mode: 'demo' }, DEMO));
  }
  const url = new URL(request.url);
  const cache = caches.default;
  const cacheKey = new Request(url.origin + '/__cache/today');
  if (!url.searchParams.has('refresh')) {
    const hit = await cache.match(cacheKey);
    if (hit) return json(await hit.json());
  }
  try {
    const data = Object.assign({ mode: 'live' }, await liveToday(env, new Date()));
    ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + CACHE_SECONDS }
    })));
    return json(data);
  } catch (e) {
    return json({ error: 'source_indisponible' }, 502); // aucun détail
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return json({ error: 'methode_non_autorisee' }, 405, { Allow: 'GET, HEAD' });
    }
    if (url.pathname === '/api/health') return json({ ok: true });
    if (url.pathname === '/api/today') return today(request, env, ctx);
    return json({ error: 'introuvable' }, 404);
  }
};
