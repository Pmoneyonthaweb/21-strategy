"""Hand-worked scoring examples for rules_ref.py, plus the recorded human 11,000 game.

Run (light, < 1 s):  cd product-audit/reference && python3 -m unittest -v test_rules_ref
Every expected number below is worked out by hand in the comment next to it, from the rule sources cited in
rules_ref.py – never from engine output.
"""
import json
import os
import unittest

from rules_ref import (BLITZ_RULES, BLITZ_RULES_VERSION, TRIUMPH_RULES, TRIUMPH_RULES_VERSION, Game, IllegalMove,
                       best_total, blitz_time_award, decode_move, deck_composition_ok, elapsed_tenths, hard_total,
                       rules_version)

A, T, W = 0, 9, 10  # Ace, ten-value, Blitz wild


def r(face: int) -> int:
    """Rank index of a numeric face 2..9 (2 -> 1 ... 9 -> 8)."""
    return face - 1


def play_all(game: Game, seq):
    """seq = [(rank, column), ...] or [(rank, column, hold), ...]; returns the list of PlaceResults."""
    out = []
    for item in seq:
        rank, col = item[0], item[1]
        hold = item[2] if len(item) > 2 else -1
        out.append(game.play(rank, col, hold))
    return out


# --- Full 52-card hand-built decks -------------------------------------------------------------------------------------
# Every group is placed on column 0 and ends in a 21 (each group starts with a non-scoring card, so every clear is the
# 1st of its streak: bonus 0).
TRIUMPH_GROUPS = ([[T, A]] * 4 + [[T, r(9), r(2)]] * 4 + [[T, r(8), r(3)]] * 4 + [[T, r(7), r(4)]] * 4
                  + [[r(5), r(5), r(5), r(6)]])                                  # 16 x 21 + (5+5+5+6 = 21) = 17 clears
BLITZ_GROUPS = ([[T, A]] * 4 + [[T, r(9), r(2)]] * 4 + [[T, r(8), r(3)]] * 4 + [[T, r(7), r(4)]] * 2
                + [[r(7), r(4), r(5), r(5)]] * 2)                                # 14 + 2 = 16 clears of 400


def groups_seq(groups):
    return [(c, 0) for g in groups for c in g]


class TestTranscription(unittest.TestCase):
    def test_rules_version_triumph(self):
        # The FNV-1a hash of [G:295-320] over the transcribed GAME_RULES equals the version in RULES.md:3.
        self.assertEqual(rules_version(TRIUMPH_RULES), TRIUMPH_RULES_VERSION)

    def test_rules_version_blitz(self):
        # ... and over the transcribed BLITZ_RULES equals the version recorded in the undo results (r56d027b6).
        self.assertEqual(rules_version(BLITZ_RULES), BLITZ_RULES_VERSION)

    def test_deck_compositions(self):
        self.assertEqual(sum(TRIUMPH_RULES["deckComposition"]), 52)
        self.assertEqual(sum(BLITZ_RULES["deckComposition"]), 52)
        # The hand-built decks used below are legal 52-card decks (groups + the 4/6-card tails of each test).
        full_t = sum(TRIUMPH_GROUPS, []) + [r(5), r(6), r(6), r(6)]
        self.assertIsNone(deck_composition_ok(full_t, TRIUMPH_RULES))
        full_b = sum(BLITZ_GROUPS, []) + [r(6)] * 4 + [W, W]
        self.assertIsNone(deck_composition_ok(full_b, BLITZ_RULES))
        self.assertIsNotNone(deck_composition_ok(full_t, BLITZ_RULES))


