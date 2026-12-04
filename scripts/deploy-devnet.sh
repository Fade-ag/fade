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
# First deploy: the CLI funds a buffer with the programdata rent (.so + 45-byte header), and the loader
# drains that buffer back to the payer before it creates the programdata account, so the peak is ~1x rent
# plus the program account and ~400 write fees. The IDL upload afterwards is skipped if SOL runs short.
NEED=$(solana rent "$((SO_BYTES + 45))" --url "$RPC_URL" | awk '/Rent-exempt minimum/ {printf "%.3f", $3 + 0.01}')
echo "== program $PROGRAM_ID  (.so $SO_BYTES bytes)  deployer $DEPLOYER_PK  balance $BAL SOL  (first deploy needs ~$NEED SOL)"
if awk "BEGIN{exit !($BAL < $NEED)}"; then
  if solana program show "$PROGRAM_ID" --url "$RPC_URL" --keypair "$DEPLOYER" >/dev/null 2>&1; then
    echo "   program exists: an upgrade needs a buffer of about the same size, refunded when it closes"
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
LEFT=$(solana balance "$DEPLOYER_PK" --url "$RPC_URL" | awk '{print $1}')
if awk "BEGIN{exit !($LEFT < 0.15)}"; then
  echo "== skipping the IDL upload: deployer has $LEFT SOL. Run scripts/publish-idl.sh once it holds ~0.15 SOL."
else
  RPC_URL="$RPC_URL" KEYPAIR="$DEPLOYER" bash "$ROOT/scripts/publish-idl.sh"
fi
echo "== deployed. Next: npx tsx scripts/init-devnet.ts"
