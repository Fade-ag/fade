#!/usr/bin/env bash
# Publish (first time) or update FADE's IDL on-chain with Anchor 1.x's Program Metadata flow:
# a canonical metadata account (Program Metadata program ProgM6JCCvbYkfKqJYHePx4xxSUSqJp7rh8Lyv7nk7S,
# address derived from the program id). Only the program's upgrade authority may write it.
# Called by deploy-devnet.sh / deploy-mainnet.sh after the program deploy; also runnable alone:
#   RPC_URL=https://api.devnet.solana.com bash scripts/publish-idl.sh
# Env: RPC_URL, KEYPAIR (default .keys/deployer.json = upgrade authority), PRIORITY_FEE (micro-lamports/CU).
# Anchor runs the @solana-program/program-metadata CLI through npx for the upload (needs Node + npm).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$PATH"
export NO_DNA=1 # no interactive prompts from the Anchor CLI
RPC_URL="${RPC_URL:-https://api.devnet.solana.com}"
KEYPAIR="${KEYPAIR:-$ROOT/.keys/deployer.json}"
CONTRACTS="$ROOT/packages/contracts"
IDL="$CONTRACTS/target/idl/fade.json"

die() { echo "publish-idl: $*" >&2; exit 1; }
[[ -f "$IDL" ]] || die "missing $IDL (run anchor build first)"
[[ -f "$KEYPAIR" ]] || die "missing $KEYPAIR"
PROGRAM_ID="$(solana-keygen pubkey "$ROOT/.keys/fade-program.json")"
grep -q "\"address\": \"$PROGRAM_ID\"" "$IDL" || die "IDL address does not match $PROGRAM_ID"
FEE=()
[[ -n "${PRIORITY_FEE:-}" ]] && FEE=(--priority-fee "$PRIORITY_FEE")
case "$RPC_URL" in
  *localhost* | *127.0.0.1*)
    echo "publish-idl: anchor skips IDL upload on localhost URLs; for a local validator with the Program Metadata"
    echo "  program cloned in, use RPC_URL=http://0.0.0.0:8899. Skipping."
    exit 0 ;;
esac

cd "$CONTRACTS"
if anchor idl fetch "$PROGRAM_ID" --provider.cluster "$RPC_URL" --provider.wallet "$KEYPAIR" >/dev/null 2>&1; then
  echo "== anchor idl upgrade (IDL metadata exists)"
  anchor idl upgrade -f "$IDL" "$PROGRAM_ID" --provider.cluster "$RPC_URL" --provider.wallet "$KEYPAIR" ${FEE[@]+"${FEE[@]}"}
else
  echo "== anchor idl init (first upload)"
  anchor idl init -f "$IDL" "$PROGRAM_ID" --provider.cluster "$RPC_URL" --provider.wallet "$KEYPAIR" ${FEE[@]+"${FEE[@]}"}
fi

# Read it back and compare with the local build.
anchor idl fetch "$PROGRAM_ID" --provider.cluster "$RPC_URL" --provider.wallet "$KEYPAIR" |
  python3 -c 'import json,sys; on=json.load(sys.stdin); loc=json.load(open(sys.argv[1])); sys.exit(0 if on==loc else "on-chain IDL differs from "+sys.argv[1])' "$IDL"
echo "== IDL on-chain for $PROGRAM_ID matches target/idl/fade.json"
