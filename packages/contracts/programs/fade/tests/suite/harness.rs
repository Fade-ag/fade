//! LiteSVM harness for the fade program: accounts are built directly (SPL mint
//! and token accounts, Pyth `PriceUpdateV2`) and the Clock sysvar is warped.

use {
    anchor_lang::{
        prelude::{Clock, Pubkey},
        solana_program::{bpf_loader_upgradeable, instruction::Instruction},
        system_program, AccountDeserialize, AccountSerialize, InstructionData, ToAccountMetas,
    },
    anchor_spl::associated_token::get_associated_token_address,
    fade::{error::FadeError, Battle, Config, Position, UpdateConfigArgs},
    litesvm::{types::TransactionResult, LiteSVM},
    pyth_solana_receiver_sdk::price_update::{PriceFeedMessage, PriceUpdateV2, VerificationLevel},
    solana_account::Account,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
    solana_transaction_error::TransactionError,
};

pub use anchor_lang::solana_program::instruction::error::InstructionError;

/// Fixed start time for every test.
pub const T0: i64 = 1_800_000_000;
pub const USDC: u64 = 1_000_000;
pub const SOL: u64 = 1_000_000_000;
pub const HOUR: i64 = 3_600;
pub const PYTH_EXPO: i32 = -8;

/// Pyth BTC/USD and ETH/USD feed ids.
pub const BTC_FEED: [u8; 32] = hex32("e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43");
pub const ETH_FEED: [u8; 32] = hex32("ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace");

const fn hex32(s: &str) -> [u8; 32] {
    let b = s.as_bytes();
    let mut out = [0u8; 32];
    let mut i = 0;
    while i < 32 {
        out[i] = (nib(b[2 * i]) << 4) | nib(b[2 * i + 1]);
        i += 1;
    }
    out
}

const fn nib(c: u8) -> u8 {
    match c {
        b'0'..=b'9' => c - b'0',
        b'a'..=b'f' => c - b'a' + 10,
        _ => panic!("bad hex"),
    }
}

/// USD -> Pyth-style integer at expo -8.
pub fn usd(v: i64) -> i64 {
    v * 100_000_000
}

pub fn config_pda() -> Pubkey {
    Pubkey::find_program_address(&[fade::CONFIG_SEED], &fade::ID).0
}

pub fn battle_pda(slug: &str) -> Pubkey {
    Pubkey::find_program_address(&[fade::BATTLE_SEED, slug.as_bytes()], &fade::ID).0
}

pub fn vault_pda(battle: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[fade::VAULT_SEED, battle.as_ref()], &fade::ID).0
}

pub fn position_pda(battle: &Pubkey, user: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[fade::POSITION_SEED, battle.as_ref(), user.as_ref()], &fade::ID).0
}

pub fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    get_associated_token_address(owner, mint)
}

pub fn fade_err(e: FadeError) -> u32 {
    anchor_lang::error::ERROR_CODE_OFFSET + e as u32
}

pub fn anchor_err(e: anchor_lang::error::ErrorCode) -> u32 {
    e as u32
}

#[track_caller]
pub fn assert_code(res: TransactionResult, code: u32) {
    match res {
        Ok(meta) => panic!("expected error {code}, tx succeeded:\n{}", meta.pretty_logs()),
        Err(f) => match f.err {
            TransactionError::InstructionError(_, InstructionError::Custom(c)) if c == code => {}
            other => panic!("expected custom error {code}, got {other:?}\n{}", f.meta.pretty_logs()),
        },
    }
}

#[track_caller]
pub fn assert_fade(res: TransactionResult, e: FadeError) {
    assert_code(res, fade_err(e));
}

#[track_caller]
pub fn assert_ok(res: TransactionResult) {
    if let Err(f) = res {
        panic!("tx failed: {:?}\n{}", f.err, f.meta.pretty_logs());
    }
}

pub struct User {
    pub kp: Keypair,
    pub token: Pubkey,
}

impl User {
    pub fn key(&self) -> Pubkey {
        self.kp.pubkey()
    }
}

pub struct Env {
    pub svm: LiteSVM,
    pub admin: Keypair,
    pub treasury: Pubkey,
    pub treasury_token: Pubkey,
    pub mint: Pubkey,
}

