#!/bin/sh
# Saves every database (the owner's, pm_main and each workspace) plus the uploaded files into backups/<date>/.
# Run it from the project folder on the server. It never prints passwords.
# With the bundled Postgres (docker compose) it dumps through the postgres container.
# For another Postgres server, set DATABASE_URL in the environment and install psql and pg_dump.
set -eu
STAMP=$(date +%Y%m%d-%H%M)
OUT="backups/$STAMP"
mkdir -p "$OUT"
DATABASE_URL="${DATABASE_URL:-}"

if [ -n "$DATABASE_URL" ]; then
  # Split the address into front (up to the database name), database name and ?query, so the
  # query (for example ?sslmode=require) is kept for every database we open.
  NOQ="${DATABASE_URL%%\?*}"
  case "$DATABASE_URL" in *\?*) QUERY="?${DATABASE_URL#*\?}" ;; *) QUERY="" ;; esac
  BASE="${NOQ%/*}"
  OWNER_DB="${NOQ##*/}"
  [ -n "$OWNER_DB" ] || OWNER_DB=postgres
  run_psql() { psql "$BASE/postgres$QUERY" -At -c "$1"; }
  run_dump() { pg_dump -Fc "$BASE/$1$QUERY"; }
else
  OWNER_DB=plinkmind
  run_psql() { docker compose exec -T postgres psql -U plinkmind -d postgres -At -c "$1"; }
  run_dump() { docker compose exec -T postgres pg_dump -U plinkmind -Fc "$1"; }
fi

# OWNER_DB = the owner's data, pm_main = accounts and workspaces, ws_* = one per workspace.
DBS=$(run_psql "select datname from pg_database where datname in ('$OWNER_DB','pm_main') or datname ~ '^ws_[0-9a-f]{32}\$' order by 1")
COUNT=0
for DB in $DBS; do
  run_dump "$DB" > "$OUT/$DB.dump"
  COUNT=$((COUNT + 1))
done
echo "Saved $COUNT databases to $OUT"

# Uploaded and generated files (the app-data volume, or ./data when run without Docker).
if [ -z "$DATABASE_URL" ] && [ -n "$(docker compose ps -q app 2>/dev/null)" ]; then
  docker run --rm -v "$(basename "$PWD")_app-data:/data:ro" -v "$PWD/$OUT:/backup" alpine tar czf /backup/files.tar.gz -C /data .
elif [ -d data ]; then
  tar czf "$OUT/files.tar.gz" -C data .
fi
ls -lh "$OUT"
echo "Copy $OUT somewhere else too. Restore a database with: pg_restore -d <name> --clean <file>.dump"
