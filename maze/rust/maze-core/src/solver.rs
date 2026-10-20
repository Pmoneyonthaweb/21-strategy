//! Exact expectimax over the maze, with a canonical memo and a work budget.
//!
//! chance(s)      = Σ_r  count_r / n · decision(s − r, r)          (cards weighted by their remaining counts)
//! decision(s, r) = max over ALLOWED actions a of  reward(a) + [game continues] · chance(s')
//!
//! ALLOWED (option `safe_only`, the production "no avoidable bust" restriction): a busting action is skipped whenever
//! any non-busting action exists – a non-busting placement, or (with a Hold left) Hold-then-place on the emptied
//! column, which can never bust. The values are exact only when the whole sub-maze was solved (status `Exact`); a
//! search that hits its budget returns `Incomplete` and NO number – an unfinished search is never labelled exact.
use crate::hand::{Col, Place};
use crate::rules::Rules;
use crate::state::State;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// Fast hasher for u128 keys (the keys are already well-mixed bit fields).
#[derive(Default)]
pub struct KeyHasher(u64);
impl Hasher for KeyHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
    }
    fn write_u128(&mut self, k: u128) {
        let x = (k as u64) ^ ((k >> 64) as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        let mut h = x ^ (x >> 33);
        h = h.wrapping_mul(0xff51_afd7_ed55_8ccd);
        h ^= h >> 33;
        h = h.wrapping_mul(0xc4ce_b9fe_1a85_ec53);
        self.0 = h ^ (h >> 33);
    }
}
type Memo = HashMap<u128, f64, BuildHasherDefault<KeyHasher>>;

/// An action on the PHYSICAL board: optional Hold of column `hold`, then place on column `target`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Action {
    pub hold: Option<usize>,
    pub target: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SolveStatus {
    Exact,
    Incomplete,
}

#[derive(Debug, Clone, Copy)]
pub struct SolveLimits {
    /// Maximum number of distinct chance states expanded (memo misses) per root call.
    pub max_expanded: u64,
    /// Memo entries kept between calls before the memo is cleared (memory bound: ≈ 40 bytes per entry).
    pub max_memo: usize,
}

impl Default for SolveLimits {
    fn default() -> Self {
        SolveLimits { max_expanded: 50_000_000, max_memo: 60_000_000 }
    }
}

pub struct Solver {
    pub rules: Rules,
    pub safe_only: bool,
    pub limits: SolveLimits,
    memo: Memo,
    pub expanded: u64,
    budget_hit: bool,
}

/// Result of applying an action: reward earned and whether the game ended.
#[derive(Debug, Clone, Copy)]
pub struct Step {
    pub reward: f64,
    pub over: bool,
    pub busted: bool,
}

impl Solver {
    pub fn new(rules: Rules, safe_only: bool, limits: SolveLimits) -> Solver {
        Solver { rules, safe_only, limits, memo: Memo::default(), expanded: 0, budget_hit: false }
    }

    pub fn memo_len(&self) -> usize {
        self.memo.len()
    }

    /// Legal actions for revealed rank `r` on the physical board, in a fixed order (plain plays by column, then
    /// Hold h → place t). Restricted to non-busting ones when `safe_only` and any exists.
    pub fn actions(&self, s: &State, r: usize) -> Vec<Action> {
        let mut all = Vec::with_capacity(20);
        for t in 0..4 {
            all.push(Action { hold: None, target: t });
        }
        if s.holds > 0 {
            for h in 0..4 {
                if s.cols[h].is_empty() {
                    continue;
                }
                for t in 0..4 {
                    all.push(Action { hold: Some(h), target: t });
                }
            }
        }
        if !self.safe_only {
            return all;
        }
        let safe: Vec<Action> = all.iter().copied().filter(|a| !self.busts(s, r, a)).collect();
        if safe.is_empty() { all } else { safe }
    }

    fn busts(&self, s: &State, r: usize, a: &Action) -> bool {
        let col = if a.hold == Some(a.target) { Col::EMPTY } else { s.cols[a.target] };
        matches!(col.place(r, &self.rules), Place::Bust)
    }

