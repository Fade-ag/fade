use {
    crate::harness::*,
    fade::{error::FadeError, UpdateConfigArgs, SIDE_FADE, SIDE_RIDE},
    solana_keypair::Keypair,
    solana_signer::Signer,
};

const SLUG: &str = "BetTest1";

fn setup() -> Env {
    let mut env = Env::new();
    assert_ok(env.create_battle(&BattleParams::btc_above(SLUG)));
    env
}

#[test]
fn bets_multi_user_both_sides() {
    let mut env = setup();
    let alice = env.user(1_000 * USDC);
    let bob = env.user(1_000 * USDC);
    let carol = env.user(1_000 * USDC);

    assert_ok(env.bet(&alice, SLUG, SIDE_RIDE, 10 * USDC));
    assert_ok(env.bet(&alice, SLUG, SIDE_RIDE, 5 * USDC)); // same side again: count unchanged
    assert_ok(env.bet(&bob, SLUG, SIDE_FADE, 20 * USDC));
    assert_ok(env.bet(&carol, SLUG, SIDE_RIDE, 7 * USDC));
    assert_ok(env.bet(&carol, SLUG, SIDE_FADE, 3 * USDC)); // carol holds both sides

    let b = env.battle(SLUG);
    assert_eq!(b.ride_pool, 22 * USDC);
    assert_eq!(b.fade_pool, 23 * USDC);
    assert_eq!(b.ride_count, 2, "alice + carol");
    assert_eq!(b.fade_count, 2, "bob + carol");
    assert_eq!(env.vault_balance(SLUG), 45 * USDC);

    let pa = env.position(SLUG, &alice.key()).unwrap();
    assert_eq!((pa.ride_amount, pa.fade_amount, pa.claimed), (15 * USDC, 0, false));
    assert_eq!(pa.user, alice.key());
    assert_eq!(pa.battle, battle_pda(SLUG));
    let pc = env.position(SLUG, &carol.key()).unwrap();
    assert_eq!((pc.ride_amount, pc.fade_amount), (7 * USDC, 3 * USDC));

    assert_eq!(env.token_balance(&alice.token), 985 * USDC);
    assert_eq!(env.token_balance(&bob.token), 980 * USDC);
    assert_eq!(env.token_balance(&carol.token), 990 * USDC);
}

#[test]
fn bets_below_min_bet() {
    let mut env = setup();
    let alice = env.user(100 * USDC);
    assert_fade(env.bet(&alice, SLUG, SIDE_RIDE, USDC - 1), FadeError::BetTooSmall);
    assert_ok(env.bet(&alice, SLUG, SIDE_RIDE, USDC));
}

#[test]
fn bets_invalid_side() {
    let mut env = setup();
    let alice = env.user(100 * USDC);
    assert_fade(env.bet(&alice, SLUG, 0, USDC), FadeError::InvalidSide);
    assert_fade(env.bet(&alice, SLUG, 3, USDC), FadeError::InvalidSide);
}

#[test]
fn bets_after_close() {
    let mut env = setup();
    let alice = env.user(100 * USDC);
    let close = env.battle(SLUG).close_ts;
    env.set_time(close - 1);
    assert_ok(env.bet(&alice, SLUG, SIDE_RIDE, USDC));
    env.set_time(close);
    assert_fade(env.bet(&alice, SLUG, SIDE_FADE, USDC), FadeError::BettingClosed);
}

#[test]
fn bets_wrong_mint() {
    let mut env = setup();
    let alice = env.user(100 * USDC);

    // User token account for a different mint.
    let other_mint = Keypair::new().pubkey();
    env.put_mint(other_mint, 6);
    let bad_token = Keypair::new().pubkey();
    env.put_token_account(bad_token, other_mint, alice.key(), 100 * USDC);
    let mint = env.mint;
    let ix = env.bet_ix(&alice.key(), &bad_token, &mint, SLUG, SIDE_RIDE, USDC);
    assert_fade(env.send(&[ix], &[&alice.kp]), FadeError::InvalidMint);

    // Passing the other mint as usdc_mint is rejected by the config check.
    let ix = env.bet_ix(&alice.key(), &bad_token, &other_mint, SLUG, SIDE_RIDE, USDC);
    assert_fade(env.send(&[ix], &[&alice.kp]), FadeError::InvalidMint);
}

#[test]
fn bets_token_account_of_someone_else() {
    let mut env = setup();
    let alice = env.user(100 * USDC);
    let bob = env.user(100 * USDC);
    let mint = env.mint;
    let ix = env.bet_ix(&alice.key(), &bob.token, &mint, SLUG, SIDE_RIDE, USDC);
    assert_fade(env.send(&[ix], &[&alice.kp]), FadeError::InvalidTokenOwner);
}

#[test]
fn bets_while_paused() {
    let mut env = setup();
    let alice = env.user(100 * USDC);
    assert_ok(env.update_config(UpdateConfigArgs { paused: Some(true), ..Default::default() }));
    assert_fade(env.bet(&alice, SLUG, SIDE_RIDE, USDC), FadeError::Paused);
    assert_ok(env.update_config(UpdateConfigArgs { paused: Some(false), ..Default::default() }));
    assert_ok(env.bet(&alice, SLUG, SIDE_RIDE, USDC));
}

#[test]
fn bets_insufficient_funds_fail() {
    let mut env = setup();
    let alice = env.user(2 * USDC);
    assert!(env.bet(&alice, SLUG, SIDE_RIDE, 3 * USDC).is_err());
    assert_eq!(env.battle(SLUG).ride_pool, 0);
}
