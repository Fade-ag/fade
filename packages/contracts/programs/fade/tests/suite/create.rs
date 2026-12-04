use {
    crate::harness::*,
    anchor_lang::{solana_program::instruction::error::InstructionError, AnchorSerialize},
    fade::{error::FadeError, UpdateConfigArgs, SIDE_FADE, SIDE_RIDE},
    solana_signer::Signer,
    solana_transaction_error::TransactionError,
};

#[test]
fn create_happy_path() {
    let mut env = Env::new();
    let creator = env.funded_keypair();
    let p = BattleParams::btc_above("Btc100k");
    assert_ok(env.create_battle_as(&creator, &p));

    let b = env.battle("Btc100k");
    assert_eq!(b.slug, "Btc100k");
    assert_eq!(b.creator, creator.pubkey());
    assert_eq!(b.kol_wallet, Default::default(), "KOL wallet starts unset");
    assert_eq!((b.protocol_fee_bps, b.kol_fee_bps), (250, 250), "fees copied from config");
    assert_eq!(
        (b.settle_window_secs, b.void_grace_secs, b.unique_price),
        (120, 86_400, false),
        "settle rules copied from config"
    );
    assert_eq!(b.feed_id, BTC_FEED);
    assert_eq!(b.target_price, usd(100_000));
    assert_eq!(b.target_expo, -8);
    assert_eq!(b.direction, fade::DIRECTION_ABOVE);
    assert_eq!(b.created_ts, T0);
    assert_eq!((b.close_ts, b.expiry_ts), (p.close_ts, p.expiry_ts));
    assert_eq!((b.ride_pool, b.fade_pool, b.ride_count, b.fade_count), (0, 0, 0, 0));
    assert_eq!((b.status, b.outcome), (fade::STATUS_OPEN, fade::OUTCOME_NONE));
    assert!(!b.kol_fee_claimed);

    // Vault: SPL token account for the USDC mint, owned by the battle PDA.
    let battle = battle_pda("Btc100k");
    let vault = vault_pda(&battle);
    assert_eq!(env.token_owner_and_mint(&vault), (battle, env.mint));
    assert_eq!(env.token_balance(&vault), 0);
}

/// create_battle has no KOL argument. Trailing bytes from the old layout
/// (`kol_wallet: Option<Pubkey>`) are ignored, set_kol_wallet is admin-only,
/// and the creator cannot claim the KOL fee.
#[test]
fn create_creator_cannot_set_kol() {
    let mut env = Env::new();
    let creator = env.funded_keypair();
    let p = BattleParams::btc_above("NoKol123");

    // Old client: append Some(creator) as the removed trailing argument.
    let mut ix = env.create_battle_ix(&creator.pubkey(), &p);
    Some(creator.pubkey()).serialize(&mut ix.data).unwrap();
    assert_ok(env.send(&[ix], &[&creator]));
    assert_eq!(env.battle("NoKol123").kol_wallet, Default::default());

    assert_fade(env.set_kol_wallet_as(&creator, "NoKol123", creator.pubkey()), FadeError::Unauthorized);
    assert_eq!(env.battle("NoKol123").kol_wallet, Default::default());

    // Settle with fees; the creator still cannot take the KOL fee.
    let (r, f) = (env.user(100 * USDC), env.user(100 * USDC));
    assert_ok(env.bet(&r, "NoKol123", SIDE_RIDE, 10 * USDC));
    assert_ok(env.bet(&f, "NoKol123", SIDE_FADE, 10 * USDC));
    let exp = env.battle("NoKol123").expiry_ts;
    env.set_time(exp + 1);
    let pu = env.put_price(BTC_FEED, usd(101_000), exp);
    assert_ok(env.settle("NoKol123", pu));
    assert_fade(env.claim_kol_fees(&creator, "NoKol123"), FadeError::NotKolWallet);

    // The admin assigns the verified KOL, who can then claim.
    let kol = env.funded_keypair();
    assert_ok(env.set_kol_wallet("NoKol123", kol.pubkey()));
    assert_ok(env.claim_kol_fees(&kol, "NoKol123"));
}

