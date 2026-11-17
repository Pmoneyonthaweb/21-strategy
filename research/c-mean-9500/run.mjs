import fs from 'node:fs';
import {engineSpec,REAL_RULES} from '../../scripts/engines.ts';
import {runSimulation,finalizeStats,RECORD_FIELDS,RECORD_SIZE} from '../../src/engine/simulator.ts';
const [kind='base',count='80',first='0',seed='19100001',out='/tmp/C-run.json']=process.argv.slice(2);
const changes={
 combined:{innerHoldsMaxPly:2,tieEpsilon:0,endgame:{maxCards:13,maxExpanded:80000,ponderExpanded:2000000,reductions:true},endgameTarget:undefined},
 deepCaps:{innerHoldsMaxPly:2,tieEpsilon:0,nodeBudget:32000,depthSchedule:[[10,99],[16,7],[24,6],[52,5]],endgameTarget:undefined},
 holds3:{innerHoldsMaxPly:3,endgameTarget:undefined},
 holdsDeep:{innerHoldsMaxPly:2,nodeBudget:16000,endgameTarget:undefined},
 holdsPrecise:{innerHoldsMaxPly:2,tieEpsilon:0,endgameTarget:undefined},
 holdsWide:{innerHoldsMaxPly:2,rootPruneKeep:8,rootPruneMargin:650,endgameTarget:undefined},
 streak:{chainChoice:true,streakShaping:.15,coverShaping:80,endgameTarget:undefined},
 resources:{bustPenalty:350,safetyLeaf:true,endgameTarget:undefined},
 clearValue:{leafFutureScale:.98,innerHoldsMaxPly:2,fourLowBonus:50,endgameTarget:undefined},
 holdCheap:{innerHoldsMaxPly:2,endgameTarget:undefined},
 holdDear:{innerHoldsMaxPly:2,endgameTarget:undefined},
 holdMid:{innerHoldsMaxPly:2,endgameTarget:undefined},
 holdBoth:{innerHoldsMaxPly:2,endgameTarget:undefined},
 base:{},mean:{endgameTarget:undefined},
 precise:{tieEpsilon:0,endgameTarget:undefined},
 wider:{rootPruneMargin:650,rootPruneKeep:8,endgameTarget:undefined},
 holds:{innerHoldsMaxPly:2,endgameTarget:undefined},
 deep:{nodeBudget:16000,endgameTarget:undefined},
 end13:{endgame:{maxCards:13,maxExpanded:80000,ponderExpanded:2000000,reductions:true},endgameTarget:undefined},
 patience:{fourLowBonus:70,fourMidBonus:30,leafFutureScale:.97,endgameTarget:undefined},
};
const spec=engineSpec('optimal@m=maze-lin-v2a');
if(!Object.hasOwn(changes,kind))throw Error(kind);
spec.search={...spec.search,...changes[kind]};
if(kind.startsWith('hold')&&['holdCheap','holdDear','holdMid','holdBoth'].includes(kind)){
 const factor={holdCheap:.75,holdDear:1.25,holdMid:.9,holdBoth:1.1}[kind];
 const weights=spec.model.weights.slice(), nf=spec.model.featureCount;
 for(let phase=0;phase<spec.model.phases;phase++)for(const feature of [9,10,11,12])
  weights[phase*nf+feature]*=factor;
 spec.model={...spec.model,name:'research-'+kind,weights};
}
const result=runSimulation({games:Number(count),seed:Number(seed),startIndex:Number(first),rules:REAL_RULES,keepRecords:true,...spec});
const stats=finalizeStats(result);
const stride=RECORD_SIZE;
const records=Array.from({length:Number(count)},(_,i)=>Object.fromEntries(RECORD_FIELDS.map((key,j)=>[key,result.records[i*stride+j]])));
fs.writeFileSync(out,JSON.stringify({kind,first:Number(first),seed:Number(seed),stats,records},null,2));
console.log(kind,stats.games,stats.meanScore,Math.round(stats.elapsedMs));
