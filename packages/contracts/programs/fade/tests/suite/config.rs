use {
    crate::harness::*,
    anchor_lang::prelude::Pubkey,
    fade::{error::FadeError, UpdateConfigArgs},
    solana_keypair::Keypair,
    solana_signer::Signer,
};

#[test]
fn config_init_sets_fields() {
    let env = Env::new();
    let c = env.config();
    assert_eq!(c.admin, env.admin.pubkey());
    assert_eq!(c.treasury, env.treasury);
    assert_eq!(c.usdc_mint, env.mint);
    assert_eq!(c.protocol_fee_bps, 250);
    assert_eq!(c.kol_fee_bps, 250);
    assert_eq!(c.settle_window_secs, 120);
    assert_eq!(c.void_grace_secs, 86_400);
    assert_eq!(c.min_bet, USDC);
    assert!(!c.paused);
    assert!(!c.unique_price, "window mode by default");

    assert!(Env::new_unique().config().unique_price);
}

#[test]
fn config_init_twice_fails() {
    let mut env = Env::new();
    assert!(env.init_config(250, 250, 120, 86_400, USDC).is_err());
}

#[test]
fn config_init_requires_upgrade_authority() {
    let mut env = Env::bare();
    let outsider = env.funded_keypair();
    let ix = env.init_config_ix(&outsider.pubkey(), 250, 250, 120, 86_400, USDC, false);
    assert_fade(env.send(&[ix], &[&outsider]), FadeError::NotUpgradeAuthority);

    // Immutable program (no upgrade authority): nobody can initialize.
    env.set_upgrade_authority(None);
    assert_fade(env.init_config(250, 250, 120, 86_400, USDC), FadeError::NotUpgradeAuthority);
}

#[test]
fn config_init_fee_cap() {
    let mut env = Env::bare();
    assert_fade(env.init_config(600, 401, 120, 86_400, USDC), FadeError::FeeTooHigh);
    assert_fade(env.init_config(1_001, 0, 120, 86_400, USDC), FadeError::FeeTooHigh);
    // Exactly 10% is allowed.
    assert_ok(env.init_config(600, 400, 120, 86_400, USDC));
}

#[test]
fn config_init_rejects_bad_values() {
    let mut env = Env::bare();
    assert_fade(env.init_config(250, 250, 0, 86_400, USDC), FadeError::InvalidConfig);
    assert_fade(env.init_config(250, 250, 120, 60, USDC), FadeError::InvalidConfig);
    assert_fade(env.init_config(250, 250, 120, 86_400, 0), FadeError::InvalidConfig);
}

#[test]
fn config_init_rejects_non_6_decimal_mint() {
    let mut env = Env::bare();
    let mint = env.mint;
    env.put_mint(mint, 9);
    assert_fade(env.init_config(250, 250, 120, 86_400, USDC), FadeError::InvalidMint);
}

#[test]
fn config_update_by_non_admin_rejected() {
    let mut env = Env::new();
    let outsider = env.funded_keypair();
    let args = UpdateConfigArgs { paused: Some(true), ..Default::default() };
    assert_fade(env.update_config_as(&outsider, args), FadeError::Unauthorized);
    assert!(!env.config().paused);
}

#[test]
fn config_update_fee_cap() {
    let mut env = Env::new();
    let args = UpdateConfigArgs { protocol_fee_bps: Some(751), ..Default::default() };
    assert_fade(env.update_config(args), FadeError::FeeTooHigh);
    let args = UpdateConfigArgs { protocol_fee_bps: Some(700), kol_fee_bps: Some(300), ..Default::default() };
    assert_ok(env.update_config(args));
    let c = env.config();
    assert_eq!((c.protocol_fee_bps, c.kol_fee_bps), (700, 300));
}

#[test]
fn config_update_all_fields_and_admin_handover() {
    let mut env = Env::new();
    let new_admin = env.funded_keypair();
    let new_treasury = Keypair::new().pubkey();
    let args = UpdateConfigArgs {
        admin: Some(new_admin.pubkey()),
        treasury: Some(new_treasury),
        protocol_fee_bps: Some(100),
        kol_fee_bps: Some(50),
        settle_window_secs: Some(60),
        void_grace_secs: Some(3_600),
        min_bet: Some(5 * USDC),
        paused: Some(true),
        unique_price: Some(true),
    };
    assert_ok(env.update_config(args));
    let c = env.config();
    assert_eq!(c.admin, new_admin.pubkey());
    assert_eq!(c.treasury, new_treasury);
    assert_eq!((c.protocol_fee_bps, c.kol_fee_bps), (100, 50));
    assert_eq!((c.settle_window_secs, c.void_grace_secs), (60, 3_600));
    assert_eq!(c.min_bet, 5 * USDC);
    assert!(c.paused);
    assert!(c.unique_price);
    assert_eq!(c.usdc_mint, env.mint, "mint is immutable");

    // Old admin is locked out, new admin can act.
    let unpause = UpdateConfigArgs { paused: Some(false), ..Default::default() };
    assert_fade(env.update_config(unpause.clone()), FadeError::Unauthorized);
    assert_ok(env.update_config_as(&new_admin, unpause));
    assert!(!env.config().paused);

    let bad = UpdateConfigArgs { admin: Some(Pubkey::default()), ..Default::default() };
    assert_fade(env.update_config_as(&new_admin, bad), FadeError::InvalidConfig);
}
