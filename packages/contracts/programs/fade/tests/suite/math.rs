use {
    crate::harness::*,
    fade::{error::FadeError, UpdateConfigArgs, OUTCOME_FADE, OUTCOME_RIDE, SIDE_FADE, SIDE_RIDE},
    solana_signer::Signer,
};

const SLUG: &str = "MathTest";

/// Five users, one on both sides, uneven stakes. RIDE wins.
/// Expected numbers were computed independently (Python, integer floor math):
///   ride 163_333_333, fade 100_000_000, total 263_333_333
///   rake = min(263_333_333 * 500 / 10000, 100_000_000) = 13_166_666
///   protocol 6_583_333, kol 6_583_333, payout_pool 250_166_667
///   payouts: alice 153_163_265, bob 76_581_632, dave 5_105_441, erin 15_316_326 (sum 250_166_664, dust 3)
#[test]
fn math_multi_user_exact_payouts() {
    let mut env = Env::new();
    assert_ok(env.create_battle(&BattleParams::btc_above(SLUG)));
    let start = 1_000 * USDC;
    let alice = env.user(start);
    let bob = env.user(start);
    let carol = env.user(start);
    let dave = env.user(start);
    let erin = env.user(start);

    assert_ok(env.bet(&alice, SLUG, SIDE_RIDE, 100 * USDC));
    assert_ok(env.bet(&bob, SLUG, SIDE_RIDE, 50 * USDC));
    assert_ok(env.bet(&carol, SLUG, SIDE_FADE, 70 * USDC));
    assert_ok(env.bet(&dave, SLUG, SIDE_RIDE, 3_333_333));
    assert_ok(env.bet(&erin, SLUG, SIDE_RIDE, 10 * USDC));
    assert_ok(env.bet(&erin, SLUG, SIDE_FADE, 30 * USDC));

    let b = env.battle(SLUG);
    assert_eq!((b.ride_pool, b.fade_pool), (163_333_333, 100_000_000));
    assert_eq!((b.ride_count, b.fade_count), (4, 2));

    let exp = b.expiry_ts;
    env.set_time(exp + 20);
    let pu = env.put_price(BTC_FEED, usd(101_000), exp + 2);
    assert_ok(env.settle(SLUG, pu));

    let b = env.battle(SLUG);
    assert_eq!(b.outcome, OUTCOME_RIDE);
    assert_eq!(b.protocol_fee, 6_583_333);
    assert_eq!(b.kol_fee, 6_583_333);
    assert_eq!(b.payout_pool, 250_166_667);
    let tt = env.treasury_token;
    assert_eq!(env.token_balance(&tt), 6_583_333, "protocol fee paid at settle");
    assert_eq!(env.vault_balance(SLUG), 263_333_333 - 6_583_333);

    for (u, stake, payout) in [
        (&alice, 100 * USDC, 153_163_265u64),
        (&bob, 50 * USDC, 76_581_632),
        (&dave, 3_333_333, 5_105_441),
    ] {
        assert_ok(env.claim(u, SLUG));
        assert_eq!(env.token_balance(&u.token), start - stake + payout);
        assert!(env.position(SLUG, &u.key()).is_none(), "position closed after claim");
    }
    // erin: lost her 30 FADE, wins on her 10 RIDE.
    assert_ok(env.claim(&erin, SLUG));
    assert_eq!(env.token_balance(&erin.token), start - 40 * USDC + 15_316_326);
    // carol lost.
    assert_fade(env.claim(&carol, SLUG), FadeError::NothingToClaim);
    assert_eq!(env.token_balance(&carol.token), start - 70 * USDC);

    // Vault keeps exactly the unclaimed KOL fee + floor dust (3).
    assert_eq!(env.vault_balance(SLUG), 6_583_333 + 3);

    let kol = env.funded_keypair();
    assert_ok(env.set_kol_wallet(SLUG, kol.pubkey()));
    assert_ok(env.claim_kol_fees(&kol, SLUG));
    let mint = env.mint;
    assert_eq!(env.token_balance(&ata(&kol.pubkey(), &mint)), 6_583_333);
    assert_eq!(env.vault_balance(SLUG), 3, "only dust remains");
    assert!(env.battle(SLUG).kol_fee_claimed);
}

/// Uneven fee split (300 / 150 bps) on an odd rake: protocol share floors.
///   total 101_000_030, rake = floor(total * 450 / 10000) = 4_545_001
///   protocol = floor(4_545_001 * 300 / 450) = 3_030_000, kol = 1_515_001
#[test]
fn math_exact_rake_split() {
    let mut env = Env::new();
    assert_ok(env.update_config(UpdateConfigArgs {
        protocol_fee_bps: Some(300),
        kol_fee_bps: Some(150),
        ..Default::default()
    }));
    let kol = env.funded_keypair();
    assert_ok(env.create_battle(&BattleParams::btc_above(SLUG)));
    assert_ok(env.set_kol_wallet(SLUG, kol.pubkey()));
    assert_eq!((env.battle(SLUG).protocol_fee_bps, env.battle(SLUG).kol_fee_bps), (300, 150));
    let rider = env.user(1_000 * USDC);
    let fader = env.user(1_000 * USDC);
    assert_ok(env.bet(&rider, SLUG, SIDE_RIDE, 60 * USDC));
    assert_ok(env.bet(&fader, SLUG, SIDE_FADE, 41_000_030));

    let exp = env.battle(SLUG).expiry_ts;
    env.set_time(exp + 1);
    let pu = env.put_price(BTC_FEED, usd(90_000), exp);
    assert_ok(env.settle(SLUG, pu));
    let b = env.battle(SLUG);
    assert_eq!(b.outcome, OUTCOME_FADE);
    assert_eq!((b.protocol_fee, b.kol_fee), (3_030_000, 1_515_001));
    assert_eq!(b.payout_pool, 101_000_030 - 4_545_001);

    // Protocol fee -> treasury ATA at settle; KOL fee stays in the vault.
    let tt = env.treasury_token;
    assert_eq!(env.token_balance(&tt), 3_030_000);
    assert_eq!(env.vault_balance(SLUG), 101_000_030 - 3_030_000);

    assert_ok(env.claim(&fader, SLUG));
    assert_eq!(env.token_balance(&fader.token), 1_000 * USDC - 41_000_030 + 96_455_029);
    assert_eq!(env.vault_balance(SLUG), 1_515_001);

    assert_ok(env.claim_kol_fees(&kol, SLUG));
    let mint = env.mint;
    assert_eq!(env.token_balance(&ata(&kol.pubkey(), &mint)), 1_515_001);
    assert_eq!(env.vault_balance(SLUG), 0);
}

