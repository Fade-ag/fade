use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::{constants::BATTLE_SEED, state::Battle};

/// Moves `amount` out of a battle vault. The battle PDA is the vault authority.
pub fn transfer_from_vault<'info>(
    token_program: &Program<'info, Token>,
    vault: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    to: AccountInfo<'info>,
    battle: &Account<'info, Battle>,
    amount: u64,
) -> Result<()> {
    let bump = [battle.bump];
    let seeds: &[&[u8]] = &[BATTLE_SEED, battle.slug.as_bytes(), &bump];
    token::transfer_checked(
        CpiContext::new_with_signer(
            token_program.key(),
            TransferChecked {
                from: vault.to_account_info(),
                mint: mint.to_account_info(),
                to,
                authority: battle.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        mint.decimals,
    )
}
