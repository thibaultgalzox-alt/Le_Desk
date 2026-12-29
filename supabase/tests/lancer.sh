#!/bin/bash
# Essaie toutes les migrations puis leurs contrôles sur une base jetable (PostgreSQL local, superutilisateur)
set -e; cd "$(dirname "$0")"; B=essai_$$; createdb $B; trap "dropdb --if-exists $B; psql -qd postgres -c 'drop role if exists anon, authenticated, service_role'" EXIT
psql -qX -v ON_ERROR_STOP=1 -d $B -f socle.sql; for f in ../migrations/*.sql; do psql -qX1 -v ON_ERROR_STOP=1 -d $B -f "$f"; done
for f in *.sql; do [ $f = socle.sql ] || psql -qXt -v ON_ERROR_STOP=1 -d $B -f $f; done
