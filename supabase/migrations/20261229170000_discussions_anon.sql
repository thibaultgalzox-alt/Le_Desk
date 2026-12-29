-- Les fonctions d'écriture des discussions ne sont pas appelables sans compte (elles vérifiaient déjà auth.uid()).
revoke execute on function public.dsc_poster(text,text,text,text,uuid), public.dsc_aimer(uuid,boolean), public.dsc_signaler(uuid,text), public.dsc_bloquer(uuid) from anon;
