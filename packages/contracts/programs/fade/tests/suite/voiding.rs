use {
    crate::harness::*,
    fade::{error::FadeError, OUTCOME_NONE, SIDE_FADE, SIDE_RIDE, STATUS_VOID},
    solana_signer::Signer,
};

const SLUG: &str = "VoidTest";

#[test]
fn one_sided_settle_rejected_then_void_and_refund() {
    let mut env = Env::new();
    assert_ok(env.create_battle(&BattleParams::btc_above(SLUG)));
    let alice = env.user(100 * USDC);
    let bob = env.user(100 * USDC);
    assert_ok(env.bet(&alice, SLUG, SIDE_RIDE, 10 * USDC));
    assert_ok(env.bet(&bob, SLUG, SIDE_RIDE, 25 * USDC));
    let exp = env.battle(SLUG).expiry_ts;

    // Cannot void before expiry even if one-sided.
    env.set_time(exp - 1);
    assert_fade(env.void(SLUG), FadeError::VoidNotAllowed);

    env.set_time(exp + 5);
    let pu = env.put_price(BTC_FEED, usd(101_000), exp + 1);
    assert_fade(env.settle(SLUG, pu), FadeError::OneSidedPool);

    assert_ok(env.void(SLUG));
    let b = env.battle(SLUG);
    assert_eq!((b.status, b.outcome), (STATUS_VOID, OUTCOME_NONE));

    assert_ok(env.claim(&alice, SLUG));
    assert_ok(env.claim(&bob, SLUG));
    assert_eq!(env.token_balance(&alice.token), 100 * USDC);
    assert_eq!(env.token_balance(&bob.token), 100 * USDC);
    assert_eq!(env.vault_balance(SLUG), 0);
    let tt = env.treasury_token;
    assert_eq!(env.token_balance(&tt), 0);

    // No KOL fees on a void battle.
    let kol = env.funded_keypair();
    assert_ok(env.set_kol_wallet(SLUG, kol.pubkey()));
    assert_fade(env.claim_kol_fees(&kol, SLUG), FadeError::BattleNotSettled);
}

#[test]
fn grace_void_after_no_settlement_refunds_everyone() {
    let mut env = Env::new();
    assert_ok(env.create_battle(&BattleParams::btc_above(SLUG)));
    let alice = env.user(100 * USDC);
    let bob = env.user(100 * USDC);
    assert_ok(env.bet(&alice, SLUG, SIDE_RIDE, 10 * USDC));
    assert_ok(env.bet(&alice, SLUG, SIDE_FADE, USDC));
    assert_ok(env.bet(&bob, SLUG, SIDE_FADE, 20 * USDC));
    let exp = env.battle(SLUG).expiry_ts;

    // Two-sided: void only after expiry + void_grace_secs (86_400).
    env.set_time(exp + 1);
    assert_fade(env.void(SLUG), FadeError::VoidNotAllowed);
    env.set_time(exp + 86_399);
    assert_fade(env.void(SLUG), FadeError::VoidNotAllowed);
    // Claims before finalization are rejected.
    assert_fade(env.claim(&alice, SLUG), FadeError::BattleNotFinal);

    env.set_time(exp + 86_400);
    assert_ok(env.void(SLUG));
    assert_eq!(env.battle(SLUG).status, STATUS_VOID);

    // A late price can no longer settle it.
    let pu = env.put_price(BTC_FEED, usd(101_000), exp + 1);
    assert_fade(env.settle(SLUG, pu), FadeError::BattleNotOpen);

    assert_ok(env.claim(&alice, SLUG));
    assert_ok(env.claim(&bob, SLUG));
    assert_eq!(env.token_balance(&alice.token), 100 * USDC);
    assert_eq!(env.token_balance(&bob.token), 100 * USDC);
    assert_eq!(env.vault_balance(SLUG), 0);
}
