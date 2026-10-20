//! Independent checks: hand-scoring examples written from docs/RULES.md, and an exhaustive brute-force reference
//! (no memo, no canonicalisation, actual card lists, its own hand arithmetic) compared with the solver on tiny decks.
use maze_core::hand::Place;
use maze_core::{Col, Rules, SolveLimits, SolveStatus, Solver, State};

fn rules() -> Rules {
    Rules::from_file(concat!(env!("CARGO_MANIFEST_DIR"), "/../../config/rules-r130489e2.json")).unwrap()
}
const A: usize = 0;
const T: usize = 9;
fn col(cards: &[usize]) -> Col {
    Col::from_cards(cards)
}

#[test]
fn hand_scoring_examples_from_rules_md() {
    let r = rules();
    assert_eq!(col(&[T]).place(A, &r), Place::Clear(400), "A+10 soft 21 = 400 (no separate blackjack award)");
    assert_eq!(col(&[6, 6]).place(6, &r), Place::Clear(600), "7-7-7 = 600, highest only (not +400)");
    assert_eq!(col(&[1, 1, 1]).place(1, &r), Place::Stay(col(&[1, 1, 1, 1])), "four 2s stay");
    assert_eq!(col(&[1, 1, 1, 1]).place(1, &r), Place::Clear(800), "five cards ≤ 21 = 800");
    assert_eq!(col(&[1, 2, 3, 4]).place(6, &r), Place::Clear(1000), "2+3+4+5+7 = 21 five-card 21 = 1000, highest only");
    assert_eq!(col(&[T, 8]).place(2, &r), Place::Bust, "10+9+3 busts");
    assert_eq!(col(&[A, T]).place(T, &r), Place::Clear(400), "A+10+10 = hard 21");
    assert_eq!(col(&[A, A]).place(8, &r), Place::Clear(400), "A+A+9 soft 21");
    assert_eq!(col(&[A, 4]).place(T, &r), Place::Stay(col(&[A, 4, T])), "A+5+10 = 16, the Ace drops to 1, no bust");
    assert_eq!(r.streak_bonus(1), 0);
    assert_eq!(r.streak_bonus(2), 250);
    assert_eq!(r.streak_bonus(3), 500);
    assert_eq!(r.streak_bonus(4), 1000);
}

#[test]
fn transitions_streak_bust_hold_perfect() {
    let r = rules();
    let solver = Solver::new(r.clone(), true, SolveLimits::default());
    let mut deck = [0u8; 10];
    deck[T] = 1;
    let mut s = State { cols: [col(&[T]), col(&[5]), Col::EMPTY, Col::EMPTY], deck, holds: 2, busts: 0, streak: 1 };
    // the revealed card is an Ace (already removed): play on the 10 → 21, streak 2 → 400 + 250
    let st = solver.apply(&mut s, A, &maze_core::Action { hold: None, target: 0 });
    assert_eq!(st.reward, 650.0);
    assert_eq!(s.streak, 2);
    assert!(s.cols[0].is_empty());
    // last card (a ten) on the 6 → 16, stays; deck empty, no busts → perfect 1000; streak resets
    s.deck[T] = 0;
    let st = solver.apply(&mut s, T, &maze_core::Action { hold: None, target: 1 });
    assert_eq!(st.reward, 1000.0);
    assert!(st.over);
    assert_eq!(s.streak, 0);
    // a third bust ends the game with no perfect bonus
    let mut deck = [0u8; 10];
    deck[3] = 2;
    let mut b = State { cols: [col(&[T, 9]), Col::EMPTY, Col::EMPTY, Col::EMPTY], deck, holds: 0, busts: 2, streak: 0 };
    let st = solver.apply(&mut b, T, &maze_core::Action { hold: None, target: 0 });
    assert!(st.over && st.busted && st.reward == 0.0);
    // a Hold empties the column, costs a Hold, keeps the streak
    let mut h = State { cols: [col(&[T, 9]), Col::EMPTY, Col::EMPTY, Col::EMPTY], deck, holds: 1, busts: 0, streak: 1 };
    let st = solver.apply(&mut h, T, &maze_core::Action { hold: Some(0), target: 0 });
    assert!(!st.busted && h.holds == 0 && h.streak == 0, "streak resets because the placement itself did not score");
    assert_eq!(h.cols[0], col(&[T]));
}

