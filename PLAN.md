# Plan du Cockpit

Document de référence : tranches, architecture et décisions validées.
Les règles d'interface et de style sont dans `CLAUDE.md`.

## Tranches

| # | Contenu | État |
|---|---|---|
| 0 | Squelette déployable : `wrangler.jsonc`, `public/index.html`, `CLAUDE.md`, `PLAN.md` | PR n°1 |
| 1 | Interface statique en style Verre, données factices en JSON (iPad paysage, Mac, iPhone portrait, clair/sombre, animations) | fait (PR n°2) |
| 2 | Script du Worker : `/api/health`, puis `/api/today` qui renvoie le même JSON factice ; protection du domaine (Cloudflare Access abandonné : mot de passe, voir « Accès » ci-dessous) | fait (PR n°3 puis PR n°4) |
| 3 | Planning réel : décompte, planning du jour, « Ce qui m'attend », lus dans « Ma semaine · Synchro Apple » | fait (PR n°3) |
| 4 | Coches : table `cockpit_checks`, route qui coche/décoche, mise à jour immédiate | PR n°4 (migration à valider puis appliquer) |
| 5 | Avancement par matière (Notion « Lock In ») et compteur de cartes (« rev. »), avec la page temporaire de calcul de l'identifiant d'espace | PR n°4 (secrets à saisir) |
| 6 | Finitions : ajout à l'écran d'accueil (PWA), dernière version hors ligne, états vides et erreurs | PR n°4 |

Chaque tranche fait l'objet d'une PR (les tranches 4, 5 et 6 ont été regroupées dans la PR n°4, avec le passage au mot de passe : chacune se dégrade proprement si sa source n'est pas prête). Aucune migration Supabase n'est appliquée sans validation.

## Architecture

```
iPad / Mac / iPhone ──► Worker « cockpit » (données réelles seulement avec le cookie de session)
                         ├─ /        → public/ (HTML, CSS, JS, PWA ; /connexion ; /hash temporaire)
                         └─ /api/*   → script du Worker (JS simple, fetch, aucun SDK)
                               ├─ Supabase « Ma semaine · Synchro Apple »
                               │     lecture : events, kv (plan2, ign)
                               │     lecture/écriture : tables cockpit_* uniquement
                               ├─ Supabase « rev. » : lecture seule, via les fonctions de l'app
                               └─ Notion : lecture seule de la page « Lock In »
```

- Pas de build : `wrangler deploy` depuis `main`, le Worker est écrit en JS simple.
- La page ne contient aucune clé et n'appelle que `/api/*` sur le même domaine.
- Pas de Cloudflare Access : la page est publique mais ne montre que des données factices ; les
  données réelles exigent le cookie de session (voir « Accès par mot de passe »).
- Cache côté Worker (Cache API, quelques minutes) ; le bouton « Actualiser » le contourne.
- Fuseau Europe/Paris pour « aujourd'hui » (le Worker tourne en UTC).

### Configuration du Worker

Secrets, saisis par l'utilisateur dans Cloudflare (jamais dans le dépôt ni dans la conversation).
Noms exacts :

| Nom | Contenu | Tranche |
|---|---|---|
| `APP_PASSWORD` | mot de passe d'accès au Cockpit (long, unique) | accès |
| `SEMAINE_SUPABASE_KEY` | clé secrète du projet « Ma semaine · Synchro Apple » (lecture + écriture de `cockpit_checks`) | 3, 4 |
| `NOTION_TOKEN` | secret de l'intégration Notion « Cockpit » | 5 |
| `NOTION_PAGE_ID` | identifiant de la page « Lock In » (les 32 caractères de son adresse) | 5 |
| `REV_SUPABASE_URL` | adresse du projet Supabase « rev. » | 5 |
| `REV_SUPABASE_KEY` | clé publique (« publishable ») du projet « rev. » | 5 |
| `REV_CODE_HASH` | identifiant d'espace de « rev. » (64 caractères ; il donne accès à l'espace : secret) | 5 |

`ACCESS_TEAM_DOMAIN` et `ACCESS_AUD` n'existent plus : s'ils sont encore dans Cloudflare, les supprimer.

