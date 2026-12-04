#!/usr/bin/env bash
# Non-destructive: encrypted off-site backups of the synthetic lab, or restore to a fresh lab DB.
set -Eeuo pipefail
umask 077
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
lab=(sh "$here/lab.sh")
die() { echo "$*" >&2; exit 1; }

for exe in aws sha256sum openssl; do command -v "$exe" >/dev/null || die "Instale $exe."; done
bucket=${ELISA_LAB_BACKUP_PREFIX:-}
[[ "$bucket" =~ ^s3://[a-z0-9][a-z0-9.-]*[/][a-zA-Z0-9/_-]+$ ]] ||
  die "Defina ELISA_LAB_BACKUP_PREFIX=s3://bucket/prefijo-laboratorio."
bucket=${bucket%/}
cert=${ELISA_LAB_BACKUP_CERT:-}
expected_cert=${ELISA_LAB_BACKUP_CERT_SHA256:-}
[[ -r "$cert" && "$expected_cert" =~ ^[0-9a-f]{64}$ ]] ||
  die "Configure el certificado público CMS y su huella SHA-256 DER verificada."
actual_cert=$(openssl x509 -in "$cert" -outform DER | sha256sum | cut -d' ' -f1)
[[ "$actual_cert" == "$expected_cert" ]] || die "El certificado no coincide con la huella esperada."
tmp=$(mktemp -d)
trap 'rm -f -- "$tmp"/artifact.cms "$tmp"/artifact.sha256; rmdir -- "$tmp"' EXIT

case "${1:-}" in
  backup)
    [[ $# == 1 ]] || die "Uso: bash continuity/backup.sh backup"
    stamp="$(date -u +%Y%m%dT%H%M%SZ)-$(openssl rand -hex 6)"
    name="elisa-lab-$stamp.dump.cms"
    sh "$here/mark.sh" >&2
    # The DB command uses the lab DB container socket, never a Render hostname.
    "${lab[@]}" exec -T lab-db pg_dump -U elisa_lab -Fc elisa_continuity_lab |
        openssl cms -encrypt -binary -stream -aes-256-gcm -recip "$cert" -outform DER -out "$tmp/artifact.cms"
    sha256sum "$tmp/artifact.cms" | cut -d' ' -f1 > "$tmp/artifact.sha256"
    aws s3 cp "$tmp/artifact.cms" "$bucket/$name" --only-show-errors
    aws s3 cp "$tmp/artifact.sha256" "$bucket/$name.sha256" --only-show-errors
    printf 'backup_uploaded_utc=%s object=%s ciphertext_bytes=%s sha256=%s\n' \
      "$(date -u +%FT%TZ)" "$name" "$(wc -c < "$tmp/artifact.cms")" "$(cat "$tmp/artifact.sha256")"
    ;;
  restore)
    [[ $# == 2 ]] || die "Uso: bash continuity/backup.sh restore <nombre_del_objeto>"
    name=$2
    [[ "$name" =~ ^elisa-lab-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}\.dump\.cms$ ]] ||
      die "Nombre de respaldo de laboratorio inválido."
    aws s3 cp "$bucket/$name" "$tmp/artifact.cms" --only-show-errors
    aws s3 cp "$bucket/$name.sha256" "$tmp/artifact.sha256" --only-show-errors
    hash=$(cat "$tmp/artifact.sha256")
    [[ "$hash" =~ ^[0-9a-f]{64}$ ]] || die "SHA-256 remoto con formato inválido."
    test "$(sha256sum "$tmp/artifact.cms" | cut -d' ' -f1)" = "$hash" || die "SHA-256 no coincide."
    # Refuse any restore if the dedicated sandbox container already exists.
    existing=$("${lab[@]}" --profile restore ps --all -q restore-db)
    [[ -z "$existing" ]] ||
      die "Ya existe el contenedor restore-db. Conserve su evidencia; use un sandbox limpio."
    key=${ELISA_LAB_RESTORE_KEY:-}
    [[ -r "$key" ]] || die "Solo el custodio de restauración debe configurar ELISA_LAB_RESTORE_KEY."
    decrypt=(openssl cms -decrypt -binary -inform DER -in "$tmp/artifact.cms" -recip "$cert" -inkey "$key")
    # Verify authenticated ciphertext before opening the DB; never save plaintext to disk.
    "${decrypt[@]}" >/dev/null
    prepare_start=$(date +%s)
    "${lab[@]}" --profile restore up -d --wait --wait-timeout 60 restore-db >&2
    conn=(psql -X -v ON_ERROR_STOP=1 -U elisa_restore -d elisa_continuity_restore)
    table_count=$("${lab[@]}" --profile restore exec -T restore-db "${conn[@]}" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
    [[ "$table_count" == "0" ]] || die "El sandbox no está vacío."
    started=$(date +%s)
    "${decrypt[@]}" |
      "${lab[@]}" --profile restore exec -T restore-db pg_restore -U elisa_restore -d elisa_continuity_restore --exit-on-error --single-transaction --no-owner --no-privileges
    restore_finished=$(date +%s)
    "${lab[@]}" --profile restore exec -T restore-db "${conn[@]}" <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM django_migrations) OR NOT EXISTS (SELECT FROM elisa_continuity_marker) THEN
    RAISE EXCEPTION 'Faltan migraciones o marcadores en la copia restaurada';
  END IF;
END $$;
SET TIMEZONE = 'UTC';
SELECT current_database() AS sandbox, count(*) AS django_migrations FROM django_migrations;
SELECT count(*) AS synthetic_events, max(committed_at) AS last_synthetic_commit_utc FROM elisa_continuity_marker;
SQL
    printf 'restore_completed_utc=%s object=%s pg_restore_s=%s sandbox_plus_restore_s=%s sha256_verified=yes\n' \
      "$(date -u +%FT%TZ)" "$name" "$((restore_finished-started))" "$((restore_finished-prepare_start))"
    ;;
  *) die "Uso: bash continuity/backup.sh backup | restore <nombre_del_objeto>" ;;
esac