class TestAce(unittest.TestCase):
    def test_soft_total(self):
        self.assertEqual(best_total([A, r(9)]), 20)          # A+9: hard 10, soft 20
        self.assertEqual(best_total([A, A, r(9)]), 21)       # A+A+9: hard 11, +10 = 21
        self.assertEqual(best_total([A, T]), 21)             # A+10 = soft 21

    def test_hard_total(self):
        self.assertEqual(best_total([A, r(9), r(5)]), 15)    # hard 15; 25 > 21 so the Ace counts 1
        g = Game(TRIUMPH_RULES)
        play_all(g, [(A, 0), (r(9), 0), (r(5), 0)])
        self.assertEqual(g.columns[0], [A, r(9), r(5)])      # no clear, no bust (soft total never forced over 21)
        res = g.place(r(7), 0)                                # hard 15 + 7 = 22 > 21 -> bust
        self.assertEqual(res.kind, "bust")
        self.assertEqual((g.busts, g.columns[0]), (1, []))

    def test_soft_21_clears_triumph(self):
        g = Game(TRIUMPH_RULES)
        res = play_all(g, [(T, 0), (A, 0)])[-1]               # T + A = soft 21 -> 400, no blackjack award [R:38]
        self.assertEqual((res.kind, res.label, res.base_points, g.score), ("clear", "21", 400, 400))


class TestHands(unittest.TestCase):
    def test_777_triumph(self):
        g = Game(TRIUMPH_RULES)
        res = play_all(g, [(r(7), 0), (r(7), 0), (r(7), 0)])[-1]
        self.assertEqual((res.label, res.base_points), ("777", 600))  # highest only: 600, not 600 + 400
        self.assertEqual(g.score, 600)

    def test_777_blitz(self):
        g = Game(BLITZ_RULES)
        res = play_all(g, [(r(7), 0), (r(7), 0), (r(7), 0)])[-1]
        self.assertEqual(res.base_points, 400)               # 21 (400) + three 7s (0) additive = 400
        self.assertEqual(g.score, 400)

    def test_five_card_21_triumph(self):
        g = Game(TRIUMPH_RULES)
        res = play_all(g, [(r(2), 0), (r(3), 0), (r(4), 0), (r(5), 0), (r(7), 0)])[-1]  # 2+3+4+5+7 = 21
        self.assertEqual((res.label, res.base_points), ("521", 1000))  # not 1000 + 800 + 400
        self.assertEqual(g.columns[0], [])

    def test_five_card_21_blitz(self):
        g = Game(BLITZ_RULES)
        res = play_all(g, [(r(2), 0), (r(3), 0), (r(4), 0), (r(5), 0), (r(7), 0)])[-1]
        self.assertEqual(res.base_points, 1000)              # 400 (21) + 600 (five cards) + 0 (scoreFiveCard21)

    def test_five_card_soft_ace_21(self):
        g = Game(TRIUMPH_RULES)
        res = play_all(g, [(A, 0), (r(2), 0), (r(2), 0), (r(2), 0), (r(4), 0)])  # 13,15,17 soft; 5th: hard 11 -> 21
        self.assertEqual([x.kind for x in res], ["stay"] * 4 + ["clear"])
        self.assertEqual(res[-1].base_points, 1000)

    def test_five_card_plain(self):
        seq = [(r(2), 0), (r(2), 0), (r(3), 0), (r(3), 0), (r(4), 0)]  # 2+2+3+3+4 = 14, five cards
        g = Game(TRIUMPH_RULES)
        self.assertEqual(play_all(g, seq)[-1].base_points, 800)
        g = Game(BLITZ_RULES)
        self.assertEqual(play_all(g, seq)[-1].base_points, 600)

    def test_fifth_card_busting_is_a_bust(self):
        g = Game(TRIUMPH_RULES)
        res = play_all(g, [(r(5), 0), (r(5), 0), (r(5), 0), (r(5), 0), (r(2), 0)])  # 20 + 2 = 22 on the 5th card
        self.assertEqual(res[-1].kind, "bust")
        self.assertEqual(g.score, 0)


