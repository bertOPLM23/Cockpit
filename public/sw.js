/* Service worker : page installable et dernière version hors ligne.
   - Page et fichiers : réseau d'abord, copie locale en repli (pas de version figée).
   - /api/today : réseau d'abord ; la dernière réponse réelle (mode « live ») est gardée
     sur l'appareil et rendue, signalée par l'en-tête X-Cockpit-Offline, quand le réseau manque.
     Les données factices ne sont jamais gardées. La déconnexion supprime cette copie.
   - Rien d'autre n'est intercepté : connexion, écritures et page de hachage passent directement. */
var SHELL = 'cockpit-shell-v1';
var DATA = 'cockpit-data-v1';
var FILES = ['/', '/style.css', '/app.js', '/manifest.webmanifest', '/icon.svg', '/apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== SHELL && k !== DATA; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function offlineCopy(res) {
  var h = new Headers(res.headers);
  h.set('X-Cockpit-Offline', '1');
  return new Response(res.body, { status: res.status, headers: h });
}

function today(request) {
  return fetch(request).then(function (res) {
    if (res.ok) {
      var toCheck = res.clone(), toStore = res.clone(); // clonés avant que la page ne lise la réponse
      toCheck.json().then(function (d) {
        if (d && d.mode === 'live') return caches.open(DATA).then(function (c) { return c.put('/api/today', toStore); });
      }).catch(function () {});
    }
    if (res.status >= 500) throw new Error('indisponible');
    return res;
  }).catch(function (err) {
    return caches.open(DATA).then(function (c) { return c.match('/api/today'); }).then(function (hit) {
      if (hit) return offlineCopy(hit);
      throw err;
    });
  });
}

function shell(request) {
  return fetch(request).then(function (res) {
    if (res.ok && FILES.indexOf(new URL(request.url).pathname) !== -1) {
      var copy = res.clone();
      caches.open(SHELL).then(function (c) { c.put(request, copy); });
    }
    return res;
  }).catch(function () {
    return caches.match(request, { ignoreSearch: true }).then(function (hit) {
      return hit || (request.mode === 'navigate' ? caches.match('/') : Promise.reject(new Error('hors ligne')));
    });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/api/today') { e.respondWith(today(req)); return; }
  if (url.pathname.indexOf('/api/') === 0) return;
  if (url.pathname === '/connexion' || url.pathname === '/connexion.html' || url.pathname.indexOf('/hash') === 0) return;
  if (FILES.indexOf(url.pathname) !== -1) e.respondWith(shell(req));
});
