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

async function rest(env, path) {
  const key = String(env.SEMAINE_SUPABASE_KEY).trim();
  const headers = { apikey: key, Accept: 'application/json' };
  if (key.indexOf('eyJ') === 0) headers.Authorization = 'Bearer ' + key; // ancienne clé au format JWT
  const base = String(env.SEMAINE_SUPABASE_URL).replace(/\/+$/, '');
  const r = await fetch(base + '/rest/v1/' + path, { method: 'GET', headers: headers });
  if (!r.ok) throw new Error('supabase ' + r.status);
  return r.json();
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
      id: 'event:' + ev.uid + (ev.rid ? ':' + ev.rid : ''),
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
      id: 'plan:' + row.id, date: day, time: String(d.s).slice(11, 16), allday: false,
      title: d.title || '(sans titre)', subject: sub, label: sub ? SUBJECT_NAME[sub] : 'Planning', s: d.s, e: d.e || ''
    });
  });
  out.sort(function (a, b) {
    return a.date === b.date ? (a.allday === b.allday ? a.time.localeCompare(b.time) : (a.allday ? -1 : 1)) : a.date.localeCompare(b.date);
  });
  return out;
}

export async function liveToday(env, now) {
  const today = parisDate(now);
  const monday = nextMonday(today);
  const [dayItems, weekItems] = await Promise.all([
    itemsBetween(env, today, addDays(today, 1)),
    itemsBetween(env, monday, addDays(monday, 7))
  ]);
  const ms = function (date) { const a = date.split('-').map(Number); return Date.UTC(a[0], a[1] - 1, a[2]); };
  return {
    examDate: String(env.EXAM_DATE || ''),
    today: dayItems.filter(function (x) { return x.date === today; }).map(function (x) {
      return { id: x.id, time: x.allday ? 'Journée' : x.time, title: x.title, subject: x.subject, label: x.label, done: false };
    }),
    // Tranches 4 et 5 : pas encore de coches, d'avancement ni de compteur réels.
    subjects: [],
    cards: null,
    nextWeek: weekItems.map(function (x) {
      return { dayOffset: Math.round((ms(x.date) - ms(monday)) / 86400000), time: x.allday ? 'journée' : x.time, title: x.title };
    })
  };
}
