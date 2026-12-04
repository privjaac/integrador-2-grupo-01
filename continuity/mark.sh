#!/bin/sh
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
sh "$here/lab.sh" exec -T lab-db psql -X -v ON_ERROR_STOP=1 -U elisa_lab -d elisa_continuity_lab <<'SQL'
SET timezone = 'UTC';
CREATE TABLE IF NOT EXISTS elisa_continuity_marker (
  marker_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  committed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO elisa_continuity_marker DEFAULT VALUES
RETURNING marker_id, committed_at AS marker_utc;
SQL
