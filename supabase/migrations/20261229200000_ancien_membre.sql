-- Suppression d'un compte : les sujets et les messages restent, avec « Ancien membre » comme auteur (décision de tHIBS, 29 déc. 2026).
-- Rien de personnel ne reste lié au message : l'identifiant d'auteur est mis à NULL. Ses likes, signalements et blocages partent avec lui.
-- Contient « drop constraint » : Supabase peut demander une confirmation.
alter table public.messages drop constraint messages_user_id_fkey;
alter table public.messages alter column user_id drop not null;
alter table public.messages add constraint messages_user_id_fkey foreign key (user_id) references public.profils(id) on delete set null;
alter table public.fils drop constraint fils_auteur_fkey;
alter table public.fils add constraint fils_auteur_fkey foreign key (auteur) references public.profils(id) on delete set null;

create or replace function public.dsc_messages(p_cle text)
returns table(id uuid, parent_id uuid, user_id uuid, pseudo text, couleur smallint, corps text, cree_le timestamptz, likes bigint, aime boolean)
language sql stable security definer set search_path = public as $$
  select m.id, m.parent_id, m.user_id, coalesce(p.pseudo, 'Ancien membre'), coalesce(p.couleur, 0::smallint), m.corps, m.cree_le,
         (select count(*) from public.likes l where l.message_id = m.id),
         exists(select 1 from public.likes l where l.message_id = m.id and l.user_id = auth.uid())
  from public.messages m
  left join public.profils p on p.id = m.user_id
  where m.fil = p_cle and not m.masque
    and not exists(select 1 from public.blocages b where b.user_id = auth.uid() and b.bloque_id = m.user_id)
    and not exists(select 1 from public.blocages b where b.user_id = m.user_id and b.bloque_id = auth.uid())
  order by m.cree_le
  limit 500
$$;

create or replace function public.dsc_forum(p_tri text default 'pert')
returns table(cle text, titre text, auteur_id uuid, pseudo text, couleur smallint, extrait text, cree_le timestamptz, nb bigint, likes bigint, dernier timestamptz)
language sql stable security definer set search_path = public as $$
  select f.cle, f.titre, f.auteur, coalesce(p.pseudo, 'Ancien membre'), coalesce(p.couleur, 0::smallint), left(pm.corps, 160), f.cree_le,
         (select count(*) from public.messages m where m.fil = f.cle and not m.masque) as nb,
         (select count(*) from public.likes l join public.messages m on m.id = l.message_id where m.fil = f.cle and not m.masque) as likes,
         coalesce((select max(m.cree_le) from public.messages m where m.fil = f.cle and not m.masque), f.cree_le) as dernier
  from public.fils f
  left join public.profils p on p.id = f.auteur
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
