#!/bin/sh
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
# Pin the compose file, project name, and lab env-file. Never infer production credentials or targets.
[ -f "$here/.env" ] || { echo "Falta continuity/.env local" >&2; exit 1; }
# Refuse Docker remote selectors, including a remote default context. Use the local default context only.
[ -z "${DOCKER_HOST:-}${DOCKER_CONTEXT:-}" ] || { echo "Quite DOCKER_HOST y DOCKER_CONTEXT; solo Docker local." >&2; exit 1; }
# Compose receives only the credentials provided by its dedicated .env.
unset ELISA_LAB_SECRET ELISA_LAB_DB_PASSWORD COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES COMPOSE_DISABLE_ENV_FILE
endpoint=$(docker context inspect default --format '{{.Endpoints.docker.Host}}')
case "$endpoint" in
  unix://*|npipe://*) ;;
  *) echo "El contexto Docker default no apunta a un socket local." >&2; exit 1 ;;
esac
exec docker --context default compose --project-name elisa-apf4-continuity --env-file "$here/.env" -f "$here/compose.yml" "$@"
