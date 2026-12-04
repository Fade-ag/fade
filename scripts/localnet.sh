#!/usr/bin/env bash
# Local FADE chain: solana-test-validator on http://127.0.0.1:8899 with a persistent ledger.
#   bash scripts/localnet.sh                    (from ~/fade; stays in the foreground, Ctrl-C stops it)
#   LOCALNET_RESET=1 bash scripts/localnet.sh   (fresh chain: moves the old ledger to the Trash)
# First start (no ledger yet) builds genesis:
#   - FADE program from packages/contracts/target/deploy/fade.so, upgrade authority = .keys/deployer.json
#     (initialize_config checks it)
#   - cloned from devnet: Pyth receiver + Wormhole core bridge programs, receiver config, guardian sets,
#     fee treasuries, sponsored BTC/SOL feeds (scripts/localnet-accounts.ts). Hermes updates post and
#     verify locally, so settlement uses real Pyth prices.
# Later starts resume the ledger as is (program, config, battles). Keep it running (`caffeinate -is` stops the
# Mac sleeping under it): after a long stop the chain clock resumes behind wall time (warned below).
# Every start tops up SOL for the deployer, keeper, faucet and treasury.
# Next: FADE_CLUSTER=localnet npx tsx scripts/localnet-setup.ts
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
LEDGER="$ROOT/packages/contracts/.localnet-ledger"
SO="$ROOT/packages/contracts/target/deploy/fade.so"
RPC="http://127.0.0.1:8899"
CLONE_FROM="https://api.devnet.solana.com"
PYTH_RECEIVER="rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ"
WORMHOLE="HDwcJBJXjL9FpJ7UBsYBtaDjsBUhuLCUYoz3zr8SWWaQ"

die() { echo "localnet: $*" >&2; exit 1; }
pubkey() { solana-keygen pubkey "$ROOT/.keys/$1.json"; }
for k in deployer fade-program keeper faucet treasury; do [[ -f "$ROOT/.keys/$k.json" ]] || die "missing .keys/$k.json"; done
if lsof -nP -iTCP:8899 -sTCP:LISTEN >/dev/null 2>&1; then die "port 8899 is already in use (another validator?)"; fi

if [[ "${LOCALNET_RESET:-}" == 1 && -d "$LEDGER" ]]; then
  /usr/bin/trash "$LEDGER"
  echo "== moved the old ledger to the Trash"
fi

PROGRAM_ID="$(pubkey fade-program)"
grep -q "declare_id!(\"$PROGRAM_ID\")" "$ROOT/packages/contracts/programs/fade/src/lib.rs" || die "declare_id! does not match $PROGRAM_ID"
ARGS=(--ledger "$LEDGER" --quiet --url "$CLONE_FROM")
if [[ -f "$LEDGER/genesis.bin" ]]; then
  echo "== resuming $LEDGER"
  if [[ "$SO" -nt "$LEDGER/genesis.bin" ]]; then
    echo "   note: fade.so is newer than this ledger. LOCALNET_RESET=1 loads it fresh (then rerun setup), or upgrade in place:"
    echo "   solana program deploy $SO --program-id .keys/fade-program.json --keypair .keys/deployer.json --upgrade-authority .keys/deployer.json --url $RPC"
  fi
else
  [[ -f "$SO" ]] || die "missing $SO; build it: cd packages/contracts && SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk anchor build"
  echo "== new ledger $LEDGER (cloning Pyth receiver + Wormhole state from devnet)"
  # Word-split on purpose: one "--flag address" pair per clone.
  # shellcheck disable=SC2207
  CLONES=($(cd "$ROOT" && ./node_modules/.bin/tsx scripts/localnet-accounts.ts))
  ARGS+=(
    --upgradeable-program "$PROGRAM_ID" "$SO" "$(pubkey deployer)"
    --clone-upgradeable-program "$PYTH_RECEIVER"
    --clone-upgradeable-program "$WORMHOLE"
    "${CLONES[@]}"
  )
fi

VALIDATOR=""
start_validator() {
  solana-test-validator "${ARGS[@]}" "$@" &
  VALIDATOR=$!
  for _ in $(seq 1 180); do
    solana cluster-version --url "$RPC" >/dev/null 2>&1 && return 0
    kill -0 "$VALIDATOR" 2>/dev/null || die "validator exited; see $LEDGER/validator.log"
    sleep 1
  done
  die "validator did not answer on $RPC; see $LEDGER/validator.log"
}
stop_validator() {
  kill "$VALIDATOR" 2>/dev/null || true
  wait "$VALIDATOR" 2>/dev/null || true
}
trap stop_validator EXIT INT TERM
# Seconds the chain clock (latest block time) is behind wall time.
clock_lag() {
  local ts
  ts="$(solana block-time --url "$RPC" --output json-compact 2>/dev/null | sed -nE 's/.*"timestamp":([0-9]+).*/\1/p' || true)"
  echo $(( $(date +%s) - ${ts:-$(date +%s)} ))
}

start_validator
# Votes bring the chain clock to wall time within seconds of a start, but Solana caps it at genesis time +
# 1 s per slot (in this epoch), so after a stop (or Mac sleep) longer than about 1.5x the chain's runtime it
# resumes behind wall time and catches up at about 1 s per second. Warping slots overshoots, so just warn.
LAG=0
for _ in $(seq 1 15); do
  LAG="$(clock_lag)"
  (( LAG <= 30 )) && break
  sleep 2
done
if (( LAG > 30 )); then
  echo "   warning: chain clock ${LAG}s behind wall time; battle times are skewed until it catches up (about as long)."
  echo "   Exact times now: LOCALNET_RESET=1 bash scripts/localnet.sh, then rerun localnet-setup.ts"
  echo "   (and delete the old ledger's rows from Supabase)."
elif (( LAG < -30 )); then
  echo "   warning: chain clock $(( -LAG ))s ahead of wall time; it stays put until wall time catches up, and"
  echo "   Hermes can't price an expiry that is still in the future, so settles wait until then."
fi

# Top up to the target when below half of it (local faucet; no web faucets).
topup() {
  local name="$1" target="$2" pk bal
  pk="$(pubkey "$name")"
  bal="$(solana balance "$pk" --url "$RPC" | awk '{print $1}')"
  if awk "BEGIN{exit !($bal < $target / 2)}"; then
    solana airdrop "$target" "$pk" --url "$RPC" >/dev/null
    bal="$(solana balance "$pk" --url "$RPC" | awk '{print $1}')"
  fi
  printf '   %-9s %s  %s SOL\n' "$name" "$pk" "$bal"
}
echo "== SOL"
topup deployer 100
topup keeper 10
topup faucet 100
topup treasury 1

echo "== localnet up: $RPC  program $PROGRAM_ID  (log: $LEDGER/validator.log; Ctrl-C stops it)"
wait "$VALIDATOR"