Variables non secrètes dans `wrangler.jsonc` : URL du projet « Ma semaine · Synchro Apple »,
date d'examen. Aucun autre identifiant n'est dans le dépôt (l'URL et la clé de « rev. », la page
Notion sont des secrets Cloudflare, plus prudent que ce qui était prévu à l'origine).

### Accès par mot de passe
- `GET /` et les fichiers de `public/` sont publics ; ils ne contiennent aucune donnée. `/api/today`
  renvoie des données **factices** sans cookie valide (la page affiche « Se connecter »).
- `/connexion` : formulaire (`POST /api/login`, champ mot de passe). Réussite : cookie
  `__Host-cockpit` (HttpOnly, Secure, SameSite=Strict, 180 jours, renouvelé s'il a plus de 7 jours)
  puis retour à `/`. Échec : retour à `/connexion` avec un message, 0,8 s de délai.
- Cookie : `v1.<expiration>.<signature HMAC-SHA-256>` ; clé dérivée de `APP_PASSWORD` (HKDF).
  Pas d'état côté serveur : **changer `APP_PASSWORD` déconnecte tous les appareils** (c'est
  aussi la seule façon de révoquer un cookie volé).
- Comparaison à temps constant (empreintes SHA-256 comparées sans sortie anticipée).
- Limitation des essais : 5 échecs par adresse IP et 60 au total par 15 minutes, **en mémoire de
  l'isolat Worker**. Limites, sans stockage partagé (KV, Durable Object, D1) : chaque isolat a son
  propre compteur ; il est remis à zéro quand Cloudflare le recycle ; plusieurs isolats ou régions
  coexistent. Un attaquant patient ou réparti peut donc la contourner. Elle freine seulement les
  essais répétés depuis une même adresse. La protection réelle est un **mot de passe long et unique**
  (4 mots au hasard ou 16 caractères et plus). Option gratuite en plus, côté Cloudflare : une règle de
  limitation de débit sur `/api/login` (tableau de bord, Sécurité > WAF), non vérifiée ici.
- Si la clé HMAC fuit en même temps qu'un cookie (appareil compromis), le mot de passe peut être
  deviné hors ligne : raison de plus pour ne pas le réutiliser ailleurs.
- Les écritures (`/api/check`, `/api/logout`) exigent un en-tête `Origin` égal à celui du site.
  `Referrer-Policy: same-origin` (et non `no-referrer`, qui ferait envoyer `Origin: null`).

### Mode factice, état de chaque bloc et limites connues
- `/api/today` renvoie `mode: "demo"` (bandeau « Données factices ») sans cookie valide ou si
  `SEMAINE_SUPABASE_KEY`/`APP_PASSWORD` manquent. `/api/health` renvoie seulement `{"ok":true}`.
- En mode réel, la réponse porte `status` : `checks`, `subjects`, `cards` valent `ok`,
  `indisponible` (erreur de la source) ou `non_configure` (secret absent : le bloc est masqué).
  Une source en panne n'empêche jamais l'affichage du planning.
- Cache Cloudflare (Cache API) : planning 2 min, Notion 10 min, résumé de « rev. » jusqu'au prochain
  numéro de version. Les coches ne sont jamais en cache. Le Cache API ne fonctionne pas sur un domaine
  `*.workers.dev` : les appels y sont simplement plus nombreux (≈ 15 requêtes sortantes par chargement).
- Limites : les créneaux répétitifs de `plan2` (`rep = true`) sont ignorés (format de répétition non
  observé) ; la clé `ign` ressemble à des conflits ignorés entre deux événements, pas à des doublons :
  elle n'est pas appliquée ; deux occurrences d'une même série le même jour partagent la même coche.

## Sources de données et décisions

### Décompte
- Examen le **16/12/2026** (épreuves des 16 et 17/12 dans le calendrier Partiel).
- Date fixée dans la configuration (`EXAM_DATE`), pas déduite du calendrier.

### Planning du jour et « Ce qui m'attend »
Projet « Ma semaine · Synchro Apple » :

- **`events`** : événements iCloud synchronisés toutes les 15 min.
  - Calendriers retenus : EDT, Personnel, Planning, Partiel, Tutorat, Uni. **BU exclu**,
    ainsi que tout calendrier non listé.
  - `s`, `e` : heures locales sans fuseau (`2026-12-16T09:00`) ; `allday` pour la journée entière.
  - Événement répétitif : une ligne par occurrence, `rid` = début de l'occurrence (vide sinon).
- **`kv` où `col = 'plan2'`** : créneaux de l'app Ma semaine (le calendrier Planning n'a
  aucune ligne dans `events`). Champs utiles : `title`, `s`, `e`, `k` (matière),
  `rep` (répétition), `until`, `ex` (exceptions), `tasks` (sous-tâches, non utilisées par le Cockpit).
