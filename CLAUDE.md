# Cockpit

Tableau de bord personnel de révision : décompte avant l'examen, planning du jour,
avancement par matière, compteur de cartes, semaine suivante.

Tranches, architecture détaillée et décisions validées : voir `PLAN.md`.

## Déploiement

- Worker Cloudflare nommé `cockpit`, relié à ce dépôt.
- Déploiement par `npx wrangler deploy` depuis `main`, **sans étape de build** :
  pas de bundler, pas de framework, HTML/CSS/JS simples.
- `wrangler.jsonc` à la racine ; fichiers statiques dans `public/`.
- Vérifier une modification de configuration avec `npx wrangler deploy --dry-run`.
- Tests sans dépendance : `node --test test/cockpit.test.mjs`.

## Architecture

```
iPad / Mac / iPhone ──► Worker « cockpit » (données réelles seulement avec le cookie de session)
                         ├─ /        → public/ (HTML, CSS, JS ; /connexion ; /hash, page temporaire)
                         └─ /api/*   → script du Worker (JS simple, fetch, aucun SDK)
                               ├─ Supabase « Ma semaine · Synchro Apple » : lecture de events, kv ;
                               │     lecture/écriture des seules tables cockpit_*
                               ├─ Supabase « rev. » : lecture seule, via revis_n_ver / revis_n_pull
                               └─ Notion : lecture seule de la page « Lock In » (avancement par matière)
```

- La page n'appelle jamais Notion ni Supabase directement et ne contient aucune clé.
- Pas de Cloudflare Access (il demande une carte bancaire). Accès par mot de passe : le Worker ne
  sert des données réelles que si la requête porte un cookie de session valide, obtenu en saisissant
  le secret `APP_PASSWORD` sur `/connexion`. Sinon : données factices. `/api/health` ne révèle rien.
- Cookie `__Host-cockpit` : HttpOnly, Secure, SameSite=Strict, signé (HMAC, clé dérivée de
  `APP_PASSWORD`), valable 180 jours et renouvelé à l'usage. Changer `APP_PASSWORD` déconnecte tout.
- Comparaison du mot de passe à temps constant ; essais limités par IP **en mémoire** (approximatif,
  sans stockage partagé : voir PLAN.md). La vraie protection est un mot de passe long et unique.
- Écritures (`POST /api/check`) : session valide + en-tête `Origin` identique + élément du jour connu.

### Sources de données

| Bloc | Source |
|---|---|
| Décompte | Date d'examen : 16/12/2026 (calendrier Partiel, épreuves du 16 et 17/12) |
| Planning du jour | Supabase « Ma semaine · Synchro Apple », table `events` + planning de l'app Ma semaine |
| Ce qui m'attend | Même source, semaine suivante |
| Avancement par matière | Notion, page « Lock In » (intégration créée par l'utilisateur) |
| Cartes à réviser | Supabase « rev. », tables `revis_*`, lecture seule ; compteur seulement, jamais les cartes |
| Coches | Table `cockpit_checks` dans « Ma semaine · Synchro Apple » (migration dans `migrations/`, appliquée seulement après validation) |

Calendriers retenus : EDT, Personnel, Planning, Partiel, Tutorat, Uni, rappels, app Ma semaine.
**Exclure le calendrier BU** (et tout calendrier non listé).
Les rappels sont laissés de côté jusqu'après l'examen (ils ne sont pas synchronisés).
Le calendrier Planning est vide dans `events` : ses créneaux sont dans `kv` (`col = 'plan2'`).
On coche le créneau entier, indépendamment de la case « fait » de l'app Ma semaine.

### Règles Supabase

- Ne jamais créer de projet Supabase.
- Dans « Ma semaine · Synchro Apple », ne créer ou modifier que des tables `cockpit_*` ;
  les tables existantes (`events`, `kv`, `cfg`, `outbox`, `sync_state`) sont en lecture seule.
- « rev. » est en lecture seule : le Worker n'appelle que `revis_n_ver` puis `revis_n_pull`,
  jamais une fonction d'écriture.
- Ne pas modifier la synchro de Ma semaine.
- Inspecter les tables existantes avant de proposer un schéma ; toute migration est validée
  par l'utilisateur avant d'être appliquée.

## Secrets

- Mot de passe (`APP_PASSWORD`), jeton Notion, clés Supabase, identifiants (page Notion, URL de
  « rev. », identifiant d'espace) : **secrets du Worker**, saisis par l'utilisateur dans
  Cloudflare. Ne jamais les demander dans la conversation, ne jamais les écrire dans le dépôt
  (ni dans le code, ni dans `wrangler.jsonc`, ni dans un fichier d'exemple avec de vraies valeurs).
  Liste et noms exacts : PLAN.md.
- `.dev.vars` (secrets locaux pour `wrangler dev`) est ignoré par git.
- L'identifiant d'espace de « rev. » (64 caractères) est un secret : le dépôt n'en contient
  que le préfixe de 8 caractères (`08aea2ff…`), jamais la valeur complète ni le code de synchro.

## Interface

### Ordre des blocs

En-tête : grande date avec une phrase d'accueil.

1. **Décompte avant l'examen** : seul, sobre et bien visible.
2. **Planning du jour** : chronologique avec les heures, tâches cochables ; prochaine tâche
   en évidence. Une tâche unique reste cochée ; une tâche récurrente se réinitialise selon
   sa répétition.
3. **Avancement par matière** : juste dessous, barre de la couleur de la matière et pourcentage.
4. **Compteur de cartes** : discret, avec un petit lien vers « Mes révisions ».
5. **Ce qui m'attend** (semaine suivante) : tout en bas, discret.

### Style « Verre »

- Très Apple : verre dépoli, grands titres, rien de décoratif sans utilité.
- Flou de 18 px maximum ; replis pour transparence réduite (`prefers-reduced-transparency`)
  et contraste élevé (`prefers-contrast: more`), et si `backdrop-filter` n'est pas pris en charge.
- Clair/sombre automatique (`prefers-color-scheme`).
- Couleurs par matière : Anatomie rose, BioCh jaune, BioCell violet, Biomol vert,
  Histo-embryo rouge, Physio bleu clair, SHS orange, Maths noir (clair en mode sombre).
- Appareils : iPad paysage (usage principal), Mac paysage, iPhone portrait épuré.
- Référence visuelle : artefact « Cockpit maquettes », style 1 « Verre ».

### Interdits

- Emojis.
- Liseré de couleur sur un seul côté d'un élément.
- Barres sticky (en-tête ou pied fixés au défilement).

### Animations

- Autorisées : apparition décalée des blocs, décompte qui défile, barres qui se remplissent,
  petite réaction au cochage.
- Uniquement `transform` et `opacity`.
- Courbe `cubic-bezier(0.23, 1, 0.32, 1)`, durée inférieure à 300 ms.
- Respecter `prefers-reduced-motion`.
- Effets de survol réservés à la souris : `@media (hover: hover) and (pointer: fine)`.
- L'entrée animée et le décompte ne se jouent qu'à la première ouverture de la journée.

## Conventions

- Interface et textes en français ; fuseau horaire Europe/Paris pour « aujourd'hui ».
- Les horaires de `events` sont des chaînes locales sans fuseau (`2026-12-16T09:00`).
- Cibles tactiles d'au moins 44 px, focus visible au clavier.
