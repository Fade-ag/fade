#!/usr/bin/env bash
# Copies the Anchor IDL + generated TS type into the SDK.
# Runs automatically as the Anchor post-build hook; safe to run by hand.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/packages/contracts/target"
DST="$ROOT/packages/sdk/src/idl"

if [[ ! -f "$SRC/idl/fade.json" || ! -f "$SRC/types/fade.ts" ]]; then
  echo "sync-idl: no IDL in $SRC (build with IDL first)" >&2
  exit 1
fi

mkdir -p "$DST"
cp "$SRC/idl/fade.json" "$DST/fade.json"
cp "$SRC/types/fade.ts" "$DST/fade.ts"
echo "sync-idl: copied fade.json + fade.ts -> packages/sdk/src/idl"
