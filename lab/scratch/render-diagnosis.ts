import { readFileSync, writeFileSync } from 'node:fs';
import { diagnosisMarkdown, type DiagnosisResult } from '../research/diagnose';
const dir = 'lab/evidence/diagnosis-discovery';
const result = JSON.parse(readFileSync(`${dir}/diagnosis.json`, 'utf8')) as DiagnosisResult;
writeFileSync(`${dir}/diagnosis.md`, diagnosisMarkdown(result));
console.log('wrote', `${dir}/diagnosis.md`, result.all.length, 'examples');
