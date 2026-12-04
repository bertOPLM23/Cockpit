/* Page temporaire : SHA-256 de « revis: » + code, calculé localement.
   Aucun fetch, aucun envoi, rien dans localStorage ni dans l'adresse. */
(function () {
  'use strict';
  var EXPECTED_PREFIX = '08aea2ff'; // espace provisoire (début de l'identifiant)
  var code = document.getElementById('code'), res = document.getElementById('res');
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  document.getElementById('calc').addEventListener('click', function () {
    var c = code.value;
    if (!c) return;
    crypto.subtle.digest('SHA-256', new TextEncoder().encode('revis:' + c)).then(function (b) {
      var h = hex(b), v = document.getElementById('verdict');
      res.textContent = h;
      var ok = h.slice(0, 8) === EXPECTED_PREFIX;
      v.className = ok ? 'ok-t' : 'bad-t';
      v.textContent = ok ? 'Les 8 premiers caractères correspondent à l’espace attendu (' + EXPECTED_PREFIX + '…).'
        : 'Les 8 premiers caractères (' + h.slice(0, 8) + ') ne correspondent pas à ' + EXPECTED_PREFIX + '… : vérifie le code.';
      document.getElementById('out').hidden = false;
      code.value = '';
    });
  });
  document.getElementById('copy').addEventListener('click', function () {
    if (navigator.clipboard) navigator.clipboard.writeText(res.textContent).catch(function () {});
  });
})();
