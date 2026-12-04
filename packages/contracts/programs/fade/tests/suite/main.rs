//! Integration tests for the fade program on LiteSVM.
//! `anchor test` (or `anchor build && cargo test`) runs them against target/deploy/fade.so.

mod harness;

mod bets;
mod claims;
mod config;
mod create;
mod math;
mod settle;
mod voiding;
