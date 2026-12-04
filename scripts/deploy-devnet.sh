#!/usr/bin/env bash
# Build the FADE program and deploy (or upgrade) it on devnet with .keys/deployer.json.
#   bash scripts/deploy-devnet.sh            (from ~/fade)
# Env: RPC_URL (default https://api.devnet.solana.com). FADE_CLUSTER=localnet + RPC_URL for a local validator.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$PATH"
# macOS: the Command Line Tools default SDK (MacOSX27.0) has .tbd stubs this ld can't parse, which breaks
# the host-side IDL build. Pin the stable SDK unless the caller set one.
if [[ "$(uname)" == Darwin && -z "${SDKROOT:-}" && -d /Library/Developer/CommandLineTools/SDKs/MacOSX.sdk ]]; then
  export SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk
fi
RPC_URL="${RPC_URL:-https://api.devnet.solana.com}"
DEPLOYER="$ROOT/.keys/deployer.json"
PROGRAM_KP="$ROOT/.keys/fade-program.json"
CONTRACTS="$ROOT/packages/contracts"

die() { echo "deploy-devnet: $*" >&2; exit 1; }
[[ -f "$DEPLOYER" ]] || die "missing $DEPLOYER"
[[ -f "$PROGRAM_KP" ]] || die "missing $PROGRAM_KP (program keypair backup; never regenerate it)"
case "$RPC_URL" in *mainnet*) die "refusing a mainnet RPC; use scripts/deploy-mainnet.sh";; esac

PROGRAM_ID="$(solana-keygen pubkey "$PROGRAM_KP")"
grep -q "declare_id!(\"$PROGRAM_ID\")" "$CONTRACTS/programs/fade/src/lib.rs" || die "declare_id! does not match $PROGRAM_ID"

# anchor build reads target/deploy/fade-keypair.json; keep it identical to the backup.
mkdir -p "$CONTRACTS/target/deploy"
cmp -s "$PROGRAM_KP" "$CONTRACTS/target/deploy/fade-keypair.json" || install -m 600 "$PROGRAM_KP" "$CONTRACTS/target/deploy/fade-keypair.json"

echo "== anchor build (post-build hook syncs the IDL into packages/sdk)"
(cd "$CONTRACTS" && anchor build)

SO="$CONTRACTS/target/deploy/fade.so"
SO_BYTES=$(wc -c < "$SO" | tr -d ' ')
DEPLOYER_PK="$(solana-keygen pubkey "$DEPLOYER")"
BAL=$(solana balance "$DEPLOYER_PK" --url "$RPC_URL" | awk '{print $1}')
# First deploy holds a buffer + the programdata account (~2x rent of the .so) until the buffer closes,
# plus the IDL metadata account.
NEED=$(solana rent "$SO_BYTES" --url "$RPC_URL" | awk '/Rent-exempt minimum/ {printf "%.2f", $3 * 2 + 0.15}')
echo "== program $PROGRAM_ID  (.so $SO_BYTES bytes)  deployer $DEPLOYER_PK  balance $BAL SOL  (first deploy needs ~$NEED SOL)"
if awk "BEGIN{exit !($BAL < $NEED)}"; then
  if solana program show "$PROGRAM_ID" --url "$RPC_URL" --keypair "$DEPLOYER" >/dev/null 2>&1; then
    echo "   program exists: an upgrade only needs a buffer (~half of that)"
  else
    die "deployer has $BAL SOL; needs ~$NEED SOL. Fund $DEPLOYER_PK (solana airdrop 2 $DEPLOYER_PK --url devnet)"
  fi
fi

echo "== solana program deploy"
solana program deploy "$SO" \
  --program-id "$PROGRAM_KP" \
  --keypair "$DEPLOYER" \
  --upgrade-authority "$DEPLOYER" \
  --url "$RPC_URL" \
  --max-sign-attempts 30

solana program show "$PROGRAM_ID" --url "$RPC_URL" --keypair "$DEPLOYER"

# IDL on-chain (Program Metadata) so explorers can decode Battle/Config/Position accounts.
RPC_URL="$RPC_URL" KEYPAIR="$DEPLOYER" bash "$ROOT/scripts/publish-idl.sh"
echo "== deployed. Next: npx tsx scripts/init-devnet.ts"