class TestBustsAndEnd(unittest.TestCase):
    def test_third_bust_ends_game(self):
        for rules in (TRIUMPH_RULES, BLITZ_RULES):
            g = Game(rules)
            for _ in range(3):
                play_all(g, [(T, 0), (T, 0)])
                res = g.place(T, 0)                           # 30 > 21: bust, column emptied, one life lost
                self.assertEqual((res.kind, g.columns[0]), ("bust", []))
            self.assertEqual((g.busts, g.ended, g.completed, g.end_reason), (3, True, False, "third-bust"))
            self.assertEqual((g.perfect, g.pts_terminal, g.score), (False, 0, 0))
            with self.assertRaises(IllegalMove):
                g.place(A, 1)                                 # no move after the game ended

    def test_hold_legality(self):
        g = Game(TRIUMPH_RULES)
        with self.assertRaises(IllegalMove):
            g.hold(0)                                         # empty column
        play_all(g, [(T, 0), (T, 1), (T, 2)])
        g.hold(0)
        g.hold(1)
        with self.assertRaises(IllegalMove):
            g.hold(2)                                         # third hold: only 2 per game
        b = Game(BLITZ_RULES)
        b.place(T, 0)
        with self.assertRaises(IllegalMove):
            b.hold(0)                                         # Blitz: no holds

    def test_move_codes(self):
        self.assertEqual(decode_move(3), (-1, 3))
        self.assertEqual(decode_move(35), (3, 3))             # (3+1)*8 + 3
        self.assertEqual(decode_move(17), (1, 1))
        for bad in (4, 12, 40, -1):
            with self.assertRaises(IllegalMove):
                decode_move(bad)


class TestStreak(unittest.TestCase):
    def test_four_consecutive_clears_triumph(self):
        g = Game(TRIUMPH_RULES)
        play_all(g, [(T, 0), (T, 1), (T, 2), (T, 3)])
        res = play_all(g, [(A, 0), (A, 1), (A, 2), (A, 3)])
        self.assertEqual([x.base_points + x.bonus for x in res], [400, 650, 900, 1400])  # +0, +250, +500, +1000
        self.assertEqual((g.score, g.longest_streak, g.pts_streak), (3350, 4, 1750))

    def test_non_scoring_card_resets(self):
        g = Game(TRIUMPH_RULES)
        play_all(g, [(T, 0), (T, 1)])
        a = play_all(g, [(A, 0), (A, 1)])                     # 400, 650
        play_all(g, [(T, 2)])                                 # stays -> streak reset
        b = g.place(A, 2)                                     # 1st of a new streak: 400
        self.assertEqual([x.base_points + x.bonus for x in a + [b]], [400, 650, 400])
        self.assertEqual(g.score, 1450)

    def test_hold_does_not_reset(self):
        g = Game(TRIUMPH_RULES)
        play_all(g, [(T, 0), (T, 1), (T, 2)])
        first = g.place(A, 0)                                 # 400, streak 1
        second = g.play(A, 2, hold=1)                         # HOLD column 1, then A on column 2 = 21: streak 2
        self.assertEqual((first.bonus, second.streak_after, second.bonus), (0, 2, 250))
        self.assertEqual((g.score, g.holds_used, g.cards_held), (1050, 1, 1))

    def test_bust_resets(self):
        g = Game(TRIUMPH_RULES)
        play_all(g, [(T, 0), (T, 1), (T, 2), (r(9), 1)])      # columns 10, 19, 10
        play_all(g, [(A, 0)])                                 # 21: 400, streak 1
        bust = g.place(T, 1)                                  # 29: bust, streak reset
        nxt = g.place(A, 2)                                   # 21: 400, streak 1 again (bonus 0)
        self.assertEqual((bust.kind, nxt.streak_after, nxt.bonus, g.score, g.busts), ("bust", 1, 0, 800, 1))

    def test_blitz_streak_table(self):
        # Wild clears on empty columns make 6 consecutive clears possible: +0,+250,+500,+750,+1000,+1250
        g = Game(BLITZ_RULES)
        play_all(g, [(T, 0), (T, 1), (T, 2), (T, 3)])
        res = play_all(g, [(A, 0), (A, 1), (A, 2), (A, 3), (W, 0), (W, 1)])
        self.assertEqual([x.bonus for x in res], [0, 250, 500, 750, 1000, 1250])
        self.assertEqual(g.score, 4 * 400 + 2 * 200 + 3750)


