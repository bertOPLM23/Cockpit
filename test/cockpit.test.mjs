// Tests sans dépendance : `node --test test/`
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  passwordMatches, makeSessionCookie, checkSession, isLockedOut, recordFailure, recordSuccess, _resetLimiter, SESSION_SECONDS
} from '../src/auth.js';
import { summarize, subjectOf } from '../src/notion.js';
import { summarizePull, countDue, logicalDay } from '../src/cards.js';
import { occurrenceOf } from '../src/live.js';
import worker from '../src/worker.js';

const env = { APP_PASSWORD: 'phrase de passe de test, longue', SEMAINE_SUPABASE_KEY: 'x', SEMAINE_SUPABASE_URL: 'https://example.invalid' };
const req = (cookie) => new Request('https://c.test/api/today', { headers: cookie ? { Cookie: cookie } : {} });
const cookieValue = (setCookie) => setCookie.split(';')[0];

test('mot de passe : bon / mauvais / vide / trop long / non configuré', async () => {
  assert.equal(await passwordMatches(env, env.APP_PASSWORD), true);
  assert.equal(await passwordMatches(env, 'autre'), false);
  assert.equal(await passwordMatches(env, ''), false);
  assert.equal(await passwordMatches(env, 'a'.repeat(1000)), false);
  assert.equal(await passwordMatches({}, ''), false);
});

test('cookie : attributs, validité, falsification, expiration, changement de mot de passe', async () => {
  const sc = await makeSessionCookie(env);
  assert.match(sc, /^__Host-cockpit=v1\.\d+\.[A-Za-z0-9_-]{43}; Path=\/; Max-Age=15552000; HttpOnly; Secure; SameSite=Strict$/);
  assert.ok(SESSION_SECONDS >= 30 * 86400);
  const c = cookieValue(sc);
  assert.equal((await checkSession(req(c), env)).valid, true);
  assert.equal((await checkSession(req(c.slice(0, -2) + 'AA'), env)).valid, false);
  assert.equal((await checkSession(req(c.replace(/v1\.\d+/, 'v1.9999999999')), env)).valid, false);
  assert.equal((await checkSession(req(), env)).valid, false);
  assert.equal((await checkSession(req(c), { ...env, APP_PASSWORD: 'un autre mot de passe' })).valid, false);
  assert.equal((await checkSession(req(c), {})).valid, false);
  const old = cookieValue(await makeSessionCookie(env, Math.floor(Date.now() / 1000) - 40 * 86400));
  const r = await checkSession(req(old), env);
  assert.equal(r.valid, true); assert.equal(r.renew, true);
  const expired = cookieValue(await makeSessionCookie(env, Math.floor(Date.now() / 1000) - SESSION_SECONDS - 10));
  assert.equal((await checkSession(req(expired), env)).valid, false);
});

test('limitation des essais', () => {
  _resetLimiter();
  for (let i = 0; i < 4; i++) recordFailure('1.1.1.1', 1000);
  assert.equal(isLockedOut('1.1.1.1', 2000), false);
  recordFailure('1.1.1.1', 1000);
  assert.equal(isLockedOut('1.1.1.1', 2000), true);
  assert.equal(isLockedOut('2.2.2.2', 2000), false);
  assert.equal(isLockedOut('1.1.1.1', 1000 + 16 * 60e3), false); // fenêtre écoulée
  recordSuccess('1.1.1.1');
  _resetLimiter();
});

test('worker : health muet, données factices sans cookie, écritures refusées', async () => {
  const ctx = { waitUntil() {} };
  const h = await worker.fetch(new Request('https://c.test/api/health'), env, ctx);
  assert.deepEqual(await h.json(), { ok: true });
  const t = await (await worker.fetch(req(), env, ctx)).json();
  assert.equal(t.mode, 'demo');
  const bad = await worker.fetch(req('__Host-cockpit=v1.1.xxxx'), env, ctx);
  assert.equal((await bad.json()).mode, 'demo');
  const p = (path, init) => worker.fetch(new Request('https://c.test' + path, { method: 'POST', ...init }), env, ctx);
  assert.equal((await p('/api/check', { body: '{}' })).status, 403);                       // pas d'Origin
  assert.equal((await p('/api/check', { headers: { Origin: 'https://c.test' }, body: '{}' })).status, 401); // pas de session
  assert.equal((await worker.fetch(new Request('https://c.test/api/check'), env, ctx)).status, 405);
  assert.equal((await p('/api/login', { headers: { Origin: 'https://autre.test' }, body: 'password=x' })).status, 403);
});

