-- Modération des discussions (29 déc. 2026). Réservée aux comptes listés dans public.moderateurs, vérifiés par auth.uid() côté serveur.
-- Aucun droit d'écriture sur moderateurs depuis l'appli : l'identifiant se pose à la main dans l'éditeur SQL (voir moderateur-a-coller.sql).
create table if not exists public.moderateurs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  cree_le timestamptz not null default now()
);
create table if not exists public.exclus (
  user_id uuid primary key references auth.users(id) on delete cascade,
  raison text not null default '',
  cree_le timestamptz not null default now()
);
alter table public.moderateurs enable row level security;
alter table public.exclus enable row level security;
revoke all on public.moderateurs, public.exclus from anon, authenticated;

create or replace function public.dsc_est_modo() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.moderateurs where user_id = auth.uid())
$$;

-- Messages signalés non traités, les plus signalés d'abord.
create or replace function public.dsc_modo_signales()
returns table(id uuid, fil text, titre text, user_id uuid, pseudo text, corps text, cree_le timestamptz, masque boolean, nb bigint, raisons text, exclu boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.dsc_est_modo() then raise exception 'Accès refusé'; end if;
  return query
    select m.id, m.fil, f.titre, m.user_id, coalesce(p.pseudo, 'Ancien membre'), m.corps, m.cree_le, m.masque,
           count(*) filter (where not s.traite), string_agg(distinct s.raison, ', ') filter (where not s.traite),
           exists(select 1 from public.exclus e where e.user_id = m.user_id)
    from public.signalements s
    join public.messages m on m.id = s.message_id
    join public.fils f on f.cle = m.fil
    left join public.profils p on p.id = m.user_id
    where not s.traite
    group by m.id, f.titre, p.pseudo
    order by count(*) filter (where not s.traite) desc, m.cree_le desc
    limit 100;
end $$;

-- Actions : 'masquer', 'retablir' (remet visible et clôt les signalements), 'ignorer' (clôt sans toucher),
-- 'exclure' (masque tous ses messages et lui interdit d'écrire), 'reintegrer'.
create or replace function public.dsc_modo_agir(p_id uuid, p_action text)
returns void language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if not public.dsc_est_modo() then raise exception 'Accès refusé'; end if;
  select user_id into u from public.messages where id = p_id;
  if p_action = 'masquer' then
    update public.messages set masque = true where id = p_id;
    update public.signalements set traite = true where message_id = p_id;
  elsif p_action = 'retablir' then
    update public.messages set masque = false where id = p_id;
    update public.signalements set traite = true where message_id = p_id;
  elsif p_action = 'ignorer' then
    update public.signalements set traite = true where message_id = p_id;
  elsif p_action = 'exclure' then
    if u is null then raise exception 'Auteur inconnu'; end if;
    if exists(select 1 from public.moderateurs where user_id = u) then raise exception 'Un modérateur ne peut pas être exclu'; end if;
    insert into public.exclus(user_id, raison) values (u, 'Exclu après signalement') on conflict do nothing;
    update public.messages set masque = true where user_id = u;
    update public.signalements set traite = true where message_id in (select id from public.messages where user_id = u);
  elsif p_action = 'reintegrer' then
    if u is null then raise exception 'Auteur inconnu'; end if;
    delete from public.exclus where user_id = u;
  else raise exception 'Action inconnue'; end if;
end $$;

-- Un membre exclu ne peut plus écrire ni créer de sujet (dsc_poster repart de la version de l'audit : 8 par minute, 120 par heure).
create or replace function public.dsc_poster(p_cle text, p_titre text, p_url text, p_corps text, p_parent uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); nid uuid; n int;
begin
  if uid is null then raise exception 'Connecte-toi pour écrire'; end if;
  if exists(select 1 from public.exclus where user_id = uid) then raise exception 'Ton compte ne peut plus écrire dans les discussions'; end if;
  if not exists(select 1 from public.profils where id = uid) then raise exception 'Choisis un pseudo avant d''écrire'; end if;
  select count(*) into n from public.messages where user_id = uid and cree_le > now() - interval '1 minute';
  if n >= 8 then raise exception 'Trop de messages d''un coup, patiente une minute'; end if;
  select count(*) into n from public.messages where user_id = uid and cree_le > now() - interval '1 hour';
  if n >= 120 then raise exception 'Trop de messages cette heure-ci, reviens plus tard'; end if;
  if p_parent is not null and not exists(select 1 from public.messages where id = p_parent and fil = p_cle and not masque) then
    raise exception 'Message introuvable';
  end if;
  insert into public.fils(cle, titre, url) values (p_cle, left(coalesce(p_titre,''),300), left(coalesce(p_url,''),600)) on conflict (cle) do nothing;
  insert into public.messages(fil, user_id, parent_id, corps) values (p_cle, uid, p_parent, btrim(p_corps)) returning id into nid;
  return nid;
end $$;

create or replace function public.dsc_creer_sujet(p_titre text, p_corps text)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); k text; mid uuid; n int;
begin
  if uid is null then raise exception 'Connecte-toi pour écrire'; end if;
  if exists(select 1 from public.exclus where user_id = uid) then raise exception 'Ton compte ne peut plus écrire dans les discussions'; end if;
  if not exists(select 1 from public.profils where id = uid) then raise exception 'Choisis un pseudo avant d''écrire'; end if;
  if char_length(btrim(coalesce(p_titre,''))) < 4 or char_length(btrim(p_titre)) > 120 then raise exception 'Le titre doit faire de 4 à 120 caractères'; end if;
  if char_length(btrim(coalesce(p_corps,''))) < 1 or char_length(p_corps) > 1000 then raise exception 'Le message doit faire de 1 à 1000 caractères'; end if;
  select count(*) into n from public.fils where auteur = uid and cree_le > now() - interval '1 hour';
  if n >= 3 then raise exception 'Trois sujets par heure au maximum, patiente un peu'; end if;
  k := 'f:' || replace(gen_random_uuid()::text, '-', '');
  insert into public.fils(cle, titre, url, auteur) values (k, btrim(p_titre), '', uid);
  insert into public.messages(fil, user_id, corps) values (k, uid, btrim(p_corps)) returning id into mid;
  update public.fils set premier = mid where cle = k;
  return k;
end $$;

revoke all on function public.dsc_est_modo(), public.dsc_modo_signales(), public.dsc_modo_agir(uuid,text) from public, anon;
grant execute on function public.dsc_est_modo(), public.dsc_modo_signales(), public.dsc_modo_agir(uuid,text) to authenticated;
revoke all on function public.dsc_poster(text,text,text,text,uuid), public.dsc_creer_sujet(text,text) from public, anon;
grant execute on function public.dsc_poster(text,text,text,text,uuid), public.dsc_creer_sujet(text,text) to authenticated;
