\set ON_ERROR_STOP on
create function pg_temp.refuse(q text) returns text language plpgsql as $$
begin execute q; raise exception 'AURAIT DÛ ÊTRE REFUSÉ : %', q using errcode = 'XX001';
exception when sqlstate 'XX001' then raise; when others then return 'refusé : ' || sqlerrm; end $$;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a', 'a@x'), ('00000000-0000-0000-0000-00000000000b', 'b@x');
insert into public.abonnements (user_id, niveau, fin) values ('00000000-0000-0000-0000-00000000000b', 2, now() - interval '1 day');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into public.profils (id, pseudo) values ('00000000-0000-0000-0000-00000000000a', 'Alice');
select pg_temp.refuse($$insert into public.profils (id, pseudo) values ('00000000-0000-0000-0000-00000000000b', 'Bob')$$);
select pg_temp.refuse($$update public.profils set pseudo = 'TRADY_1'$$);
select pg_temp.refuse($$insert into public.abonnements (user_id, niveau) values (auth.uid(), 2)$$);
select pg_temp.refuse($$update public.abonnements set niveau = 2$$);
select pg_temp.refuse($$select * from public.usage_jour$$);
do $$ declare n int; begin
  select count(*) into n from public.abonnements; assert n = 0, 'abonnement d''un autre visible';
  assert public.compter('fiche', 'A', 2) = 1; assert public.compter('fiche', 'B', 2) = 0; assert public.compter('fiche', 'A', 2) = 0; assert public.compter('fiche', 'C', 2) = -1;
  assert public.mon_compte() ->> 'pseudo' = 'Alice'; assert (public.mon_compte() ->> 'niveau')::int = 0;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.refuse($$insert into public.profils (id, pseudo) values (auth.uid(), 'aLICE')$$);
do $$ declare n int; begin
  assert (public.mon_compte() ->> 'niveau')::int = 0, 'abonnement fini encore actif';
  update public.profils set pseudo = 'Volé' where pseudo = 'Alice'; get diagnostics n = row_count; assert n = 0, 'profil d''un autre modifié';
  perform public.supprimer_mon_compte();
end $$;
reset role; do $$ begin assert (select count(*) from auth.users) = 1 and (select count(*) from public.abonnements) = 0; end $$;
set role anon; set request.jwt.claim.sub = ''; select pg_temp.refuse('select public.mon_compte()'); select pg_temp.refuse('select public.supprimer_mon_compte()');
do $$ begin assert (select count(*) from public.profils) = 1; end $$;
\echo COMPTES OK
