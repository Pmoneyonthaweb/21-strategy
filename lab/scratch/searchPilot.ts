/**
 * Discovery pilot for the compute round: measure how often production's
 * close-decision boost fires and how many nodes each arm uses, so the
 * fixed-allocation control can be frozen BEFORE the screening decks are touched.
 *
 * Pilot role: search-discovery (seed 2111040) — disjoint from search-tuning
 * (the screen) and search-confirm (reserved).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { playDeck } from '../research/play';
import { BASELINE, CLOSE_BOOST_4 } from '../research/candidates';
import { ROLE_SEEDS } from '../research/decks';
import { engineFor } from '../research/policy';

const DECKS = 20;
const seed = ROLE_SEEDS['search-discovery'];
const outDir = 'lab/evidence/search-pilot';
mkdirSync(outDir, { recursive: true });
const baseBudget = engineFor(BASELINE).search.nodeBudget;

interface ArmRow {
  id: string;
  decks: number;
  meanScore: number;
  meanNodesPerGame: number;
  meanNodesPerDecision: number;
  decisionsPerGame: number;
  boostsPerGame: number;
  boostShare: number;
  meanPolicyMsPerGame: number;
  meanRuntimeMsPerGame: number;
}

function run(spec: typeof BASELINE): ArmRow {
  let score = 0;
  let nodes = 0;
  let decisions = 0;
  let boosts = 0;
  let policyMs = 0;
  let runtimeMs = 0;
  for (let i = 0; i < DECKS; i++) {
    const r = playDeck(spec, seed, i, false);
    score += r.result.score;
    nodes += r.policyNodes;
    decisions += r.telemetry.decisions;
    boosts += r.telemetry.closeBoosts;
    policyMs += r.policyMs;
    runtimeMs += r.elapsedMs;
    if ((i + 1) % 5 === 0) console.log(`[pilot] ${spec.id} deck ${i + 1}/${DECKS}`);
  }
  return {
    id: spec.id,
    decks: DECKS,
    meanScore: score / DECKS,
    meanNodesPerGame: nodes / DECKS,
    meanNodesPerDecision: nodes / Math.max(1, decisions),
    decisionsPerGame: decisions / DECKS,
    boostsPerGame: boosts / DECKS,
    boostShare: boosts / Math.max(1, decisions),
    meanPolicyMsPerGame: policyMs / DECKS,
    meanRuntimeMsPerGame: runtimeMs / DECKS,
  };
}

const baseline = run(BASELINE);
const candidate = run(CLOSE_BOOST_4);
const p = candidate.boostShare;
// Baseline spends 2x on a boosted decision, the candidate 4x; the matched fixed
// arm gets the candidate's average budget with no boost.
const fixedBudget = Math.round(baseBudget * (1 + 3 * p));
const payload = {
  kind: 'compute-pilot',
  note:
    'Discovery-only pilot. The matched fixed node budget is derived here and frozen before the screen; ' +
    'screening decks (search-tuning) are not used.',
  role: 'search-discovery',
  seed,
  baseNodeBudget: baseBudget,
  confidence: engineFor(BASELINE).search.confidence ?? null,
  arms: [baseline, candidate],
  derivation: {
    boostShare: p,
    formula: 'fixedBudget = round(baseNodeBudget * (1 + 3 * boostShare))',
    fixedBudget,
  },
};
writeFileSync(join(outDir, 'pilot.json'), JSON.stringify(payload, null, 2) + '\n');
console.log(JSON.stringify(payload, null, 2));
