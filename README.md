# FADE

Every Crypto Twitter price call becomes a market. Tap **RIDE** if the call is right, **FADE** if it's wrong. A Pyth price settles it on Solana, winners split the USDC pot, and the KOL's record updates: **PRINTED** or **GOT REKT**.

**[Live demo](https://fade-ag.vercel.app)** (Solana devnet) · **[Pitch video](https://youtu.be/ET2UETF5pkg)** · **[Technical walkthrough](https://youtu.be/Yfx_hMcTEK0)**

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

## How it fits together

```mermaid
flowchart LR
  phone["Phone browser<br/>Privy login, embedded Solana wallet"]
  app["Next.js on Vercel<br/>feed, battle pages, API routes"]
  program["fade program<br/>one PDA vault per battle"]
  db[("Supabase<br/>Postgres, Realtime, pg_cron")]
  pyth["Pyth<br/>sponsored PriceUpdateV2 feeds"]
  hermes["Pyth Hermes"]
  helius["Helius<br/>RPC, DAS"]

  phone -->|"signs place_bet, claim_payout"| program
  phone <-->|"feed, odds, chat"| app
  app <--> db
  db -->|"every minute: /api/keeper/settle"| app
  app -->|"settle_battle or void_battle"| program
  pyth -->|"price at expiry"| app
  hermes -.->|"fallback update"| app
  app --> helius
```

- Stakes go from the bettor's wallet straight into the battle's vault, a PDA the program controls. The app never holds funds.
- Every minute pg_cron calls the keeper route. It settles each expired battle with Pyth's sponsored `PriceUpdateV2` account, or posts a Hermes update when the sponsored feed has already moved past the settle window. `settle_battle` and `void_battle` are permissionless, so anyone can run the same keeper.
- Supabase holds what the feed needs on top of the chain: battle metadata, bets, chat and KOL records, with Realtime pushing new odds and messages to every open phone.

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

## Tests

55 program tests load the compiled `fade.so` into [LiteSVM](https://github.com/LiteSVM/litesvm) and drive it with real transactions:

| Area | Tests | Covers |
| --- | --- | --- |
| Settle | 17 | before expiry, wrong feed, publish-time window, partial verification, fake price account, wrong treasury, above and below outcomes, mixed exponents, exact tie, double settle, one-sided pools, first-update-after-expiry rule, price-rule changes ignored by open battles |
| Config | 9 | admin only, upgrade-authority init, fee cap, 6-decimal mint, admin handover |
| Create | 8 | slug rules, close and expiry ordering, duration bounds, duplicates, paused, creators can't set the KOL |
| Bets | 8 | both sides, minimum bet, after close, wrong mint, someone else's token account, paused, insufficient funds |
| Claims | 7 | double claim, losers, foreign token accounts, KOL fees before settle and by non-KOLs, `set_kol_wallet` admin only and once |
| Math | 4 | exact multi-user payouts, rake split, rake cap returns the exact stake, fee changes ignored by open battles |
| Voiding | 2 | one-sided pool refunds, grace-period void refunds everyone |

```bash
cd packages/contracts
anchor build
cargo test --locked -- --test-threads=4
```

## Status

Live on Solana devnet at **https://fade-ag.vercel.app**, with test USDC only.

- Program [`5t74xafsmNBxRch5pczSey9HvBfD3Qu9qsV3c2e9fbQo`](https://explorer.solana.com/address/5t74xafsmNBxRch5pczSey9HvBfD3Qu9qsV3c2e9fbQo?cluster=devnet). The mint, config, treasury and bot wallets are listed in `deployments/devnet.json`.
- pg_cron calls the keeper every minute to settle expired battles. It also opens the next 1H BLITZ market on SOL, BTC and ETH before the current one locks.
- A five-minute upkeep job (`/api/cron/upkeep`) keeps six KOL battles taking bets and shares devnet SOL between the faucet, keeper and admin wallets, so the demo runs with nobody at a terminal.
- `scripts/live-smoke.ts` runs a judge's path against the live site: the faucet, a bet on each side, and the claim after the keeper settles.
- The same loop runs on a local validator that clones the Pyth receiver and Wormhole programs from devnet (`scripts/localnet.sh`), so local settlement verifies real Pyth price updates too.

## Built with

Anchor, Next.js 16, React 19, `@solana/kit`, Pyth (sponsored feeds and Hermes), Privy, Helius (RPC and DAS), Supabase.
