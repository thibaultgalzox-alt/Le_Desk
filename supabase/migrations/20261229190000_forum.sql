-- Forum d'idées (29 déc. 2026) : sujets libres, mêmes messages, likes et modération que les discussions sous les news.
-- Aucune suppression ni destruction dans ce fichier.
alter table public.fils add column if not exists auteur uuid references public.profils(id) on delete cascade;
alter table public.fils add column if not exists premier uuid references public.messages(id) on delete set null;

-- Liste des sujets du forum, avec activité : p_tri = 'pert' (likes et réponses) ou 'recent'.
create or replace function public.dsc_forum(p_tri text default 'pert')
returns table(cle text, titre text, auteur_id uuid, pseudo text, couleur smallint, extrait text, cree_le timestamptz, nb bigint, likes bigint, dernier timestamptz)
language sql stable security definer set search_path = public as $$
  select f.cle, f.titre, f.auteur, p.pseudo, p.couleur, left(pm.corps, 160), f.cree_le,
         (select count(*) from public.messages m where m.fil = f.cle and not m.masque) as nb,
         (select count(*) from public.likes l join public.messages m on m.id = l.message_id where m.fil = f.cle and not m.masque) as likes,
         coalesce((select max(m.cree_le) from public.messages m where m.fil = f.cle and not m.masque), f.cree_le) as dernier
  from public.fils f
  join public.profils p on p.id = f.auteur
  join public.messages pm on pm.id = f.premier and not pm.masque
  where f.cle like 'f:%'
    and not exists(select 1 from public.blocages b where b.user_id = auth.uid() and b.bloque_id = f.auteur)
    and not exists(select 1 from public.blocages b where b.user_id = f.auteur and b.bloque_id = auth.uid())
  order by case when p_tri = 'recent' then extract(epoch from f.cree_le) else
    ((select count(*) from public.likes l join public.messages m on m.id = l.message_id where m.fil = f.cle and not m.masque) * 3
     + (select count(*) from public.messages m where m.fil = f.cle and not m.masque)
     ) / power(extract(epoch from (now() - f.cree_le)) / 86400 + 2, 1.2) end desc nulls last, f.cree_le desc
  limit 100
$$;

-- Création d'un sujet : le titre plus un premier message (3 sujets par heure et par membre).
create or replace function public.dsc_creer_sujet(p_titre text, p_corps text)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); k text; mid uuid; n int;
begin
  if uid is null then raise exception 'Connecte-toi pour écrire'; end if;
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

revoke all on function public.dsc_forum(text), public.dsc_creer_sujet(text,text) from public, anon;
grant execute on function public.dsc_forum(text) to anon, authenticated;
grant execute on function public.dsc_creer_sujet(text,text) to authenticated;
