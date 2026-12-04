use {
    crate::harness::*,
    anchor_lang::{error::ErrorCode as AnchorError, prelude::Pubkey},
    fade::{
        error::FadeError, UpdateConfigArgs, DIRECTION_ABOVE, DIRECTION_BELOW, OUTCOME_FADE, OUTCOME_NONE,
        OUTCOME_RIDE, SIDE_FADE, SIDE_RIDE, STATUS_SETTLED, STATUS_VOID,
    },
    pyth_solana_receiver_sdk::price_update::VerificationLevel,
    solana_keypair::Keypair,
    solana_signer::Signer,
};

const SLUG: &str = "Settle01";

/// Two-sided BTC battle (target $100k) with RIDE 10 / FADE 10, window mode.
fn two_sided(direction: u8) -> (Env, User, User) {
    two_sided_in(Env::new(), direction)
}

fn two_sided_in(mut env: Env, direction: u8) -> (Env, User, User) {
    let (rider, fader) = open_two_sided(&mut env, SLUG, direction);
    (env, rider, fader)
}

/// Creates `slug` (BTC vs $100k, expiry T0 + 1h) with RIDE 10 / FADE 10.
fn open_two_sided(env: &mut Env, slug: &str, direction: u8) -> (User, User) {
    let mut p = BattleParams::btc_above(slug);
    p.direction = direction;
    assert_ok(env.create_battle(&p));
    let rider = env.user(100 * USDC);
    let fader = env.user(100 * USDC);
    assert_ok(env.bet(&rider, slug, SIDE_RIDE, 10 * USDC));
    assert_ok(env.bet(&fader, slug, SIDE_FADE, 10 * USDC));
    (rider, fader)
}

fn expiry(env: &Env) -> i64 {
    env.battle(SLUG).expiry_ts
}

#[test]
fn settle_before_expiry_rejected() {
    let (mut env, ..) = two_sided(DIRECTION_ABOVE);
    let exp = expiry(&env);
    env.set_time(exp - 1);
    let pu = env.put_price(BTC_FEED, usd(101_000), exp);
    assert_fade(env.settle(SLUG, pu), FadeError::BattleNotExpired);
}

#[test]
fn settle_wrong_feed_rejected() {
    let (mut env, ..) = two_sided(DIRECTION_ABOVE);
    let exp = expiry(&env);
    env.set_time(exp + 5);
    let pu = env.put_price(ETH_FEED, usd(101_000), exp + 1);
    assert_fade(env.settle(SLUG, pu), FadeError::WrongPriceFeed);
}

#[test]
fn settle_publish_time_window() {
    let (mut env, ..) = two_sided(DIRECTION_ABOVE);
    let exp = expiry(&env);
    env.set_time(exp + 500);
    let early = env.put_price(BTC_FEED, usd(101_000), exp - 1);
    assert_fade(env.settle(SLUG, early), FadeError::PriceBeforeExpiry);
    let late = env.put_price(BTC_FEED, usd(101_000), exp + 121);
    assert_fade(env.settle(SLUG, late), FadeError::PriceAfterWindow);
    // Window edges are inclusive: expiry + 120 is accepted.
    let edge = env.put_price(BTC_FEED, usd(101_000), exp + 120);
    assert_ok(env.settle(SLUG, edge));
    assert_eq!(env.battle(SLUG).settle_publish_time, exp + 120);
}

#[test]
fn settle_publish_time_at_expiry_accepted() {
    let (mut env, ..) = two_sided(DIRECTION_ABOVE);
    let exp = expiry(&env);
    env.set_time(exp);
    let pu = env.put_price(BTC_FEED, usd(101_000), exp);
    assert_ok(env.settle(SLUG, pu));
}

#[test]
fn settle_partial_verification_rejected() {
    let (mut env, ..) = two_sided(DIRECTION_ABOVE);
    let exp = expiry(&env);
    env.set_time(exp + 10);
    let pu = env.put_price_update_owned(
        BTC_FEED,
        usd(101_000),
        PYTH_EXPO,
        exp + 1,
        VerificationLevel::Partial { num_signatures: 5 },
        pyth_solana_receiver_sdk::ID,
    );
    assert_fade(env.settle(SLUG, pu), FadeError::PriceNotFullyVerified);
}

