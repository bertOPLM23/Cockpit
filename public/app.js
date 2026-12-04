/* Cockpit — la page lit /api/today (même domaine) ; à défaut, data.json (données factices).
   Aucune clé, aucun appel externe : la page ne contacte jamais Notion ni Supabase. */
(function () {
  'use strict';
  var TZ = 'Europe/Paris';
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var introPlayed = document.documentElement.classList.contains('intro');
  var state = { today: [], live: false, checks: false, offline: false, hasData: false };
  var chain = {}, noticeTimer = 0;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function parisParts(d) {
    var p = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour };
  }
  function dayNumber(y, m, d) { return Math.round(Date.UTC(y, m - 1, d) / 86400000); }
  var CHECK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  function header(now) {
    var h = parisParts(now).h;
    $('hello').textContent = (h >= 18 || h < 4 ? 'Bonsoir' : 'Bonjour') + ', voici la journée.';
    $('date').textContent = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ }).format(now);
  }

  function countdown(now, examDate) {
    var t = parisParts(now), e = examDate.split('-').map(Number);
    var n = dayNumber(e[0], e[1], e[2]) - dayNumber(t.y, t.m, t.d);
    var num = $('count-n'), unit = $('count-u'), lab = $('count-l');
    $('countdown').setAttribute('aria-label', n > 0 ? n + (n > 1 ? ' jours' : ' jour') + ' avant l’examen' : 'Examen');
    if (n < 0) { num.textContent = '0'; unit.textContent = 'jour'; lab.textContent = 'examen passé'; return; }
    if (n === 0) { num.textContent = '0'; unit.textContent = 'jour'; lab.textContent = 'c’est aujourd’hui'; return; }
    unit.textContent = n > 1 ? 'jours' : 'jour';
    lab.textContent = 'avant l’examen';
    if (!introPlayed || reduceMotion) { num.textContent = String(n); return; }
    var start = null, dur = 700;
    num.textContent = '0';
    requestAnimationFrame(function step(ts) {
      if (start === null) start = ts;
      var k = Math.min(1, (ts - start) / dur), eased = 1 - Math.pow(1 - k, 3);
      num.textContent = String(Math.round(n * eased));
      if (k < 1) requestAnimationFrame(step);
    });
  }

  function renderToday() {
    var rows = $('rows'), done = 0, nextIdx = -1;
    rows.textContent = '';
    rows.setAttribute('aria-busy', 'false');
    if (!state.today.length) rows.appendChild(el('p', 'empty', 'Rien de prévu aujourd’hui.'));
    state.today.forEach(function (it, i) {
      if (it.done) done++; else if (nextIdx < 0) nextIdx = i;
    });
    state.today.forEach(function (it, i) {
      var b = el('button', 'row' + (it.done ? ' done' : '') + (i === nextIdx ? ' is-next' : ''));
      b.type = 'button';
      b.setAttribute('aria-pressed', it.done ? 'true' : 'false');
      b.appendChild(el('span', 'tm', it.time));
      var box = el('span', 'box'); box.innerHTML = CHECK; b.appendChild(box);
      var info = el('span', 'info');
      info.appendChild(el('span', 't', it.title));
      var sub = el('span', 'sub');
      if (it.subject) sub.appendChild(el('span', 'dot s-' + it.subject));
      sub.appendChild(document.createTextNode(itemLabel(it)));
      info.appendChild(sub);
      b.appendChild(info);
      b.appendChild(el('span', 'pill', 'Prochain'));
      b.addEventListener('click', function () {
        if (state.offline) { notify('Hors ligne : la coche n’est pas enregistrée.'); return; }
        it.done = !it.done; // mise à jour immédiate
        renderToday();
        var nb = $('rows').children[i].querySelector('.box');
        if (it.done && nb && !reduceMotion) nb.classList.add('pop');
        var again = $('rows').children[i]; if (again) again.focus();
        if (state.live && state.checks) save(it, it.done);
        else if (state.live) notify('Coche non enregistrée : la table des coches n’est pas disponible.');
      });
      rows.appendChild(b);
    });
    $('plan-count').textContent = state.today.length ? done + ' sur ' + state.today.length : '';

    var nx = nextIdx >= 0 ? state.today[nextIdx] : null;
    $('next-time').textContent = nx ? nx.time : '–';
    $('next-title').textContent = nx ? nx.title : (state.today.length ? 'Tout est fait' : 'Journée libre');
    $('next-sub').textContent = nx ? itemLabel(nx) : (state.today.length ? 'Journée terminée' : '');
    $('next-dot').className = 'dot' + (nx && nx.subject ? ' s-' + nx.subject : '');
  }

  var names = {};
  function itemLabel(it) { return it.label || subjectName(it.subject); }
  function subjectName(k) { return names[k] || (k === 'tut' ? 'Tutorat' : k); }

  function progress(list) {
    var box = $('prog'); box.textContent = '';
    list.forEach(function (s, i) {
      names[s.key] = s.name;
      var w = el('div'), ph = el('div', 'ph'), pn = el('span', 'pn');
      pn.appendChild(el('span', 'dot s-' + s.key));
      pn.appendChild(document.createTextNode(s.name));
      ph.appendChild(pn);
      ph.appendChild(el('span', 'pp', s.percent + ' %'));
      var bar = el('div', 'bar');
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', s.name);
      bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(s.percent));
      var fill = el('div', 'fill s-' + s.key);
      fill.style.width = s.percent + '%';
      fill.style.setProperty('--i', String(i));
      bar.appendChild(fill); w.appendChild(ph); w.appendChild(bar);
      box.appendChild(w);
    });
  }

  function week(now, items) {
    var t = parisParts(now);
    var dow = new Date(Date.UTC(t.y, t.m - 1, t.d)).getUTCDay();       // 0 = dimanche
    var toNextMon = dow === 0 ? 1 : 8 - dow;
    var mon = new Date(Date.UTC(t.y, t.m - 1, t.d + toNextMon));
    var fmt = function (o) { return new Intl.DateTimeFormat('fr-FR', Object.assign({ timeZone: 'UTC' }, o)).format; };
    $('h-wk').textContent = 'Ce qui m’attend · semaine du ' + fmt({ day: 'numeric', month: 'long' })(mon);
    var box = $('wk'); box.textContent = '';
    if (!items.length) box.appendChild(el('p', 'sec-note', 'Rien de prévu la semaine prochaine.'));
    items.forEach(function (it) {
      var d = new Date(mon.getTime() + it.dayOffset * 86400000);
      var label = fmt({ weekday: 'short', day: 'numeric' })(d);
      var p = el('p', 'wk');
      p.appendChild(el('span', 'wd', label.charAt(0).toUpperCase() + label.slice(1)));
      p.appendChild(el('span', null, it.title + ', ' + it.time));
      box.appendChild(p);
    });
  }

  function render(data) {
    var now = new Date();
    state.live = data.mode === 'live';
    state.offline = !!data._offline;
    state.checks = state.live && !state.offline && !!data.status && data.status.checks === 'ok';
    state.hasData = true;
    header(now);
    countdown(now, data.examDate);
    var st = data.status || {};
    progress(data.subjects || []);  // avant la liste : renseigne les noms de matières
    var subjUnavailable = st.subjects === 'indisponible';
    $('prog-sec').hidden = !((data.subjects && data.subjects.length) || subjUnavailable);
    if (subjUnavailable && !(data.subjects && data.subjects.length)) $('prog').appendChild(el('p', 'sec-note', 'Avancement momentanément indisponible.'));
    state.today = data.today.map(function (x) { return Object.assign({}, x); });
    renderToday();
    var cardsUnavailable = st.cards === 'indisponible';
    $('cards-sec').hidden = !(data.cards || cardsUnavailable);
    $('cards-n').textContent = data.cards ? String(data.cards.due) : '–';
    $('cards-l').textContent = data.cards ? (data.cards.due > 1 ? 'cartes à réviser' : 'carte à réviser') : 'compteur indisponible';
    if (data.cards) $('cards-link').href = data.cards.url;
    $('demo').hidden = data.mode !== 'demo';
    $('logout').hidden = !state.live;
    week(now, data.nextWeek || []);
    offlineBanner(data);
    var msgs = [];
    if (state.live && st.checks === 'indisponible') msgs.push('Les coches ne sont pas encore enregistrées.');
    if (msgs.length) notify(msgs.join(' ')); else $('notice').hidden = true;
    $('error').hidden = true;
    introPlayed = false; // le décompte ne défile qu'une fois
  }

  function offlineBanner(data) {
    var b = $('offline');
    if (!data._offline) { b.hidden = true; return; }
    var t = data.generatedAt ? new Date(data.generatedAt) : null, txt = 'Hors ligne : dernière version enregistrée';
    if (t) {
      var same = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(t) === new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
      txt += ' ' + (same ? 'à ' : 'le ') + new Intl.DateTimeFormat('fr-FR', same ? { hour: '2-digit', minute: '2-digit', timeZone: TZ }
        : { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(t);
      if (!same) txt += '. Ce planning n’est pas celui d’aujourd’hui';
    }
    b.textContent = txt + '.';
    b.hidden = false;
  }

  function notify(text) {
    var n = $('notice');
    n.textContent = text; n.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () { n.hidden = true; }, 6000);
  }

  // Enregistre une coche ; les envois d'un même élément sont mis en file pour garder l'ordre.
  function save(it, done) {
    var prev = chain[it.id] || Promise.resolve();
    var p = prev.then(function () {
      return fetch('/api/check', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: it.id, done: done }) })
        .then(function (r) { if (!r.ok) { var e = new Error(r.status); e.status = r.status; throw e; } });
    });
    chain[it.id] = p.catch(function () {});
    p.catch(function (e) {
      if (it.done === done) { it.done = !done; renderToday(); } // retour à l'état précédent
      notify(e.status === 401 ? 'Session expirée : reconnecte-toi pour enregistrer.' : 'Coche non enregistrée. Réessaie.');
    });
  }

  function get(url) {
    return fetch(url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) { var e = new Error(r.status); e.status = r.status; throw e; }
      var offline = r.headers.get('X-Cockpit-Offline') === '1';
      return r.json().then(function (d) { if (offline) d._offline = true; return d; });
    });
  }
  function showError(e) {
    var offline = !navigator.onLine || (e && e.name === 'TypeError');
    $('error-text').textContent = state.hasData
      ? 'Actualisation impossible : ' + (offline ? 'pas de connexion.' : 'source momentanément indisponible.')
      : (offline ? 'Pas de connexion, et aucune version enregistrée sur cet appareil.' : 'Les données n’ont pas pu être chargées : source momentanément indisponible.');
    $('error').hidden = false;
    if (!state.hasData) { $('rows').setAttribute('aria-busy', 'false'); $('rows').textContent = ''; }
  }
  function load(fresh) {
    // /api/today d'abord ; données factices statiques seulement si la page est servie sans Worker (404).
    return get('/api/today' + (fresh === true ? '?refresh=1' : ''))
      .catch(function (e) {
        if (e && e.status === 404) return get('data.json').then(function (d) { d.mode = 'demo'; return d; });
        throw e;
      })
      .then(render)
      .catch(showError);
  }

  $('retry').addEventListener('click', function () { $('error').hidden = true; load(true); });
  $('logout').addEventListener('click', function () {
    fetch('/api/logout', { method: 'POST', credentials: 'same-origin' })
      .then(function () { return window.caches ? caches.delete('cockpit-data-v1') : null; })
      .catch(function () {})
      .then(function () { location.reload(); });
  });
  $('refresh').addEventListener('click', function () { load(true); });
  window.addEventListener('online', function () { load(); });
  header(new Date());
  load();
})();
