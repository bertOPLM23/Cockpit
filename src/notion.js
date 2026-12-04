// Avancement par matière : lecture seule de la base « Matières » de la page Notion « Lock In ».
// Uniquement des requêtes GET sur /blocks/.../children et POST sur /databases/.../query
// (une requête de lecture chez Notion). Aucune écriture.
//
// Pourcentage = (Bien + Maîtrisé) / Nb cours, recalculé ici à partir des cumuls de la base :
// l'API ne donne pas accès au code de la formule « % Bien + Maîtrisé » (voir PLAN.md).

const API = 'https://api.notion.com/v1/';
const VERSION = '2022-06-28';
const DB_TITLE = 'Matières';
const MAX_BLOCK_CALLS = 40;

const SUBJECTS = [
  { key: 'ana', name: 'Anatomie' },
  { key: 'bioch', name: 'BioCh' },
  { key: 'biocell', name: 'BioCell' },
  { key: 'biomol', name: 'Biomol' },
  { key: 'histo', name: 'Histo-embryo' },
  { key: 'physio', name: 'Physiologie' },
  { key: 'shs', name: 'SHS' },
  { key: 'maths', name: 'Maths' }
];

async function notion(env, method, path, body) {
  const r = await fetch(API + path, {
    method: method,
    headers: Object.assign({
      Authorization: 'Bearer ' + String(env.NOTION_TOKEN).trim(),
      'Notion-Version': VERSION
    }, body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  if (!r.ok) throw new Error('notion ' + r.status);
  return r.json();
}

// Cherche la base « Matières » sous la page (elle est dans un bloc repliable, puis des colonnes).
async function findDatabase(env, pageId) {
  const queue = [pageId];
  let calls = 0;
  while (queue.length && calls < MAX_BLOCK_CALLS) {
    const id = queue.shift();
    let cursor = '';
    do {
      calls++;
      const res = await notion(env, 'GET', 'blocks/' + encodeURIComponent(id) + '/children?page_size=100' +
        (cursor ? '&start_cursor=' + encodeURIComponent(cursor) : ''));
      for (const b of res.results || []) {
        if (b.type === 'child_database' && b.child_database && b.child_database.title === DB_TITLE) return b.id;
        if (b.has_children && b.type !== 'child_database' && b.type !== 'child_page') queue.push(b.id);
      }
      cursor = res.has_more ? res.next_cursor : '';
    } while (cursor && calls < MAX_BLOCK_CALLS);
  }
  throw new Error('base introuvable');
}

async function queryAll(env, dbId) {
  const rows = [];
  let cursor = '';
  for (let i = 0; i < 5; i++) {
    const res = await notion(env, 'POST', 'databases/' + encodeURIComponent(dbId) + '/query',
      Object.assign({ page_size: 100 }, cursor ? { start_cursor: cursor } : {}));
    rows.push.apply(rows, res.results || []);
    if (!res.has_more) break;
    cursor = res.next_cursor;
  }
  return rows;
}

function num(prop) {
  if (!prop) return 0;
  const v = prop.type === 'rollup' ? (prop.rollup && prop.rollup.number)
    : prop.type === 'formula' ? (prop.formula && prop.formula.number)
    : prop.type === 'number' ? prop.number : 0;
  return typeof v === 'number' && isFinite(v) ? v : 0;
}
function sel(prop) { return prop && prop.select ? prop.select.name || '' : ''; }
function title(prop) { return prop && prop.title ? prop.title.map(function (t) { return t.plain_text; }).join('') : ''; }

// Clé de matière du Cockpit pour une ligne de la base ; null = non affichée
// (Anglais, PC - BioPC, lignes « Spé MED »).
export function subjectOf(ue, label) {
  if (ue === 'Spé MED') return null;
  if (ue === 'Maths') return 'maths';
  const l = String(label || '').toLowerCase();
  if (l.indexOf('anat') === 0) return 'ana';
  if (l.indexOf('chimie') === 0 || l.indexOf('bioch') !== -1) return 'bioch';
  if (l === 'biocell') return 'biocell';
  if (l === 'biomol') return 'biomol';
  if (l.indexOf('histo') === 0) return 'histo';
  if (l.indexOf('physio') === 0) return 'physio';
  if (l === 'shs') return 'shs';
  return null;
}

// rows : résultats de la requête Notion. Renvoie la liste des matières avec cours, dans l'ordre fixe.
export function summarize(rows) {
  const acc = {};
  rows.forEach(function (row) {
    const p = row.properties || {};
    const key = subjectOf(sel(p['UE']), sel(p['Étiquette']) || title(p['Matière']));
    if (!key) return;
    const a = acc[key] || (acc[key] = { courses: 0, good: 0 });
    a.courses += num(p['Nb cours']);
    a.good += num(p['Bien']) + num(p['Maîtrisé']);
  });
  const out = [];
  SUBJECTS.forEach(function (s) {
    const a = acc[s.key];
    if (!a || a.courses <= 0) return; // aucune leçon : rien à afficher
    out.push({ key: s.key, name: s.name, percent: Math.max(0, Math.min(100, Math.round(100 * a.good / a.courses))) });
  });
  return out;
}

export function notionConfigured(env) { return !!(env.NOTION_TOKEN && env.NOTION_PAGE_ID); }

export async function liveSubjects(env) {
  const dbId = await findDatabase(env, String(env.NOTION_PAGE_ID).trim());
  return summarize(await queryAll(env, dbId));
}
