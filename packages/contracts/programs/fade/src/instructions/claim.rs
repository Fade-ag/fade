use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    constants::*,
    error::FadeError,
    events::{KolFeesClaimed, PayoutClaimed},
    instructions::vault::transfer_from_vault,
    math::winner_payout,
    state::{Battle, Config, Position},
};

#[derive(Accounts)]
pub struct ClaimPayout<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = usdc_mint @ FadeError::InvalidMint
    )]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [BATTLE_SEED, battle.slug.as_bytes()], bump = battle.bump)]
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
    /// Closed to the user after a successful claim (rent refund).
    #[account(
        mut,
        seeds = [POSITION_SEED, battle.key().as_ref(), user.key().as_ref()],
        bump = position.bump,
        has_one = user,
        has_one = battle,
        close = user
    )]
    pub position: Box<Account<'info, Position>>,
    pub token_program: Program<'info, Token>,
}

/// Settled: winners get floor(stake * payout_pool / winning_pool); losers get
/// `NothingToClaim`. Void: full refund of both sides.
pub fn handle_claim_payout(ctx: Context<ClaimPayout>) -> Result<()> {
    let battle = &ctx.accounts.battle;
    let position = &ctx.accounts.position;
    require!(
        battle.status == STATUS_SETTLED || battle.status == STATUS_VOID,
        FadeError::BattleNotFinal
    );
    require!(!position.claimed, FadeError::AlreadyClaimed);

    let refund = battle.status == STATUS_VOID;
    let amount = if refund {
        position
            .ride_amount
            .checked_add(position.fade_amount)
            .ok_or(FadeError::MathOverflow)?
    } else if battle.outcome == OUTCOME_RIDE {
        winner_payout(position.ride_amount, battle.payout_pool, battle.ride_pool)?
    } else {
        winner_payout(position.fade_amount, battle.payout_pool, battle.fade_pool)?
    };
    require!(amount > 0, FadeError::NothingToClaim);

    transfer_from_vault(
        &ctx.accounts.token_program,
        &ctx.accounts.vault,
        &ctx.accounts.usdc_mint,
        ctx.accounts.user_token.to_account_info(),
        &ctx.accounts.battle,
        amount,
    )?;

    ctx.accounts.position.claimed = true;
    emit!(PayoutClaimed {
        battle: ctx.accounts.battle.key(),
        user: ctx.accounts.user.key(),
        amount,
        refund,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct ClaimKolFees<'info> {
    #[account(mut)]
    pub kol: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = usdc_mint @ FadeError::InvalidMint
    )]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        seeds = [BATTLE_SEED, battle.slug.as_bytes()],
        bump = battle.bump,
        constraint = battle.kol_wallet == kol.key() @ FadeError::NotKolWallet
    )]
    pub battle: Box<Account<'info, Battle>>,
    #[account(mut, seeds = [VAULT_SEED, battle.key().as_ref()], bump = battle.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(
        init_if_needed,
        payer = kol,
        associated_token::mint = usdc_mint,
        associated_token::authority = kol,
        associated_token::token_program = token_program
    )]
    pub kol_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle_claim_kol_fees(ctx: Context<ClaimKolFees>) -> Result<()> {
    let battle = &ctx.accounts.battle;
    require!(battle.status == STATUS_SETTLED, FadeError::BattleNotSettled);
    require!(!battle.kol_fee_claimed, FadeError::KolFeesAlreadyClaimed);
    require!(battle.kol_fee > 0, FadeError::NoKolFees);
    let amount = battle.kol_fee;

    transfer_from_vault(
        &ctx.accounts.token_program,
        &ctx.accounts.vault,
        &ctx.accounts.usdc_mint,
        ctx.accounts.kol_token.to_account_info(),
        &ctx.accounts.battle,
        amount,
    )?;

    ctx.accounts.battle.kol_fee_claimed = true;
    emit!(KolFeesClaimed {
        battle: ctx.accounts.battle.key(),
        kol: ctx.accounts.kol.key(),
        amount,
    });
    Ok(())
}
