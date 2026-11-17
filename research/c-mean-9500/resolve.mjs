import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
export async function resolve(specifier,context,next) {
 if(specifier.startsWith('.')&&context.parentURL){
  const url=new URL(specifier,context.parentURL);
  if(!existsSync(fileURLToPath(url))){
   for(const suffix of ['.ts','.tsx','/index.ts']){
    if(existsSync(fileURLToPath(url)+suffix))return next(specifier+suffix,context);
   }
  }
 }
 return next(specifier,context);
}