class TestTriumphTerminal(unittest.TestCase):
    def test_perfect_with_cards_left(self):
        g = Game(TRIUMPH_RULES)
        play_all(g, groups_seq(TRIUMPH_GROUPS) + [(r(5), 0), (r(6), 0), (r(6), 0), (r(6), 1)])  # tail: 17 and 6 left
        # 17 isolated 21s = 6,800; no bust -> Perfect +1,000; stranded cards score nothing
        self.assertEqual((g.cards_played, g.completed, g.busts, g.perfect), (52, True, 0, True))
        self.assertEqual((g.pts_hands, g.pts_streak, g.pts_terminal, g.score), (6800, 0, 1000, 7800))
        self.assertEqual(g.cards_stranded, 4)

    def test_no_perfect_after_a_bust(self):
        g = Game(TRIUMPH_RULES)
        play_all(g, groups_seq(TRIUMPH_GROUPS) + [(r(6), 0), (r(6), 0), (r(6), 0), (r(5), 0)])  # 18 + 5 = 23: bust
        self.assertEqual((g.cards_played, g.completed, g.busts, g.perfect), (52, True, 1, False))
        self.assertEqual(g.score, 6800)                       # no Perfect even though the board is empty


class TestBlitzWildAndTerminal(unittest.TestCase):
    def test_wild_on_empty_column(self):
        g = Game(BLITZ_RULES)
        res = g.place(W, 2)                                   # empty column: clears for 200, starts a streak
        self.assertEqual((res.kind, res.base_points, res.streak_after, g.score), ("wild", 200, 1, 200))

    def test_wild_on_loaded_columns(self):
        g = Game(BLITZ_RULES)
        play_all(g, [(T, 0), (T, 0)])                         # 20: any numeric card but an Ace would bust
        res = g.place(W, 0)
        self.assertEqual((res.kind, res.base_points, g.columns[0], g.busts), ("wild", 200, [], 0))
        play_all(g, [(T, 1), (r(9), 1)])                      # 19: a wild "completing 21" still pays 200 only
        self.assertEqual(g.place(W, 1).base_points, 200)
        play_all(g, [(r(2), 2), (r(2), 2), (r(3), 2), (r(3), 2)])  # four cards (10): wild as 5th card -> 200 only
        self.assertEqual(g.place(W, 2).base_points, 200)

    def test_perfect_and_no_bust(self):
        g = Game(BLITZ_RULES)
        play_all(g, groups_seq(BLITZ_GROUPS) + [(r(6), 0), (r(6), 0), (W, 0), (r(6), 0), (r(6), 0), (W, 0)])
        # 16 x 400 + 2 wild clears (each 1st of its streak) = 6,800; board empty, no bust -> +1,000 +100
        self.assertEqual((g.pts_hands, g.pts_streak, g.pts_terminal), (6800, 0, 1100))
        self.assertEqual((g.perfect, g.no_bust, g.completed, g.score), (True, True, True, 7900))
        self.assertEqual((g.tally["wild"], g.clears), (2, 18))

    def test_no_bust_award_without_perfect(self):
        g = Game(BLITZ_RULES)
        play_all(g, groups_seq(BLITZ_GROUPS) + [(W, 0), (W, 0), (r(6), 0), (r(6), 0), (r(6), 0), (r(6), 1)])
        # last group clear = streak 1; W, W on empty columns = streak 2 (+250) and 3 (+500); 18 and 6 left on board
        self.assertEqual((g.pts_hands, g.pts_streak, g.pts_terminal), (6800, 750, 100))
        self.assertEqual((g.perfect, g.no_bust, g.score), (False, True, 7650))

    def test_perfect_with_a_bust(self):
        g = Game(BLITZ_RULES)
        play_all(g, groups_seq(BLITZ_GROUPS) + [(r(6), 0), (r(6), 0), (r(6), 0), (r(6), 0), (W, 0), (W, 1)])
        # 6+6+6 = 18, +6 = 24 bust (column emptied); W, W clear empty columns (+0, +250); board empty -> Perfect
        self.assertEqual((g.busts, g.perfect, g.no_bust), (1, True, False))
        self.assertEqual((g.pts_hands, g.pts_streak, g.pts_terminal, g.score), (6800, 250, 1000, 8050))


