// Vérification du jeton Cloudflare Access (en-tête Cf-Access-Jwt-Assertion).
// Sert de seconde barrière : même si les secrets sont saisis avant qu'Access
// soit en place, aucune donnée réelle ne sort sans un jeton Access valide.
// Aucune bibliothèque : WebCrypto uniquement.

let certCache = { team: '', at: 0, keys: null };

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function b64urlToJson(s) { return JSON.parse(new TextDecoder().decode(b64urlToBytes(s))); }

// Accepte « monequipe » ou « monequipe.cloudflareaccess.com » (avec ou sans https://).
export function normalizeTeam(raw) {
  const t = String(raw || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!/^[a-z0-9-]+(\.cloudflareaccess\.com)?$/.test(t)) return null;
  return t.endsWith('.cloudflareaccess.com') ? t : t + '.cloudflareaccess.com';
}

async function getKeys(team) {
  const now = Date.now();
  if (certCache.keys && certCache.team === team && now - certCache.at < 3600e3) return certCache.keys;
  const r = await fetch('https://' + team + '/cdn-cgi/access/certs');
  if (!r.ok) throw new Error('certs');
  const j = await r.json();
  certCache = { team, at: now, keys: j.keys || [] };
  return certCache.keys;
}

export async function verifyAccess(request, env) {
  try {
    const team = normalizeTeam(env.ACCESS_TEAM_DOMAIN);
    const aud = String(env.ACCESS_AUD || '').trim();
    const jwt = request.headers.get('Cf-Access-Jwt-Assertion');
    if (!team || !aud || !jwt) return false;
    const parts = jwt.split('.');
    if (parts.length !== 3) return false;
    const header = b64urlToJson(parts[0]);
    const payload = b64urlToJson(parts[1]);
    if (header.alg !== 'RS256') return false;
    const jwk = (await getKeys(team)).find(function (k) { return k.kid === header.kid; });
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]),
      new TextEncoder().encode(parts[0] + '.' + parts[1]));
    if (!ok) return false;
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp < now) return false;
    if (typeof payload.nbf === 'number' && payload.nbf > now + 60) return false;
    if (payload.iss !== 'https://' + team) return false;
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    return auds.indexOf(aud) !== -1;
  } catch (e) {
    return false;
  }
}
