# Plan du Cockpit

Document de référence : tranches, architecture et décisions validées.
Les règles d'interface et de style sont dans `CLAUDE.md`.

## Tranches

| # | Contenu | État |
|---|---|---|
| 0 | Squelette déployable : `wrangler.jsonc`, `public/index.html`, `CLAUDE.md`, `PLAN.md` | PR n°1 |
| 1 | Interface statique en style Verre, données factices en JSON (iPad paysage, Mac, iPhone portrait, clair/sombre, animations) | fait (PR n°2) |
| 2 | Script du Worker : `/api/health`, puis `/api/today` qui renvoie le même JSON factice ; Cloudflare Access devant le domaine | PR n°3 (Access à configurer par l'utilisateur) |
| 3 | Planning réel : décompte, planning du jour, « Ce qui m'attend », lus dans « Ma semaine · Synchro Apple » | PR n°3 (avec la tranche 2) |
| 4 | Coches : table `cockpit_checks`, route qui coche/décoche, mise à jour immédiate | à faire |
| 5 | Avancement par matière (Notion « Lock In ») et compteur de cartes (« rev. »), avec la page temporaire de calcul de l'identifiant d'espace | à faire |
| 6 | Finitions : ajout à l'écran d'accueil (PWA), dernière version hors ligne, états vides et erreurs | à faire |

Chaque tranche fait l'objet d'une PR. Aucune migration Supabase n'est appliquée sans validation.

## Architecture

```
iPad / Mac / iPhone ──► Worker « cockpit » (derrière Cloudflare Access)
                         ├─ /        → public/ (HTML, CSS, JS)
                         └─ /api/*   → script du Worker (JS simple, fetch, aucun SDK)
                               ├─ Supabase « Ma semaine · Synchro Apple »
                               │     lecture : events, kv (plan2, ign)
                               │     lecture/écriture : tables cockpit_* uniquement
                               ├─ Supabase « rev. » : lecture seule, via les fonctions de l'app
                               └─ Notion : lecture seule de la page « Lock In »
```

- Pas de build : `wrangler deploy` depuis `main`, le Worker est écrit en JS simple.
- La page ne contient aucune clé et n'appelle que `/api/*` sur le même domaine.
- Cloudflare Access protège tout le domaine (page et API).
- Cache côté Worker (Cache API, quelques minutes) ; le bouton « Actualiser » le contourne.
- Fuseau Europe/Paris pour « aujourd'hui » (le Worker tourne en UTC).

### Configuration du Worker

Secrets, saisis par l'utilisateur dans Cloudflare (jamais dans le dépôt ni dans la conversation) :

| Nom proposé | Contenu |
|---|---|
| `SEMAINE_SUPABASE_KEY` | clé secrète du projet « Ma semaine · Synchro Apple » |
| `REV_CODE_HASH` | identifiant d'espace de « rev. » (il donne accès à l'espace : à traiter comme un secret) |
| `NOTION_TOKEN` | jeton de l'intégration Notion (tranche 5) |
| `ACCESS_TEAM_DOMAIN` | nom d'équipe Cloudflare Access (`xxx.cloudflareaccess.com`), tranche 2 |
| `ACCESS_AUD` | « Application Audience (AUD) Tag » de l'application Access, tranche 2 |

### Mode factice et sûreté (tranches 2 et 3)
- `/api/today` ne renvoie des données réelles que si `SEMAINE_SUPABASE_KEY`, `ACCESS_TEAM_DOMAIN`
  et `ACCESS_AUD` sont renseignés **et** que la requête porte un jeton Cloudflare Access valide
  (signature, expiration, émetteur, AUD vérifiés dans le Worker). Sinon : données factices
  (`mode: "demo"`, bandeau « Données factices » dans la page).
- Les secrets peuvent donc être saisis sans risque avant Access : rien de réel ne sort sans jeton.
- `/api/health` renvoie seulement `{"ok":true}`.
- Tranche 3 : `subjects` vide et `cards` nul tant que la tranche 5 n'est pas faite (la page masque
  ces blocs) ; coches non enregistrées (tranche 4).
- Limites connues, à vérifier avec des données réelles : les créneaux répétitifs de `plan2`
  (`rep = true`) sont ignorés (format de répétition non observé, aucun actuellement) ; la clé
  `ign` (une chaîne JSON `{"cal|titre|ms~cal|titre|ms": 1}`) ressemble à des conflits ignorés
  entre deux événements, pas à des doublons : elle n'est pas appliquée.

Variables non secrètes dans `wrangler.jsonc` : URL des deux projets Supabase, clé publique de
« rev. » (déjà publique dans le site « Mes révisions »), identifiant de la page Notion, date d'examen.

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
- Schéma proposé (à appliquer à la tranche 4, dans « Ma semaine · Synchro Apple ») :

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

- Cocher = insérer une ligne, décocher = la supprimer.
- Tâche unique : `occurrence = ''`, elle reste cochée.
- Tâche répétitive (`events.rid` non vide, ou `rep = true` dans `plan2`) : `occurrence` = date du
  jour concerné, donc la coche repart à zéro à chaque répétition.

### Avancement par matière
- Notion, page « Lock In », lecture seule. L'utilisateur crée l'intégration et la partage avec la page.
- Structure de la page à examiner à la tranche 5.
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
    sans l'envoyer au serveur. À partir du 08/12/2026 (J-8 du 16/12), le Cockpit doit donc compter
    toutes les cartes déjà vues (`d` présent) des paquets concernés par l'examen.
- Affichage : un compteur discret et un petit lien vers le site, jamais les cartes.

**Espace à utiliser : `08aea2ff…` (choix provisoire, à confirmer à la tranche 5).**
Espaces actifs (`revis_node`, paquets supprimés exclus, relevé du 04/12/2026) :

| Espace (début de l'identifiant) | Cartes | Déjà vues | À revoir aujourd'hui | Dernière modification |
|---|---|---|---|---|
| `08aea2ff…` | 5 470 | 1 537 | 1 190 | 02/12/2026 |
| `f9751bf3…` | 1 265 | 818 | 818 | 18/11/2026 |
| `bde7770f…` | 58 | 3 | 3 | 24/10/2026 |

Les autres espaces n'existent que dans l'ancienne table `revis_sync`, qui n'est plus utilisée.

**Confirmation à la tranche 5 : page temporaire de calcul.**
- Une page statique à part (par exemple `public/hash.html`), qui calcule dans le navigateur le
  SHA-256 de `"revis:" + code` avec `crypto.subtle.digest` et l'affiche, pour comparer ses
  8 premiers caractères à `08aea2ff`.
- Rien n'est envoyé : aucun `fetch`, aucun formulaire soumis, rien dans `localStorage`
  ni dans l'URL ; le champ du code est de type mot de passe, sans saisie automatique.
- L'utilisateur copie le résultat dans le secret `REV_CODE_HASH` du Worker, puis supprime la page
  dans une PR dédiée.

**Règle : ce dépôt ne contient jamais l'identifiant d'espace complet** (64 caractères), ni
aucun code de synchro ; seulement le préfixe de 8 caractères.

## Interdits rappelés
- Ne créer aucun projet Supabase ; ne modifier aucune table existante ; rien n'est écrit dans « rev. ».
- Ne pas modifier la synchro de Ma semaine.
- Aucun secret dans le dépôt ni dans la conversation.
