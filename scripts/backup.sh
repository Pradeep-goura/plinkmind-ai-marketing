#!/bin/sh
# Saves every database (main and each workspace) plus the uploaded files into backups/<date>/.
# Run it from the project folder on the server. It never prints passwords.
# With the bundled Postgres (docker compose) it dumps through the postgres container.
# For another Postgres server, set DATABASE_URL in the environment and install pg_dump.
set -e
STAMP=$(date +%Y%m%d-%H%M)
OUT="backups/$STAMP"
mkdir -p "$OUT"

if [ -n "$DATABASE_URL" ]; then
  # Same server for all databases: swap the database name in the address.
  BASE="${DATABASE_URL%/*}"
  run_psql() { psql "$BASE/postgres" -At -c "$1"; }
  run_dump() { pg_dump -Fc "$BASE/$1"; }
else
  run_psql() { docker compose exec -T postgres psql -U plinkmind -d postgres -At -c "$1"; }
  run_dump() { docker compose exec -T postgres pg_dump -U plinkmind -Fc "$1"; }
fi

# plinkmind = the owner's data, main = accounts and workspaces, ws_* = one per workspace.
DBS=$(run_psql "select datname from pg_database where datname in ('plinkmind','main') or datname ~ '^ws_[0-9a-f]{32}\$' order by 1")
COUNT=0
for DB in $DBS; do
  run_dump "$DB" > "$OUT/$DB.dump"
  COUNT=$((COUNT + 1))
done
echo "Saved $COUNT databases to $OUT"

# Uploaded and generated files (the app-data volume, or ./data when run without Docker).
if docker compose ps -q app >/dev/null 2>&1 && [ -n "$(docker compose ps -q app)" ]; then
  docker run --rm -v "$(basename "$PWD")_app-data:/data:ro" -v "$PWD/$OUT:/backup" alpine tar czf /backup/files.tar.gz -C /data .
elif [ -d data ]; then
  tar czf "$OUT/files.tar.gz" -C data .
fi
ls -lh "$OUT"
echo "Copy $OUT somewhere else too. Restore a database with: pg_restore -d <name> --clean <file>.dump"
