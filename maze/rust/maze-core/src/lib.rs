//! maze-core – the exact "maze" of the four-column 21 game.
//!
//! The maze: from a position with a revealed card, branch into every allowed action (plain placement, Hold-then-place),
//! then into every rank that can come next weighted by its remaining count, and so on to the end of the deck. The
//! value of a position is the EXPECTED additional score under optimal play that only ever knows the cards already
//! revealed (no hindsight: a decision node sees the revealed card and the remaining COUNTS, never the order).
//!
//! Rules come from `maze/config/rules-<version>.json`, exported from the app's `GAME_RULES` (single source of truth).
//! The hand evaluator here is written independently from the app's scoring code from docs/RULES.md; the parity
//! script (maze/scripts/parityRust.ts) checks that both agree on whole-position values.
//!
//! STATE CONVENTION (contract `maze-state/1`): at a DECISION node the revealed card has ALREADY been removed from
//! `deck` (exactly as the app's CompactState). At a CHANCE node no card is revealed.

pub mod hand;
pub mod rules;
pub mod solver;
pub mod state;

pub use hand::Col;
pub use rules::Rules;
pub use solver::{Action, Solver, SolveLimits, SolveStatus};
pub use state::State;