- **`kv` où `col = 'ign'`** : doublons que l'app Ma semaine masque ; le Cockpit applique le même filtre.
- **Rappels : laissés de côté jusqu'après l'examen.** Ils ne sont pas synchronisés et la
  synchro de Ma semaine ne doit pas être modifiée.

### Coches
- On coche **le créneau entier** (événement ou créneau Ma semaine).
- Indépendant de la case « fait » des sous-tâches de l'app Ma semaine : les deux peuvent différer.
- Schéma : fichier `migrations/001_cockpit_checks.sql` (créée avec `if not exists`, RLS activée, droits des
  rôles publics retirés). **Non appliquée tant que l'utilisateur n'a pas donné son accord.** Contenu :

```sql
create table public.cockpit_checks (
  source     text not null check (source in ('event', 'plan')),
  item_key   text not null,             -- events.uid ou id du créneau dans kv
  occurrence text not null default '',  -- '' : tâche unique ; date AAAA-MM-JJ : occurrence d'une tâche répétitive
  done_at    timestamptz not null default now(),
  primary key (source, item_key, occurrence)
);
alter table public.cockpit_checks enable row level security;
-- Aucune règle d'accès : seul le Worker, avec la clé secrète, lit et écrit.
```

- Cocher = insérer une ligne (`on_conflict … ignore-duplicates`), décocher = la supprimer.
- `POST /api/check` `{id, done}` : le Worker retrouve l'élément parmi ceux **du jour** (il ne fait
  confiance ni à l'`id` découpé ni à une date envoyée par la page) ; seule la table `cockpit_checks` est
  écrite (garde-fou dans le code : nom de table `cockpit_*`). La page met à jour immédiatement, envoie en
  file par élément, et revient en arrière avec un message si l'envoi échoue. Sans la table, ou hors
  ligne, la coche n'est pas enregistrée et la page le dit.
- Tâche unique : `occurrence = ''`, elle reste cochée.
- Tâche répétitive (`events.rid` non vide, ou `rep = true` dans `plan2`) : `occurrence` = date du
  jour concerné, donc la coche repart à zéro à chaque répétition.

### Avancement par matière
- Notion, page « Lock In », lecture seule (intégration « Cockpit », capacité « Lire le contenu » seulement).
- Structure relevée le 04/12/2026 : la base **« Matières »** (dans « Semester 1 », colonne de droite) a une
  ligne par matière : `Matière` (titre), `UE` (OS, TC, Maths, Anglais, Spé MED), `Étiquette`, et des
  cumuls `Nb cours`, `Bien`, `Maîtrisé`, `Moyen`, `Échec`, `% Bien + Maîtrisé`.
- Le Worker parcourt les blocs de la page jusqu'à trouver la base de titre « Matières », la lit
  (`POST /databases/{id}/query`, lecture), puis regroupe :
  Anatomie = Anat (OS) + Anat (TC) ; BioCh = Chimie - BioCh ; BioCell ; Biomol = BioMol ;
  Histo-embryo = Histo - Embryo ; Physiologie ; SHS ; Maths = toutes les lignes de l'UE Maths.
  **Non affichés** : Anglais, PC - BioPC et les lignes « Spé MED ». Une matière sans aucun cours n'est pas affichée.
- Pourcentage = (Bien + Maîtrisé) / Nb cours, recalculé par le Worker (l'API ne donne pas la formule
  « % Bien + Maîtrisé » : à comparer avec Notion à la première mise en service).
- Matières et couleurs : Anatomie rose, BioCh jaune, BioCell violet, Biomol vert, Histo-embryo rouge,
  Physio bleu clair, SHS orange, Maths noir.

### Compteur de cartes
Site « Mes révisions » : https://revision-id.pages.dev, code dans `bertOPLM23/rev.`
(branche par défaut `claude/audit-ameliorations`).

**Lecture, sans aucune écriture :**
- Les tables de « rev. » ne sont pas accessibles directement ; l'app passe par des fonctions.
- Le Worker appelle d'abord `revis_n_ver(p_hash)` : s'il renvoie un numéro différent de `"0"`
  et de `null`, il appelle `revis_n_pull(p_hash, 0)`.