#[derive(Clone)]
pub struct BattleParams {
    pub slug: String,
    pub feed_id: [u8; 32],
    pub target_price: i64,
    pub target_expo: i32,
    pub direction: u8,
    pub close_ts: i64,
    pub expiry_ts: i64,
}

impl BattleParams {
    /// BTC Above $100k, betting closes after 48 min, expiry in 1 hour (from T0).
    pub fn btc_above(slug: &str) -> Self {
        Self {
            slug: slug.to_string(),
            feed_id: BTC_FEED,
            target_price: usd(100_000),
            target_expo: PYTH_EXPO,
            direction: fade::DIRECTION_ABOVE,
            close_ts: T0 + 48 * 60,
            expiry_ts: T0 + HOUR,
        }
    }
}

impl Env {
    /// Program loaded, admin funded + set as upgrade authority, mint and treasury
    /// ATA created, clock at T0. Config NOT initialized.
    pub fn bare() -> Self {
        let mut svm = LiteSVM::new();
        let bytes = include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/fade.so"));
        svm.add_program(fade::ID, bytes).unwrap();

        let admin = Keypair::new();
        svm.airdrop(&admin.pubkey(), 100 * SOL).unwrap();

        let mut env = Self {
            svm,
            admin,
            treasury: Keypair::new().pubkey(),
            treasury_token: Pubkey::default(),
            mint: Keypair::new().pubkey(),
        };
        env.set_upgrade_authority(Some(env.admin.pubkey()));
        let mint = env.mint;
        env.put_mint(mint, 6);
        env.treasury_token = ata(&env.treasury, &env.mint);
        let (tt, treasury) = (env.treasury_token, env.treasury);
        env.put_token_account(tt, mint, treasury, 0);
        env.set_time(T0);
        env
    }

    /// `bare()` plus initialize_config(250, 250, 120, 86400, 1 USDC), window mode
    /// (unique_price = false).
    pub fn new() -> Self {
        let mut env = Self::bare();
        assert_ok(env.init_config(250, 250, 120, 86_400, USDC));
        env
    }

    /// Same as `new()` with unique_price = true (first update at or after expiry only).
    pub fn new_unique() -> Self {
        let mut env = Self::bare();
        assert_ok(env.init_config_with(250, 250, 120, 86_400, USDC, true));
        env
    }

    // ---- raw state helpers -------------------------------------------------

    pub fn set_time(&mut self, ts: i64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.unix_timestamp = ts;
        self.svm.set_sysvar(&clock);
    }

    /// Rewrites the program's ProgramData header (LiteSVM loads programs
    /// under the upgradeable loader with no authority).
    pub fn set_upgrade_authority(&mut self, authority: Option<Pubkey>) {
        let pd_addr = bpf_loader_upgradeable::get_program_data_address(&fade::ID);
        let mut acc = self.svm.get_account(&pd_addr).expect("programdata");
        let data = &mut acc.data;
        // bincode UpgradeableLoaderState::ProgramData { slot: u64, upgrade_authority_address: Option<Pubkey> }
        data[0..4].copy_from_slice(&3u32.to_le_bytes());
        match authority {
            Some(a) => {
                data[12] = 1;
                data[13..45].copy_from_slice(a.as_ref());
            }
            None => {
                data[12] = 0;
                data[13..45].fill(0);
            }
        }
        self.svm.set_account(pd_addr, acc).unwrap();
    }

    pub fn put_mint(&mut self, address: Pubkey, decimals: u8) {
        let mut data = vec![0u8; 82];
        data[0..4].copy_from_slice(&1u32.to_le_bytes());
        data[4..36].copy_from_slice(Keypair::new().pubkey().as_ref());
        data[36..44].copy_from_slice(&(1u64 << 50).to_le_bytes());
        data[44] = decimals;
        data[45] = 1;
        let lamports = self.svm.minimum_balance_for_rent_exemption(82);
        self.svm
            .set_account(
                address,
                Account { lamports, data, owner: anchor_spl::token::ID, executable: false, rent_epoch: 0 },
            )
            .unwrap();
    }

