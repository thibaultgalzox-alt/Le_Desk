-- TRADY : installe les comptes et les discussions dans une base vide (les deux migrations réunies, à coller une seule fois)
begin;
-- Comptes clients de TRADY : profil public (pseudo), abonnement par compte, compteurs du jour, suppression du compte.
-- Les discussions (autre migration) s'appuient sur public.profils et auth.uid().

create table public.profils (
  id uuid primary key references auth.users(id) on delete cascade,
  pseudo text not null check (pseudo ~ '^[A-Za-z0-9_.]{3,20}$'),
  couleur smallint not null default 0 check (couleur between 0 and 7),
  cree_le timestamptz not null default now(),
  constraint pseudo_reserve check (lower(regexp_replace(pseudo, '[_.0-9]', '', 'g')) not in
    ('trady', 'admin', 'administrateur', 'administrator', 'support', 'moderateur', 'moderation', 'moderator', 'officiel', 'equipe', 'staff', 'claude'))
);
create unique index profils_pseudo_unique on public.profils (lower(pseudo));

-- Niveau accordé hors achat (propriétaire, invités) ; les achats sont lus par le serveur chez RevenueCat. Rien ne s'écrit depuis l'appli.
create table public.abonnements (
  user_id uuid primary key references auth.users(id) on delete cascade,
  niveau smallint not null check (niveau in (0, 1, 2)),
  source text not null default 'offert',
  fin timestamptz,
  maj_le timestamptz not null default now()
);

-- Ce que le compte a consommé aujourd'hui (fiches ouvertes en gratuit, questions à l'assistant)
create table public.usage_jour (
  user_id uuid not null references auth.users(id) on delete cascade,
  jour date not null,
  genre text not null check (genre in ('fiche', 'ia')),
  cles text[] not null default '{}',
  primary key (user_id, genre, jour)
);

alter table public.profils enable row level security;
alter table public.abonnements enable row level security;
alter table public.usage_jour enable row level security;

revoke all on public.profils, public.abonnements, public.usage_jour from anon, authenticated;
grant select on public.profils to anon, authenticated;
grant insert (id, pseudo, couleur), update (pseudo, couleur) on public.profils to authenticated;
grant select on public.abonnements to authenticated;

create policy "profils lisibles par tous" on public.profils for select to anon, authenticated using (true);
create policy "chacun crée son profil" on public.profils for insert to authenticated with check (id = (select auth.uid()));
create policy "chacun modifie son profil" on public.profils for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "chacun lit son abonnement" on public.abonnements for select to authenticated using (user_id = (select auth.uid()));

-- Le compte connecté, lu par le serveur avec le jeton de la personne
create function public.mon_compte() returns json language sql stable security definer set search_path = '' as $$
  select json_build_object('id', u.id, 'pseudo', p.pseudo, 'couleur', p.couleur,
    'niveau', coalesce((select a.niveau from public.abonnements a where a.user_id = u.id and (a.fin is null or a.fin > now())), 0))
  from auth.users u left join public.profils p on p.id = u.id where u.id = auth.uid()
$$;

-- Compte une clé dans la limite du jour (heure de Paris) ; renvoie ce qui reste, ou -1 si la limite est atteinte. Une clé déjà vue reste ouverte.
create function public.compter(p_genre text, p_cle text, p_max integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); j date := (now() at time zone 'Europe/Paris')::date; c text[];
begin
  if u is null then raise exception 'connexion requise'; end if;
  p_max := least(greatest(p_max, 0), 100); p_cle := left(p_cle, 40);
  delete from public.usage_jour where user_id = u and jour < j - 1;
  insert into public.usage_jour (user_id, jour, genre) values (u, j, p_genre) on conflict do nothing;
  select cles into c from public.usage_jour where user_id = u and jour = j and genre = p_genre for update;
  if p_cle = any (c) then return greatest(p_max - cardinality(c), 0); end if;
  if cardinality(c) >= p_max then return -1; end if;
  update public.usage_jour set cles = c || p_cle where user_id = u and jour = j and genre = p_genre;
  return p_max - cardinality(c) - 1;
end $$;

-- Suppression du compte depuis l'appli (exigée par Apple et Google) : tout ce qui pointe sur le compte part avec lui
create function public.supprimer_mon_compte() returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'connexion requise'; end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke execute on function public.mon_compte(), public.compter(text, text, integer), public.supprimer_mon_compte() from public, anon;
grant execute on function public.mon_compte(), public.compter(text, text, integer), public.supprimer_mon_compte() to authenticated;
-- Discussions sous les news (29 déc. 2026). Dépend de public.profils (migration comptes) et de auth.users.
-- Modération (Apple 1.2, Google Play UGC) : signaler, bloquer, masquage automatique, suppression par l'équipe.

