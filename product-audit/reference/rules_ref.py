"""Independent reference implementation of the scoring rules of the two 21 games ("Triumph 21" / mode ``bust`` and
"21 Blitz" / mode ``undo``), plain Python 3, standard library only.

INDEPENDENCE: written ONLY from these written sources (line numbers refer to the files as of 2026-10-07):
  [R]  maze/docs/RULES.md                 Triumph 21 rules as written
  [G]  src/config/gameRules.ts            GAME_RULES constants, RULE_ASSUMPTIONS text, rulesVersion() hash
  [B]  src/config/blitzRules.ts           BLITZ_RULES / BLITZ_EXTENSION constants, BLITZ_RULE_EVIDENCE,
                                          blitzTimeAward() documented formula, calibration checklist
  [D]  docs/blitz/DESIGN.md               21 Blitz design (rule table, terminal awards, undo, time model)
  [H]  regressions/human/human-11000.json a recorded real Triumph game (used by test_rules_ref.py)
No file of the TypeScript engine (src/engine, src/hooks, src/components, scripts, maze/src) was read.

Rank indices (both modes): 0 = Ace (1 or 11), 1..8 = cards 2..9, 9 = ten-value (10/J/Q/K); Blitz only: 10 = wild
(black Jack).  [R:15-17] [G:96, 241] [B:21-22, 37-39] [D:43-48]

The module is a small state machine: ``Game(rules)`` with ``hold(col)`` and ``place(card, col)``; every rule is a
documented method or constant below, each citing the source lines it was taken from.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from fractions import Fraction
from typing import Dict, List, Optional

# ----------------------------------------------------------------------------------------------------------------------
# Rule constants. The dictionaries mirror the TypeScript objects key for key so that their rulesVersion hash can be
# recomputed (rules_version below) and compared with the version recorded in every result file: a typo in any value
# here changes the hash.
# ----------------------------------------------------------------------------------------------------------------------

#: Triumph 21 (``GAME_RULES``) – [G:240-272]; prose in [R:13-71].
TRIUMPH_RULES: Dict = {
    # [G:241] [R:15-16]: A..9 four each, ten-value sixteen.
    "deckComposition": [4, 4, 4, 4, 4, 4, 4, 4, 4, 16],
    # [G:242] [R:21]
    "columnCount": 4,
    # [G:244-248] [R:29-34, 68]
    "score21": 400,
    "scoreThreeSevens": 600,
    "scoreFiveCard": 800,
    "scoreFiveCard21": 1000,
    "perfectDeckBonus": 1000,
    # [G:249-254] [R:36-38]: HIGHEST_ONLY.
    "stacking": {
        "mode": "HIGHEST_ONLY",
        "threeSevensPlus21": False,
        "fiveCard21PlusFiveCard": False,
        "fiveCard21Plus21": False,
    },
    # [G:255] [R:33] [G:405-410]
    "fiveCardCount": 5,
    # [G:257-260] [R:44-55]
    "maxLives": 3,
    "maxHolds": 2,
    "bustClearsColumn": True,
    "perfectBonusRequiresNoHolds": False,
    # [G:262-271] [R:59-63]
    "streakFormula": "ON_A_ROLL",
    "streakBonusTable": [0, 250, 500, 1000],
    "streakBeyondTable": "REPEAT_LAST",
    "streak": {"resetOnNonScoringCard": True, "resetOnBust": True, "resetOnHold": False},
}
TRIUMPH_RULES_VERSION = "r130489e2"  # [R:3] and [D:150]

#: 21 Blitz extension (``BLITZ_EXTENSION``) – [B:24-34]; prose in [D:50-67] and [B:121-143].
BLITZ_EXTENSION: Dict = {
    "wildRank": 10,                    # [B:22, 25] [D:57]
    "scoreWildClear": 200,             # [B:26, 127] [D:57]
    "wildClearsEmptyColumn": True,     # [B:27, 131] [D:58] INFERRED
    "wildCountsTowardsTotal": False,   # [B:28, 132] [D:59] PROVISIONAL
    "noBustBonus": 100,                # [B:29, 133] [D:62]
    "perfectRequiresEmptyBoard": True,  # [B:30, 134] [D:63]
    "perfectRequiresNoBusts": False,   # [B:31, 135] [D:63] PROVISIONAL
    "time": {"limitSec": 180, "pointsPerSecond": 10, "earlyEndScaling": "deck-progress"},  # [B:32, 138-139] [D:65]
    "undo": {"depth": 1, "afterClear": False, "afterBust": False, "afterTerminal": False},  # [B:33, 140-141] [D:66]
}

#: 21 Blitz (``BLITZ_RULES``) – [B:36-62].
BLITZ_RULES: Dict = {
    # [B:37-39, 122] [D:53]: A..9 four each, 14 ordinary ten-value cards, 2 wild black Jacks.
    "deckComposition": [4, 4, 4, 4, 4, 4, 4, 4, 4, 14, 2],
    "columnCount": 4,                  # [B:40] [D:54]
    "score21": 400,                    # [B:42, 126]
    "scoreThreeSevens": 0,             # [B:43] no 7-7-7 award (7-7-7 is simply a 21)
    "scoreFiveCard": 600,              # [B:44, 128]
    "scoreFiveCard21": 0,              # [B:45] five-card 21 = 400 + 600 by additive stacking
    "perfectDeckBonus": 1000,          # [B:46, 134]
    "stacking": {"mode": "ADDITIVE", "threeSevensPlus21": True, "fiveCard21PlusFiveCard": True,
                 "fiveCard21Plus21": True},  # [B:47, 129] [D:56]
    "fiveCardCount": 5,                # [B:48]
    "maxLives": 3,                     # [B:50, 124]
    "maxHolds": 0,                     # [B:51, 125]
    "bustClearsColumn": True,          # [B:52, 136] PROVISIONAL
    "perfectBonusRequiresNoHolds": False,  # [B:53] inert
    "streakFormula": "ON_A_ROLL",      # [B:55]
    "streakBonusTable": [0, 250, 500, 750, 1000, 1250],  # [B:56-57, 130] [D:60]
    "streakBeyondTable": "REPEAT_LAST",  # [B:58]
    "streak": {"resetOnNonScoringCard": True, "resetOnBust": True, "resetOnHold": False},  # [B:59, 137] [D:61]
    "blitz": BLITZ_EXTENSION,          # [B:61]
}
#: Rules version recorded in product-audit/results/*/undo.json (the hash recomputed by rules_version()).
BLITZ_RULES_VERSION = "r56d027b6"

#: ASSUMED simulation time model for Blitz: 2.0 s per card, 0.5 s per Undo, 0.8 s per re-placement.
#: [B:160] ("SimConfig.blitz timing (ASSUMED 2.0 / 0.5 / 0.8 s)") and [D:114-116].
#: Kept in TENTHS of a second so that every time computation is exact integer arithmetic.
TIME_MODEL_TENTHS = {"perCard": 20, "perUndo": 5, "perReplace": 8}


def rules_version(rules: Dict) -> str:
    """FNV-1a (32-bit) over the canonical text of a rules object, exactly as documented in [G:295-320]:
    arrays -> ``[a,b,...]``, objects -> ``{k:v,...}`` with keys sorted, primitives -> JS ``String(v)``.
    Used only to prove that the constants above are a faithful transcription of the TypeScript objects."""

    def canon(v) -> str:
        if isinstance(v, list):
            return "[" + ",".join(canon(x) for x in v) + "]"
        if isinstance(v, dict):
            return "{" + ",".join(f"{k}:{canon(v[k])}" for k in sorted(v)) + "}"
        if isinstance(v, bool):
            return "true" if v else "false"
        return str(v)

    h = 0x811C9DC5
    for ch in canon(rules):
        h = ((h ^ ord(ch)) * 0x01000193) & 0xFFFFFFFF
    return "r%08x" % h


# ----------------------------------------------------------------------------------------------------------------------
# Hand evaluation
# ----------------------------------------------------------------------------------------------------------------------

def card_value(rank: int) -> int:
    """Hard value of a rank index: Ace = 1, ranks 1..8 = 2..9, rank 9 = 10.  [R:15-17, 23] [B:123] [D:67]"""
    if rank == 0:
        return 1
    if 1 <= rank <= 8:
        return rank + 1
    if rank == 9:
        return 10
    raise ValueError(f"rank {rank} has no numeric value")


def hard_total(cards: List[int]) -> int:
    """Sum with every Ace counted as 1.  [R:23-25]"""
    return sum(card_value(c) for c in cards)


def best_total(cards: List[int]) -> int:
    """``hard + 10`` when the column holds an Ace and ``hard + 10 <= 21``, else ``hard``.
    [R:23-24] ("a column's best total is hard + 10 when it holds an Ace and hard + 10 <= 21"), [G:399-404] soft 21,
    Blitz: normal Blackjack Ace handling [B:12-13, 123]."""
    hard = hard_total(cards)
    if 0 in cards and hard + 10 <= 21:
        return hard + 10
    return hard


def is_bust(cards: List[int]) -> bool:
    """A column busts when its HARD total exceeds 21 (the soft total is never forced over 21).  [R:25]"""
    return hard_total(cards) > 21


def hand_categories(cards: List[int], rules: Dict) -> List[str]:
    """The clearing hands a NON-busted column matches (checked after every placement, [R:27]):
      '21'   best total = 21, any card count                       [R:31] [B:126]
      '777'  exactly three cards, all 7s (rank index 6)            [R:32] [G:435-440]
      '5'    fiveCardCount cards, not busted (total <= 21)         [R:33] [G:405-410] [B:128]
      '521'  fiveCardCount cards totalling exactly 21              [R:34]
    (A plain five-card hand is listed as '5' also when it is a 21; stacking decides what it pays.)"""
    cats = []
    n = len(cards)
    if best_total(cards) == 21:
        cats.append("21")
    if n == 3 and all(c == 6 for c in cards):
        cats.append("777")
    if n == rules["fiveCardCount"]:
        cats.append("5")
        if best_total(cards) == 21:
            cats.append("521")
    return cats


def hand_award(cats: List[str], rules: Dict) -> int:
    """Points of a clearing hand under the rule set's stacking mode.
    HIGHEST_ONLY (Triumph): the single highest award ([R:36-38], [G:249-254], [G:393-398]): 7-7-7 = 600,
      five-card 21 = 1,000, plain five-card = 800, 21 = 400.
    ADDITIVE (Blitz): every matching award is summed ([B:47, 129], [D:55-56]): 7-7-7 = 400 + 0 (scoreThreeSevens 0,
      [B:43]), five-card 21 = 400 + 600 + 0 (scoreFiveCard21 0, [B:45]) = 1,000, plain five-card = 600."""
    table = {"21": rules["score21"], "777": rules["scoreThreeSevens"], "5": rules["scoreFiveCard"],
             "521": rules["scoreFiveCard21"]}
    mode = rules["stacking"]["mode"]
    if not cats:
        return 0
    if mode == "HIGHEST_ONLY":
        return max(table[c] for c in cats)
    if mode == "ADDITIVE":
        return sum(table[c] for c in cats)
    raise NotImplementedError(f"stacking mode {mode} is not used by either preset")


def hand_label(cats: List[str], rules: Dict) -> str:
    """Single tally label for a clear: '521' > '5' > '777' > '21' (the categories a recorded tally counts:
    n521 / n5 / n777 / n21). For Triumph this is the paying category (highest only)."""
    for c in ("521", "5", "777", "21"):
        if c in cats:
            return c
    return ""


def streak_bonus(streak: int, rules: Dict) -> int:
    """Bonus for the ``streak``-th consecutive clear (``streakTableBonus`` documented in [G:38-45], formula ON_A_ROLL
    [G:64]): table[streak-1]; beyond the table REPEAT_LAST pays the last entry.
    Triumph table [0,250,500,1000] [G:265] [R:60-62]; Blitz [0,250,500,750,1000,1250] [B:57, 130]."""
    table = rules["streakBonusTable"]
    if streak <= 0 or not table:
        return 0
    if streak <= len(table):
        return table[streak - 1]
    beyond = rules["streakBeyondTable"]
    if beyond == "REPEAT_LAST":
        return table[-1]
    if beyond == "RESTART":
        return table[(streak - 1) % len(table)]
    return 0


# ----------------------------------------------------------------------------------------------------------------------
# Time award (Blitz only, displayed score)
# ----------------------------------------------------------------------------------------------------------------------

def elapsed_tenths(cards_played: int, undos: int, replaces: int) -> int:
    """Elapsed clock under the ASSUMED time model [B:160] [D:114-116], in tenths of a second:
    2.0 s per card, 0.5 s per Undo, 0.8 s per re-placement. A peek whose decision does not change costs nothing
    extra; a changed decision costs undo + re-place = 1.3 s [D:115-116]; an Undo recovery is likewise one undo plus
    one re-placement [D:108-110]."""
    t = TIME_MODEL_TENTHS
    return cards_played * t["perCard"] + undos * t["perUndo"] + replaces * t["perReplace"]


def blitz_time_award(rules: Dict, elapsed_t: int, cards_played: int, completed: bool) -> int:
    """``blitzTimeAward`` as documented in [B:96-108], with exact rational arithmetic:
    left = max(0, limitSec - elapsed); base = left * pointsPerSecond; completed deck (or earlyEndScaling 'none')
    -> floor(base); early ending -> floor(base * min(cardsPlayed, deckSize) / deckSize) (PROVISIONAL 'deck-progress',
    [B:32, 139], [D:65]). Values: 180 s, 10 points per second [B:32, 138]."""
    bz = rules.get("blitz")
    if not bz:
        return 0
    deck_size = sum(rules["deckComposition"])
    left = max(Fraction(0), Fraction(bz["time"]["limitSec"]) - Fraction(elapsed_t, 10))
    base = left * bz["time"]["pointsPerSecond"]
    if completed or bz["time"]["earlyEndScaling"] == "none":
        return int(base // 1)
    return int((base * min(cards_played, deck_size) / deck_size) // 1)


# ----------------------------------------------------------------------------------------------------------------------
# State machine
# ----------------------------------------------------------------------------------------------------------------------

class IllegalMove(Exception):
    """Raised for an action the rules do not allow (the verifier reports it as ILLEGAL)."""


@dataclass
class PlaceResult:
    card: int
    column: int
    kind: str                 # 'clear' | 'wild' | 'bust' | 'stay'
    label: str = ""           # '21' | '777' | '5' | '521' | 'wild' | ''
    base_points: int = 0
    streak_after: int = 0
    bonus: int = 0
    cards_in_column: int = 0  # cards removed by a clear / bust (incl. this one) or now in the column
    avoidable: bool = False   # bust only: a non-busting legal action existed
    ended: bool = False


@dataclass
class Game:
    """One game. ``rules`` is TRIUMPH_RULES or BLITZ_RULES.

    Turn structure [R:21-22, 50-52]: each card is placed on exactly one of the columns, optionally preceded (Triumph
    only) by a Hold of a non-empty column. Game end [R:67]: all deck cards placed, or the third bust.
    """

    rules: Dict
    columns: List[List[int]] = field(default_factory=list)
    cards_played: int = 0
    busts: int = 0
    holds_used: int = 0
    streak: int = 0
    longest_streak: int = 0
    pts_hands: int = 0
    pts_streak: int = 0
    pts_terminal: int = 0
    perfect: bool = False
    no_bust: bool = False
    ended: bool = False
    completed: bool = False
    end_reason: str = ""
    tally: Dict[str, int] = field(default_factory=lambda: {"21": 0, "777": 0, "5": 0, "521": 0, "wild": 0})
    clears: int = 0
    cards_scored: int = 0
    cards_held: int = 0
    cards_busted: int = 0
    avoidable_busts: int = 0
    first_bust_card: int = 0          # 1-based index of the first busting card, 0 = none
    chains: List[int] = field(default_factory=list)   # lengths of finished runs of consecutive clears
    log: List[PlaceResult] = field(default_factory=list)

    def __post_init__(self) -> None:
        if not self.columns:
            self.columns = [[] for _ in range(self.rules["columnCount"])]

    # -- derived -------------------------------------------------------------------------------------------------------
    @property
    def deck_size(self) -> int:
        """52 for both presets ([R:15], [B:37-39])."""
        return sum(self.rules["deckComposition"])

    @property
    def is_blitz(self) -> bool:
        return "blitz" in self.rules

    @property
    def holds_left(self) -> int:
        return self.rules["maxHolds"] - self.holds_used

    @property
    def score(self) -> int:
        """Board score = hand points + streak bonuses + terminal awards [R:75]. (Blitz: the displayed score adds the
        time award, computed outside the state machine – it is not part of play [D:84-86].)"""
        return self.pts_hands + self.pts_streak + self.pts_terminal

    @property
    def cards_stranded(self) -> int:
        """Cards still on the board; they score nothing at the end [G:423-428]."""
        return sum(len(c) for c in self.columns)

    def chain_lengths(self) -> List[int]:
        """Finished runs plus the run still open (at game end)."""
        return self.chains + ([self.streak] if self.streak > 0 else [])

    # -- streak bookkeeping --------------------------------------------------------------------------------------------
    def _reset_streak(self) -> None:
        """A non-scoring placement or a bust resets the streak ([R:46, 61], [G:268-269], [G:388-392]; Blitz
        PROVISIONAL [B:137])."""
        if self.streak > 0:
            self.chains.append(self.streak)
        self.streak = 0

    # -- actions -------------------------------------------------------------------------------------------------------
    def _check_column(self, col: int) -> None:
        if not isinstance(col, int) or not (0 <= col < self.rules["columnCount"]):
            raise IllegalMove(f"column {col} out of range 0..{self.rules['columnCount'] - 1}")

    def hold(self, col: int) -> int:
        """Hold ("STAY") [R:50-55], [G:417-422]: only with Holds left (2 per game, Blitz 0 [B:51, 125]) and only on a
        NON-EMPTY column; discards that column's cards; no points, no life lost, does NOT reset the streak
        (resetOnHold = false [G:270]) and does not forfeit Perfect (perfectBonusRequiresNoHolds = false [G:260])."""
        if self.ended:
            raise IllegalMove("hold after the game ended")
        self._check_column(col)
        if self.holds_left <= 0:
            raise IllegalMove("hold with no holds left")
        if not self.columns[col]:
            raise IllegalMove(f"hold on empty column {col}")
        n = len(self.columns[col])
        self.columns[col] = []
        self.holds_used += 1
        self.cards_held += n
        return n

    def would_bust(self, card: int, col: int) -> bool:
        """True when placing ``card`` on ``col`` busts. A wild never busts ([D:76-77], [B:152])."""
        if self.is_blitz and card == self.rules["blitz"]["wildRank"]:
            return False
        return is_bust(self.columns[col] + [card])

    def bust_is_avoidable(self, card: int) -> bool:
        """Some legal action does not bust: a non-busting placement, or a Hold followed by a placement on the emptied
        column (never busts) – [R:80-86]."""
        if self.holds_left > 0 and any(self.columns):
            return True
        return any(not self.would_bust(card, c) for c in range(self.rules["columnCount"]))

    def place(self, card: int, col: int) -> PlaceResult:
        """Place the next card on column ``col`` and resolve it.

        Order of resolution:
          1. Blitz wild (rank 10): clears the column for exactly scoreWildClear = 200, on ANY column including an empty
             one; never busts; counts as a clearing (scoring) placement for the streak.
             [B:26-28, 127, 131-132, 152] [D:57-59, 74-77]
          2. hard > 21 -> BUST: no points, column emptied with the busting card (bustClearsColumn), one life lost,
             streak reset; the third bust ends the game at once. [R:25, 44-46] [G:257-259, 411-416] [B:50-52, 136]
          3. clearing hand (hand_categories) -> award by stacking mode, column emptied, streak + 1 and the streak bonus
             of the new streak length added. [R:27-40, 59-62] [B:42-47, 55-59]
          4. otherwise the card stays and the streak resets. [R:40, 61]
          5. after the last deck card (if the game is still running): terminal awards (terminal()).
        """
        if self.ended:
            raise IllegalMove("placement after the game ended")
        self._check_column(col)
        n_ranks = len(self.rules["deckComposition"])
        if not isinstance(card, int) or not (0 <= card < n_ranks):
            raise IllegalMove(f"card rank {card} not in this deck (0..{n_ranks - 1})")
        self.cards_played += 1
        res = PlaceResult(card=card, column=col, kind="stay")

        bz = self.rules.get("blitz")
        if bz and card == bz["wildRank"]:
            if not self.columns[col] and not bz["wildClearsEmptyColumn"]:
                raise NotImplementedError("wild on an empty column without wildClearsEmptyColumn is unspecified")
            removed = len(self.columns[col]) + 1
            base = bz["scoreWildClear"]  # wildCountsTowardsTotal = False: nothing else [B:28, 132]
            self.columns[col] = []
            self._score_clear(res, "wild", base, removed)
        else:
            column = self.columns[col] + [card]
            if is_bust(column):
                res.avoidable = self.bust_is_avoidable(card)
                self.columns[col] = []  # bustClearsColumn
                self.busts += 1
                self.cards_busted += len(column)
                if res.avoidable:
                    self.avoidable_busts += 1
                if self.first_bust_card == 0:
                    self.first_bust_card = self.cards_played
                self._reset_streak()
                res.kind = "bust"
                res.cards_in_column = len(column)
                if self.busts >= self.rules["maxLives"]:
                    self.ended = True
                    self.end_reason = "third-bust"
            else:
                cats = hand_categories(column, self.rules)
                if cats:
                    self.columns[col] = []
                    self._score_clear(res, hand_label(cats, self.rules), hand_award(cats, self.rules), len(column))
                else:
                    self.columns[col] = column
                    self._reset_streak()
                    res.cards_in_column = len(column)

        if not self.ended and self.cards_played >= self.deck_size:
            self.terminal()
        res.ended = self.ended
        self.log.append(res)
        return res

    def _score_clear(self, res: PlaceResult, label: str, base: int, removed: int) -> None:
        self.streak += 1
        self.longest_streak = max(self.longest_streak, self.streak)
        bonus = streak_bonus(self.streak, self.rules)
        self.pts_hands += base
        self.pts_streak += bonus
        self.tally[label] += 1
        self.clears += 1
        self.cards_scored += removed
        res.kind = "wild" if label == "wild" else "clear"
        res.label = label
        res.base_points = base
        res.streak_after = self.streak
        res.bonus = bonus
        res.cards_in_column = removed

    def play(self, card: int, target: int, hold: int = -1) -> PlaceResult:
        """One turn of the app's move model: optional Hold of column ``hold`` (HOLD_AND_PLAY [R:51-53]), then place."""
        if hold >= 0:
            self.hold(hold)
        return self.place(card, target)

    def terminal(self) -> None:
        """Deck completion (all deck cards placed without a third bust) [R:67-69] [D:81-84]:
        Triumph: Perfect +1,000 iff no bust (Holds allowed; cards left on the board are ignored)
                 [R:68-69] [G:248, 260, 417-428].
        Blitz:   no-bust award +100 iff no bust [B:29, 133] [D:62, 84];
                 Perfect +1,000 iff every column is empty after the last card, earlier busts allowed
                 (perfectRequiresEmptyBoard true, perfectRequiresNoBusts false) [B:30-31, 46, 134-135] [D:63, 84].
        A third-bust ending pays no terminal award [R:68-69]."""
        self.ended = True
        self.completed = True
        self.end_reason = "deck-complete"
        bz = self.rules.get("blitz")
        if bz:
            if self.busts == 0:
                self.no_bust = True
                self.pts_terminal += bz["noBustBonus"]
            board_ok = (not bz["perfectRequiresEmptyBoard"]) or all(not c for c in self.columns)
            busts_ok = (not bz["perfectRequiresNoBusts"]) or self.busts == 0
            if board_ok and busts_ok:
                self.perfect = True
                self.pts_terminal += self.rules["perfectDeckBonus"]
        else:
            holds_ok = (not self.rules["perfectBonusRequiresNoHolds"]) or self.holds_used == 0
            if self.busts == 0 and holds_ok:
                self.perfect = True
                self.pts_terminal += self.rules["perfectDeckBonus"]

    def snapshot(self) -> Dict:
        """Plain-dict copy of the state (used by the verifier for undo reconstruction)."""
        import copy
        return copy.deepcopy(self.__dict__)

    def restore(self, snap: Dict) -> None:
        import copy
        self.__dict__.update(copy.deepcopy(snap))


