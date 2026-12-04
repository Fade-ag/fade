use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token};

use crate::{
    constants::*,
    error::FadeError,
    events::{ConfigUpdated, KolWalletSet},
    program::Fade,
    state::{Battle, Config, UpdateConfigArgs},
};

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    /// Becomes the config admin. Must be the program's upgrade authority so a
    /// third party cannot front-run initialization after deploy.
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Config::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, Config>,
    /// CHECK: any wallet; protocol fees are paid to its USDC ATA.
    pub treasury: UncheckedAccount<'info>,
    #[account(
        mint::token_program = token_program,
        constraint = usdc_mint.decimals == USDC_DECIMALS @ FadeError::InvalidMint
    )]
    pub usdc_mint: Account<'info, Mint>,
    #[account(
        constraint = program.programdata_address()? == Some(program_data.key())
            @ FadeError::NotUpgradeAuthority
    )]
    pub program: Program<'info, Fade>,
    #[account(
        constraint = program_data.upgrade_authority_address == Some(admin.key())
            @ FadeError::NotUpgradeAuthority
    )]
    pub program_data: Account<'info, ProgramData>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_config(
    ctx: Context<InitializeConfig>,
    protocol_fee_bps: u16,
    kol_fee_bps: u16,
    settle_window_secs: u32,
    void_grace_secs: u32,
    min_bet: u64,
    unique_price: bool,
) -> Result<()> {
    let config = &mut ctx.accounts.config;
    config.admin = ctx.accounts.admin.key();
    config.treasury = ctx.accounts.treasury.key();
    config.usdc_mint = ctx.accounts.usdc_mint.key();
    config.protocol_fee_bps = protocol_fee_bps;
    config.kol_fee_bps = kol_fee_bps;
    config.settle_window_secs = settle_window_secs;
    config.void_grace_secs = void_grace_secs;
    config.min_bet = min_bet;
    config.paused = false;
    config.bump = ctx.bumps.config;
    config.unique_price = unique_price;
    validate_config(config)?;
    emit_config(config);
    Ok(())
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = admin @ FadeError::Unauthorized
    )]
    pub config: Account<'info, Config>,
}

pub fn handle_update_config(ctx: Context<UpdateConfig>, args: UpdateConfigArgs) -> Result<()> {
    let config = &mut ctx.accounts.config;
    if let Some(admin) = args.admin {
        require_keys_neq!(admin, Pubkey::default(), FadeError::InvalidConfig);
        config.admin = admin;
    }
    if let Some(treasury) = args.treasury {
        require_keys_neq!(treasury, Pubkey::default(), FadeError::InvalidConfig);
        config.treasury = treasury;
    }
    if let Some(v) = args.protocol_fee_bps {
        config.protocol_fee_bps = v;
    }
    if let Some(v) = args.kol_fee_bps {
        config.kol_fee_bps = v;
    }
    if let Some(v) = args.settle_window_secs {
        config.settle_window_secs = v;
    }
    if let Some(v) = args.void_grace_secs {
        config.void_grace_secs = v;
    }
    if let Some(v) = args.min_bet {
        config.min_bet = v;
    }
    if let Some(v) = args.paused {
        config.paused = v;
    }
    if let Some(v) = args.unique_price {
        config.unique_price = v;
    }
    validate_config(config)?;
    emit_config(config);
    Ok(())
}

fn validate_config(config: &Config) -> Result<()> {
    let fees = u32::from(config.protocol_fee_bps) + u32::from(config.kol_fee_bps);
    require!(fees <= u32::from(MAX_TOTAL_FEE_BPS), FadeError::FeeTooHigh);
    require!(config.settle_window_secs > 0, FadeError::InvalidConfig);
    require!(
        config.void_grace_secs >= config.settle_window_secs,
        FadeError::InvalidConfig
    );
    require!(config.min_bet > 0, FadeError::InvalidConfig);
    Ok(())
}

fn emit_config(config: &Config) {
    emit!(ConfigUpdated {
        admin: config.admin,
        treasury: config.treasury,
        protocol_fee_bps: config.protocol_fee_bps,
        kol_fee_bps: config.kol_fee_bps,
        settle_window_secs: config.settle_window_secs,
        void_grace_secs: config.void_grace_secs,
        min_bet: config.min_bet,
        paused: config.paused,
        unique_price: config.unique_price,
    });
}

#[derive(Accounts)]
pub struct SetKolWallet<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ FadeError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [BATTLE_SEED, battle.slug.as_bytes()], bump = battle.bump)]
    pub battle: Account<'info, Battle>,
}

/// The server calls this after a KOL proves ownership of the X handle. One-shot:
/// once set, the KOL wallet cannot be changed.
pub fn handle_set_kol_wallet(ctx: Context<SetKolWallet>, kol_wallet: Pubkey) -> Result<()> {
    let battle = &mut ctx.accounts.battle;
    require_keys_eq!(battle.kol_wallet, Pubkey::default(), FadeError::KolWalletAlreadySet);
    require_keys_neq!(kol_wallet, Pubkey::default(), FadeError::InvalidKolWallet);
    battle.kol_wallet = kol_wallet;
    emit!(KolWalletSet {
        battle: battle.key(),
        kol_wallet,
    });
    Ok(())
}