#[test]
fn settle_fake_price_account_rejected() {
    let (mut env, ..) = two_sided(DIRECTION_ABOVE);
    let exp = expiry(&env);
    env.set_time(exp + 10);
    // Identical bytes, but not owned by the Pyth receiver program.
    let fake_owner = Keypair::new().pubkey();
    let pu = env.put_price_update_owned(BTC_FEED, usd(101_000), PYTH_EXPO, exp + 1, VerificationLevel::Full, fake_owner);
    assert_code(env.settle(SLUG, pu), anchor_err(AnchorError::AccountOwnedByWrongProgram));
    // Owned by our own program (e.g. a forged account) is rejected too.
    let pu = env.put_price_update_owned(BTC_FEED, usd(101_000), PYTH_EXPO, exp + 1, VerificationLevel::Full, fade::ID);
    assert_code(env.settle(SLUG, pu), anchor_err(AnchorError::AccountOwnedByWrongProgram));
    // A non-existent account is rejected.
    assert_code(env.settle(SLUG, Pubkey::new_from_array([7; 32])), anchor_err(AnchorError::AccountNotInitialized));
}

#[test]
fn settle_wrong_treasury_rejected() {
    let (mut env, ..) = two_sided(DIRECTION_ABOVE);
    let exp = expiry(&env);
    env.set_time(exp + 10);
    let pu = env.put_price(BTC_FEED, usd(101_000), exp + 1);
    // Some other USDC account instead of ATA(config.treasury, mint).
    let other = env.user(0);
    let mut ix = env.settle_ix(SLUG, pu);
    ix.accounts[5].pubkey = other.token;
    let payer = env.funded_keypair();
    assert_fade(env.send(&[ix], &[&payer]), FadeError::InvalidTreasuryAccount);
}

fn settle_at(direction: u8, price_usd: i64) -> Env {
    let (mut env, ..) = two_sided(direction);
    let exp = expiry(&env);
    env.set_time(exp + 30);
    let pu = env.put_price(BTC_FEED, usd(price_usd), exp + 3);
    assert_ok(env.settle(SLUG, pu));
    env
}

#[test]
fn settle_above_outcomes() {
    let env = settle_at(DIRECTION_ABOVE, 100_001);
    let b = env.battle(SLUG);
    assert_eq!((b.status, b.outcome), (STATUS_SETTLED, OUTCOME_RIDE));
    assert_eq!(b.settle_price, usd(100_001));
    assert_eq!(b.settle_expo, PYTH_EXPO);

    let env = settle_at(DIRECTION_ABOVE, 99_999);
    let b = env.battle(SLUG);
    assert_eq!((b.status, b.outcome), (STATUS_SETTLED, OUTCOME_FADE));
}

#[test]
fn settle_below_outcomes() {
    let env = settle_at(DIRECTION_BELOW, 99_999);
    let b = env.battle(SLUG);
    assert_eq!((b.status, b.outcome), (STATUS_SETTLED, OUTCOME_RIDE));

    let env = settle_at(DIRECTION_BELOW, 100_001);
    let b = env.battle(SLUG);
    assert_eq!((b.status, b.outcome), (STATUS_SETTLED, OUTCOME_FADE));
}

#[test]
fn settle_compares_across_exponents() {
    // Target $100,000 at expo 0, price 100000.00000001 at expo -8: RIDE (Above) wins.
    let mut env = Env::new();
    let mut p = BattleParams::btc_above(SLUG);
    p.target_price = 100_000;
    p.target_expo = 0;
    assert_ok(env.create_battle(&p));
    let (r, f) = (env.user(100 * USDC), env.user(100 * USDC));
    assert_ok(env.bet(&r, SLUG, SIDE_RIDE, 5 * USDC));
    assert_ok(env.bet(&f, SLUG, SIDE_FADE, 5 * USDC));
    let exp = expiry(&env);
    env.set_time(exp + 1);
    let pu = env.put_price(BTC_FEED, usd(100_000) + 1, exp);
    assert_ok(env.settle(SLUG, pu));
    assert_eq!(env.battle(SLUG).outcome, OUTCOME_RIDE);
}

