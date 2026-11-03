//! One column, written from docs/RULES.md (independently of the app's scoring code).
use crate::rules::Rules;

/// What matters about a column for every future card: card count, hard total (Aces as 1), whether it holds an Ace,
/// whether every card is a 7. Two columns with the same summary are interchangeable for the rest of the game.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, PartialOrd, Ord)]
pub struct Col {
    pub count: u8,
    pub hard: u8,
    pub ace: bool,
    pub sevens: bool,
}

/// Outcome of placing one card on a column.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// The card stays; the column now has this summary.
    Stay(Col),
    /// The column cleared with this many points (before any streak bonus).
    Clear(i64),
    /// The column busted (and is emptied).
    Bust,
}

/// Rank index 0 = Ace, 1..8 = 2..9, 9 = ten-value.
pub fn rank_value(r: usize) -> u8 {
    if r == 9 { 10 } else { r as u8 + 1 }
}

impl Col {
    pub const EMPTY: Col = Col { count: 0, hard: 0, ace: false, sevens: false };

    pub fn is_empty(&self) -> bool {
        self.count == 0
    }

    pub fn best_total(&self) -> u8 {
        if self.ace && self.hard + 10 <= 21 { self.hard + 10 } else { self.hard }
    }

    /// Build from an actual list of rank indices (tests / state import).
    pub fn from_cards(cards: &[usize]) -> Col {
        let mut c = Col::EMPTY;
        for &r in cards {
            c = c.with(r);
        }
        c
    }

    fn with(self, r: usize) -> Col {
        Col {
            count: self.count + 1,
            hard: self.hard + rank_value(r),
            ace: self.ace || r == 0,
            sevens: (self.count == 0 || self.sevens) && r == 6,
        }
    }

    /// Place rank `r`. Clearing hands (docs/RULES.md): 21; three 7s; five cards ≤ 21; five cards = 21.
    pub fn place(self, r: usize, rules: &Rules) -> Place {
        let c = self.with(r);
        if c.hard > 21 {
            return Place::Bust;
        }
        let total = c.best_total();
        let mut awards: Vec<i64> = Vec::with_capacity(4);
        if total == 21 {
            awards.push(rules.score21);
        }
        if c.sevens && c.count == 3 {
            awards.push(rules.score_three_sevens);
        }
        if c.count >= rules.five_card_count {
            awards.push(rules.score_five_card);
            if total == 21 {
                awards.push(rules.score_five_card21);
            }
        }
        if awards.is_empty() {
            return Place::Stay(c);
        }
        let points = if rules.stacking == "ADDITIVE" { awards.iter().sum() } else { *awards.iter().max().unwrap() };
        Place::Clear(points)
    }

    /// 10-bit packed form (count 3 bits, hard 5 bits, ace, sevens) – used in memo keys only.
    pub fn pack(&self) -> u16 {
        (self.count as u16 & 7) | ((self.hard as u16 & 31) << 3) | ((self.ace as u16) << 8) | ((self.sevens as u16) << 9)
    }

    pub fn unpack(p: u16) -> Col {
        Col { count: (p & 7) as u8, hard: ((p >> 3) & 31) as u8, ace: (p >> 8) & 1 == 1, sevens: (p >> 9) & 1 == 1 }
    }
}