- `revis_n_pull` n'écrit que si l'espace est absent de `revis_node` (copie unique depuis
  l'ancienne synchro) ; la vérification préalable garantit qu'il ne le fait jamais.
- Le Worker n'appelle jamais `revis_n_push`, `revis_push` ni `revis_img_*`.
- Appels : `revis_n_ver({p_hash})` puis `revis_n_pull({p_hash, p_since: 0})`, avec la clé publique de « rev. »
  (secret `REV_SUPABASE_KEY`). On ne garde que des comptes par paquet (jamais le texte des cartes).
- Risque non vérifié : la réponse de `revis_n_pull` contient aussi les images ; si elle est très
  volumineuse, le Worker peut dépasser sa limite de temps de calcul. Dans ce cas le compteur affiche
  « compteur indisponible » sans gêner le reste.
- Le numéro renvoyé par `revis_n_ver` sert de clé de cache : on ne retélécharge l'espace que s'il a changé.

**Règle « à réviser » (d'après `index.html` de rev.) :**
- Numéro du jour : `floor((maintenant en heure de Paris − 4 h) / 24 h)` ; la journée change à 4 h.
- Paquets : nœuds `k` = `fc` ou `qcm`, en excluant les nœuds supprimés (`x`).
- Une carte est **à revoir** si son champ `d` (jour de la prochaine révision) existe et est ≤ aujourd'hui.
  Les cartes sans `d` sont nouvelles et ne sont pas comptées.
- Écarts connus avec l'app :
  - l'app limite l'affichage par le « rattrapage étalé », propre à chaque appareil : le Cockpit
    affiche le total brut ;
  - **plafond J-8** : l'app ramène localement à J-8 de l'examen les cartes prévues plus tard,
    sans l'envoyer au serveur. À partir du 08/12/2026 (J-8 du 16/12), le Cockpit compte donc
    toutes les cartes déjà vues (`d` présent) des paquets concernés par l'examen (dossier ou réglage
    avec une date d'examen à venir, comme `gOwn` dans l'app).
- Affichage : un compteur discret et un petit lien vers le site, jamais les cartes.

**Espace à utiliser : `08aea2ff…` (le premier ; choix provisoire).**
Espaces actifs (`revis_node`, paquets supprimés exclus, relevé du 04/12/2026) :

| Espace (début de l'identifiant) | Cartes | Déjà vues | À revoir aujourd'hui | Dernière modification |
|---|---|---|---|---|
| `08aea2ff…` | 5 470 | 1 537 | 1 190 | 02/12/2026 |
| `f9751bf3…` | 1 265 | 818 | 818 | 18/11/2026 |
| `bde7770f…` | 58 | 3 | 3 | 24/10/2026 |

Les autres espaces n'existent que dans l'ancienne table `revis_sync`, qui n'est plus utilisée.

**Page temporaire de calcul : `public/hash.html` + `public/hash.js` (adresse `/hash`).**
- Calcule dans le navigateur le SHA-256 de `"revis:" + code` (`crypto.subtle.digest`, même méthode que
  l'app « rev. »), l'affiche, et indique si ses 8 premiers caractères valent `08aea2ff`.
- Rien n'est envoyé : aucun `fetch`, pas de `localStorage`, rien dans l'adresse, champ de type mot de
  passe sans saisie automatique ; l'en-tête CSP de `public/_headers` interdit en plus toute connexion
  (`connect-src 'none'`, `form-action 'none'`).
- L'utilisateur copie le résultat dans le secret `REV_CODE_HASH`, puis **supprime la page** dans une
  PR dédiée : supprimer `public/hash.html`, `public/hash.js` et les deux blocs `/hash` et `/hash.html`
  de `public/_headers`, puis `npx wrangler deploy`.

**Règle : ce dépôt ne contient jamais l'identifiant d'espace complet** (64 caractères), ni
aucun code de synchro ; seulement le préfixe de 8 caractères.

## Finitions (tranche 6)
- PWA : `manifest.webmanifest`, icônes PNG, `apple-touch-icon.png`, `sw.js`. Ajout à l'écran d'accueil
  depuis Safari (Partager > Sur l'écran d'accueil).
- Hors ligne : page et fichiers (réseau d'abord, copie locale en repli) et **dernière réponse réelle**
  de `/api/today`, gardée sur l'appareil ; bannière « Hors ligne : dernière version enregistrée à … »
  (et avertissement si ce n'est pas le planning du jour). Les données factices ne sont pas gardées.
  « Se déconnecter » supprime cette copie ; la coche est refusée hors ligne (pas de file d'attente).
- États vides (« Rien de prévu aujourd'hui », « Journée libre », semaine vide) et erreurs (message,
  bouton « Réessayer », source indisponible bloc par bloc).

## Interdits rappelés
- Ne créer aucun projet Supabase ; ne modifier aucune table existante ; rien n'est écrit dans « rev. ».
- Ne pas modifier la synchro de Ma semaine.
- Aucun secret ni identifiant complet dans le dépôt ni dans la conversation.
