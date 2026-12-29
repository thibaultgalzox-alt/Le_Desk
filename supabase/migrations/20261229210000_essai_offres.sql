-- Essayer les offres depuis son propre compte (propriétaire seulement) : le niveau essayé remplace le vrai, partout, tant qu'il est posé.
-- Le droit vient de la ligne « proprietaire » du compte, que l'appli ne peut pas écrire.
alter table public.abonnements add column essai smallint check (essai in (0, 1, 2));

create or replace function public.mon_compte() returns json language sql stable security definer set search_path = '' as $$
  select json_build_object('id', u.id, 'pseudo', p.pseudo, 'couleur', p.couleur,
    'niveau', coalesce(case when a.source = 'proprietaire' then a.essai end, a.niveau, 0),
    'essai', case when a.source = 'proprietaire' then a.essai end,
    'essayer', coalesce(a.source = 'proprietaire', false))
  from auth.users u left join public.profils p on p.id = u.id
  left join public.abonnements a on a.user_id = u.id and (a.fin is null or a.fin > now())
  where u.id = auth.uid()
$$;

-- p_niveau : 0 Gratuit, 1 Plus, 2 Pro avec ses limites ; null rend l'accès complet
create function public.essayer_offre(p_niveau integer) returns json language plpgsql security definer set search_path = '' as $$
begin
  update public.abonnements set essai = p_niveau, maj_le = now()
    where user_id = auth.uid() and source = 'proprietaire' and (fin is null or fin > now());
  if not found then raise exception 'réservé au propriétaire'; end if;
  return public.mon_compte();
end $$;

-- Remet à zéro les fiches et les questions comptées aujourd'hui, pour refaire un essai
create function public.remettre_compteurs() returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.abonnements where user_id = auth.uid() and source = 'proprietaire' and (fin is null or fin > now())) then
    raise exception 'réservé au propriétaire'; end if;
  update public.usage_jour set cles = '{}' where user_id = auth.uid();
end $$;

revoke execute on function public.essayer_offre(integer), public.remettre_compteurs() from public, anon;
grant execute on function public.essayer_offre(integer), public.remettre_compteurs() to authenticated;