    /// Apply action `a` for rank `r` (already removed from `s.deck`). Mutates `s`.
    pub fn apply(&self, s: &mut State, r: usize, a: &Action) -> Step {
        let rules = &self.rules;
        if let Some(h) = a.hold {
            debug_assert!(s.holds > 0 && !s.cols[h].is_empty());
            s.cols[h] = Col::EMPTY;
            s.holds -= 1;
            if rules.reset_on_hold {
                s.streak = 0;
            }
        }
        let mut reward = 0.0;
        let mut busted = false;
        match s.cols[a.target].place(r, rules) {
            Place::Bust => {
                busted = true;
                s.busts += 1;
                s.cols[a.target] = Col::EMPTY;
                if rules.reset_on_bust {
                    s.streak = 0;
                }
                if s.busts >= rules.max_lives {
                    return Step { reward: 0.0, over: true, busted };
                }
            }
            Place::Clear(points) => {
                s.streak += 1;
                reward = (points + rules.streak_bonus(s.streak)) as f64;
                s.cols[a.target] = Col::EMPTY;
            }
            Place::Stay(c) => {
                s.cols[a.target] = c;
                if rules.reset_on_non_scoring_card {
                    s.streak = 0;
                }
            }
        }
        if s.n() == 0 {
            let holds_used = rules.max_holds - s.holds;
            if s.busts == 0 && (!rules.perfect_bonus_requires_no_holds || holds_used == 0) {
                reward += rules.perfect_deck_bonus as f64;
            }
            return Step { reward, over: true, busted };
        }
        Step { reward, over: false, busted }
    }

    fn chance_inner(&mut self, s: &State) -> Option<f64> {
        let n = s.n();
        if n == 0 {
            return Some(0.0);
        }
        let key = s.key(&self.rules);
        if let Some(&v) = self.memo.get(&key) {
            return Some(v);
        }
        self.expanded += 1;
        if self.expanded > self.limits.max_expanded {
            self.budget_hit = true;
            return None;
        }
        let mut sum = 0.0;
        for r in 0..10 {
            let c = s.deck[r];
            if c == 0 {
                continue;
            }
            let mut d = *s;
            d.deck[r] -= 1;
            sum += c as f64 * self.decision_inner(&d, r)?;
        }
        let v = sum / n as f64;
        self.memo.insert(key, v);
        Some(v)
    }

    fn decision_inner(&mut self, s: &State, r: usize) -> Option<f64> {
        let acts = self.actions(s, r);
        let mut best = f64::NEG_INFINITY;
        // identical column summaries give identical futures: evaluate each distinct (hold col, target col) once
        let mut seen: Vec<(Option<Col>, Col, Option<usize>, usize)> = Vec::with_capacity(acts.len());
        for a in &acts {
            let sig = (a.hold.map(|h| s.cols[h]), s.cols[a.target], a.hold.map(|h| if h == a.target { 1 } else { 0 }), 0);
            if seen.iter().any(|x| x.0 == sig.0 && x.1 == sig.1 && x.2 == sig.2) {
                continue;
            }
            seen.push(sig);
            let mut t = *s;
            let st = self.apply(&mut t, r, a);
            let v = st.reward + if st.over { 0.0 } else { self.chance_inner(&t)? };
            if v > best {
                best = v;
            }
        }
        Some(best)
    }

    fn begin(&mut self) {
        self.expanded = 0;
        self.budget_hit = false;
        if self.memo.len() > self.limits.max_memo {
            self.memo.clear();
        }
    }

    /// Exact expected additional score of a CHANCE node (no card revealed), or Incomplete.
    pub fn chance(&mut self, s: &State) -> (SolveStatus, Option<f64>) {
        self.begin();
        match self.chance_inner(s) {
            Some(v) if !self.budget_hit => (SolveStatus::Exact, Some(v)),
            _ => (SolveStatus::Incomplete, None),
        }
    }

    /// Exact value of every allowed action for revealed rank `r` (already removed from `s.deck`): reward of the action
    /// plus the exact expected future. Incomplete → no values at all.
    pub fn decision(&mut self, s: &State, r: usize) -> (SolveStatus, Vec<(Action, f64)>) {
        self.begin();
        let mut out = Vec::new();
        for a in self.actions(s, r) {
            let mut t = *s;
            let st = self.apply(&mut t, r, &a);
            let fut = if st.over { Some(0.0) } else { self.chance_inner(&t) };
            match fut {
                Some(f) if !self.budget_hit => out.push((a, st.reward + f)),
                _ => return (SolveStatus::Incomplete, Vec::new()),
            }
        }
        (SolveStatus::Exact, out)
    }
}
