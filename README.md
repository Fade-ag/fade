# FADE

Every Crypto Twitter price call becomes a market. Tap **RIDE** if the call is right, **FADE** if it's wrong. A Pyth price settles it on Solana, winners split the USDC pot, and the KOL's record updates: **PRINTED** or **GOT REKT**.

![The FADE feed on a phone: a KOL battle and three 1H BLITZ markets, each with a live Pyth chart, the pot, odds and RIDE / FADE buttons](docs/screens/feed.png)

Built during the Solana Perps and Prediction Markets hackathon. Test networks and test USDC only: no real money.

## How a battle works

- A battle is a KOL's price call on BTC, ETH, SOL, HYPE or DOGE: above or below a target at expiry. Timers: 1H, 4H, 12H, 24H.
- Bets lock at 80% of the timer, so nobody snipes a near-certain outcome in the last seconds.
- At expiry anyone can settle it with a fully verified Pyth `PriceUpdateV2` published inside the settle window.
- Winners split the pot pro rata, minus a 5% rake (2.5% protocol, 2.5% KOL) capped at the losing pool. A win never pays back less than the stake.
- A one-sided pool, an exact tie, or no settlement within 24 hours voids the battle: full refunds, no rake. Anyone can trigger the void.
- The KOL's 2.5% waits in the battle vault until the KOL logs in with X and proves the handle. Only then is their wallet set and the fee claimable. Battle creators can never set it.
- Fees, the settle window and the void grace are copied into each battle at creation, so a config change never touches an open battle. The program caps total fees at 10%.

## Program

Anchor program `fade`, ID `5t74xafsmNBxRch5pczSey9HvBfD3Qu9qsV3c2e9fbQo`.

| Instruction | Who | What |
| --- | --- | --- |
| `initialize_config`, `update_config` | admin | admin, treasury, fees, minimum bet, settle window, void grace, price rule, pause |
| `create_battle` | anyone | target, direction, Pyth feed, close and expiry times, PDA vault |
| `place_bet` | anyone | RIDE or FADE, USDC into the vault |
| `settle_battle` | anyone | verified Pyth price after expiry; pays the protocol fee |
| `void_battle` | anyone | one-sided, tie, or grace expired; full refunds |
| `claim_payout` | bettor | winnings or refund |
| `set_kol_wallet` | admin | after the KOL proves their X handle |
| `claim_kol_fees` | KOL | the KOL's share |

## Repo

| Path | What |
| --- | --- |
| `apps/web` | Next.js 16 app: reel feed, battle pages, KOL pages, ranks, portfolio; API routes for the keeper, faucet and sync |
| `packages/contracts` | the Anchor program |
| `packages/sdk` | TypeScript client and IDL |
| `scripts` | local validator, keeper, rolling hourly markets, devnet deploy and init |
| `supabase/migrations` | Postgres schema, Realtime, pg_cron keeper |

## Run it locally

You need Node 22, the Solana CLI and Anchor (versions in `packages/contracts/Anchor.toml`), and a Supabase project. Keypairs live in `.keys/` (git-ignored): `deployer`, `fade-program`, `keeper`, `faucet`, `treasury`. Each script's header comment explains its options.

```bash
npm install
cp apps/web/.env.example apps/web/.env.local     # fill in Supabase, Privy, Helius
(cd packages/contracts && anchor build)
bash scripts/localnet.sh                         # validator with Pyth receiver and Wormhole cloned from devnet
FADE_CLUSTER=localnet npx tsx scripts/localnet-setup.ts
FADE_CLUSTER=localnet npx tsx scripts/localnet-web-env.ts --write
FADE_CLUSTER=localnet npx tsx scripts/localnet-keeper.ts --loop      # settles expired battles
FADE_CLUSTER=localnet npx tsx scripts/rolling-markets.ts --loop      # hourly SOL, BTC and ETH markets
npm run dev -w apps/web -- -p 3100
```

## Status

The full loop runs end to end on a local validator: create, bet, settle, claim and void, with the keeper and the rolling markets. The validator clones the Pyth receiver and Wormhole programs from devnet, so settlement verifies real Pyth price updates on-chain. Devnet deploy and init: `scripts/deploy-devnet.sh`, `scripts/init-devnet.ts`.

## Built with

Anchor, Next.js 16, React 19, `@solana/kit`, Pyth (sponsored feeds and Hermes), Privy, Helius (RPC and DAS), Supabase.