    pub fn put_token_account(&mut self, address: Pubkey, mint: Pubkey, owner: Pubkey, amount: u64) {
        let mut data = vec![0u8; 165];
        data[0..32].copy_from_slice(mint.as_ref());
        data[32..64].copy_from_slice(owner.as_ref());
        data[64..72].copy_from_slice(&amount.to_le_bytes());
        data[108] = 1; // AccountState::Initialized
        let lamports = self.svm.minimum_balance_for_rent_exemption(165);
        self.svm
            .set_account(
                address,
                Account { lamports, data, owner: anchor_spl::token::ID, executable: false, rent_epoch: 0 },
            )
            .unwrap();
    }

    pub fn token_balance(&self, address: &Pubkey) -> u64 {
        let acc = self.svm.get_account(address).expect("token account");
        u64::from_le_bytes(acc.data[64..72].try_into().unwrap())
    }

    pub fn token_owner_and_mint(&self, address: &Pubkey) -> (Pubkey, Pubkey) {
        let acc = self.svm.get_account(address).expect("token account");
        (
            Pubkey::try_from(&acc.data[32..64]).unwrap(),
            Pubkey::try_from(&acc.data[0..32]).unwrap(),
        )
    }

    pub fn user(&mut self, usdc: u64) -> User {
        let kp = Keypair::new();
        self.svm.airdrop(&kp.pubkey(), 10 * SOL).unwrap();
        let token = ata(&kp.pubkey(), &self.mint);
        let mint = self.mint;
        self.put_token_account(token, mint, kp.pubkey(), usdc);
        User { kp, token }
    }