#[test]
fn safe_only_excludes_busts_while_a_safe_action_exists() {
    let r = rules();
    let solver = Solver::new(r, true, SolveLimits::default());
    let mut deck = [0u8; 10];
    deck[0] = 1;
    let s = State { cols: [col(&[T, 8]), col(&[T, 7]), col(&[T, 6]), col(&[T, 5])], deck, holds: 1, busts: 0, streak: 0 };
    // a ten busts every column; with a Hold left the safe actions are "Hold h → place on h"
    let acts = solver.actions(&s, T);
    assert!(!acts.is_empty());
    assert!(acts.iter().all(|a| a.hold == Some(a.target)), "{acts:?}");
    let s0 = State { holds: 0, ..s };
    assert_eq!(solver.actions(&s0, T).len(), 4, "no Hold left: every placement busts, all four are forced");
}

// ----------------------------------------------------------------------------------------------------------------
// Brute-force reference: explicit card lists, own arithmetic, no memo, no symmetry.
// ----------------------------------------------------------------------------------------------------------------
#[derive(Clone)]
struct B {
    cols: [Vec<usize>; 4],
    deck: [u8; 10],
    holds: u8,
    busts: u8,
    streak: u32,
}
fn val(r: usize) -> u32 {
    if r == 9 { 10 } else { r as u32 + 1 }
}
/// (bust, clear points) for a list of cards, straight from RULES.md
fn judge(cards: &[usize]) -> (bool, Option<i64>) {
    let hard: u32 = cards.iter().map(|&r| val(r)).sum();
    if hard > 21 {
        return (true, None);
    }
    let soft = cards.contains(&0) && hard + 10 <= 21;
    let total = if soft { hard + 10 } else { hard };
    let mut best: Option<i64> = None;
    let mut consider = |p: i64| best = Some(best.map_or(p, |b: i64| b.max(p)));
    if total == 21 {
        consider(400);
    }
    if cards.len() == 3 && cards.iter().all(|&r| r == 6) {
        consider(600);
    }
    if cards.len() >= 5 {
        consider(if total == 21 { 1000 } else { 800 });
    }
    (false, best)
}
fn bonus(k: u32) -> i64 {
    [0, 0, 250, 500, 1000][k.min(4) as usize]
}
fn brute_chance(b: &B, safe: bool) -> f64 {
    let n: u32 = b.deck.iter().map(|&c| c as u32).sum();
    if n == 0 {
        return 0.0;
    }
    let mut sum = 0.0;
    for r in 0..10 {
        if b.deck[r] == 0 {
            continue;
        }
        let mut d = b.clone();
        d.deck[r] -= 1;
        sum += b.deck[r] as f64 * brute_decision(&d, r, safe);
    }
    sum / n as f64
}
fn brute_decision(b: &B, r: usize, safe: bool) -> f64 {
    let mut acts: Vec<(Option<usize>, usize)> = (0..4).map(|t| (None, t)).collect();
    if b.holds > 0 {
        for h in 0..4 {
            if !b.cols[h].is_empty() {
                for t in 0..4 {
                    acts.push((Some(h), t));
                }
            }
        }
    }
    let busts_of = |a: &(Option<usize>, usize)| {
        let mut c = if a.0 == Some(a.1) { vec![] } else { b.cols[a.1].clone() };
        c.push(r);
        judge(&c).0
    };
    if safe && acts.iter().any(|a| !busts_of(a)) {
        acts.retain(|a| !busts_of(a));
    }
    let mut best = f64::NEG_INFINITY;
    for (h, t) in acts {
        let mut x = b.clone();
        if let Some(h) = h {
            x.cols[h].clear();
            x.holds -= 1;
        }
        x.cols[t].push(r);
        let (bust, clear) = judge(&x.cols[t]);
        let mut reward = 0.0;
        let mut over = false;
        if bust {
            x.busts += 1;
            x.cols[t].clear();
            x.streak = 0;
            if x.busts >= 3 {
                over = true;
            }
        } else if let Some(p) = clear {
            x.streak += 1;
            reward = (p + bonus(x.streak)) as f64;
            x.cols[t].clear();
        } else {
            x.streak = 0;
        }
        if !over && x.deck.iter().all(|&c| c == 0) {
            if x.busts == 0 {
                reward += 1000.0;
            }
            over = true;
        }
        let v = reward + if over { 0.0 } else { brute_chance(&x, safe) };
        if v > best {
            best = v;
        }
    }
    best
}

