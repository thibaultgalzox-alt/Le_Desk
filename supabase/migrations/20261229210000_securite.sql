-- Audit de sécurité du 29 déc. 2026. Aucune suppression ni destruction dans ce fichier.

-- 1) compter(...) : le maximum venait de l'appelant. Un compte gratuit pouvait appeler la fonction directement avec p_max = 100
--    pour inscrire 100 fiches dans son compteur du jour, puis les ouvrir toutes via le Worker. Le plafond dépend maintenant du genre
--    (mêmes valeurs que PUB_FICHES et PUB_IA_JOUR dans cloudflare/agenda-worker.js : à changer ensemble).
create or replace function public.compter(p_genre text, p_cle text, p_max integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); j date := (now() at time zone 'Europe/Paris')::date; c text[];
begin
  if u is null then raise exception 'connexion requise'; end if;
  p_max := least(greatest(p_max, 0), case p_genre when 'fiche' then 3 when 'ia' then 20 else 0 end); p_cle := left(p_cle, 40);
  insert into public.usage_jour (user_id, jour, genre) values (u, j, p_genre) on conflict do nothing;
  select cles into c from public.usage_jour where user_id = u and jour = j and genre = p_genre for update;
  if p_cle = any (c) then return greatest(p_max - cardinality(c), 0); end if;
  if cardinality(c) >= p_max then return -1; end if;
  update public.usage_jour set cles = c || p_cle where user_id = u and jour = j and genre = p_genre;
  return p_max - cardinality(c) - 1;
end $$;

-- 2) Messages : en plus des 8 par minute, 120 par heure et par membre (un compte seul ne peut plus inonder les discussions).
-- 3) Signalements : seuls comptent ceux de comptes ouverts depuis plus d'une heure, pour que trois comptes jetables
--    ne puissent pas masquer le message de quelqu'un d'autre.
create or replace function public.dsc_poster(p_cle text, p_titre text, p_url text, p_corps text, p_parent uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); nid uuid; n int;
begin
  if uid is null then raise exception 'Connecte-toi pour écrire'; end if;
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

create or replace function public.dsc_signaler(p_id uuid, p_raison text)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Connecte-toi pour signaler'; end if;
  insert into public.signalements(message_id, user_id, raison) values (p_id, uid, p_raison) on conflict do nothing;
  if (select count(*) from public.signalements s join public.profils p on p.id = s.user_id
        where s.message_id = p_id and p.cree_le < now() - interval '1 hour') >= 3 then
    update public.messages set masque = true where id = p_id;
  end if;
end $$;

-- Les droits d'exécution restent ceux fixés auparavant (create or replace ne les change pas).