class TestTimeAward(unittest.TestCase):
    def test_completed_deck(self):
        self.assertEqual(elapsed_tenths(52, 0, 0), 1040)      # 52 x 2.0 s = 104 s
        self.assertEqual(blitz_time_award(BLITZ_RULES, 1040, 52, True), 760)  # 10 x (180 - 104)

    def test_completed_with_one_undo(self):
        t = elapsed_tenths(52, 1, 1)                          # 104 + 0.5 + 0.8 = 105.3 s
        self.assertEqual(t, 1053)
        self.assertEqual(blitz_time_award(BLITZ_RULES, t, 52, True), 747)  # floor(10 x 74.7) exactly

    def test_early_end_scaled_by_deck_progress(self):
        self.assertEqual(blitz_time_award(BLITZ_RULES, elapsed_tenths(16, 0, 0), 16, False), 455)  # 1480 x 16/52
        self.assertEqual(blitz_time_award(BLITZ_RULES, elapsed_tenths(44, 0, 0), 44, False), 778)  # 920 x 44/52
        self.assertEqual(blitz_time_award(BLITZ_RULES, elapsed_tenths(48, 1, 1), 48, False), 763)  # 827 x 48/52

    def test_clock_exhausted(self):
        self.assertEqual(blitz_time_award(BLITZ_RULES, 1820, 52, True), 0)  # 182 s > 180 s: clamped at 0
        self.assertEqual(blitz_time_award(TRIUMPH_RULES, 1040, 52, True), 0)  # Triumph: no time scoring


HUMAN_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "regressions", "human",
                          "human-11000.json")


def face_rank(face: str) -> int:
    """'2H' -> 1 ... '9D' -> 8, A -> 0, 10/J/Q/K -> 9 (suit = last character)."""
    v = face[:-1]
    if v == "A":
        return 0
    if v in ("10", "J", "Q", "K"):
        return 9
    n = int(v)
    assert 2 <= n <= 9
    return n - 1


class TestHuman11000(unittest.TestCase):
    def test_recorded_game(self):
        with open(HUMAN_PATH) as f:
            h = json.load(f)
        ranks = [face_rank(t.split(":")[0]) for t in h["tokens"]]
        self.assertIsNone(deck_composition_ok(ranks, TRIUMPH_RULES))  # 52 cards, full composition
        g = Game(TRIUMPH_RULES)
        stay = h["stay"]
        seen = {}
        for i, tok in enumerate(h["tokens"], start=1):
            face, col = tok.split(":")
            hold = stay["column"] - 1 if i == stay["beforeCard"] else -1
            g.play(face_rank(face), int(col) - 1, hold)
            seen[str(i)] = g.pts_hands + g.pts_streak
        for card, expected in h["checkpointsBeforePerfect"].items():
            self.assertEqual(seen[card], expected, f"checkpoint after card {card}")
        self.assertEqual((g.busts, g.holds_used, g.perfect, g.completed), (0, 1, True, True))
        self.assertEqual(g.score, h["finalScore"])
        self.assertEqual(g.score, 11000)
        # notes: five-card 21 in column 2; a 4-clear run (CRAZY RUN +1,000); KD + 4S left in column 1
        self.assertEqual(g.tally["521"], 1)
        self.assertEqual(g.longest_streak, 4)
        self.assertEqual(g.columns[0], [9, 3])


if __name__ == "__main__":
    unittest.main()
