/* Affiche le message d'erreur renvoyé par /api/login (?e=1 : mot de passe incorrect, ?e=2 : trop d'essais). */
(function () {
  var e = new URLSearchParams(location.search).get('e');
  var m = document.getElementById('msg');
  if (e === '1') m.textContent = 'Mot de passe incorrect.';
  else if (e === '2') m.textContent = 'Trop d’essais. Réessaie dans quelques minutes.';
  else return;
  m.hidden = false;
  history.replaceState(null, '', location.pathname);
})();
