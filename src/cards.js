// Compteur de cartes à réviser, d'après « rev. » — lecture seule.
// Le Worker n'appelle que revis_n_ver puis revis_n_pull (jamais une fonction d'écriture).
// On ne garde que des comptes : jamais le contenu des cartes.
//
// Règle (voir PLAN.md) : carte à revoir si sa date de prochaine révision `d` existe et est
// ≤ aujourd'hui (jour logique : Paris, la journée change à 4 h). À partir de J-8 de l'examen
// qui concerne le paquet, l'app ramène toutes les cartes déjà vues à « disponible » : on compte
// donc toutes les cartes qui ont un `d`.

export const REV_SITE_URL = 'https://revision-id.pages.dev';
const EXAM_CAP_DAYS = 8;

export function cardsConfigured(env) {
  return !!(env.REV_SUPABASE_URL && env.REV_SUPABASE_KEY && /^[0-9a-f]{64}$/.test(String(env.REV_CODE_HASH || '').trim()));
}

// Numéro du jour logique, comme l'app : heure de Paris moins 4 h, en jours entiers.
export function logicalDay(now) {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).forEach(function (x) { p[x.type] = x.value; });
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.floor((wall - 4 * 3600e3) / 864e5);
}

async function rpc(env, fn, body) {
  const key = String(env.REV_SUPABASE_KEY).trim();
  const r = await fetch(String(env.REV_SUPABASE_URL).replace(/\/+$/, '') + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error('rev ' + r.status);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

// Numéro de version de l'espace, ou null s'il est inconnu/vide.
export async function revVersion(env) {
  const v = await rpc(env, 'revis_n_ver', { p_hash: String(env.REV_CODE_HASH).trim() });
  return v == null || String(v) === '0' ? null : String(v);
}

// Transforme la réponse de revis_n_pull en résumé compact : par paquet, les dates des
// cartes vues (histogramme) et les dates d'examen des dossiers parents (du plus proche au plus lointain).
export function summarizePull(pull) {
  const nodes = ((pull && pull.nodes) || []).filter(function (n) { return n && !n.x; });
  const byId = new Map(nodes.map(function (n) { return [String(n.id), n]; }));
  const opt = byId.get('opt');
  const packs = [];
  nodes.forEach(function (n) {
    if ((n.k !== 'fc' && n.k !== 'qcm') || !Array.isArray(n.items)) return;
    const hist = {};
    let seen = 0;
    n.items.forEach(function (i) {
      if (i && typeof i.d === 'number') { hist[i.d] = (hist[i.d] || 0) + 1; seen++; }
    });
    if (!seen) return;
    const xds = [];
    const guard = new Set();
    for (let f = n.p != null ? byId.get(String(n.p)) : null; f && !guard.has(f.id); f = f.p != null ? byId.get(String(f.p)) : null) {
      guard.add(f.id);
      if (f.k === 'f' && typeof f.xd === 'number') xds.push(f.xd);
    }
    if (opt && typeof opt.xd === 'number') xds.push(opt.xd);
    packs.push({ seen: seen, hist: hist, xds: xds });
  });
  return { packs: packs };
}

// Nombre de cartes à revoir pour le jour logique `today`.
export function countDue(summary, today) {
  let due = 0;
  summary.packs.forEach(function (p) {
    const xd = p.xds.find(function (x) { return x >= today; }); // examen actif le plus proche
    if (xd != null && today >= xd - EXAM_CAP_DAYS) { due += p.seen; return; }
    Object.keys(p.hist).forEach(function (d) { if (+d <= today) due += p.hist[d]; });
  });
  return due;
}

export async function pullSummary(env) {
  return summarizePull(await rpc(env, 'revis_n_pull', { p_hash: String(env.REV_CODE_HASH).trim(), p_since: 0 }));
}
