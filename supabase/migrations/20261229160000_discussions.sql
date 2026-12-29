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
