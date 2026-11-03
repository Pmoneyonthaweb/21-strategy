/** The server bills the connection, so browser background-timer throttling never pauses an open tab. */
import { authStore } from './authStore';
import type { AccessState } from '../../shared/api';
import { presenceTabId } from './presence';
let active=false;
let controller:AbortController|null=null;
let retry:ReturnType<typeof setTimeout>|null=null;
let epoch=0;
async function connect(token:number):Promise<void>{
  if(!active || token!==epoch)return;
  const auth=authStore.get();
  if(auth.phase!=='signed_in' || auth.me?.account.role==='owner' || auth.me?.access.status!=='active')return;
  const current=new AbortController();controller=current;
  try{
    const response=await fetch('/api/presence/usage',{method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{'Content-Type':'application/json','X-Requested-With':'52private'},body:JSON.stringify({tabId:presenceTabId()}),signal:current.signal});
    if(!response.ok || !response.body){await authStore.refresh();return;}
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let pending='';
    while(active && token===epoch){
      const {done,value}=await reader.read();if(done)break;
      pending+=decoder.decode(value,{stream:true});
      let end:number;
      while((end=pending.indexOf('\n\n'))>=0){
        const chunk=pending.slice(0,end);pending=pending.slice(end+2);
        if(chunk.startsWith('data: ') && active && token===epoch)authStore.applyAccess(JSON.parse(chunk.slice(6)) as AccessState);
      }
      if(pending.length>65536)throw new Error('Invalid access stream');
    }
  }catch{/* Reconnect without inventing time: all deduction remains on the server. */}
  finally{
    current.abort();
    if(controller===current)controller=null;
    if(active && token===epoch)retry=setTimeout(()=>void connect(token),2000);
  }
}
const hide=()=>{controller?.abort();};
const show=()=>{if(active){if(retry)clearTimeout(retry);retry=null;controller?.abort();void connect(++epoch);}};
export function startUsage():void{
  if(active)return;active=true;
  window.addEventListener('pagehide',hide);
  window.addEventListener('pageshow',show);
  void connect(++epoch);
}
export function stopUsage():void{
  active=false;++epoch;controller?.abort();controller=null;
  if(retry)clearTimeout(retry);retry=null;
  window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);
}
