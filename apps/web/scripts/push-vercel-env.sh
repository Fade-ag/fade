#!/usr/bin/env bash
# Sync apps/web/.env.local to the linked Vercel project (preview + production) without printing values.
# Skips empty values, localhost-only values and QA-only keys. Run from anywhere:
#   ~/fade/apps/web/scripts/push-vercel-env.sh            (all keys)
#   ~/fade/apps/web/scripts/push-vercel-env.sh NAME ...   (only these keys)
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
file="$root/apps/web/.env.local"
skip=" NEXT_PUBLIC_SITE_URL PRIVY_TEST_EMAIL PRIVY_TEST_OTP PRIVY_APP_SECRET SUPABASE_DB_PASSWORD ELEVENLABS_API_KEY NEXT_PUBLIC_LOCALNET_RPC "
# A local validator in .env.local must never reach Vercel. A full push needs .env.local back on devnet.
# Naming keys pushes only those (use it for cluster-neutral keys such as secrets) and still skips any
# value that points at localhost. Never name cluster-specific ones (NEXT_PUBLIC_USDC_MINT) while on localnet.
if [ "$#" -eq 0 ] && grep -Eq '^(SOLANA_RPC_URL|NEXT_PUBLIC_LOCALNET_RPC)=.*(127\.0\.0\.1|localhost)' "$file"; then
  echo "push-vercel-env: .env.local points at a local validator; switch back to devnet first, or name the keys to push" >&2
  exit 1
fi
only=" $* "
cd "$root"
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in ''|\#*) continue ;; esac
  name="${line%%=*}"
  value="${line#*=}"
  [ -n "$value" ] || continue
  case "$skip" in *" $name "*) continue ;; esac
  if [ "$#" -gt 0 ]; then case "$only" in *" $name "*) ;; *) continue ;; esac; fi
  case "$value" in *127.0.0.1*|*localhost*) echo "skip $name (points at localhost)"; continue ;; esac
  case "$name" in NEXT_PUBLIC_*) kind="--no-sensitive" ;; *) kind="--sensitive" ;; esac
  for env in preview production; do
    printf '%s' "$value" | vercel env add "$name" "$env" --force "$kind" > /dev/null 2>&1 \
      && echo "ok   $name ($env)" || echo "FAIL $name ($env)"
  done
done < "$file"
