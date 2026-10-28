// Independent audit of worker2's JSON checkpoints (no diagnostic helpers imported).
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');
const assert = require('assert').strict;
const dir = 'maze/results/worker2/';
const read = (f) => JSON.parse(fs.readFileSync(dir + f, 'utf8'));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const manifest = read('manifest.json'), summary = read('summary.json');
assert.equal(sha(JSON.stringify(manifest)), summary.manifestHash);
const selections = [], seen = new Set();
for (const file of fs.readdirSync('maze/data/gen-v4').filter(f => /^unit-\d{5}\.jsonl\.gz$/.test(f)).sort()) {
  const bytes = fs.readFileSync('maze/data/gen-v4/' + file);
  const samples = zlib.gunzipSync(bytes).toString().split('\n').filter(Boolean).map(JSON.parse).sort((a,b) => a.game-b.game || a.cardIndex-b.cardIndex);
  for (const s of samples) {
    const label = s.labels.find(l => l.kind === 'trunc-cv');
    if (s.game % 10 !== 7 || seen.has(s.game) || s.state.n < 13 || s.actions.length < 2 || !label || label.K !== 16 || label.H !== 6) continue;
    selections.push({id:s.id, hash:sha(JSON.stringify(s)), shardHash:sha(bytes), label}); seen.add(s.game);
    if (selections.length === 12) break;
  }
  if (selections.length === 12) break;
}
assert.equal(selections.length, 12);
const mean = a => a.reduce((s,x) => s+x, 0)/a.length;
function margin(rows, a, b) {
  const v = rows[a].map((x,i) => x-rows[b][i]), m=mean(v);
  const se=Math.sqrt(v.reduce((s,x)=>s+(x-m)**2,0)/(v.length-1)/v.length);
  return {mean:m, se, lower:m-1.96*se, upper:m+1.96*se};
}
const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-8, `${a} != ${b}`);
let disagreements=0, replicated=0;
for (let i=0; i<12; i++) {
  const p=manifest.decisions[i], chosen=selections[i];
  assert.equal(p.id,chosen.id); assert.equal(p.sampleSha256,chosen.hash); assert.equal(p.shardSha256,chosen.shardHash);
  const screen=read(`screen-${String(i).padStart(2,'0')}.json`);
  assert.equal(screen.manifestHash,summary.manifestHash); assert.equal(screen.id,p.id); assert.equal(screen.seed,p.screenSeed);
  assert.deepEqual(screen.result.h6.cv,chosen.label.returns);
  for (const kind of ['h6','full']) {
    const x=screen.result[kind]; assert.equal(x.cv.length,p.moves.length); assert.ok(x.cv.every(v=>v.length===16));
    const means=x.cv.map(mean); for(let j=0;j<means.length;j++) close(means[j],x.means[j]);
    assert.equal(means.indexOf(Math.max(...means)),x.best);
  }
  if (screen.result.h6.best === screen.result.full.best) continue;
  disagreements++;
  const check=read(`recheck-${String(i).padStart(2,'0')}.json`), listed=summary.checks.find(x=>x.index===i);
  assert.equal(check.id,p.id); assert.equal(check.seed,p.checkSeed); assert.equal(check.manifestHash,summary.manifestHash);
  const a=screen.result.full.best, b=screen.result.h6.best;
  const full=margin(check.result.full.cv,a,b), h6=margin(check.result.h6.cv,a,b);
  const residual=check.result.full.cv.map((row,j)=>row.map((x,k)=>x-check.result.h6.cv[j][k]));
  const tail=margin(residual,a,b);
  for(const [actual,recorded] of [[full,listed.full],[h6,listed.h6],[tail,listed.tailResidual]]) {
    close(actual.mean,recorded.mean); close(actual.se,recorded.se); close(actual.lower,recorded.normal95[0]); close(actual.upper,recorded.normal95[1]);
  }
  const ok=full.mean>=50 && full.lower>0; assert.equal(ok,listed.replicated); replicated+=Number(ok);
}
assert.equal(disagreements,summary.disagreementCount); assert.equal(replicated,summary.recheckReplicated);
assert.equal(summary.recheckCompleted,disagreements); assert.equal(summary.evidenceGate,replicated>=3 && replicated>=disagreements/2);
console.log(JSON.stringify({selection:'12 source-game positions and input hashes verified',storedH6:'all 12 reproduce exactly', disagreements,rechecks:disagreements,replicated,gate:summary.evidenceGate},null,2));
