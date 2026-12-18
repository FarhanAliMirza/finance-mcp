#!/bin/sh
set -eu

: "${RESTORE_DATABASE_URL:?Set a new private restore database URL}"
[ "$#" -eq 1 ] || { echo 'Usage: restore.sh backup.dump' >&2; exit 2; }

export PGCONNECT_TIMEOUT=10
test "$(psql --dbname="$RESTORE_DATABASE_URL" -X -Atc "SELECT to_regnamespace('finance') IS NULL")" = t || {
  echo 'Use a fresh database with no finance schema.' >&2
  exit 1
}

psql --dbname="$RESTORE_DATABASE_URL" -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'finance_ledger_runtime') THEN
    CREATE ROLE finance_ledger_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
SQL
pg_restore --dbname="$RESTORE_DATABASE_URL" --no-owner --no-privileges --single-transaction "$1"
psql --dbname="$RESTORE_DATABASE_URL" -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
  UPDATE finance.api_keys SET revoked_at = now() WHERE revoked_at IS NULL;
  IF to_regclass('finance.sessions') IS NOT NULL THEN
    DELETE FROM finance.sessions;
    UPDATE finance.logins SET invite_digest = NULL, invite_until = NULL;
  END IF;
END $$;
SQL
