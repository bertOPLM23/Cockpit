// Accès par mot de passe (remplace Cloudflare Access).
//
// - Le secret APP_PASSWORD est saisi dans Cloudflare ; il n'est jamais dans le dépôt.
// - Un cookie de session signé (HMAC-SHA-256) est posé après une saisie correcte.
//   La clé de signature est dérivée de APP_PASSWORD (HKDF) : changer le mot de passe
//   invalide toutes les sessions en cours.
// - Le cookie est HttpOnly, Secure, SameSite=Strict, valable 180 jours, renouvelé à l'usage.
// - Comparaison du mot de passe à temps constant ; essais limités par IP (en mémoire, voir
//   les limites expliquées dans PLAN.md : sans stockage partagé, la limite est approximative).
// Aucune bibliothèque : WebCrypto uniquement.

const COOKIE = '__Host-cockpit';
export const SESSION_SECONDS = 180 * 86400;
const RENEW_AFTER_SECONDS = 7 * 86400; // on ré-émet le cookie s'il a plus de 7 jours
const MAX_PASSWORD_LENGTH = 256;
const enc = new TextEncoder();

function b64url(bytes) {
  let s = '';
  bytes.forEach(function (b) { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function authConfigured(env) {
  return typeof env.APP_PASSWORD === 'string' && env.APP_PASSWORD.length > 0;
}

// Clé HMAC dérivée du mot de passe (mise en cache pour la durée de vie de l'isolat).
let keyCache = { pw: '', key: null };
async function sessionKey(env) {
  const pw = String(env.APP_PASSWORD);
  if (keyCache.key && keyCache.pw === pw) return keyCache.key;
  const ikm = await crypto.subtle.importKey('raw', enc.encode(pw), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('cockpit-salt-v1'), info: enc.encode('cockpit-session-cookie-v1') },
    ikm, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  keyCache = { pw: pw, key: key };
  return key;
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

// Comparaison à temps constant : on compare les empreintes SHA-256 (longueur fixe),
// octet par octet, sans sortie anticipée.
export async function passwordMatches(env, candidate) {
  if (!authConfigured(env) || typeof candidate !== 'string' || candidate.length > MAX_PASSWORD_LENGTH) {
    // même coût de calcul dans tous les cas
    await sha256(String(candidate).slice(0, MAX_PASSWORD_LENGTH));
    return false;
  }
  const a = await sha256(String(env.APP_PASSWORD));
  const b = await sha256(candidate);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// --- Cookie de session ---------------------------------------------------------

export async function makeSessionCookie(env, nowSeconds) {
  const exp = (nowSeconds || Math.floor(Date.now() / 1000)) + SESSION_SECONDS;
  const payload = 'v1.' + exp;
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await sessionKey(env), enc.encode(payload)));
  return COOKIE + '=' + payload + '.' + b64url(sig) +
    '; Path=/; Max-Age=' + SESSION_SECONDS + '; HttpOnly; Secure; SameSite=Strict';
}

export function clearSessionCookie() {
  return COOKIE + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict';
}

function readCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  const parts = header.split(';');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].trim();
    if (p.indexOf(name + '=') === 0) return p.slice(name.length + 1);
  }
  return '';
}

// Renvoie { valid, renew } : renew = true si le cookie mérite d'être ré-émis.
export async function checkSession(request, env, nowSeconds) {
  const none = { valid: false, renew: false };
  try {
    if (!authConfigured(env)) return none;
    const raw = readCookie(request, COOKIE);
    const m = /^v1\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(raw);
    if (!m) return none;
    const exp = Number(m[1]);
    const now = nowSeconds || Math.floor(Date.now() / 1000);
    if (exp <= now || exp > now + SESSION_SECONDS + 60) return none;
    const ok = await crypto.subtle.verify('HMAC', await sessionKey(env), b64urlToBytes(m[2]), enc.encode('v1.' + m[1]));
    if (!ok) return none;
    return { valid: true, renew: exp - now < SESSION_SECONDS - RENEW_AFTER_SECONDS };
  } catch (e) {
    return none;
  }
}

// --- Limitation des essais -----------------------------------------------------
// En mémoire, par isolat Worker : pas de stockage partagé. Un isolat peut être recyclé
// à tout moment et Cloudflare en utilise plusieurs (par région, voire en parallèle) :
// un attaquant peut donc contourner la limite en répartissant ses essais. Elle freine
// les essais maladroits ou répétés depuis une même adresse, pas une attaque déterminée :
// la vraie protection est un mot de passe long (voir PLAN.md).

const WINDOW_MS = 15 * 60e3;
const MAX_FAILS_PER_IP = 5;
const MAX_FAILS_GLOBAL = 60;
const MAX_TRACKED = 500;
const fails = new Map(); // ip -> { n, since }
let globalFails = { n: 0, since: 0 };

function fresh(entry, now) { return entry && now - entry.since < WINDOW_MS; }

export function isLockedOut(ip, now) {
  now = now || Date.now();
  const e = fails.get(ip);
  if (fresh(e, now) && e.n >= MAX_FAILS_PER_IP) return true;
  return fresh(globalFails, now) && globalFails.n >= MAX_FAILS_GLOBAL;
}

export function recordFailure(ip, now) {
  now = now || Date.now();
  let e = fails.get(ip);
  if (!fresh(e, now)) e = { n: 0, since: now };
  e.n++;
  fails.set(ip, e);
  if (!fresh(globalFails, now)) globalFails = { n: 0, since: now };
  globalFails.n++;
  if (fails.size > MAX_TRACKED) { // purge des entrées périmées, puis des plus anciennes
    fails.forEach(function (v, k) { if (!fresh(v, now)) fails.delete(k); });
    while (fails.size > MAX_TRACKED) fails.delete(fails.keys().next().value);
  }
}

export function recordSuccess(ip) { fails.delete(ip); }

// Pour les tests.
export function _resetLimiter() { fails.clear(); globalFails = { n: 0, since: 0 }; }
