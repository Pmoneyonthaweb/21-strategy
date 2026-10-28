const fs = require('fs');
const crypto = require('crypto');
const assert = require('assert').strict;
const dir = 'maze/results/worker3';
const read = (name) => JSON.parse(fs.readFileSync(`${dir}/${name}`, 'utf8'));
const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');
const manifest = read('manifest.json');
const manifestHash = sha(JSON.stringify(manifest));
const manifestFileSha256 = sha(fs.readFileSync(`${dir}/manifest.json`));
if (manifestFileSha256 !== 'cfd18227c3f46d4626e2b5971e9e92d146137012ac1842ad2409df8f17b95b50') throw new Error(`locked run manifest checksum mismatch: ${manifestFileSha256}`);
const estimateLedger = read('estimates.json');
assert.equal(estimateLedger.manifestHash, manifestHash);
assert.equal(estimateLedger.estimatesSha256, sha(JSON.stringify(estimateLedger.estimates)));
const estimates = new Map(estimateLedger.estimates.map((x) => [x.id, x]));
const mean = (xs) => xs.reduce((a, x) => a + x, 0) / xs.length;
const sampleSe = (xs) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const quantile = (sorted, p) => {
  if (!sorted.length) return null;
  const pos = p * (sorted.length - 1), lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};
function bootstrap(values, seed) {
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const means = new Array(manifest.bootstrapReplicates);
  for (let b = 0; b < means.length; b++) {
    let sum = 0;
    for (let j = 0; j < values.length; j++) sum += values[Math.floor(rng() * values.length)];
    means[b] = sum / values.length;
  }
  means.sort((x, y) => x - y);
  return { lower: quantile(means, 1 / 120), upper: quantile(means, 119 / 120) };
}
const stages = manifest.stages;
const rows = [];
for (const stage of stages) {
  const selected = manifest.selected[stage.name];
  const stateRows = [];
  for (const state of selected) {
    const estimate = estimates.get(state.id);
    assert.ok(estimate, `missing model estimate ${state.id}`);
    assert.equal(estimate.stateSha256, state.stateSha256);
    const byPhase = {};
    for (const phase of ['screen', 'recheck']) {
      const path = `${stage.name}-g${state.game}-${phase}.json`;
      if (!fs.existsSync(`${dir}/${path}`)) { byPhase[phase] = null; continue; }
      const c = read(path);
      const expectedK = phase === 'screen' ? manifest.screenK : manifest.recheckK;
      const expectedSeed = phase === 'screen' ? state.screenSeed : state.recheckSeed;
      assert.equal(c.manifestHash, manifestHash);
      assert.equal(c.id, state.id);
      assert.equal(c.stage, stage.name);
      assert.equal(c.k, expectedK);
      assert.equal(c.seed, expectedSeed);
      assert.equal(c.modelEstimate, estimate.modelEstimate);
      assert.equal(c.stateSha256, state.stateSha256);
      assert.equal(c.returns.length, expectedK);
      assert.equal(c.residuals.length, expectedK);
      c.returns.forEach((ret, i) => assert.ok(Math.abs(c.residuals[i] - (ret - estimate.modelEstimate)) < 1e-9));
      byPhase[phase] = { meanReturn: mean(c.returns), meanResidual: mean(c.residuals), se: sampleSe(c.residuals), elapsedMs: c.elapsedMs };
    }
    stateRows.push({ id: state.id, game: state.game, remaining: state.remaining, estimate: estimate.modelEstimate, screen: byPhase.screen, recheck: byPhase.recheck });
  }
  const phases = {};
  for (const phase of ['screen', 'recheck']) {
    const completeRows = stateRows.filter((x) => x[phase] !== null);
    const means = completeRows.map((x) => x[phase].meanResidual);
    const interval = means.length >= 2 ? bootstrap(means, manifest.bootstrapSeed) : { lower: null, upper: null };
    const avg = means.length ? mean(means) : null;
    phases[phase] = { nStates: means.length, K: phase === 'screen' ? manifest.screenK : manifest.recheckK,
      meanResidual: avg, clusterSe: means.length >= 2 ? sampleSe(means) : null, adjustedBootstrapInterval98_33: interval,
      meanReferenceReturn: completeRows.length ? mean(completeRows.map((x) => x[phase].meanReturn)) : null,
      totalContinuations: means.length * (phase === 'screen' ? manifest.screenK : manifest.recheckK) };
  }
  const s = phases.screen, r = phases.recheck;
  const sameSign = s.meanResidual !== null && r.meanResidual !== null && Math.sign(s.meanResidual) === Math.sign(r.meanResidual) && s.meanResidual !== 0;
  const passPhase = (p) => p.nStates === manifest.perStage && Math.abs(p.meanResidual) >= 100 && p.adjustedBootstrapInterval98_33.lower !== null && (p.meanResidual > 0 ? p.adjustedBootstrapInterval98_33.lower > 0 : p.adjustedBootstrapInterval98_33.upper < 0);
  const gate = sameSign && passPhase(s) && passPhase(r);
  rows.push({ stage: stage.name, cardIndex: stage.cardIndex, band: [stage.minN, stage.maxN], selectedStates: selected.length,
    underfilled: selected.length < manifest.perStage, phases, sameResidualSign: sameSign, meaningfulRepeatableErrorGate: gate, states: stateRows });
}
const runStatus = fs.existsSync(`${dir}/run-status.json`) ? read('run-status.json') : null;
const summary = { schema: 'maze-worker3-summary/1', manifestHash, bootstrap: { seed: manifest.bootstrapSeed, rng: 'repository Mulberry32 createRng', replicates: manifest.bootstrapReplicates, quantile: 'linear interpolation at p*(B-1)', adjustedCoverage: 0.9833333333333333 },
  capMs: manifest.capMs, elapsedMs: runStatus?.elapsedMs ?? rows.reduce((sum, s) => sum + ['screen', 'recheck'].reduce((z, phase) => z + s.states.reduce((t, x) => t + (x[phase]?.elapsedMs ?? 0), 0), 0), 0),
  complete: Boolean(runStatus?.complete), stages: rows, anyTrainingCorrectionEligibleForProposal: rows.some((x) => x.meaningfulRepeatableErrorGate),
  caveat: 'B-policy complete continuations are noisy, policy-dependent references, not an oracle; stage estimates are conditional on reaching fixed card indices; cluster bootstrap uses source games.' };
fs.writeFileSync(`${dir}/summary.json`, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ complete: summary.complete, elapsedMs: summary.elapsedMs, anyTrainingCorrectionEligibleForProposal: summary.anyTrainingCorrectionEligibleForProposal,
  stages: rows.map((x) => ({ stage: x.stage, n: x.selectedStates, screen: x.phases.screen, recheck: x.phases.recheck, gate: x.meaningfulRepeatableErrorGate })) }, null, 2));
