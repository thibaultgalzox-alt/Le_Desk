\set ON_ERROR_STOP on
create function pg_temp.refuse(q text) returns text language plpgsql as $$
begin execute q; raise exception 'AURAIT DÛ ÊTRE REFUSÉ : %', q using errcode = 'XX001';
exception when sqlstate 'XX001' then raise; when others then return 'refusé : ' || sqlerrm; end $$;
insert into auth.users values ('00000000-0000-0000-0000-0000000000c1', 'p@x'), ('00000000-0000-0000-0000-0000000000c2', 'i@x'), ('00000000-0000-0000-0000-0000000000c3', 'n@x');
insert into public.abonnements (user_id, niveau, source) values ('00000000-0000-0000-0000-0000000000c1', 2, 'proprietaire'), ('00000000-0000-0000-0000-0000000000c2', 1, 'offert');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c1';
do $$ declare j json; begin
  assert (public.mon_compte() ->> 'niveau')::int = 2 and (public.mon_compte() ->> 'essayer')::boolean and public.mon_compte() ->> 'essai' is null;
  j := public.essayer_offre(0); assert (j ->> 'niveau')::int = 0 and (j ->> 'essai')::int = 0;
  assert public.compter('fiche', 'A', 1) = 0; assert public.compter('fiche', 'B', 1) = -1;
  perform public.remettre_compteurs(); assert public.compter('fiche', 'B', 1) = 0, 'compteur pas remis à zéro';
  assert (public.essayer_offre(1) ->> 'niveau')::int = 1; assert (public.essayer_offre(null) ->> 'niveau')::int = 2;
end $$;
select pg_temp.refuse('select public.essayer_offre(3)');
select pg_temp.refuse('update public.abonnements set essai = 1');
-- un invité et un inconnu ne changent rien, même en écrivant à la main
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c2';
select pg_temp.refuse('select public.essayer_offre(2)'); select pg_temp.refuse('select public.remettre_compteurs()');
do $$ begin assert (public.mon_compte() ->> 'niveau')::int = 1 and not (public.mon_compte() ->> 'essayer')::boolean; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c3';
select pg_temp.refuse('select public.essayer_offre(2)');
do $$ begin assert (public.mon_compte() ->> 'niveau')::int = 0 and not (public.mon_compte() ->> 'essayer')::boolean; end $$;
set role anon; select pg_temp.refuse('select public.essayer_offre(2)'); select pg_temp.refuse('select public.remettre_compteurs()');
\echo ESSAI DES OFFRES OK