    /// Writes a Pyth `PriceUpdateV2` account (Anchor discriminator + Borsh)
    /// owned by `owner` (normally the Pyth receiver program). prev_publish_time
    /// is publish_time - 1 (the previous Pythnet update, one second earlier).
    #[allow(clippy::too_many_arguments)]
    pub fn put_price_update_owned(
        &mut self,
        feed_id: [u8; 32],
        price: i64,
        exponent: i32,
        publish_time: i64,
        verification_level: VerificationLevel,
        owner: Pubkey,
    ) -> Pubkey {
        self.put_price_message(feed_id, price, exponent, publish_time, publish_time - 1, verification_level, owner)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn put_price_message(
        &mut self,
        feed_id: [u8; 32],
        price: i64,
        exponent: i32,
        publish_time: i64,
        prev_publish_time: i64,
        verification_level: VerificationLevel,
        owner: Pubkey,
    ) -> Pubkey {
        let update = PriceUpdateV2 {
            write_authority: Keypair::new().pubkey(),
            verification_level,
            price_message: PriceFeedMessage {
                feed_id,
                price,
                conf: 1_000_000,
                exponent,
                publish_time,
                prev_publish_time,
                ema_price: price,
                ema_conf: 1_000_000,
            },
            posted_slot: 1,
        };
        let mut data = Vec::with_capacity(PriceUpdateV2::LEN);
        update.try_serialize(&mut data).unwrap();
        data.resize(PriceUpdateV2::LEN, 0);
        let lamports = self.svm.minimum_balance_for_rent_exemption(data.len());
        let address = Keypair::new().pubkey();
        self.svm
            .set_account(address, Account { lamports, data, owner, executable: false, rent_epoch: 0 })
            .unwrap();
        address
    }

    pub fn put_price(&mut self, feed_id: [u8; 32], price: i64, publish_time: i64) -> Pubkey {
        self.put_price_with_prev(feed_id, price, publish_time, publish_time - 1)
    }

    /// Fully verified receiver-owned update with an explicit prev_publish_time.
    pub fn put_price_with_prev(&mut self, feed_id: [u8; 32], price: i64, publish_time: i64, prev_publish_time: i64) -> Pubkey {
        self.put_price_message(
            feed_id,
            price,
            PYTH_EXPO,
            publish_time,
            prev_publish_time,
            VerificationLevel::Full,
            pyth_solana_receiver_sdk::ID,
        )
    }

    // ---- account readers -----------------------------------------------------

    pub fn config(&self) -> Config {
        let acc = self.svm.get_account(&config_pda()).expect("config");
        Config::try_deserialize(&mut acc.data.as_slice()).unwrap()
    }

    pub fn battle(&self, slug: &str) -> Battle {
        let acc = self.svm.get_account(&battle_pda(slug)).expect("battle");
        Battle::try_deserialize(&mut acc.data.as_slice()).unwrap()
    }

    pub fn position(&self, slug: &str, user: &Pubkey) -> Option<Position> {
        let acc = self.svm.get_account(&position_pda(&battle_pda(slug), user))?;
        if acc.data.is_empty() {
            return None;
        }
        Some(Position::try_deserialize(&mut acc.data.as_slice()).unwrap())
    }

    pub fn vault_balance(&self, slug: &str) -> u64 {
        self.token_balance(&vault_pda(&battle_pda(slug)))
    }

    // ---- transactions --------------------------------------------------------

    pub fn send(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> TransactionResult {
        self.svm.expire_blockhash();
        let blockhash = self.svm.latest_blockhash();
        let msg = Message::new_with_blockhash(ixs, Some(&signers[0].pubkey()), &blockhash);
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
        self.svm.send_transaction(tx)
    }

    pub fn ix(accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
        Instruction::new_with_bytes(fade::ID, &data.data(), accounts.to_account_metas(None))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn init_config_ix(
        &self,
        admin: &Pubkey,
        protocol_fee_bps: u16,
        kol_fee_bps: u16,
        settle_window_secs: u32,
        void_grace_secs: u32,
        min_bet: u64,
        unique_price: bool,
    ) -> Instruction {
        Self::ix(
            fade::accounts::InitializeConfig {
                admin: *admin,
                config: config_pda(),
                treasury: self.treasury,
                usdc_mint: self.mint,
                program: fade::ID,
                program_data: bpf_loader_upgradeable::get_program_data_address(&fade::ID),
                token_program: anchor_spl::token::ID,
                system_program: system_program::ID,
            },
            fade::instruction::InitializeConfig {
                protocol_fee_bps,
                kol_fee_bps,
                settle_window_secs,
                void_grace_secs,
                min_bet,
                unique_price,
            },
        )
    }

    /// Window mode (unique_price = false).
    pub fn init_config(
        &mut self,
        protocol_fee_bps: u16,
        kol_fee_bps: u16,
        settle_window_secs: u32,
        void_grace_secs: u32,
        min_bet: u64,
    ) -> TransactionResult {
        self.init_config_with(protocol_fee_bps, kol_fee_bps, settle_window_secs, void_grace_secs, min_bet, false)
    }

    pub fn init_config_with(
        &mut self,
        protocol_fee_bps: u16,
        kol_fee_bps: u16,
        settle_window_secs: u32,
        void_grace_secs: u32,
        min_bet: u64,
        unique_price: bool,
    ) -> TransactionResult {
        let admin = self.admin.pubkey();
        let ix = self.init_config_ix(
            &admin,
            protocol_fee_bps,
            kol_fee_bps,
            settle_window_secs,
            void_grace_secs,
            min_bet,
            unique_price,
        );
        let admin = self.admin.insecure_clone();
        self.send(&[ix], &[&admin])
    }

    pub fn update_config_as(&mut self, signer: &Keypair, args: UpdateConfigArgs) -> TransactionResult {
        let ix = Self::ix(
            fade::accounts::UpdateConfig { admin: signer.pubkey(), config: config_pda() },
            fade::instruction::UpdateConfig { args },
        );
        self.send(&[ix], &[signer])
    }

    pub fn update_config(&mut self, args: UpdateConfigArgs) -> TransactionResult {
        let admin = self.admin.insecure_clone();
        self.update_config_as(&admin, args)
    }

    pub fn create_battle_ix(&self, creator: &Pubkey, p: &BattleParams) -> Instruction {
        let battle = battle_pda(&p.slug);
        Self::ix(
            fade::accounts::CreateBattle {
                creator: *creator,
                config: config_pda(),
                battle,
                vault: vault_pda(&battle),
                usdc_mint: self.mint,
                token_program: anchor_spl::token::ID,
                system_program: system_program::ID,
            },
            fade::instruction::CreateBattle {
                slug: p.slug.clone(),
                feed_id: p.feed_id,
                target_price: p.target_price,
                target_expo: p.target_expo,
                direction: p.direction,
                close_ts: p.close_ts,
                expiry_ts: p.expiry_ts,
            },
        )
    }

    pub fn create_battle_as(&mut self, creator: &Keypair, p: &BattleParams) -> TransactionResult {
        let ix = self.create_battle_ix(&creator.pubkey(), p);
        self.send(&[ix], &[creator])
    }

    pub fn create_battle(&mut self, p: &BattleParams) -> TransactionResult {
        let admin = self.admin.insecure_clone();
        self.create_battle_as(&admin, p)
    }

    pub fn bet_ix(&self, user: &Pubkey, user_token: &Pubkey, mint: &Pubkey, slug: &str, side: u8, amount: u64) -> Instruction {
        let battle = battle_pda(slug);
        Self::ix(
            fade::accounts::PlaceBet {
                user: *user,
                config: config_pda(),
                battle,
                vault: vault_pda(&battle),
                usdc_mint: *mint,
                user_token: *user_token,
                position: position_pda(&battle, user),
                token_program: anchor_spl::token::ID,
                system_program: system_program::ID,
            },
            fade::instruction::PlaceBet { side, amount },
        )
    }

    pub fn bet(&mut self, user: &User, slug: &str, side: u8, amount: u64) -> TransactionResult {
        let ix = self.bet_ix(&user.key(), &user.token, &self.mint.clone(), slug, side, amount);
        self.send(&[ix], &[&user.kp])
    }

    pub fn settle_ix(&self, slug: &str, price_update: Pubkey) -> Instruction {
        let battle = battle_pda(slug);
        Self::ix(
            fade::accounts::SettleBattle {
                battle,
                vault: vault_pda(&battle),
                config: config_pda(),
                price_update,
                usdc_mint: self.mint,
                treasury_token: self.treasury_token,
                token_program: anchor_spl::token::ID,
            },
            fade::instruction::SettleBattle {},
        )
    }

    /// Settle with a random fee payer (permissionless).
    pub fn settle(&mut self, slug: &str, price_update: Pubkey) -> TransactionResult {
        let cranker = Keypair::new();
        self.svm.airdrop(&cranker.pubkey(), SOL).unwrap();
        let ix = self.settle_ix(slug, price_update);
        self.send(&[ix], &[&cranker])
    }

    pub fn void(&mut self, slug: &str) -> TransactionResult {
        let cranker = Keypair::new();
        self.svm.airdrop(&cranker.pubkey(), SOL).unwrap();
        let ix = Self::ix(
            fade::accounts::VoidBattle { battle: battle_pda(slug) },
            fade::instruction::VoidBattle {},
        );
        self.send(&[ix], &[&cranker])
    }

    pub fn claim(&mut self, user: &User, slug: &str) -> TransactionResult {
        let battle = battle_pda(slug);
        let ix = Self::ix(
            fade::accounts::ClaimPayout {
                user: user.key(),
                config: config_pda(),
                battle,
                vault: vault_pda(&battle),
                usdc_mint: self.mint,
                user_token: user.token,
                position: position_pda(&battle, &user.key()),
                token_program: anchor_spl::token::ID,
            },
            fade::instruction::ClaimPayout {},
        );
        self.send(&[ix], &[&user.kp])
    }

    pub fn set_kol_wallet_as(&mut self, signer: &Keypair, slug: &str, kol_wallet: Pubkey) -> TransactionResult {
        let ix = Self::ix(
            fade::accounts::SetKolWallet { admin: signer.pubkey(), config: config_pda(), battle: battle_pda(slug) },
            fade::instruction::SetKolWallet { kol_wallet },
        );
        self.send(&[ix], &[signer])
    }

    pub fn set_kol_wallet(&mut self, slug: &str, kol_wallet: Pubkey) -> TransactionResult {
        let admin = self.admin.insecure_clone();
        self.set_kol_wallet_as(&admin, slug, kol_wallet)
    }

    pub fn claim_kol_fees(&mut self, kol: &Keypair, slug: &str) -> TransactionResult {
        let battle = battle_pda(slug);
        let ix = Self::ix(
            fade::accounts::ClaimKolFees {
                kol: kol.pubkey(),
                config: config_pda(),
                battle,
                vault: vault_pda(&battle),
                usdc_mint: self.mint,
                kol_token: ata(&kol.pubkey(), &self.mint),
                token_program: anchor_spl::token::ID,
                associated_token_program: anchor_spl::associated_token::ID,
                system_program: system_program::ID,
            },
            fade::instruction::ClaimKolFees {},
        );
        self.send(&[ix], &[kol])
    }

    pub fn funded_keypair(&mut self) -> Keypair {
        let kp = Keypair::new();
        self.svm.airdrop(&kp.pubkey(), 10 * SOL).unwrap();
        kp
    }
}
