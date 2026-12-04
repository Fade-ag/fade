#!/usr/bin/env bash
# MAINNET deploy + init of FADE. Guarded: refuses unless CONFIRM=mainnet.
#   CONFIRM=mainnet TREASURY=<treasury wallet pubkey> RPC_URL=<mainnet rpc> bash scripts/deploy-mainnet.sh
# Optional: DEPLOYER_KEYPAIR (default .keys/deployer.json), CU_PRICE (micro-lamports, default 50000).
# Steps: verifiable (docker) build -> deploy with the same program keypair -> publish the IDL
# (scripts/publish-idl.sh) -> initialize_config with mainnet USDC + TREASURY -> deployments/mainnet.json.
# Afterwards consider moving the upgrade authority to a multisig:
#   solana program set-upgrade-authority <PROGRAM_ID> --new-upgrade-authority <MULTISIG>
set -euo pipefail

die() { echo "deploy-mainnet: $*" >&2; exit 1; }
[[ "${CONFIRM:-}" == "mainnet" ]] || die "refusing to touch mainnet. Re-run with CONFIRM=mainnet TREASURY=<wallet> RPC_URL=<rpc>."
[[ -n "${TREASURY:-}" ]] || die "TREASURY (treasury wallet pubkey) is required"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$PATH"
# macOS: the Command Line Tools default SDK (MacOSX27.0) has .tbd stubs this ld can't parse, which breaks
# the host-side IDL build. Pin the stable SDK unless the caller set one.
if [[ "$(uname)" == Darwin && -z "${SDKROOT:-}" && -d /Library/Developer/CommandLineTools/SDKs/MacOSX.sdk ]]; then
  export SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk
fi
RPC_URL="${RPC_URL:-https://api.mainnet-beta.solana.com}"
DEPLOYER="${DEPLOYER_KEYPAIR:-$ROOT/.keys/deployer.json}"
PROGRAM_KP="$ROOT/.keys/fade-program.json"
CONTRACTS="$ROOT/packages/contracts"
CU_PRICE="${CU_PRICE:-50000}"

[[ -f "$DEPLOYER" ]] || die "missing $DEPLOYER"
[[ -f "$PROGRAM_KP" ]] || die "missing $PROGRAM_KP (must be the same program keypair as devnet)"
GENESIS=$(solana genesis-hash --url "$RPC_URL")
[[ "$GENESIS" == "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" ]] || die "RPC_URL is not mainnet-beta (genesis $GENESIS)"
[[ "$TREASURY" =~ ^[1-9A-HJ-NP-Za-km-z]{32,44}$ ]] || die "TREASURY is not a base58 pubkey"

PROGRAM_ID="$(solana-keygen pubkey "$PROGRAM_KP")"
grep -q "declare_id!(\"$PROGRAM_ID\")" "$CONTRACTS/programs/fade/src/lib.rs" || die "declare_id! does not match $PROGRAM_ID"
mkdir -p "$CONTRACTS/target/deploy"
cmp -s "$PROGRAM_KP" "$CONTRACTS/target/deploy/fade-keypair.json" || install -m 600 "$PROGRAM_KP" "$CONTRACTS/target/deploy/fade-keypair.json"

echo "== anchor build --verifiable (docker)"
(cd "$CONTRACTS" && anchor build --verifiable)
SO="$CONTRACTS/target/verifiable/fade.so"
[[ -f "$SO" ]] || die "verifiable build output missing: $SO"

SO_BYTES=$(wc -c < "$SO" | tr -d ' ')
DEPLOYER_PK="$(solana-keygen pubkey "$DEPLOYER")"
BAL=$(solana balance "$DEPLOYER_PK" --url "$RPC_URL" | awk '{print $1}')
NEED=$(solana rent "$SO_BYTES" --url "$RPC_URL" | awk '/Rent-exempt minimum/ {printf "%.2f", $3 * 2 + 0.3}')
echo "== program $PROGRAM_ID  deployer $DEPLOYER_PK  balance $BAL SOL  need ~$NEED SOL  treasury $TREASURY"
if ! solana program show "$PROGRAM_ID" --url "$RPC_URL" --keypair "$DEPLOYER" >/dev/null 2>&1; then
  awk "BEGIN{exit !($BAL < $NEED)}" && die "deployer has $BAL SOL; needs ~$NEED SOL"
fi

read -r -p "Deploy FADE $PROGRAM_ID to MAINNET? Type 'deploy mainnet': " answer
[[ "$answer" == "deploy mainnet" ]] || die "aborted"

solana program deploy "$SO" \
  --program-id "$PROGRAM_KP" \
  --keypair "$DEPLOYER" \
  --upgrade-authority "$DEPLOYER" \
  --url "$RPC_URL" \
  --with-compute-unit-price "$CU_PRICE" \
  --max-sign-attempts 60 \
  --use-rpc
solana program show "$PROGRAM_ID" --url "$RPC_URL" --keypair "$DEPLOYER"

# IDL on-chain (Program Metadata, canonical; signer = upgrade authority) so explorers decode accounts.
RPC_URL="$RPC_URL" KEYPAIR="$DEPLOYER" PRIORITY_FEE="$CU_PRICE" bash "$ROOT/scripts/publish-idl.sh"

echo "== initialize_config (mainnet USDC, treasury $TREASURY)"
cd "$ROOT"
CONFIRM=mainnet FADE_CLUSTER=mainnet-beta RPC_URL="$RPC_URL" TREASURY="$TREASURY" DEPLOYER_KEYPAIR="$DEPLOYER" \
  npx tsx scripts/init-mainnet.ts
