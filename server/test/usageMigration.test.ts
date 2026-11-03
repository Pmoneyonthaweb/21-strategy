import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createTestDb } from './testDb';
import { MIGRATIONS_DIR } from '../src/db/pool';
it('conversion preserves pending and unspent active grants and gives expired accounts zero',async()=>{
  const db=await createTestDb();
  try{
    await db.pool.query('drop table app.hour_adjustments, app.usage_connections; alter table app.accounts drop column remaining_ms, drop column usage_updated_at, drop column usage_lease_until, drop column usage_version');
    for(const [username,pending,expires] of [['migration_pending',1,null],['migration_active',null,2],['migration_expired',null,-1],['migration_disabled',null,3]] as const){
      await db.pool.query(`insert into app.accounts(id,username,identity_email,role,plan_preset,duration_kind,activation_mode,pending_hours,activated_at,expires_at,enabled)
        values(gen_random_uuid(),$1,$1||'@example.invalid','customer','regular','custom','first_login',$2,case when $3::numeric is null then null else now()-interval '1 hour' end,case when $3::numeric is null then null else now()+$3::numeric*interval '1 hour' end,$4)`,[username,pending,expires,username!=='migration_disabled']);
    }
    await db.pool.query(readFileSync(path.join(MIGRATIONS_DIR,'0003_online_hours.sql'),'utf8'));
    const rows=(await db.pool.query('select username,remaining_ms,usage_lease_until from app.accounts order by username')).rows;
    const balances=new Map(rows.map(r=>[r.username,Number(r.remaining_ms)]));
    expect(balances.get('migration_pending')).toBe(3600000);
    expect(balances.get('migration_active')).toBeGreaterThan(7195000);
    expect(balances.get('migration_active')).toBeLessThanOrEqual(7200000);
    expect(balances.get('migration_expired')).toBe(0);
    expect(balances.get('migration_disabled')).toBeGreaterThan(10795000);
    expect(rows.every(r=>r.usage_lease_until===null)).toBe(true);
  }finally{await db.close();}
});