#[test]
fn settle_exact_tie_voids_without_rake() {
    // Target expressed at expo 0, price at expo -8: same value -> tie.
    let mut env = Env::new();
    let mut p = BattleParams::btc_above(SLUG);
    p.target_price = 100_000;
    p.target_expo = 0;
    assert_ok(env.create_battle(&p));
    let (r, f) = (env.user(100 * USDC), env.user(100 * USDC));
    assert_ok(env.bet(&r, SLUG, SIDE_RIDE, 10 * USDC));
    assert_ok(env.bet(&f, SLUG, SIDE_FADE, 4 * USDC));
    let exp = expiry(&env);
    env.set_time(exp + 1);
    let pu = env.put_price(BTC_FEED, usd(100_000), exp);
    assert_ok(env.settle(SLUG, pu));

    let b = env.battle(SLUG);
    assert_eq!((b.status, b.outcome), (STATUS_VOID, OUTCOME_NONE));
    assert_eq!((b.protocol_fee, b.kol_fee, b.payout_pool), (0, 0, 0));
    assert_eq!(b.settle_price, usd(100_000));
    let tt = env.treasury_token;
    assert_eq!(env.token_balance(&tt), 0, "no rake on a tie");

    // Full refunds.
    assert_ok(env.claim(&r, SLUG));
    assert_ok(env.claim(&f, SLUG));
    assert_eq!(env.token_balance(&r.token), 100 * USDC);
    assert_eq!(env.token_balance(&f.token), 100 * USDC);
    assert_eq!(env.vault_balance(SLUG), 0);
}

#[test]
fn settle_twice_and_bet_after_settle_rejected() {
    let (mut env, rider, _) = two_sided(DIRECTION_ABOVE);
    let exp = expiry(&env);
    env.set_time(exp + 1);
    let pu = env.put_price(BTC_FEED, usd(101_000), exp);
    assert_ok(env.settle(SLUG, pu));
    let pu2 = env.put_price(BTC_FEED, usd(99_000), exp + 2);
    assert_fade(env.settle(SLUG, pu2), FadeError::BattleNotOpen);
    assert_fade(env.bet(&rider, SLUG, SIDE_RIDE, USDC), FadeError::BattleNotOpen);
    assert_fade(env.void(SLUG), FadeError::BattleNotOpen);
}

#[test]
fn settle_one_sided_rejected() {
    let mut env = Env::new();
    assert_ok(env.create_battle(&BattleParams::btc_above(SLUG)));
    let r = env.user(100 * USDC);
    assert_ok(env.bet(&r, SLUG, SIDE_RIDE, 10 * USDC));
    let exp = expiry(&env);
    env.set_time(exp + 1);
    let pu = env.put_price(BTC_FEED, usd(101_000), exp);
    assert_fade(env.settle(SLUG, pu), FadeError::OneSidedPool);

    // Empty battle (no bets at all) is one-sided as well.
    let mut p = BattleParams::btc_above("Empty001");
    p.close_ts = T0 + 30;
    p.expiry_ts = T0 + 60;
    env.set_time(T0);
    assert_ok(env.create_battle(&p));
    env.set_time(T0 + 61);
    let pu = env.put_price(BTC_FEED, usd(101_000), T0 + 60);
    assert_fade(env.settle("Empty001", pu), FadeError::OneSidedPool);
}

/// unique_price: only the first update at or after expiry settles
/// (prev_publish_time < expiry_ts <= publish_time), even with a gap after expiry.
#[test]
fn settle_unique_accepts_first_update_after_expiry() {
    for (prev_off, pub_off) in [(-1, 0), (-1, 2), (-30, 7)] {
        let (mut env, ..) = two_sided_in(Env::new_unique(), DIRECTION_ABOVE);
        let exp = expiry(&env);
        env.set_time(exp + 60);
        let pu = env.put_price_with_prev(BTC_FEED, usd(101_000), exp + pub_off, exp + prev_off);
        assert_ok(env.settle(SLUG, pu));
        let b = env.battle(SLUG);
        assert_eq!((b.status, b.outcome), (STATUS_SETTLED, OUTCOME_RIDE));
        assert_eq!(b.settle_publish_time, exp + pub_off);
    }
}

/// unique_price: every later update in the window is rejected, whichever side
/// its price favors; the window and expiry bounds still apply.
#[test]
fn settle_unique_rejects_later_updates() {
    let (mut env, ..) = two_sided_in(Env::new_unique(), DIRECTION_ABOVE);
    let exp = expiry(&env);
    env.set_time(exp + 500);
    for (prev, publish) in [(exp, exp), (exp, exp + 1), (exp + 1, exp + 2), (exp + 59, exp + 60), (exp + 119, exp + 120)] {
        for price in [usd(99_000), usd(101_000)] {
            let pu = env.put_price_with_prev(BTC_FEED, price, publish, prev);
            assert_fade(env.settle(SLUG, pu), FadeError::PriceNotFirstAfterExpiry);
        }
    }
    let early = env.put_price_with_prev(BTC_FEED, usd(101_000), exp - 1, exp - 2);
    assert_fade(env.settle(SLUG, early), FadeError::PriceBeforeExpiry);
    let late = env.put_price_with_prev(BTC_FEED, usd(101_000), exp + 121, exp - 1);
    assert_fade(env.settle(SLUG, late), FadeError::PriceAfterWindow);
    assert_eq!(env.battle(SLUG).status, fade::STATUS_OPEN);

    // The first update after expiry still settles it.
    let first = env.put_price_with_prev(BTC_FEED, usd(99_000), exp + 1, exp - 1);
    assert_ok(env.settle(SLUG, first));
    assert_eq!(env.battle(SLUG).outcome, OUTCOME_FADE);
}

