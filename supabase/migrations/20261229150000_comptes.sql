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
