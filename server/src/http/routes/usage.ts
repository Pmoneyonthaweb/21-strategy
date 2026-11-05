/** One authenticated response stream per open document, renewed by the server even in a background tab. */
import { Router } from 'express';
import { z } from 'zod';
import { UsageRepo, USAGE_TICK_MS } from '../../db/usage';
import { accessState } from '../../access/entitlement';
import type { ServerContext } from '../../services/context';
import { HttpError } from '../../services/context';
import { auth, requireSession, requireCsrf, rateLimited } from '../middleware';

const activeStreams=new WeakMap<ServerContext,Set<()=>Promise<void>>>();
export async function closeUsageStreams(ctx:ServerContext):Promise<void>{
  await Promise.allSettled([...(activeStreams.get(ctx)??[])].map(close=>close()));
}

export function usageRoutes(ctx: ServerContext): Router {
  const router=Router();
  router.post('/usage', requireSession, requireCsrf(ctx), rateLimited(ctx,(_req,res)=>`usage:${auth(res).session.id}`,30,60_000),async(req,res)=>{
    const parsed=z.object({tabId:z.string().regex(/^[A-Za-z0-9_-]{4,64}$/)}).safeParse(req.body);
    if(!parsed.success)throw new HttpError(400,'INVALID_REQUEST','Invalid tab');
    const a=auth(res), meter=new UsageRepo(ctx.repo.pool);
    const id=await meter.open(a.account.id,a.session.id,parsed.data.tabId);
    const record=async(action:string,details:Record<string,unknown>={})=>{
      try{
        await ctx.repo.audit(null,action,a.account.id,{sessionId:a.session.id,tabId:parsed.data.tabId,connectionId:id,...details});
      }catch(e){
        ctx.log.error('usage audit write failed',{accountId:a.account.id,action,message:String(e)});
      }
    };
    await record('usage.stream_opened');
    if(res.destroyed){
      await meter.close(a.account.id,id);
      const latest=await ctx.repo.getAccount(a.account.id);
      await record('usage.stream_closed',{reason:'response_destroyed_before_start',remainingMs:latest?.remaining_ms??null});
      return;
    }
    let stopped=false, ticking=false;
    let timer:ReturnType<typeof setInterval>|undefined;
    let lastSnapshotAt=Date.now();
    const streams=activeStreams.get(ctx)??new Set<()=>Promise<void>>();activeStreams.set(ctx,streams);
    let cleanup:Promise<void>|null=null;
    const stop=(reason='response_closed'):Promise<void>=>{
      if(stopped)return cleanup??Promise.resolve();
      stopped=true;
      if(timer)clearInterval(timer);
      cleanup=(async()=>{
        await meter.close(a.account.id,id);
        const latest=await ctx.repo.getAccount(a.account.id);
        await record('usage.stream_closed',{reason,closedAt:new Date().toISOString(),remainingMs:latest?.remaining_ms??null});
      })().finally(()=>streams.delete(stop));
      res.end();
      return cleanup;
    };
    streams.add(stop);
    res.on('close',()=>{void stop().catch(e=>ctx.log.error('usage close failed',{message:String(e)}));});
    res.setHeader('Content-Type','text/event-stream');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Accel-Buffering','no');
    res.setHeader('Connection','keep-alive');
    res.flushHeaders();
    const send=async()=>{
      if(stopped || ticking)return;
      ticking=true;
      try{
        const account=await meter.tick(a.account.id,id);
        if(stopped)return;
        if(!account){
          const latest=await ctx.repo.getAccount(a.account.id);
          if(latest)res.write(`data: ${JSON.stringify(accessState(latest,await ctx.repo.now()))}\n\n`);
          await stop('access_expired_or_connection_ended');return;
        }
        if(Date.now()-lastSnapshotAt>=60_000){
          lastSnapshotAt=Date.now();
          await record('usage.balance_snapshot',{remainingMs:account.remaining_ms,usageUpdatedAt:account.usage_updated_at.toISOString()});
        }
        // Backpressure means the client is no longer reading; don't retain a billable orphan indefinitely.
        if(!res.write(`data: ${JSON.stringify(accessState(account,await ctx.repo.now()))}\n\n`))await stop('client_backpressure');
      }catch(e){
        ctx.log.error('usage stream failed',{message:String(e)});
        await stop('stream_error').catch(()=>undefined);
      }
      finally{ticking=false;}
    };
    timer=setInterval(()=>void send(),USAGE_TICK_MS);
    timer.unref();
    await send();
  });
  return router;
}
