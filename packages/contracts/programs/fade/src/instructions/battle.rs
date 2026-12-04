use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::{
    constants::*,
    error::FadeError,
    events::{BattleCreated, BetPlaced},
    state::{Battle, Config, Position},
};

#[derive(Accounts)]
#[instruction(slug: String)]
pub struct CreateBattle<'info> {
    /// Pays rent for the battle and its vault.
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = usdc_mint @ FadeError::InvalidMint
    )]
    pub config: Box<Account<'info, Config>>,
    #[account(
        init,
        payer = creator,
        space = 8 + Battle::INIT_SPACE,
        seeds = [BATTLE_SEED, slug.as_bytes()],
        bump
    )]
    pub battle: Box<Account<'info, Battle>>,
    #[account(
        init,
        payer = creator,
        seeds = [VAULT_SEED, battle.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = battle,
        token::token_program = token_program
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[allow(clippy::too_many_arguments)]
pub fn handle_create_battle(
    ctx: Context<CreateBattle>,
    slug: String,
    feed_id: [u8; 32],
    target_price: i64,
    target_expo: i32,
    direction: u8,
    close_ts: i64,
    expiry_ts: i64,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(!ctx.accounts.config.paused, FadeError::Paused);
    require!(is_valid_slug(&slug), FadeError::InvalidSlug);
    require!(target_price > 0, FadeError::InvalidTargetPrice);
    require!(
        (MIN_TARGET_EXPO..=MAX_TARGET_EXPO).contains(&target_expo),
        FadeError::InvalidTargetExpo
    );
    require!(
        direction == DIRECTION_ABOVE || direction == DIRECTION_BELOW,
        FadeError::InvalidDirection
    );
    require!(now < close_ts && close_ts <= expiry_ts, FadeError::InvalidCloseTime);
    let duration = expiry_ts.checked_sub(now).ok_or(FadeError::MathOverflow)?;
    require!(
        (MIN_BATTLE_DURATION_SECS..=MAX_BATTLE_DURATION_SECS).contains(&duration),
        FadeError::InvalidDuration
    );

    let config = &ctx.accounts.config;
    let (protocol_fee_bps, kol_fee_bps) = (config.protocol_fee_bps, config.kol_fee_bps);
    let (settle_window_secs, void_grace_secs, unique_price) =
        (config.settle_window_secs, config.void_grace_secs, config.unique_price);
    let battle_key = ctx.accounts.battle.key();
    let battle = &mut ctx.accounts.battle;
    battle.creator = ctx.accounts.creator.key();
    // Only the admin assigns the KOL wallet, after the KOL proves the handle (set_kol_wallet).
    battle.kol_wallet = Pubkey::default();
    battle.feed_id = feed_id;
    battle.target_price = target_price;
    battle.target_expo = target_expo;
    battle.direction = direction;
    battle.created_ts = now;
    battle.close_ts = close_ts;
    battle.expiry_ts = expiry_ts;
    battle.ride_pool = 0;
    battle.fade_pool = 0;
    battle.ride_count = 0;
    battle.fade_count = 0;
    battle.status = STATUS_OPEN;
    battle.outcome = OUTCOME_NONE;
    battle.settle_price = 0;
    battle.settle_expo = 0;
    battle.settle_publish_time = 0;
    battle.payout_pool = 0;
    battle.protocol_fee = 0;
    battle.kol_fee = 0;
    battle.kol_fee_claimed = false;
    battle.bump = ctx.bumps.battle;
    battle.vault_bump = ctx.bumps.vault;
    // Fees and settle/void rules are fixed for the battle's lifetime; later config
    // changes don't apply to it.
    battle.protocol_fee_bps = protocol_fee_bps;
    battle.kol_fee_bps = kol_fee_bps;
    battle.settle_window_secs = settle_window_secs;
    battle.void_grace_secs = void_grace_secs;
    battle.unique_price = unique_price;
    battle.slug = slug.clone();

    emit!(BattleCreated {
        battle: battle_key,
        slug,
        creator: battle.creator,
        feed_id,
        target_price,
        target_expo,
        direction,
        close_ts,
        expiry_ts,
        protocol_fee_bps,
        kol_fee_bps,
        settle_window_secs,
        void_grace_secs,
        unique_price,
    });
    Ok(())
}

fn is_valid_slug(slug: &str) -> bool {
    (SLUG_MIN_LEN..=SLUG_MAX_LEN).contains(&slug.len())
        && slug.bytes().all(|b| b.is_ascii_alphanumeric())
}

#[derive(Accounts)]
pub struct PlaceBet<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = usdc_mint @ FadeError::InvalidMint
    )]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [BATTLE_SEED, battle.slug.as_bytes()], bump = battle.bump)]
    pub battle: Box<Account<'info, Battle>>,
    #[account(mut, seeds = [VAULT_SEED, battle.key().as_ref()], bump = battle.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(
        mut,
        constraint = user_token.mint == usdc_mint.key() @ FadeError::InvalidMint,
        constraint = user_token.owner == user.key() @ FadeError::InvalidTokenOwner
    )]
    pub user_token: Box<Account<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, battle.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Box<Account<'info, Position>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_place_bet(ctx: Context<PlaceBet>, side: u8, amount: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let config = &ctx.accounts.config;
    require!(side == SIDE_RIDE || side == SIDE_FADE, FadeError::InvalidSide);
    require!(ctx.accounts.battle.status == STATUS_OPEN, FadeError::BattleNotOpen);
    require!(!config.paused, FadeError::Paused);
    require!(now < ctx.accounts.battle.close_ts, FadeError::BettingClosed);
    require!(amount >= config.min_bet, FadeError::BetTooSmall);

    token::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.user_token.to_account_info(),
                mint: ctx.accounts.usdc_mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.user.to_account_info(),
            },
        ),
        amount,
        ctx.accounts.usdc_mint.decimals,
    )?;

    let battle_key = ctx.accounts.battle.key();
    let user_key = ctx.accounts.user.key();
    let position = &mut ctx.accounts.position;
    if position.user == Pubkey::default() {
        position.battle = battle_key;
        position.user = user_key;
        position.claimed = false;
        position.bump = ctx.bumps.position;
    }

    let battle = &mut ctx.accounts.battle;
    if side == SIDE_RIDE {
        if position.ride_amount == 0 {
            battle.ride_count = battle.ride_count.checked_add(1).ok_or(FadeError::MathOverflow)?;
        }
        position.ride_amount = position
            .ride_amount
            .checked_add(amount)
            .ok_or(FadeError::MathOverflow)?;
        battle.ride_pool = battle.ride_pool.checked_add(amount).ok_or(FadeError::MathOverflow)?;
    } else {
        if position.fade_amount == 0 {
            battle.fade_count = battle.fade_count.checked_add(1).ok_or(FadeError::MathOverflow)?;
        }
        position.fade_amount = position
            .fade_amount
            .checked_add(amount)
            .ok_or(FadeError::MathOverflow)?;
        battle.fade_pool = battle.fade_pool.checked_add(amount).ok_or(FadeError::MathOverflow)?;
    }

    emit!(BetPlaced {
        battle: battle_key,
        user: user_key,
        side,
        amount,
        ride_pool: battle.ride_pool,
        fade_pool: battle.fade_pool,
    });
    Ok(())
}
