/** Paired complete-game screen for the frozen independent-close candidate. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRng, deriveSeed, shuffledDeckIndices, rankAt } from '../../src/engine/cards';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';
import { STRATEGY_WEIGHTS } from '../../src/config/strategyWeights';
import { makeEvalContext } from '../../src/engine/boardEvaluator';
import { simulateGame, runSimulation, RECORD_FIELDS, RECORD_SIZE, type GameReplay } from '../../src/engine/simulator';
import { OPTIMAL_SIM_SEARCH, OPTIMAL_LIVE_SEARCH } from '../../src/engine/strategyEngineV2';
import { createOptimalRecommender } from '../../src/engine/optimalRecommender';
import { createSession, enterCard } from '../../src/engine/session';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import { moveHold, moveTarget } from '../../src/engine/compactGame';
import type { CardMove } from '../../src/types/game';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import type { ValueModelData } from '../../src/engine/valueModel';
const OUT='maze/results/independent-close-20261028';
const sha=(x:string)=>createHash('sha256').update(x).digest('hex');
const atomic=(p:string,x:unknown)=>{const t=p+'.tmp';writeFileSync(t,JSON.stringify(x,null,1)+'\n');renameSync(t,p)};
const read=<T>(p:string)=>JSON.parse(readFileSync(p,'utf8')) as T;
const arg=(k:string,d:string)=>process.argv.includes('--'+k)?process.argv[process.argv.indexOf('--'+k)+1]!:d;
const phase=arg('phase','decks');
const set=arg('set','dev') as 'dev'|'confirmation';
const seed={dev:10_200_001,confirmation:10_300_001} as const;
const size={dev:120,confirmation:1000} as const;
const base=STRATEGY_MODELS['maze-lin-v1c']!;
const candidate=read<ValueModelData>(OUT+'/candidate.json');
const candidateHash=sha(readFileSync(OUT+'/candidate.json','utf8'));
if(candidate.name!=='maze-lin-v1c-independent-close-20261028'||rulesVersion(GAME_RULES)!=='r130489e2')throw new Error('identity mismatch');
mkdirSync(OUT+'/games', {recursive:true});
type DeckFile={schema:string;seed:number;decks:{index:number;hash:string;ranks:number[]}[];setHash:string;candidateHash:string};
const deckPath=(s:string)=>OUT+'/games/'+s+'-decks.json';
const batchPath=(s:string,a:string,start:number)=>OUT+'/games/'+s+'-'+a+'-'+String(start).padStart(4,'0')+'.json';
function decks(s:'dev'|'confirmation'){
  const path=deckPath(s);
  const ds=Array.from({length:size[s]},(_,i)=>{
    const ranks=Array.from(shuffledDeckIndices(createRng(deriveSeed(seed[s],i)),GAME_RULES));
    return {index:i,hash:sha(ranks.join(',')),ranks};
  });
  const hashes=ds.map(x=>x.hash);
  if(new Set(hashes).size!==hashes.length)throw new Error('duplicate decks within set');
  const source=[OUT+'/train-selection.json',OUT+'/val-selection.json'].flatMap(p=>existsSync(p)?read<{rows:{deckHash:string}[]}>(p).rows.map(x=>x.deckHash):[]);
  if(hashes.some(x=>source.includes(x)))throw new Error('source/test deck overlap');
  const other=s==='dev'?'confirmation':'dev';
  if(existsSync(deckPath(other))){const o=read<DeckFile>(deckPath(other));if(hashes.some(x=>o.decks.some(y=>y.hash===x)))throw new Error('dev/confirmation deck overlap');}
  const record:DeckFile={schema:'independent-close-decks/1',seed:seed[s],decks:ds,setHash:sha(hashes.join(',')),candidateHash};
  if(existsSync(path)){const prior=read<DeckFile>(path);if(prior.setHash!==record.setHash||prior.candidateHash!==candidateHash)throw new Error('deck manifest changed');}
  else atomic(path,record);
  console.log(s,record.setHash,size[s]);
}
function play(s:'dev'|'confirmation'){
  const deck=read<DeckFile>(deckPath(s));
  if(deck.candidateHash!==candidateHash||deck.seed!==seed[s]||deck.decks.length!==size[s])throw new Error('deck identity mismatch');
  const ranks=deck.decks.map(x=>x.ranks);
  const first=Number(arg('start','0')),end=Number(arg('end',String(size[s])));
  if(!Number.isInteger(first)||!Number.isInteger(end)||first<0||first>=end||end>size[s]||first%10!==0||end%10!==0)throw new Error('invalid batch interval');
  for(let start=first;start<end;start+=10){
    for(const [arm,model] of [['B',base],['candidate',candidate]] as const){
      const path=batchPath(s,arm,start);
      if(existsSync(path)){
        const x=read<{candidateHash:string;deckSetHash:string;rows:unknown[]}>(path);
        if(x.candidateHash!==candidateHash||x.deckSetHash!==deck.setHash||x.rows.length!==Math.min(10,size[s]-start))throw new Error('batch mismatch '+path);
        continue;
      }
      const t0=performance.now();
      const acc=runSimulation({games:Math.min(10,size[s]-start),seed:seed[s],startIndex:start,decks:ranks,policy:'value-search',
        model,search:OPTIMAL_SIM_SEARCH,rules:GAME_RULES,keepRecords:true,keepReplays:true});
      const rows=acc.replays!.map((replay,i)=>({
        index:start+i,record:Object.fromEntries(RECORD_FIELDS.map((f,j)=>[f,acc.records![i*RECORD_SIZE+j]!])),replay
      }));
      atomic(path,{schema:'independent-close-games/1',arm,start,candidateHash,deckSetHash:deck.setHash,elapsedMs:performance.now()-t0,rows});
      console.log('played',s,arm,start,rows.length);
    }
  }
}
type GameRow={index:number;record:Record<string,number>;replay:GameReplay};
function rows(s:'dev'|'confirmation',arm:string){
  const out:GameRow[]=[];
  for(let start=0;start<size[s];start+=10){
    const p=batchPath(s,arm,start);if(!existsSync(p))throw new Error('missing '+p);
    const x=read<{rows:GameRow[];candidateHash:string}>(p);if(x.candidateHash!==candidateHash)throw new Error('candidate drift');
    out.push(...x.rows);
  }
  return out;
}
function verify(s:'dev'|'confirmation'){
  const ctx=makeEvalContext(STRATEGY_WEIGHTS,GAME_RULES);
  const results:{arm:string;index:number;score:number;avoidableBusts:number;ok:boolean}[]=[];
  for(const arm of ['B','candidate']){
    for(const row of rows(s,arm)){
      let k=0;
      const r=simulateGame(Uint8Array.from(row.replay.cards),()=>row.replay.moves[k++]!,ctx);
      let state=createInitialState(GAME_RULES),uiAvoidable=0;
      for(let i=0;i<row.replay.cards.length;i++){
        const rank=rankAt(row.replay.cards[i]! as never);
        const code=row.replay.moves[i]!;
        const hold=moveHold(code),target=moveTarget(code);
        const move:CardMove=hold<0?{type:'PLAY',column:target}:{type:'HOLD_AND_PLAY',holdColumn:hold,column:target};
        const result=applyCard(state,rank,move,{},GAME_RULES);
        if(!result.ok)throw new Error('UI illegal move '+arm+' '+row.index+' '+i+' '+result.error.message);
        if(result.state.bustsUsed>state.bustsUsed){
          let safe=false;
          for(let h=-1;h<GAME_RULES.columnCount;h++){
            for(let t=0;t<GAME_RULES.columnCount;t++){
              const alt:CardMove=h<0?{type:'PLAY',column:t}:{type:'HOLD_AND_PLAY',holdColumn:h,column:t};
              const trial=applyCard(state,rank,alt,{},GAME_RULES);
              if(trial.ok&&trial.state.bustsUsed===state.bustsUsed)safe=true;
            }
          }
          if(safe)uiAvoidable++;
        }
        state=result.state;
      }
      const ok=k===row.replay.moves.length&&r.score===row.record.score&&r.avoidableBusts===row.record.avoidableBusts&&Number(r.perfect)===row.record.perfect
        &&state.currentScore===r.score&&uiAvoidable===r.avoidableBusts&&Number(state.gameOverReason==='DECK_COMPLETE'&&state.bustsUsed===0)===row.record.perfect;
      results.push({arm,index:row.index,score:r.score,avoidableBusts:r.avoidableBusts,ok});
      if(!ok)throw new Error('replay mismatch '+arm+' '+row.index);
    }
  }
  atomic(OUT+'/games/'+s+'-verify.json',{schema:'independent-close-replay/1',checked:results.length,problems:results.filter(x=>!x.ok),results});
  console.log('verified',results.length);
}
const q=(v:number[],p:number)=>{const x=[...v].sort((a,b)=>a-b),i=(x.length-1)*p;return x[Math.floor(i)]!+(x[Math.ceil(i)]!-x[Math.floor(i)]!)*(i%1)};
function summarize(s:'dev'|'confirmation'){
  const b=rows(s,'B'),c=rows(s,'candidate');
  if(b.length!==size[s]||c.length!==size[s])throw new Error('incomplete games');
  if(b.some((x,i)=>x.index!==c[i]!.index))throw new Error('pair mismatch');
  const bs=b.map(x=>x.record.score),cs=c.map(x=>x.record.score),diff=cs.map((x,i)=>x-bs[i]!);
  const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/x.length;
  const rng=createRng(20261028),boots:number[]=[];
  for(let k=0;k<10000;k++){let v=0;for(let i=0;i<diff.length;i++)v+=diff[Math.floor(rng()*diff.length)]!;boots.push(v/diff.length);}
  const metrics=(v:GameRow[])=>({mean:mean(v.map(x=>x.record.score)),p10:q(v.map(x=>x.record.score),.1),
    below6000:v.filter(x=>x.record.score<6000).length,perfect:v.filter(x=>x.record.perfect===1).length,
    avoidableBusts:v.reduce((a,x)=>a+x.record.avoidableBusts,0),failed:v.reduce((a,x)=>a+x.record.failed,0),
    fallbacks:v.reduce((a,x)=>a+x.record.fallbacks,0)});
  const B=metrics(b),C=metrics(c),paired={mean:mean(diff),ci95:[q(boots,.025),q(boots,.975)],higher:diff.filter(x=>x>0).length,tied:diff.filter(x=>x===0).length,lower:diff.filter(x=>x<0).length};
  const summary={schema:'independent-close-summary/1',set:s,n:size[s],B,candidate:C,paired,bootstrap:{seed:20261028,reps:10000}};
  atomic(OUT+'/games/'+s+'-summary.json',summary);
  console.log(JSON.stringify(summary,null,2));
}
function latency(){
  const deck=read<DeckFile>(deckPath('dev'));
  const all:Record<string,unknown>={};
  for(const [arm,model] of [['B',base],['candidate',candidate]] as const){
    let errors=0;
    const rec=createOptimalRecommender({model,rules:GAME_RULES,search:OPTIMAL_LIVE_SEARCH,timeBudgetMs:28,precomputed:()=>null,onEngineError:()=>errors++});
    const samples:{game:number;card:number;ms:number;fallback:boolean}[]=[];
    for(let g=0;g<10;g++){
      let session=createSession(GAME_RULES);
      for(let i=0;i<52&&!session.game.gameOver;i++){
        const t0=performance.now();let recommendation:any;
        session=enterCard(session,rankAt(deck.decks[g]!.ranks[i]! as never),(state,card,context)=>{recommendation=rec(state,card,context);return recommendation;},{verify:true},GAME_RULES);
        if(session.lastError)throw new Error(session.lastError.message);
        samples.push({game:g,card:i,ms:performance.now()-t0,fallback:recommendation?.fellBack??false});
      }
    }
    const used=samples.slice(50),v=used.map(x=>x.ms);
    all[arm]={samples,warmupExcluded:50,p50:q(v,.5),p95:q(v,.95),p99:q(v,.99),max:Math.max(...v),errors,fallbacks:used.filter(x=>x.fallback).length};
  }
  atomic(OUT+'/games/dev-latency.json',{schema:'independent-close-latency/1',machine:process.platform,node:process.version,config:'OPTIMAL_LIVE_SEARCH 28ms no precomputed',...all});
  console.log(JSON.stringify({B:all.B,candidate:all.candidate},(k,v)=>k==='samples'?undefined:v,2));
}
if(phase==='decks')decks(set);
else if(phase==='play')play(set);
else if(phase==='verify')verify(set);
else if(phase==='summary')summarize(set);
else if(phase==='latency')latency();
else throw new Error('bad phase');