/// Losing pool (2 USDC) < 5% of the pot (102 USDC): rake is capped at the losing
/// pool, so the winner gets exactly the stake back.
#[test]
fn math_rake_cap_returns_exact_stake() {
    let mut env = Env::new();
    assert_ok(env.create_battle(&BattleParams::btc_above(SLUG)));
    let alice = env.user(500 * USDC);
    let bob = env.user(500 * USDC);
    assert_ok(env.bet(&alice, SLUG, SIDE_RIDE, 100 * USDC));
    assert_ok(env.bet(&bob, SLUG, SIDE_FADE, 2 * USDC));

    let exp = env.battle(SLUG).expiry_ts;
    env.set_time(exp + 1);
    let pu = env.put_price(BTC_FEED, usd(150_000), exp);
    assert_ok(env.settle(SLUG, pu));
    let b = env.battle(SLUG);
    assert_eq!(b.payout_pool, 100 * USDC);
    assert_eq!((b.protocol_fee, b.kol_fee), (USDC, USDC));

    assert_ok(env.claim(&alice, SLUG));
    assert_eq!(env.token_balance(&alice.token), 500 * USDC, "winner gets exactly the stake back");
    assert_fade(env.claim(&bob, SLUG), FadeError::NothingToClaim);
    assert_eq!(env.vault_balance(SLUG), USDC, "only the unclaimed KOL fee");
}

/// Fees are copied into the battle at create. Raising them afterwards (or
/// zeroing them after settle) changes nothing for that battle; a battle
/// created after the change uses the new fees.
///   Old (250/250) on 100 vs 100: rake 10 -> protocol 5, kol 5, payout 190
///   New (600/400) on 100 vs 100: rake 20 -> protocol 12, kol 8, payout 180
#[test]
fn math_fee_change_after_create_ignored() {
    let mut env = Env::new();
    assert_ok(env.create_battle(&BattleParams::btc_above("OldFees1")));
    assert_ok(env.update_config(UpdateConfigArgs {
        protocol_fee_bps: Some(600),
        kol_fee_bps: Some(400),
        ..Default::default()
    }));
    assert_ok(env.create_battle(&BattleParams::btc_above("NewFees1")));
    assert_eq!((env.battle("OldFees1").protocol_fee_bps, env.battle("OldFees1").kol_fee_bps), (250, 250));
    assert_eq!((env.battle("NewFees1").protocol_fee_bps, env.battle("NewFees1").kol_fee_bps), (600, 400));

    let start = 1_000 * USDC;
    let (a_ride, a_fade, b_ride, b_fade) = (env.user(start), env.user(start), env.user(start), env.user(start));
    assert_ok(env.bet(&a_ride, "OldFees1", SIDE_RIDE, 100 * USDC));
    assert_ok(env.bet(&a_fade, "OldFees1", SIDE_FADE, 100 * USDC));
    assert_ok(env.bet(&b_ride, "NewFees1", SIDE_RIDE, 100 * USDC));
    assert_ok(env.bet(&b_fade, "NewFees1", SIDE_FADE, 100 * USDC));

    let exp = env.battle("OldFees1").expiry_ts;
    env.set_time(exp + 1);
    let pu = env.put_price(BTC_FEED, usd(101_000), exp);
    assert_ok(env.settle("OldFees1", pu));
    assert_ok(env.settle("NewFees1", pu));
    let (a, b) = (env.battle("OldFees1"), env.battle("NewFees1"));
    assert_eq!((a.protocol_fee, a.kol_fee, a.payout_pool), (5 * USDC, 5 * USDC, 190 * USDC));
    assert_eq!((b.protocol_fee, b.kol_fee, b.payout_pool), (12 * USDC, 8 * USDC, 180 * USDC));
    let tt = env.treasury_token;
    assert_eq!(env.token_balance(&tt), 17 * USDC);

    // Zero the config fees after settlement: claims still pay the battle's numbers.
    assert_ok(env.update_config(UpdateConfigArgs {
        protocol_fee_bps: Some(0),
        kol_fee_bps: Some(0),
        ..Default::default()
    }));
    assert_ok(env.claim(&a_ride, "OldFees1"));
    assert_eq!(env.token_balance(&a_ride.token), start - 100 * USDC + 190 * USDC);
    assert_ok(env.claim(&b_ride, "NewFees1"));
    assert_eq!(env.token_balance(&b_ride.token), start - 100 * USDC + 180 * USDC);
    let kol = env.funded_keypair();
    assert_ok(env.set_kol_wallet("OldFees1", kol.pubkey()));
    assert_ok(env.claim_kol_fees(&kol, "OldFees1"));
    let mint = env.mint;
    assert_eq!(env.token_balance(&ata(&kol.pubkey(), &mint)), 5 * USDC);
    assert_eq!(env.vault_balance("OldFees1"), 0);
}