/// Window mode (unique_price = false) ignores prev_publish_time: any update in
/// [expiry, expiry + window] settles, exactly as before unique_price existed.
#[test]
fn settle_window_mode_ignores_prev_publish_time() {
    let (mut env, ..) = two_sided(DIRECTION_ABOVE);
    let exp = expiry(&env);
    env.set_time(exp + 200);
    let later = env.put_price_with_prev(BTC_FEED, usd(101_000), exp + 90, exp + 89);
    assert_ok(env.settle(SLUG, later));
    assert_eq!(env.battle(SLUG).settle_publish_time, exp + 90);
}

/// Settle window, void grace and price rule are copied into the battle at
/// create, like the fees. Changing all three afterwards, in either direction,
/// changes nothing for battles that already exist.
///   A (create): window 120 s, grace 86_400 s, window rule
///   B (update): window  10 s, grace     60 s, unique rule
#[test]
fn settle_rules_change_after_create_ignored() {
    let mut env = Env::new();
    open_two_sided(&mut env, "OldRule1", DIRECTION_ABOVE);
    open_two_sided(&mut env, "OldVoid1", DIRECTION_ABOVE);
    let to_b = UpdateConfigArgs {
        settle_window_secs: Some(10),
        void_grace_secs: Some(60),
        unique_price: Some(true),
        ..Default::default()
    };
    assert_ok(env.update_config(to_b));
    open_two_sided(&mut env, "NewRule1", DIRECTION_ABOVE);
    open_two_sided(&mut env, "NewVoid1", DIRECTION_ABOVE);
    let rules = |b: fade::Battle| (b.settle_window_secs, b.void_grace_secs, b.unique_price);
    assert_eq!(rules(env.battle("OldRule1")), (120, 86_400, false));
    assert_eq!(rules(env.battle("NewRule1")), (10, 60, true));

    let exp = env.battle("OldRule1").expiry_ts;
    assert_eq!(env.battle("NewVoid1").expiry_ts, exp);
    env.set_time(exp + 100);

    // Config B is live. Old battles keep A: a non-first update 90 s after
    // expiry settles (B would reject it twice over), and the 60 s grace of B
    // doesn't make the other one voidable.
    let later = env.put_price_with_prev(BTC_FEED, usd(101_000), exp + 90, exp + 89);
    assert_ok(env.settle("OldRule1", later));
    assert_eq!(env.battle("OldRule1").settle_publish_time, exp + 90);
    assert_fade(env.void("OldVoid1"), FadeError::VoidNotAllowed);

    // Back to config A. New battles keep B: 10 s window, unique rule, 60 s grace.
    let to_a = UpdateConfigArgs {
        settle_window_secs: Some(120),
        void_grace_secs: Some(86_400),
        unique_price: Some(false),
        ..Default::default()
    };
    assert_ok(env.update_config(to_a));
    assert_fade(env.settle("NewRule1", later), FadeError::PriceAfterWindow);
    let second = env.put_price_with_prev(BTC_FEED, usd(101_000), exp + 5, exp + 4);
    assert_fade(env.settle("NewRule1", second), FadeError::PriceNotFirstAfterExpiry);
    let first = env.put_price_with_prev(BTC_FEED, usd(101_000), exp + 5, exp - 1);
    assert_ok(env.settle("NewRule1", first));
    assert_eq!(env.battle("NewRule1").status, STATUS_SETTLED);
    assert_ok(env.void("NewVoid1"));
    assert_eq!(env.battle("NewVoid1").status, STATUS_VOID);

    // The old battle still needs its own 86_400 s grace.
    env.set_time(exp + 86_399);
    assert_fade(env.void("OldVoid1"), FadeError::VoidNotAllowed);
    env.set_time(exp + 86_400);
    assert_ok(env.void("OldVoid1"));
}
