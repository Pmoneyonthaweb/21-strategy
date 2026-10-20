/**
 * BLACKJACK ARENA – replay the recorded practice match through the engine: at every bet and every action, what the
 * engine would have chosen, what was chosen, and what the difference was worth (expected chips at that moment).
 *
 *   npx tsx scripts/blackjackCoach.ts            # the recorded match
 *   npx tsx scripts/blackjackCoach.ts match.json # an exported match document
 *
 * Expected values are per unit stake from the exact enumeration (no interactive budget) at the information state
 * the player had – never using cards revealed later.
 */
import { readFileSync } from 'node:fs';
import { RECORDED_MATCH_EVENTS } from '../src/blackjack/fixtures/recordedMatch';
import { applyEvent, initialMatch, normaliseMatch, type BjEvent } from '../src/blackjack/match';
import { requestFor } from '../src/blackjack/recommend';
import { evaluateBet, evaluateDecision } from '../src/blackjack/engine';
import { displayRank } from '../src/blackjack/cards';

const file = process.argv[2];
let events: readonly BjEvent[] = RECORDED_MATCH_EVENTS;
if (file) {
  const doc = normaliseMatch(JSON.parse(readFileSync(file, 'utf8')));
  if (!doc) throw new Error('not a match document');
  events = doc.events;
}

const first = events[0];
if (!first || first.type !== 'MATCH_START') throw new Error('no MATCH_START');
let s = initialMatch(first.rules, first.at);
const f1 = (x: number) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(3);
const f0 = (x: number) => (x >= 0 ? '+' : '−') + Math.abs(Math.round(x));
let lost = 0;
let betsAgree = 0;
let betsTotal = 0;
let actsAgree = 0;
let actsTotal = 0;
console.log('| hand | situation | you | engine | EV you | EV engine | chips lost |');
console.log('|---|---|---|---|---:|---:|---:|');
for (let i = 1; i < events.length; i++) {
  const e = events[i]!;
  if (e.type === 'BET') {
    const req = requestFor(s, { decision: 1e9, bet: 1e9 });
    if (req?.kind === 'bet') {
      const res = evaluateBet(req.input);
      const yours = res.stakes.find((x) => x.stake === e.stake);
      const best = res.stakes.find((x) => x.stake === res.best);
      const diff = (best?.ev ?? 0) - (yours?.ev ?? 0);
      lost += diff;
      betsTotal++;
      if (res.best === e.stake) betsAgree++;
      const up = s.round!.up!;
      const firstCard = s.round!.hands[0]!.cards[0]!;
      console.log(`| #${s.round!.index} | bet: your ${displayRank(firstCard)} vs ${displayRank(up)}, ${s.count.undealt} undealt | ${e.stake} | ${res.best} | ${f1(yours?.unitEv ?? 0)}/unit = ${f0(yours?.ev ?? 0)} | ${f1(best?.unitEv ?? 0)}/unit = ${f0(best?.ev ?? 0)} | ${diff > 0.5 ? f0(-diff) : '—'} |`);
    }
  } else if (e.type === 'ACTION') {
    const req = requestFor(s, { decision: 1e9, bet: 1e9 });
    if (req?.kind === 'decision') {
      const res = evaluateDecision(req.input);
      const yours = res.actions.find((a) => a.action === e.action);
      const best = res.actions.find((a) => a.action === res.best);
      const stake = s.round!.hands[s.round!.active]!.stake;
      const diff = ((best?.ev ?? 0) - (yours?.ev ?? 0)) * stake;
      lost += diff;
      actsTotal++;
      if (res.best === e.action) actsAgree++;
      const h = s.round!.hands[s.round!.active]!;
      console.log(`| #${s.round!.index} | ${h.cards.map(displayRank).join('+')} vs ${displayRank(s.round!.up!)}${s.round!.hands.length > 1 ? ` (hand ${s.round!.active + 1})` : ''} | ${e.action} | ${res.best} | ${f1(yours?.ev ?? 0)} | ${f1(best?.ev ?? 0)} | ${diff > 0.5 ? f0(-diff) : '—'} |`);
    }
  }
  s = applyEvent(s, e);
}
console.log('');
console.log(`Bets: engine agreed ${betsAgree}/${betsTotal} · actions: agreed ${actsAgree}/${actsTotal} · expected chips left on the table: ${Math.round(lost)} (final bankroll ${s.bankroll + s.committed})`);
console.log('Expected values are what each choice was worth at the time, from the exact enumeration of the remaining deck; the actual cards that followed are luck, not evidence.');
