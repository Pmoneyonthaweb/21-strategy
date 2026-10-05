//! Versioned state contract `maze-state/1` (JSON) and its packed memo key.
use crate::hand::Col;
use crate::rules::Rules;
use serde::{Deserialize, Serialize};

/// A position. `deck` = remaining copies per rank; at a decision node the revealed card is ALREADY removed.
/// Banked score is deliberately absent: values are expected ADDITIONAL points, which do not depend on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct State {
    pub cols: [Col; 4],
    pub deck: [u8; 10],
    pub holds: u8,
    pub busts: u8,
    pub streak: u32,
}

/// JSON form. Columns are given as summaries (count, hard, ace, sevens) – the same four facts the app's column code
/// packs; `cards` may be given instead (rank indices) and is converted.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ColJson {
    #[serde(default)]
    pub count: u8,
    #[serde(default)]
    pub hard: u8,
    #[serde(default)]
    pub ace: bool,
    #[serde(default)]
    pub sevens: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cards: Option<Vec<usize>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StateJson {
    pub contract: String,
    #[serde(rename = "rulesVersion")]
    pub rules_version: String,
    pub cols: Vec<ColJson>,
    pub deck: Vec<u8>,
    pub holds: u8,
    pub busts: u8,
    pub streak: u32,
}

impl State {
    pub fn n(&self) -> u32 {
        self.deck.iter().map(|&c| c as u32).sum()
    }

    pub fn from_json(j: &StateJson, rules: &Rules) -> Result<State, String> {
        if j.contract != "maze-state/1" {
            return Err(format!("unsupported state contract {}", j.contract));
        }
        if j.rules_version != rules.rules_version {
            return Err(format!("state rules version {} ≠ loaded rules {}", j.rules_version, rules.rules_version));
        }
        if j.cols.len() != 4 || j.deck.len() != 10 {
            return Err("state needs 4 columns and 10 deck counts".into());
        }
        let mut cols = [Col::EMPTY; 4];
        for (i, c) in j.cols.iter().enumerate() {
            cols[i] = match &c.cards {
                Some(cards) => Col::from_cards(cards),
                None => Col { count: c.count, hard: c.hard, ace: c.ace, sevens: c.sevens },
            };
            if cols[i].hard > 21 || cols[i].count > 4 {
                return Err(format!("column {i} is not a live column (count {}, hard {})", cols[i].count, cols[i].hard));
            }
        }
        let mut deck = [0u8; 10];
        for r in 0..10 {
            if j.deck[r] > rules.deck_composition[r] {
                return Err(format!("deck rank {r}: {} copies > {} in the full deck", j.deck[r], rules.deck_composition[r]));
            }
            deck[r] = j.deck[r];
        }
        if j.holds > rules.max_holds || j.busts >= rules.max_lives {
            return Err("holds / busts out of range".into());
        }
        Ok(State { cols, deck, holds: j.holds, busts: j.busts, streak: j.streak })
    }

    pub fn to_json(&self, rules: &Rules) -> StateJson {
        StateJson {
            contract: "maze-state/1".into(),
            rules_version: rules.rules_version.clone(),
            cols: self.cols.iter().map(|c| ColJson { count: c.count, hard: c.hard, ace: c.ace, sevens: c.sevens, cards: None }).collect(),
            deck: self.deck.to_vec(),
            holds: self.holds,
            busts: self.busts,
            streak: self.streak,
        }
    }

    /// Canonical memo key of a CHANCE node: the four columns as a sorted multiset (columns are interchangeable – every
    /// rule treats them alike), the exact deck counts, Holds, busts and the streak capped where it stops mattering.
    /// Positions are merged only when every future card has the same consequences – never on visible totals alone.
    pub fn key(&self, rules: &Rules) -> u128 {
        let mut p = [self.cols[0].pack(), self.cols[1].pack(), self.cols[2].pack(), self.cols[3].pack()];
        p.sort_unstable();
        let mut k: u128 = 0;
        for x in p {
            k = (k << 10) | x as u128;
        }
        for r in 0..9 {
            k = (k << 3) | self.deck[r] as u128;
        }
        k = (k << 5) | self.deck[9] as u128;
        k = (k << 2) | self.holds as u128;
        k = (k << 2) | self.busts as u128;
        k = (k << 4) | rules.streak_key(self.streak) as u128;
        k
    }
}