#[test]
fn solver_equals_brute_force_on_random_tiny_positions() {
    let r = rules();
    let mut seed: u64 = 0x2545_f491_4f6c_dd1d;
    let mut rnd = |m: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % m
    };
    let mut checked = 0;
    for _ in 0..120 {
        // random live columns (0–3 cards each, not busted, not already clearing) and a 4–5 card deck
        let mut cols: [Vec<usize>; 4] = Default::default();
        for c in cols.iter_mut() {
            let k = rnd(4) as usize;
            for _ in 0..k {
                let card = rnd(10) as usize;
                let mut t = c.clone();
                t.push(card);
                let (bust, clear) = judge(&t);
                if !bust && clear.is_none() {
                    *c = t;
                }
            }
        }
        let mut deck = [0u8; 10];
        let k = 4 + rnd(2);
        for _ in 0..k {
            deck[rnd(10) as usize] += 1;
        }
        let b = B { cols: cols.clone(), deck, holds: rnd(3) as u8, busts: rnd(3) as u8, streak: rnd(3) as u32 };
        let s = State {
            cols: [col(&cols[0]), col(&cols[1]), col(&cols[2]), col(&cols[3])],
            deck,
            holds: b.holds,
            busts: b.busts,
            streak: b.streak,
        };
        for safe in [true, false] {
            let mut solver = Solver::new(r.clone(), safe, SolveLimits::default());
            let (st, v) = solver.chance(&s);
            assert_eq!(st, SolveStatus::Exact);
            let reference = brute_chance(&b, safe);
            assert!((v.unwrap() - reference).abs() < 1e-6, "chance mismatch safe={safe}: solver {v:?} vs brute {reference} for {s:?}");
            checked += 1;
        }
    }
    assert_eq!(checked, 240);
}

#[test]
fn budget_returns_incomplete_and_no_value() {
    let r = rules();
    let mut solver = Solver::new(r.clone(), true, SolveLimits { max_expanded: 10, max_memo: 1_000_000 });
    let mut deck = [4u8; 10];
    deck[9] = 16;
    let s = State { cols: [Col::EMPTY; 4], deck, holds: 2, busts: 0, streak: 0 };
    let (st, v) = solver.chance(&s);
    assert_eq!(st, SolveStatus::Incomplete);
    assert!(v.is_none());
}

#[test]
fn canonical_key_merges_column_permutations_only() {
    let r = rules();
    let mut deck = [1u8; 10];
    deck[9] = 3;
    let a = State { cols: [col(&[5]), col(&[T]), Col::EMPTY, col(&[A, 2])], deck, holds: 1, busts: 0, streak: 0 };
    let b = State { cols: [col(&[A, 2]), Col::EMPTY, col(&[5]), col(&[T])], ..a };
    assert_eq!(a.key(&r), b.key(&r));
    // same visible total (6 vs 6) but a different column content → different key
    let c = State { cols: [col(&[5]), col(&[T]), Col::EMPTY, col(&[2, 1])], ..a };
    assert_ne!(a.key(&r), c.key(&r), "A+3 (soft) and 3+2… must not merge just because a total looks alike");
    let d = State { streak: 1, ..a };
    assert_ne!(a.key(&r), d.key(&r));
}
