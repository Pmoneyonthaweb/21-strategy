//! Rules loaded from the JSON exported by `maze/scripts/exportRules.ts` (schema `maze-rules/1`).
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    pub schema: String,
    pub rules_version: String,
    pub deck_composition: Vec<u8>,
    pub column_count: usize,
    pub score21: i64,
    pub score_three_sevens: i64,
    pub score_five_card: i64,
    pub score_five_card21: i64,
    pub perfect_deck_bonus: i64,
    pub stacking: String,
    pub five_card_count: u8,
    pub max_lives: u8,
    pub max_holds: u8,
    pub bust_clears_column: bool,
    pub perfect_bonus_requires_no_holds: bool,
    pub streak_bonus_table: Vec<i64>,
    pub streak_beyond_table: String,
    pub reset_on_non_scoring_card: bool,
    pub reset_on_bust: bool,
    pub reset_on_hold: bool,
}

impl Rules {
    pub fn from_json(text: &str) -> Result<Rules, String> {
        let r: Rules = serde_json::from_str(text).map_err(|e| format!("rules JSON: {e}"))?;
        r.validate()?;
        Ok(r)
    }

    pub fn from_file(path: &str) -> Result<Rules, String> {
        let text = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
        Rules::from_json(&text)
    }

    /// Refuse every shape this core does not implement, instead of silently computing something else.
    pub fn validate(&self) -> Result<(), String> {
        if self.schema != "maze-rules/1" {
            return Err(format!("unsupported rules schema {}", self.schema));
        }
        if self.deck_composition.len() != 10 {
            return Err("deck composition must have 10 ranks (A..9, ten-value)".into());
        }
        if self.column_count != 4 {
            return Err("the maze core is built for four columns".into());
        }
        if !self.bust_clears_column {
            return Err("bustClearsColumn = false is not implemented".into());
        }
        if self.stacking != "HIGHEST_ONLY" && self.stacking != "ADDITIVE" {
            return Err(format!("stacking {} not implemented", self.stacking));
        }
        if self.streak_beyond_table != "REPEAT_LAST" && self.streak_beyond_table != "ZERO" {
            return Err(format!("streakBeyondTable {} not implemented", self.streak_beyond_table));
        }
        if self.max_holds > 3 || self.max_lives > 3 || self.max_lives == 0 {
            return Err("maxHolds / maxLives outside the packed key range (0..3, 1..3)".into());
        }
        if self.deck_composition[..9].iter().any(|&c| c > 7) || self.deck_composition[9] > 31 {
            return Err("deck counts outside the packed key range".into());
        }
        Ok(())
    }

    /// Bonus for a clear that makes the streak `k` (k ≥ 1).
    pub fn streak_bonus(&self, k: u32) -> i64 {
        let t = &self.streak_bonus_table;
        if k == 0 || t.is_empty() {
            return 0;
        }
        let k = k as usize;
        if k <= t.len() {
            t[k - 1]
        } else if self.streak_beyond_table == "REPEAT_LAST" {
            t[t.len() - 1]
        } else {
            0
        }
    }

    /// Streak values that pay differently from now on are kept apart in the memo; beyond the table (REPEAT_LAST) a
    /// longer streak pays exactly like the table length, so it is capped there.
    pub fn streak_key(&self, streak: u32) -> u32 {
        let cap = if self.streak_beyond_table == "REPEAT_LAST" { self.streak_bonus_table.len() as u32 } else { 15 };
        streak.min(cap.max(1)).min(15)
    }

    pub fn deck_size(&self) -> u32 {
        self.deck_composition.iter().map(|&c| c as u32).sum()
    }
}