test('connexion : bon mot de passe -> cookie ; mauvais -> pas de cookie', async () => {
  _resetLimiter();
  const ctx = { waitUntil() {} };
  const form = (pw) => ({ headers: { Origin: 'https://c.test', 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '9.9.9.9' }, body: 'password=' + encodeURIComponent(pw) });
  const ok = await worker.fetch(new Request('https://c.test/api/login', { method: 'POST', ...form(env.APP_PASSWORD) }), env, ctx);
  assert.equal(ok.status, 303); assert.equal(ok.headers.get('Location'), '/');
  assert.match(ok.headers.get('Set-Cookie'), /HttpOnly; Secure; SameSite=Strict/);
  const ko = await worker.fetch(new Request('https://c.test/api/login', { method: 'POST', ...form('faux') }), env, ctx);
  assert.equal(ko.headers.get('Location'), '/connexion?e=1'); assert.equal(ko.headers.get('Set-Cookie'), null);
  _resetLimiter();
});

test('coches : occurrence unique ou datée', () => {
  assert.equal(occurrenceOf({ recurring: false }, '2026-12-04'), '');
  assert.equal(occurrenceOf({ recurring: true }, '2026-12-04'), '2026-12-04');
});

const row = (ue, label, n, bien, maitrise) => ({ properties: {
  UE: { select: { name: ue } }, 'Étiquette': { select: { name: label } }, 'Matière': { title: [{ plain_text: label }] },
  'Nb cours': { type: 'formula', formula: { number: n } },
  Bien: { type: 'rollup', rollup: { number: bien } }, 'Maîtrisé': { type: 'rollup', rollup: { number: maitrise } }
} });

test('Notion : regroupement par matière du Cockpit', () => {
  assert.equal(subjectOf('Spé MED', 'Anat (med)'), null);
  assert.equal(subjectOf('OS', 'PC - BioPC'), null);
  assert.equal(subjectOf('Anglais', 'Anglais'), null);
  assert.equal(subjectOf('OS', 'Chimie - BioCh'), 'bioch');
  const out = summarize([
    row('OS', 'Anat (OS)', 15, 3, 3), row('TC', 'Anat (TC)', 10, 2, 2), row('Spé MED', 'Anat (med)', 5, 5, 0),
    row('TC', 'BioMol', 13, 5, 5), row('Maths', 'Logique', 3, 1, 0), row('Maths', 'Suites numériques', 5, 2, 1),
    row('Maths', 'Algèbre linéaire', 0, 0, 0), row('TC', 'SHS', 0, 0, 0)
  ]);
  assert.deepEqual(out.map((s) => [s.key, s.percent]), [['ana', 40], ['biomol', 77], ['maths', 50]]);
});

test('cartes : règle « à revoir » et plafond J-8', () => {
  const T = logicalDay(new Date('2026-12-04T10:00:00Z'));
  const exam = logicalDay(new Date('2026-12-16T10:00:00Z'));
  const pull = { nodes: [
    { id: 'f1', k: 'f', xd: exam }, { id: 'opt', k: 'opt' },
    { id: 'p1', k: 'fc', p: 'f1', items: [{ d: T - 1 }, { d: T }, { d: T + 3 }, {}] },
    { id: 'p2', k: 'qcm', p: 'racine', items: [{ d: T }, { d: T + 1 }] },
    { id: 'p3', k: 'fc', p: 'f1', x: true, items: [{ d: T }] }
  ] };
  const s = summarizePull(pull);
  assert.equal(countDue(s, T), 3);                 // p1 : 2 ; p2 : 1 ; p3 supprimé ; nouvelles cartes ignorées
  assert.equal(countDue(s, exam - 8), 3 + 2);      // J-8 : p1 (sous l'examen) compte toutes ses cartes vues (3) ; p2 : 2 échues
  assert.equal(countDue(s, exam - 8) >= countDue(s, T), true);
  assert.equal(countDue(s, exam + 1), 5);          // examen passé : règle simple (d ≤ aujourd'hui)
});

test('jour logique : la journée change à 4 h (Paris)', () => {
  assert.equal(logicalDay(new Date('2026-12-04T02:30:00Z')), logicalDay(new Date('2026-12-03T12:00:00Z'))); // 3 h 30 à Paris
  assert.equal(logicalDay(new Date('2026-12-04T03:30:00Z')), logicalDay(new Date('2026-12-04T12:00:00Z'))); // 4 h 30
});
