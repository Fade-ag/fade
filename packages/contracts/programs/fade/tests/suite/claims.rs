use {
    crate::harness::*,
    anchor_lang::error::ErrorCode as AnchorError,
    fade::{error::FadeError, SIDE_FADE, SIDE_RIDE},
    solana_signer::Signer,
};

const SLUG: &str = "ClaimTst";

/// Settled battle (RIDE wins): winner 10 RIDE, loser 10 FADE.
fn settled() -> (Env, User, User) {
    let mut env = Env::new();
    assert_ok(env.create_battle(&BattleParams::btc_above(SLUG)));
    let winner = env.user(100 * USDC);
    let loser = env.user(100 * USDC);
    assert_ok(env.bet(&winner, SLUG, SIDE_RIDE, 10 * USDC));
    assert_ok(env.bet(&loser, SLUG, SIDE_FADE, 10 * USDC));
    let exp = env.battle(SLUG).expiry_ts;
    env.set_time(exp + 1);
    let pu = env.put_price(BTC_FEED, usd(120_000), exp);
    assert_ok(env.settle(SLUG, pu));
    (env, winner, loser)
}

#[test]
fn claim_double_rejected() {
    let (mut env, winner, _) = settled();
    assert_ok(env.claim(&winner, SLUG));
    // rake = min(20 * 5%, 10) = 1 -> payout pool 19
    assert_eq!(env.token_balance(&winner.token), 90 * USDC + 19 * USDC);
    // Position was closed on the first claim, so a second claim cannot load it.
    assert_code(env.claim(&winner, SLUG), anchor_err(AnchorError::AccountNotInitialized));
    assert_eq!(env.token_balance(&winner.token), 109 * USDC);
}

#[test]
fn claim_loser_nothing_to_claim() {
    let (mut env, _, loser) = settled();
    assert_fade(env.claim(&loser, SLUG), FadeError::NothingToClaim);
    // Position stays (not claimed) so the error is stable.
    assert!(env.position(SLUG, &loser.key()).is_some());
    assert_fade(env.claim(&loser, SLUG), FadeError::NothingToClaim);
}

#[test]
fn claim_without_position_rejected() {
    let (mut env, ..) = settled();
    let stranger = env.user(0);
    assert_code(env.claim(&stranger, SLUG), anchor_err(AnchorError::AccountNotInitialized));
}

#[test]
fn claim_to_foreign_token_account_rejected() {
    let (mut env, winner, loser) = settled();
    let mut ix_user = User { kp: winner.kp.insecure_clone(), token: loser.token };
    assert_fade(env.claim(&ix_user, SLUG), FadeError::InvalidTokenOwner);
    ix_user.token = winner.token;
    assert_ok(env.claim(&ix_user, SLUG));
}

#[test]
fn claim_kol_fees_non_kol_rejected() {
    let (mut env, winner, _) = settled();
    let kol = env.funded_keypair();
    let impostor = env.funded_keypair();

    // Unset KOL wallet: nobody can claim (signer can never equal Pubkey::default()).
    assert_fade(env.claim_kol_fees(&impostor, SLUG), FadeError::NotKolWallet);

    assert_ok(env.set_kol_wallet(SLUG, kol.pubkey()));
    assert_fade(env.claim_kol_fees(&impostor, SLUG), FadeError::NotKolWallet);
    assert_fade(env.claim_kol_fees(&winner.kp, SLUG), FadeError::NotKolWallet);

    assert_ok(env.claim_kol_fees(&kol, SLUG));
    let mint = env.mint;
    // kol_fee = rake 1 USDC * 250 / 500
    assert_eq!(env.token_balance(&ata(&kol.pubkey(), &mint)), 500_000);
    assert_fade(env.claim_kol_fees(&kol, SLUG), FadeError::KolFeesAlreadyClaimed);
}

#[test]
fn claim_kol_fees_before_settle_rejected() {
    let mut env = Env::new();
    let kol = env.funded_keypair();
    assert_ok(env.create_battle(&BattleParams::btc_above(SLUG)));
    assert_ok(env.set_kol_wallet(SLUG, kol.pubkey()));
    assert_fade(env.claim_kol_fees(&kol, SLUG), FadeError::BattleNotSettled);
}

#[test]
fn set_kol_wallet_admin_only_and_once() {
    let (mut env, ..) = settled();
    let kol = env.funded_keypair();
    let other = env.funded_keypair();

    assert_fade(env.set_kol_wallet_as(&other, SLUG, other.pubkey()), FadeError::Unauthorized);
    assert_fade(env.set_kol_wallet(SLUG, Default::default()), FadeError::InvalidKolWallet);
    assert_ok(env.set_kol_wallet(SLUG, kol.pubkey()));
    assert_eq!(env.battle(SLUG).kol_wallet, kol.pubkey());
    assert_fade(env.set_kol_wallet(SLUG, other.pubkey()), FadeError::KolWalletAlreadySet);
    assert_eq!(env.battle(SLUG).kol_wallet, kol.pubkey());
}
