-- Migration 001 : table des coches du Cockpit.
-- À appliquer UNIQUEMENT après validation, dans le projet « Ma semaine · Synchro Apple ».
-- Elle crée une seule table nouvelle (cockpit_checks) et ne touche à aucune table existante
-- (events, kv, cfg, outbox, sync_state). Elle peut être rejouée sans effet (if not exists).

create table if not exists public.cockpit_checks (
  source     text not null check (source in ('event', 'plan')),
  item_key   text not null,             -- events.uid, ou identifiant du créneau dans kv (plan2)
  occurrence text not null default '',  -- '' : tâche unique ; AAAA-MM-JJ : jour d'une tâche répétitive
  done_at    timestamptz not null default now(),
  primary key (source, item_key, occurrence)
);

-- Sécurité : la table est verrouillée. Aucune règle d'accès n'est créée, et on retire les
-- droits des rôles publics de l'API. Seul le Worker, avec la clé secrète, peut la lire et l'écrire.
alter table public.cockpit_checks enable row level security;
revoke all on table public.cockpit_checks from anon, authenticated;

-- Pour annuler (avant d'avoir des coches à garder) :
--   drop table public.cockpit_checks;
