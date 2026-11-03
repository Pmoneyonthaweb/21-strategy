/** Display of the server-owned balance. Stops projecting at the connection's lease boundary. */
import { useEffect, useState } from 'react';
import { authStore, serverNow, useAuth } from '../authStore';
export function SubscriptionTimer({ compact = false }: { compact?: boolean }) {
  const {me}=useAuth();
  const access=me?.access;
  const [,tick]=useState(0);
  useEffect(()=>{const id=setInterval(()=>tick(n=>n+1),1000);return()=>clearInterval(id);},[]);
  const base=access?.remainingMs;
  const until=access?.countingUntil ? Date.parse(access.countingUntil) : 0;
  const elapsed=access?.counting ? Math.max(0,Math.min(serverNow(),until)-Date.parse(access.serverNow)) : 0;
  const left=Math.max(0,(base??0)-elapsed);
  useEffect(()=>{
    if(base===undefined || base===null || !access?.counting)return;
    const ms=Math.min(base,Math.max(0,until-Date.parse(access.serverNow)));
    const timer=setTimeout(()=>void authStore.refresh(),Math.max(250,ms-(serverNow()-Date.parse(access.serverNow))+250));
    return()=>clearTimeout(timer);
  },[base,access?.serverNow,access?.counting,until]);
  if(!me || me.account.role==='owner' || base===undefined || base===null)return null;
  const total=Math.floor(left/1000),h=Math.floor(total/3600),m=Math.floor(total%3600/60),s=total%60;
  const counting=!!access?.counting && serverNow()<until;
  return <div className={`sp-timer${left<3600000?' is-low':''}${compact?' is-compact':''}`} role="timer"
    aria-label={`Access remaining: ${h} hours, ${m} minutes, ${s} seconds${counting?'':'; paused'}`}
    title={counting?'Hours remaining — counts while this site is open, including background tabs':'Hours remaining — paused while disconnected'}>
    {[['Hours',h],['Minutes',m],['Seconds',s]].map(([label,value],i)=><span key={label} style={{display:'contents'}}>
      {i>0 && <span className="sp-timer__sep">:</span>}
      <span className="sp-timer__part"><b>{String(value).padStart(i===0?3:2,'0')}</b><small>{label}</small></span>
    </span>)}
  </div>;
}
