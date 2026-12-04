// Planning réel, lu dans « Ma semaine · Synchro Apple ».
// Lecture seule : uniquement des requêtes GET sur `events` et `kv`.
// Les horaires sont des chaînes locales sans fuseau (2026-12-16T09:00).

const TZ = 'Europe/Paris';
// Calendriers retenus. Tout ce qui n'est pas listé (dont BU) est exclu.
const CALENDARS = ['EDT', 'Personnel', 'Planning', 'Partiel', 'Tutorat', 'Uni'];
// Clé de matière de l'app Ma semaine -> clé du Cockpit (couleurs de style.css).
const SUBJECT_KEY = { anat: 'ana', bioch: 'bioch', biocell: 'biocell', biomol: 'biomol', histo: 'histo', phys: 'physio', shs: 'shs', maths: 'maths' };
const SUBJECT_NAME = { ana: 'Anatomie', bioch: 'BioCh', biocell: 'BioCell', biomol: 'Biomol', histo: 'Histo-embryo', physio: 'Physiologie', shs: 'SHS', maths: 'Maths', tut: 'Tutorat' };

export function parisDate(now) {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now).forEach(function (x) { p[x.type] = x.value; });
  return p.year + '-' + p.month + '-' + p.day;
}
export function addDays(date, n) {
  const a = date.split('-').map(Number);
  return new Date(Date.UTC(a[0], a[1] - 1, a[2] + n)).toISOString().slice(0, 10);
}
function dayOfWeek(date) { const a = date.split('-').map(Number); return new Date(Date.UTC(a[0], a[1] - 1, a[2])).getUTCDay(); }
// Lundi de la semaine suivante (si on est dimanche : demain), comme la page.
export function nextMonday(today) { const d = dayOfWeek(today); return addDays(today, d === 0 ? 1 : 8 - d); }

function baseHeaders(env) {
  const key = String(env.SEMAINE_SUPABASE_KEY).trim();
  const headers = { apikey: key, Accept: 'application/json' };
  if (key.indexOf('eyJ') === 0) headers.Authorization = 'Bearer ' + key; // ancienne clé au format JWT
  return headers;
}
function baseUrl(env) { return String(env.SEMAINE_SUPABASE_URL).replace(/\/+$/, '') + '/rest/v1/'; }

async function rest(env, path) {
  const r = await fetch(baseUrl(env) + path, { method: 'GET', headers: baseHeaders(env) });
  if (!r.ok) throw new Error('supabase ' + r.status);
  return r.json();
}

// Seule écriture permise : les tables cockpit_*. Les tables existantes de
// « Ma semaine · Synchro Apple » restent en lecture seule (garde-fou ici).
async function restWrite(env, method, table, query, body, prefer) {
  if (!/^cockpit_[a-z_]+$/.test(table)) throw new Error('table interdite');
  const headers = Object.assign({}, baseHeaders(env));
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(baseUrl(env) + table + (query ? '?' + query : ''), {
    method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (!r.ok) throw new Error('supabase ' + r.status);
}

// Créneaux (date de début incluse, date de fin exclue) -> éléments normalisés.
async function itemsBetween(env, from, to) {
  const cals = '(' + CALENDARS.map(function (c) { return '"' + c + '"'; }).join(',') + ')';
  const [events, kv] = await Promise.all([
    rest(env, 'events?select=uid,rid,cal,title,s,e,allday&cal=in.' + encodeURIComponent(cals) +
      '&s=lt.' + to + 'T00:00&e=gt.' + from + 'T00:00&order=s.asc&limit=1000'),
    rest(env, 'kv?select=id,data&col=eq.plan2&limit=1000')
  ]);
  const out = [];
  events.forEach(function (ev) {
    if (CALENDARS.indexOf(ev.cal) === -1) return; // ceinture et bretelles
    const sub = ev.cal === 'Tutorat' ? 'tut' : null;
    out.push({
      id: 'event:' + ev.uid + (ev.rid ? ':' + ev.rid : ''), source: 'event', key: ev.uid, recurring: !!ev.rid,
      date: ev.s.slice(0, 10), time: ev.allday ? '' : ev.s.slice(11, 16), allday: !!ev.allday,
      title: ev.title || '(sans titre)', subject: sub, label: sub ? SUBJECT_NAME[sub] : ev.cal,
      s: ev.s, e: ev.e
    });
  });
  kv.forEach(function (row) {
    const d = row.data || {};
    // Créneaux répétitifs : format non vérifié, ignorés pour l'instant (voir PLAN.md).
    if (!d.s || d.rep === true) return;
    const day = String(d.s).slice(0, 10);
    if (day < from || day >= to) return;
    const sub = SUBJECT_KEY[d.k] || null;
    out.push({
      id: 'plan:' + row.id, source: 'plan', key: String(row.id), recurring: false, date: day, time: String(d.s).slice(11, 16), allday: false,
      title: d.title || '(sans titre)', subject: sub, label: sub ? SUBJECT_NAME[sub] : 'Planning', s: d.s, e: d.e || ''
    });
  });
  out.sort(function (a, b) {
    return a.date === b.date ? (a.allday === b.allday ? a.time.localeCompare(b.time) : (a.allday ? -1 : 1)) : a.date.localeCompare(b.date);
  });
  return out;
}

// Planning (sans les coches) : mis en cache par le Worker. `items` reste interne.
export async function liveBase(env, now) {
  const today = parisDate(now);
  const monday = nextMonday(today);
  const [dayItems, weekItems] = await Promise.all([
    itemsBetween(env, today, addDays(today, 1)),
    itemsBetween(env, monday, addDays(monday, 7))
  ]);
  const ms = function (date) { const a = date.split('-').map(Number); return Date.UTC(a[0], a[1] - 1, a[2]); };
  return {
    date: today,
    examDate: String(env.EXAM_DATE || ''),
    items: dayItems.filter(function (x) { return x.date === today; }),
    nextWeek: weekItems.map(function (x) {
      return { dayOffset: Math.round((ms(x.date) - ms(monday)) / 86400000), time: x.allday ? 'journée' : x.time, title: x.title };
    })
  };
}

// Occurrence : '' pour une tâche unique (elle reste cochée) ; la date du jour pour une
// tâche récurrente (la coche repart à zéro à chaque répétition).
export function occurrenceOf(item, date) { return item.recurring ? date : ''; }
function checkKey(source, key, occ) { return source + '|' + key + '|' + occ; }

// Identifiants des éléments du jour déjà cochés. Lève une erreur si la table est absente.
export async function readChecks(env, items, date) {
  const list = encodeURIComponent('("","' + date + '")');
  const rows = await rest(env, 'cockpit_checks?select=source,item_key,occurrence&occurrence=in.' + list + '&limit=5000');
  const have = new Set(rows.map(function (r) { return checkKey(r.source, r.item_key, r.occurrence); }));
  const done = new Set();
  items.forEach(function (it) { if (have.has(checkKey(it.source, it.key, occurrenceOf(it, date)))) done.add(it.id); });
  return done;
}

export async function setCheck(env, item, date, done) {
  const occ = occurrenceOf(item, date);
  if (done) {
    await restWrite(env, 'POST', 'cockpit_checks', 'on_conflict=source,item_key,occurrence',
      { source: item.source, item_key: item.key, occurrence: occ }, 'resolution=ignore-duplicates,return=minimal');
  } else {
    await restWrite(env, 'DELETE', 'cockpit_checks',
      'source=eq.' + encodeURIComponent(item.source) + '&item_key=eq.' + encodeURIComponent(item.key) +
      '&occurrence=eq.' + encodeURIComponent(occ));
  }
}
