#!/usr/bin/env bash
# Put the clipboard into apps/web/.env.local as NAME=value without printing it.
# Usage: copy the key in the provider's dashboard, then run
#   ~/fade/apps/web/scripts/set-env.sh HELIUS_API_KEY
set -euo pipefail
name="${1:?usage: set-env.sh NAME}"
file="$(cd "$(dirname "$0")/.." && pwd)/.env.local"
pbpaste | tr -d '\r\n' | python3 -c '
import re, sys
f, k = sys.argv[1], sys.argv[2]
v = sys.stdin.read().strip()
if not v:
    sys.exit("Clipboard is empty")
s = open(f).read()
pat = re.compile(r"^" + re.escape(k) + r"=.*$", re.M)
line = k + "=" + v
s = pat.sub(lambda m: line, s) if pat.search(s) else s.rstrip("\n") + "\n" + line + "\n"
open(f, "w").write(s)
print(k + " set (" + str(len(v)) + " chars)")
' "$file" "$name"