# ----------------------------------------------------------------------------------------------------------------------
# Move codes of the replay files
# ----------------------------------------------------------------------------------------------------------------------

def decode_move(m: int, columns: int = 4):
    """Replay move code m = (hold + 1) * 8 + target (hold = -1: no Hold). Returns (hold, target) or raises."""
    if not isinstance(m, int) or m < 0:
        raise IllegalMove(f"move code {m!r} is not a non-negative integer")
    hold, target = m // 8 - 1, m % 8
    if target >= columns:
        raise IllegalMove(f"move code {m}: target {target} out of range")
    if hold >= columns:
        raise IllegalMove(f"move code {m}: hold column {hold} out of range")
    return hold, target


def deck_composition_ok(ranks: List[int], rules: Dict) -> Optional[str]:
    """None when ``ranks`` is a full deck of exactly the rule set's composition, else a message."""
    comp = rules["deckComposition"]
    if len(ranks) != sum(comp):
        return f"deck has {len(ranks)} cards, expected {sum(comp)}"
    counts = [0] * len(comp)
    for r in ranks:
        if not isinstance(r, int) or not (0 <= r < len(comp)):
            return f"rank {r!r} not in 0..{len(comp) - 1}"
        counts[r] += 1
    if counts != comp:
        return f"composition {counts} != {comp}"
    return None
