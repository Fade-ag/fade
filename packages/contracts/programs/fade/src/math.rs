//! Pure settlement math. The SDK (`packages/sdk/src/math.ts`) mirrors these
//! functions exactly; keep them in sync.
//!
//! Rounding: every division floors. Floor-division dust (at most one base unit
//! per winning position) is never paid out and stays in the battle vault, as
//! does the KOL fee until `claim_kol_fees`.

use std::cmp::Ordering;

use anchor_lang::prelude::*;

use crate::{constants::BPS_DENOMINATOR, error::FadeError};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rake {
    pub rake: u64,
    pub protocol_fee: u64,
    pub kol_fee: u64,
    pub payout_pool: u64,
}

/// rake = min(total * (protocol_bps + kol_bps) / 10000, losing)
/// protocol_fee = rake * protocol_bps / (protocol_bps + kol_bps); kol_fee = rake - protocol_fee
/// payout_pool = total - rake
///
/// Capping the rake at the losing pool guarantees winners never get back less
/// than their stake.
pub fn compute_rake(total: u64, losing: u64, protocol_bps: u16, kol_bps: u16) -> Result<Rake> {
    require!(losing <= total, FadeError::MathOverflow);
    let fee_bps = u128::from(protocol_bps) + u128::from(kol_bps);
    let gross = u128::from(total)
        .checked_mul(fee_bps)
        .ok_or(FadeError::MathOverflow)?
        / BPS_DENOMINATOR;
    let rake = gross.min(u128::from(losing));
    let protocol_fee = if fee_bps == 0 {
        0
    } else {
        rake.checked_mul(u128::from(protocol_bps))
            .ok_or(FadeError::MathOverflow)?
            / fee_bps
    };
    let kol_fee = rake.checked_sub(protocol_fee).ok_or(FadeError::MathOverflow)?;
    let payout_pool = u128::from(total)
        .checked_sub(rake)
        .ok_or(FadeError::MathOverflow)?;
    Ok(Rake {
        rake: to_u64(rake)?,
        protocol_fee: to_u64(protocol_fee)?,
        kol_fee: to_u64(kol_fee)?,
        payout_pool: to_u64(payout_pool)?,
    })
}

/// floor(stake * payout_pool / winning_pool), computed in u128.
pub fn winner_payout(stake: u64, payout_pool: u64, winning_pool: u64) -> Result<u64> {
    if stake == 0 || winning_pool == 0 {
        return Ok(0);
    }
    let out = u128::from(stake)
        .checked_mul(u128::from(payout_pool))
        .ok_or(FadeError::MathOverflow)?
        / u128::from(winning_pool);
    to_u64(out)
}

/// Compares `price * 10^price_expo` with `target * 10^target_expo` exactly,
/// by scaling both to the smaller exponent in i128.
pub fn compare_prices(price: i64, price_expo: i32, target: i64, target_expo: i32) -> Result<Ordering> {
    let common = price_expo.min(target_expo);
    let scaled_price = scale(price, price_expo, common)?;
    let scaled_target = scale(target, target_expo, common)?;
    Ok(scaled_price.cmp(&scaled_target))
}

fn scale(value: i64, expo: i32, common: i32) -> Result<i128> {
    let shift = expo.checked_sub(common).ok_or(FadeError::MathOverflow)?;
    let shift = u32::try_from(shift).map_err(|_| FadeError::MathOverflow)?;
    let factor = 10i128.checked_pow(shift).ok_or(FadeError::MathOverflow)?;
    Ok(i128::from(value)
        .checked_mul(factor)
        .ok_or(FadeError::MathOverflow)?)
}

fn to_u64(v: u128) -> Result<u64> {
    u64::try_from(v).map_err(|_| error!(FadeError::MathOverflow))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rake_uncapped() {
        // 100 + 50 USDC pot, 5% total fee, loser pool 50 -> rake 7.5 USDC.
        let r = compute_rake(150_000_000, 50_000_000, 250, 250).unwrap();
        assert_eq!(r.rake, 7_500_000);
        assert_eq!(r.protocol_fee, 3_750_000);
        assert_eq!(r.kol_fee, 3_750_000);
        assert_eq!(r.payout_pool, 142_500_000);
    }

    #[test]
    fn rake_capped_at_losing_pool() {
        // Loser pool 2 of a 102 pot (< 5%): rake = 2, winners get exactly their stake.
        let r = compute_rake(102_000_000, 2_000_000, 250, 250).unwrap();
        assert_eq!(r.rake, 2_000_000);
        assert_eq!(r.payout_pool, 100_000_000);
        assert_eq!(r.protocol_fee + r.kol_fee, 2_000_000);
    }

    #[test]
    fn rake_split_floors_protocol_side() {
        // 7 bps protocol, 3 bps kol on an odd rake.
        let r = compute_rake(1_000_003, 500_000, 7, 3).unwrap();
        assert_eq!(r.rake, 1_000); // floor(1_000_003 * 10 / 10000)
        assert_eq!(r.protocol_fee, 700);
        assert_eq!(r.kol_fee, 300);
        let r = compute_rake(1_000_000, 500_000, 0, 0).unwrap();
        assert_eq!((r.rake, r.protocol_fee, r.kol_fee, r.payout_pool), (0, 0, 0, 1_000_000));
    }

    #[test]
    fn payout_floors() {
        assert_eq!(winner_payout(1, 10, 3).unwrap(), 3);
        assert_eq!(winner_payout(2, 10, 3).unwrap(), 6);
        assert_eq!(winner_payout(0, 10, 3).unwrap(), 0);
        assert_eq!(winner_payout(u64::MAX, u64::MAX, u64::MAX).unwrap(), u64::MAX);
    }

    #[test]
    fn compare_across_exponents() {
        // 100.00 (expo -2) vs 100.000000 (expo -6)
        assert_eq!(compare_prices(10_000, -2, 100_000_000, -6).unwrap(), Ordering::Equal);
        assert_eq!(compare_prices(10_001, -2, 100_000_000, -6).unwrap(), Ordering::Greater);
        assert_eq!(compare_prices(9_999_999_999, -8, 100, 0).unwrap(), Ordering::Less);
        assert_eq!(compare_prices(i64::MAX, 0, i64::MAX, -12).unwrap(), Ordering::Greater);
        assert!(compare_prices(1, 30, 1, -12).is_err());
    }
}