create table if not exists public.fils (
  cle text primary key check (char_length(cle) between 3 and 80),
  titre text not null default '' check (char_length(titre) <= 300),
  url text not null default '' check (char_length(url) <= 600),
  cree_le timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  fil text not null references public.fils(cle) on delete cascade,
  user_id uuid not null references public.profils(id) on delete cascade,
  parent_id uuid references public.messages(id) on delete cascade,
  corps text not null check (char_length(btrim(corps)) between 1 and 1000),
  masque boolean not null default false,
  cree_le timestamptz not null default now()
);
create index if not exists messages_fil_idx on public.messages(fil, cree_le);
create index if not exists messages_user_idx on public.messages(user_id, cree_le desc);

create table if not exists public.likes (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profils(id) on delete cascade,
  cree_le timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table if not exists public.signalements (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profils(id) on delete cascade,
  raison text not null check (raison in ('spam','abus','illegal','escroquerie','autre')),
  cree_le timestamptz not null default now(),
  traite boolean not null default false,
  primary key (message_id, user_id)
);

create table if not exists public.blocages (
  user_id uuid not null references public.profils(id) on delete cascade,
  bloque_id uuid not null references public.profils(id) on delete cascade,
  cree_le timestamptz not null default now(),
  primary key (user_id, bloque_id),
  check (user_id <> bloque_id)
);

-- Tout passe par les fonctions ci-dessous : aucun accès direct aux tables depuis l'appli.
alter table public.fils enable row level security;
alter table public.messages enable row level security;
alter table public.likes enable row level security;
alter table public.signalements enable row level security;
alter table public.blocages enable row level security;
revoke all on public.fils, public.messages, public.likes, public.signalements, public.blocages from anon, authenticated;

-- Lecture : ouverte à tous (même sans compte), sans les messages masqués ni ceux des membres bloqués.
create or replace function public.dsc_messages(p_cle text)
returns table(id uuid, parent_id uuid, user_id uuid, pseudo text, couleur smallint, corps text, cree_le timestamptz, likes bigint, aime boolean)
language sql stable security definer set search_path = public as $$
  select m.id, m.parent_id, m.user_id, p.pseudo, p.couleur, m.corps, m.cree_le,
         (select count(*) from public.likes l where l.message_id = m.id),
         exists(select 1 from public.likes l where l.message_id = m.id and l.user_id = auth.uid())
  from public.messages m
  join public.profils p on p.id = m.user_id
  where m.fil = p_cle and not m.masque
    and not exists(select 1 from public.blocages b where b.user_id = auth.uid() and b.bloque_id = m.user_id)
    and not exists(select 1 from public.blocages b where b.user_id = m.user_id and b.bloque_id = auth.uid())
  order by m.cree_le
  limit 500
$$;

create or replace function public.dsc_poster(p_cle text, p_titre text, p_url text, p_corps text, p_parent uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); nid uuid; n int;
begin
  if uid is null then raise exception 'Connecte-toi pour écrire'; end if;
  if not exists(select 1 from public.profils where id = uid) then raise exception 'Choisis un pseudo avant d''écrire'; end if;
  select count(*) into n from public.messages where user_id = uid and cree_le > now() - interval '1 minute';
  if n >= 8 then raise exception 'Trop de messages d''un coup, patiente une minute'; end if;
  if p_parent is not null and not exists(select 1 from public.messages where id = p_parent and fil = p_cle and not masque) then
    raise exception 'Message introuvable';
  end if;
  insert into public.fils(cle, titre, url) values (p_cle, left(coalesce(p_titre,''),300), left(coalesce(p_url,''),600)) on conflict (cle) do nothing;
  insert into public.messages(fil, user_id, parent_id, corps) values (p_cle, uid, p_parent, btrim(p_corps)) returning id into nid;
  return nid;
end $$;

create or replace function public.dsc_aimer(p_id uuid, p_oui boolean)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Connecte-toi pour aimer'; end if;
  if p_oui then
    insert into public.likes(message_id, user_id) select p_id, uid where exists(select 1 from public.messages where id = p_id and not masque) on conflict do nothing;
  else delete from public.likes where message_id = p_id and user_id = uid; end if;
end $$;

-- Au 3e signalement de membres différents, le message est masqué en attendant l'examen par l'équipe.
create or replace function public.dsc_signaler(p_id uuid, p_raison text)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Connecte-toi pour signaler'; end if;
  insert into public.signalements(message_id, user_id, raison) values (p_id, uid, p_raison) on conflict do nothing;
  if (select count(*) from public.signalements where message_id = p_id) >= 3 then
    update public.messages set masque = true where id = p_id;
  end if;
end $$;

create or replace function public.dsc_bloquer(p_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connecte-toi pour bloquer'; end if;
  insert into public.blocages(user_id, bloque_id) values (auth.uid(), p_uid) on conflict do nothing;
end $$;

revoke all on function public.dsc_messages(text), public.dsc_poster(text,text,text,text,uuid), public.dsc_aimer(uuid,boolean), public.dsc_signaler(uuid,text), public.dsc_bloquer(uuid) from public;
grant execute on function public.dsc_messages(text) to anon, authenticated;
grant execute on function public.dsc_poster(text,text,text,text,uuid), public.dsc_aimer(uuid,boolean), public.dsc_signaler(uuid,text), public.dsc_bloquer(uuid) to authenticated;

commit;
