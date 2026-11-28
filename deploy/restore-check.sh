#!/usr/bin/env bash
set -euo pipefail
source="${1:?Pass a backup file}"
database="crm_restore_$(date +%s)_$$"
test -s "$source"
docker compose exec -T db createdb -U crm "$database"
trap 'docker compose exec -T db dropdb -U crm "$database"' EXIT
docker compose exec -T db pg_restore -U crm --exit-on-error -d "$database" < "$source"
docker compose exec -T db psql -U crm -d "$database" -v ON_ERROR_STOP=1 -c 'SELECT version FROM schema_migrations ORDER BY version; SELECT count(*) FROM orgs;'
