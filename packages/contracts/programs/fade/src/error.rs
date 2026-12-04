use anchor_lang::prelude::*;

#[error_code]
pub enum FadeError {
    #[msg("Signer is not the config admin")]
    Unauthorized,
    #[msg("Signer is not the program upgrade authority")]
    NotUpgradeAuthority,
    #[msg("Protocol fee + KOL fee exceeds 1000 bps")]
    FeeTooHigh,
    #[msg("Invalid config value (window/grace/min bet)")]
    InvalidConfig,
    #[msg("Protocol is paused")]
    Paused,
    #[msg("Slug must be 4-16 characters of [A-Za-z0-9]")]
    InvalidSlug,
    #[msg("Target price must be greater than zero")]
    InvalidTargetPrice,
    #[msg("Target exponent must be between -12 and 0")]
    InvalidTargetExpo,
    #[msg("Direction must be 0 (Above) or 1 (Below)")]
    InvalidDirection,
    #[msg("Close time must be in the future and no later than expiry")]
    InvalidCloseTime,
    #[msg("Expiry must be between 60 seconds and 7 days from now")]
    InvalidDuration,
    #[msg("Side must be 1 (Ride) or 2 (Fade)")]
    InvalidSide,
    #[msg("Battle is not open")]
    BattleNotOpen,
    #[msg("Betting has closed for this battle")]
    BettingClosed,
    #[msg("Bet is below the minimum bet")]
    BetTooSmall,
    #[msg("Mint is not the configured USDC mint")]
    InvalidMint,
    #[msg("Token account is not owned by the signer")]
    InvalidTokenOwner,
    #[msg("Treasury token account is not the treasury's USDC ATA")]
    InvalidTreasuryAccount,
    #[msg("Battle has not reached its expiry time")]
    BattleNotExpired,
    #[msg("One side of the pool is empty; use void_battle")]
    OneSidedPool,
    #[msg("Price update is for a different feed")]
    WrongPriceFeed,
    #[msg("Price update is not fully verified")]
    PriceNotFullyVerified,
    #[msg("Price was published before the battle expiry")]
    PriceBeforeExpiry,
    #[msg("Price was published after the settlement window")]
    PriceAfterWindow,
    #[msg("Battle cannot be voided yet")]
    VoidNotAllowed,
    #[msg("Battle is not settled or void")]
    BattleNotFinal,
    #[msg("Position already claimed")]
    AlreadyClaimed,
    #[msg("Nothing to claim")]
    NothingToClaim,
    #[msg("KOL wallet is already set for this battle")]
    KolWalletAlreadySet,
    #[msg("KOL wallet cannot be the default pubkey")]
    InvalidKolWallet,
    #[msg("Signer is not this battle's KOL wallet")]
    NotKolWallet,
    #[msg("Battle is not settled")]
    BattleNotSettled,
    #[msg("KOL fees already claimed")]
    KolFeesAlreadyClaimed,
    #[msg("No KOL fees to claim")]
    NoKolFees,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Price update is not the first one published at or after expiry")]
    PriceNotFirstAfterExpiry,
}
