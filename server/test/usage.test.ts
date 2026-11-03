import { closeUsageStreams } from '../src/http/routes/usage';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createHarness, type Harness, type Client } from './harness';
import { UsageRepo, USAGE_LEASE_MS } from '../src/db/usage';
import { accessState, accessStatus, remainingMs } from '../src/access/entitlement';
let h:Harness,owner:Client,ownerId:string;
beforeAll(async()=>{
  h=await createHarness({env:{ADMIN_MFA_REQUIRED:'false'}});
  const o=await h.createAccount({username:'hour_owner',role:'owner',activationMode:'immediate'});
  ownerId=o.id;owner=h.client();await owner.login(o.username,o.password);
});
afterEach(()=>{h.ctx.limiter.clear();vi.restoreAllMocks();});
afterAll(async()=>{await h.close();});
async function customer(name:string,hours=1){
  const user=await h.createAccount({username:name,durationKind:'custom',hours,activationMode:'immediate'});
  const cl=h.client();await cl.login(name,user.password);
  const session=(await h.repo.listLiveSessions(user.id))[0]!;
  return {...user,cl,session};
}
it('a granted hour does not expire offline, even after the old wall-clock date passes',async()=>{
  const u=await customer('paused_hours');
  const account=(await h.repo.getAccount(u.id))!;
  const later=new Date(Date.now()+7*86400000);
  expect(remainingMs(account,later)).toBe(3600000);
  expect(accessStatus(account,later)).toBe('active');
  expect(accessState(account,later).counting).toBe(false);
});
it('server ticks count background time, close pauses it, and reopen preserves the remainder',async()=>{
  const u=await customer('background_hours');let time=Date.now();
  const meter=new UsageRepo(h.db.pool,()=>new Date(time));
  const id=await meter.open(u.id,u.session.id,'background_tab');
  time+=10000;await meter.tick(u.id,id);
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(3590000);
  time+=10000;await meter.close(u.id,id);
  time+=7200000;
  expect(remainingMs((await h.repo.getAccount(u.id))!,new Date(time))).toBe(3580000);
  const next=await meter.open(u.id,u.session.id,'reopen_tab');
  time+=5000;await meter.close(u.id,next);
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(3575000);
});
it('simultaneous tabs and ticks consume one account clock; closing one keeps the other running',async()=>{
  const u=await customer('multiple_tabs');let time=Date.now();
  const meter=new UsageRepo(h.db.pool,()=>new Date(time));
  const first=await meter.open(u.id,u.session.id,'first_tab'),second=await meter.open(u.id,u.session.id,'second_tab');
  time+=10000;await Promise.all([meter.tick(u.id,first),meter.tick(u.id,second)]);
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(3590000);
  time+=5000;await meter.close(u.id,first);
  expect(accessState((await h.repo.getAccount(u.id))!,new Date(time)).counting).toBe(true);
  time+=5000;await meter.tick(u.id,second);
  time+=5000;await meter.close(u.id,second);
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(3575000);
});
it('a dead connection is capped at its lease, and a late close cannot close a replacement stream',async()=>{
  const u=await customer('lease_hours');let time=Date.now();
  const meter=new UsageRepo(h.db.pool,()=>new Date(time));
  const old=await meter.open(u.id,u.session.id,'same_tab');
  time+=300000;
  const next=await meter.open(u.id,u.session.id,'same_tab');
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(3600000-USAGE_LEASE_MS);
  time+=1000;await meter.close(u.id,old);
  expect(accessState((await h.repo.getAccount(u.id))!,new Date(time)).counting).toBe(true);
  time+=1000;await meter.close(u.id,next);
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(3600000-USAGE_LEASE_MS-2000);
});
it('zero is enforced, adding time restores access, and the balance never goes negative',async()=>{
  const u=await customer('zero_hours',0.01);let time=Date.now();
  const meter=new UsageRepo(h.db.pool,()=>new Date(time));
  const id=await meter.open(u.id,u.session.id,'zero_tab');
  time+=40000;expect(await meter.tick(u.id,id)).toBeNull();
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(0);
  expect((await u.cl.get('/api/me')).body['access']).toMatchObject({status:'expired',remainingMs:0});
  const added=await owner.post(`/api/admin/accounts/${u.id}/hours`,{deltaHours:0.5,idempotencyKey:'restore_zero_hours'});
  expect(added.status).toBe(200);expect((added.body['account'] as {access:string}).access).toBe('active');
});
it('add/remove are atomic and idempotent, fractional hours work, and a changed retry key is rejected',async()=>{
  const u=await customer('adjust_hours');
  const body={deltaHours:1,idempotencyKey:'concurrent_add_hours'};
  const replies=await Promise.all([owner.post(`/api/admin/accounts/${u.id}/hours`,body),owner.post(`/api/admin/accounts/${u.id}/hours`,body)]);
  expect(replies.map(r=>r.status)).toEqual([200,200]);
  expect(replies.filter(r=>r.body['applied'])).toHaveLength(1);
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(7200000);
  expect((await owner.post(`/api/admin/accounts/${u.id}/hours`,{...body,deltaHours:2})).status).toBe(409);
  await owner.post(`/api/admin/accounts/${u.id}/hours`,{deltaHours:-0.25,idempotencyKey:'fraction_remove_hours'});
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(6300000);
  await owner.post(`/api/admin/accounts/${u.id}/hours`,{deltaHours:-10,idempotencyKey:'remove_all_hours'});
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(0);
  expect((await u.cl.post(`/api/admin/accounts/${u.id}/hours`,body)).status).toBe(403);
  expect((await owner.post(`/api/admin/accounts/${ownerId}/hours`,body)).status).toBe(400);
});
it('pending grants can be edited before first login without starting their clock',async()=>{
  const u=await h.createAccount({username:'pending_hours',durationKind:'custom',hours:1});
  await owner.post(`/api/admin/accounts/${u.id}/hours`,{deltaHours:-0.5,idempotencyKey:'pending_remove_hours'});
  const waiting=(await h.repo.getAccount(u.id))!;
  expect(waiting.activated_at).toBeNull();expect(waiting.remaining_ms).toBe(1800000);
  await h.client().login(u.username,u.password);
  expect((await h.repo.getAccount(u.id))!.remaining_ms).toBe(1800000);
});
it('disable and logout settle the clock and prevent a revoked session from renewing it',async()=>{
  const u=await customer('logout_hours');
  const meter=new UsageRepo(h.db.pool);
  const id=await meter.open(u.id,u.session.id,'logout_tab');
  await h.db.pool.query("update app.accounts set usage_updated_at=clock_timestamp()-interval '10 seconds' where id=$1",[u.id]);
  await u.cl.post('/api/auth/logout');
  const paused=(await h.repo.getAccount(u.id))!;
  expect(paused.remaining_ms).toBeLessThanOrEqual(3590000);
  expect(paused.usage_lease_until).toBeNull();expect(await meter.tick(u.id,id)).toBeNull();
  await h.repo.updateAccount(u.id,{enabled:false});
  const disabled=(await h.repo.getAccount(u.id))!;
  expect(remainingMs(disabled,new Date(Date.now()+86400000))).toBe(disabled.remaining_ms);
});
it('delete requires an owner and exact username, revokes all sessions and cascades private account data',async()=>{
  const u=await customer('delete_hours');const other=h.client();await other.login(u.username,u.password);
  const second=(await h.repo.listLiveSessions(u.id)).find(s=>s.id!==u.session.id)!;
  const meter=new UsageRepo(h.db.pool);await meter.open(u.id,u.session.id,'delete_tab');
  await h.repo.heartbeat({accountId:u.id,sessionId:second.id,tabId:'delete_presence',visible:false,view:'game'});
  await h.db.pool.query("insert into app.games(account_id,game_id,revision,outcome,record) values($1,'delete_game_001',1,'IN_PROGRESS','{}')",[u.id]);
  expect((await u.cl.post(`/api/admin/accounts/${u.id}/delete`,{username:u.username})).status).toBe(403);
  expect((await owner.post(`/api/admin/accounts/${ownerId}/delete`,{username:'hour_owner'})).status).toBe(403);
  expect((await owner.post(`/api/admin/accounts/${u.id}/delete`,{username:'wrong'})).status).toBe(400);
  const result=await owner.post(`/api/admin/accounts/${u.id}/delete`,{username:u.username});expect(result.status).toBe(200);
  expect(await h.repo.getAccount(u.id)).toBeNull();
  expect((await u.cl.get('/api/me')).status).toBe(401);expect((await other.get('/api/me')).status).toBe(401);
  expect((await h.client().login(u.username,u.password)).status).toBe(401);
  for(const table of ['sessions','games','presence','usage_connections','hour_adjustments']){
    expect(Number((await h.db.pool.query(`select count(*) as n from app.${table} where account_id=$1`,[u.id])).rows[0].n)).toBe(0);
  }
  expect((await h.repo.listAudit({targetId:u.id})).some(a=>a.action==='account.delete')).toBe(true);
});
it('an Auth deletion failure leaves a disabled, signed-out account that can be safely retried',async()=>{
  const u=await customer('retry_delete_hours');
  vi.spyOn(h.auth,'deleteUser').mockRejectedValueOnce(new Error('provider down'));
  expect((await owner.post(`/api/admin/accounts/${u.id}/delete`,{username:u.username})).status).toBe(502);
  expect((await h.repo.getAccount(u.id))!.enabled).toBe(false);
  expect((await u.cl.get('/api/me')).status).toBe(401);
  expect((await owner.post(`/api/admin/accounts/${u.id}/delete`,{username:u.username})).status).toBe(200);
  expect(await h.repo.getAccount(u.id)).toBeNull();
});
it('the usage stream requires a session and CSRF protection, and engine calls require a running timer',async()=>{
  expect((await h.client().post('/api/presence/usage',{tabId:'anonymous_tab'})).status).toBe(401);
  const u=await customer('timer_security');
  const cookie=[...u.cl.jar].map(([k,v])=>`${k}=${v}`).join('; ');
  const csrf=await fetch(h.baseUrl+'/api/presence/usage',{method:'POST',headers:{cookie,'Content-Type':'application/json',origin:'https://wrong.example'},body:JSON.stringify({tabId:'wrong_origin'})});
  expect(csrf.status).toBe(403);
  const response=await fetch(h.baseUrl+'/api/engine/recommend',{method:'POST',headers:{cookie,'Content-Type':'application/json','X-Requested-With':'52private',origin:h.baseUrl},body:'{}'});
  expect(response.status).toBe(409);expect((await response.json()).code).toBe('ACCESS_TIMER_OFFLINE');
});

it('graceful server shutdown closes the stream and settles the last connected interval',async()=>{
  const u=await customer('shutdown_hours');
  const controller=new AbortController();
  try{
    const response=await fetch(h.baseUrl+'/api/presence/usage',{method:'POST',signal:controller.signal,headers:{cookie:[...u.cl.jar].map(([k,v])=>`${k}=${v}`).join('; '),'Content-Type':'application/json','X-Requested-With':'52private',origin:h.baseUrl},body:JSON.stringify({tabId:'shutdown_tab'})});
    expect(response.status).toBe(200);
    const reader=response.body!.getReader();await reader.read();
    await closeUsageStreams(h.ctx);
    const paused=(await h.repo.getAccount(u.id))!;
    expect(paused.usage_lease_until).toBeNull();
    expect(Number((await h.db.pool.query('select count(*) as n from app.usage_connections where account_id=$1',[u.id])).rows[0].n)).toBe(0);
    expect((await reader.read()).done).toBe(true);
  }finally{controller.abort();}
});
