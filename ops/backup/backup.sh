#!/bin/sh
set -eu
umask 077

: "${DATABASE_URL:?Set the private PostgreSQL database URL}"
: "${AWS_ENDPOINT_URL:?Set the Railway storage endpoint}"
: "${BACKUP_BUCKET:?Set the Railway bucket name}"
: "${AWS_ACCESS_KEY_ID:?Set the Railway bucket access key ID}"
: "${AWS_SECRET_ACCESS_KEY:?Set the Railway bucket access key}"

archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
name="finance/$(date -u +%Y-%m-%dT%H%M%SZ).dump"

PGCONNECT_TIMEOUT=10 pg_dump --dbname="$DATABASE_URL" --schema=finance --format=custom --no-owner --no-privileges --file="$archive"
pg_restore --list "$archive" >/dev/null
aws s3 cp "$archive" "s3://$BACKUP_BUCKET/$name" --no-progress --only-show-errors
remote_size=$(aws s3api head-object --bucket "$BACKUP_BUCKET" --key "$name" --query ContentLength --output text)
if [ "$remote_size" -ne "$(wc -c < "$archive")" ]; then
  echo 'Backup size verification failed' >&2
  exit 1
fi
printf 'Verified PostgreSQL backup %s (%s bytes)\n' "$name" "$remote_size"