#[test]
fn create_bad_slug() {
    let mut env = Env::new();
    for slug in ["abc", "abcdefghijklmnopq", "ab-cd", "ab cd", "abc_d", "émoji", ""] {
        let p = BattleParams::btc_above(slug);
        assert_fade(env.create_battle(&p), FadeError::InvalidSlug);
    }
    // Boundaries: 4 and 16 chars are fine.
    assert_ok(env.create_battle(&BattleParams::btc_above("Ab12")));
    assert_ok(env.create_battle(&BattleParams::btc_above("ABCDEFGHijklmn09")));
}

#[test]
fn create_close_expiry_ordering() {
    let mut env = Env::new();
    // close in the past / now
    let mut p = BattleParams::btc_above("close1");
    p.close_ts = T0;
    assert_fade(env.create_battle(&p), FadeError::InvalidCloseTime);
    // close after expiry
    let mut p = BattleParams::btc_above("close2");
    p.close_ts = p.expiry_ts + 1;
    assert_fade(env.create_battle(&p), FadeError::InvalidCloseTime);
    // close == expiry is allowed
    let mut p = BattleParams::btc_above("close3");
    p.close_ts = p.expiry_ts;
    assert_ok(env.create_battle(&p));
}

#[test]
fn create_duration_bounds() {
    let mut env = Env::new();
    let week = 7 * 24 * HOUR;
    let cases = [(59, false), (60, true), (week, true), (week + 1, false)];
    for (i, (dur, ok)) in cases.into_iter().enumerate() {
        let mut p = BattleParams::btc_above(&format!("dur{i}xx"));
        p.expiry_ts = T0 + dur;
        p.close_ts = T0 + 1;
        let res = env.create_battle(&p);
        if ok {
            assert_ok(res);
        } else {
            assert_fade(res, FadeError::InvalidDuration);
        }
    }
}

#[test]
fn create_bad_target_direction() {
    let mut env = Env::new();
    let mut p = BattleParams::btc_above("tgt0");
    p.target_price = 0;
    assert_fade(env.create_battle(&p), FadeError::InvalidTargetPrice);
    let mut p = BattleParams::btc_above("tgt1");
    p.target_expo = -13;
    assert_fade(env.create_battle(&p), FadeError::InvalidTargetExpo);
    let mut p = BattleParams::btc_above("tgt2");
    p.target_expo = 1;
    assert_fade(env.create_battle(&p), FadeError::InvalidTargetExpo);
    let mut p = BattleParams::btc_above("dir2");
    p.direction = 2;
    assert_fade(env.create_battle(&p), FadeError::InvalidDirection);
    // expo 0 and -12 are accepted
    let mut p = BattleParams::btc_above("tgt3");
    p.target_expo = 0;
    p.target_price = 100_000;
    assert_ok(env.create_battle(&p));
    let mut p = BattleParams::btc_above("tgt4");
    p.target_expo = -12;
    assert_ok(env.create_battle(&p));
}

#[test]
fn create_duplicate_slug() {
    let mut env = Env::new();
    let p = BattleParams::btc_above("dupe1234");
    assert_ok(env.create_battle(&p));
    let other = env.funded_keypair();
    let res = env.create_battle_as(&other, &p);
    // System program: account already in use (SystemError::AccountAlreadyInUse = 0).
    match res {
        Err(f) => assert_eq!(
            f.err,
            TransactionError::InstructionError(0, InstructionError::Custom(0)),
            "{}",
            f.meta.pretty_logs()
        ),
        Ok(_) => panic!("duplicate slug accepted"),
    }
    assert_eq!(env.battle("dupe1234").creator, env.admin.pubkey());
}

#[test]
fn create_while_paused() {
    let mut env = Env::new();
    assert_ok(env.update_config(UpdateConfigArgs { paused: Some(true), ..Default::default() }));
    assert_fade(env.create_battle(&BattleParams::btc_above("paused1")), FadeError::Paused);
}
