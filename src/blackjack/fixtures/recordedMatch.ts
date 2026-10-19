/**
 * BLACKJACK ARENA – the recorded practice match as an event list (the replay fixture of the brief, section 7).
 *
 * Rank order within each participant is chronological. Hole cards are DEALT with the initial four cards (the first
 * UPCARD of a hand deals them face down) and REVEALED after the player's decisions, exactly as observed.
 *
 *   Round | Player                              | Dealer              | Stake | Net
 *   1     | K 9 stand                           | 6 Q J → bust        | 200   | +200
 *   2     | 6 5 double Q                        | 5 4 4 A A 7 → bust  | 500   | +1,000
 *   3     | 9 Q stand                           | 5 5 J → 20          | 500   | −500
 *   4     | A A split → A+10, A+9 (locked)      | 7 2 8 → 17          | 500/h | +1,000
 *   5     | 2 8 hit 10 stand                    | 7 10 → 17           | 200   | +200
 *   6     | 4 6 hit 9 stand                     | 3 3 2 3 2 6 → 19    | 200   | 0
 *   7     | 8 8 split → 8+10, 8+Q stand both    | 7 K → 17            | 500/h | +1,000
 *
 * Expected: bankroll 5,900, six undealt cards (one 3, one 4, two J, two K), no penalty.
 */
import { bjRankIndex, type BjRank } from '../cards';
import { ARENA_RULES } from '../rules';
import type { BjEvent, BjEventInput } from '../match';

const r = bjRankIndex;
const ev = (e: BjEventInput): BjEvent => ({ ...e, at: null }) as BjEvent;
const up = (x: BjRank) => ev({ type: 'UPCARD', rank: r(x) });
const first = (x: BjRank) => ev({ type: 'FIRST_CARD', rank: r(x) });
const bet = (stake: number) => ev({ type: 'BET', stake });
const second = (x: BjRank) => ev({ type: 'SECOND_CARD', rank: r(x) });
const act = (action: 'STAND' | 'HIT' | 'DOUBLE' | 'SPLIT') => ev({ type: 'ACTION', action });
const card = (x: BjRank) => ev({ type: 'CARD', rank: r(x) });
const hole = (x: BjRank) => ev({ type: 'HOLE_CARD', rank: r(x) });
const draw = (x: BjRank) => ev({ type: 'DEALER_CARD', rank: r(x) });
const next = () => ev({ type: 'NEXT_HAND' });

export const RECORDED_MATCH_EVENTS: readonly BjEvent[] = [
  { type: 'MATCH_START', rules: ARENA_RULES, at: null },
  // 1
  up('6'), first('K'), bet(200), second('9'), act('STAND'), hole('Q'), draw('J'), next(),
  // 2
  up('5'), first('6'), bet(500), second('5'), act('DOUBLE'), card('Q'), hole('4'), draw('4'), draw('A'), draw('A'), draw('7'), next(),
  // 3
  up('5'), first('9'), bet(500), second('Q'), act('STAND'), hole('5'), draw('J'), next(),
  // 4
  up('7'), first('A'), bet(500), second('A'), act('SPLIT'), card('10'), card('9'), hole('2'), draw('8'), next(),
  // 5
  up('7'), first('2'), bet(200), second('8'), act('HIT'), card('10'), act('STAND'), hole('10'), next(),
  // 6
  up('3'), first('4'), bet(200), second('6'), act('HIT'), card('9'), act('STAND'), hole('3'), draw('2'), draw('3'), draw('2'), draw('6'), next(),
  // 7
  up('7'), first('8'), bet(500), second('8'), act('SPLIT'), card('10'), act('STAND'), card('Q'), act('STAND'), hole('K'),
];

export const RECORDED_MATCH_NETS: readonly number[] = [200, 1000, -500, 1000, 200, 0, 1000];
export const RECORDED_MATCH_FINAL_BANKROLL = 5900;
export const RECORDED_MATCH_UNDEALT = 6;
/** Unseen ranks at the end: A 2 3 4 5 6 7 8 9 10 J Q K */
export const RECORDED_MATCH_REMAINING: readonly number[] = [0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 2, 0, 2];
export const RECORDED_OPPONENT_SCORE = 5100;
