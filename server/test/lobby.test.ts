import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DENOMINATIONS, type LobbyMine, type LobbyMutation, type LobbySnapshot } from '../../shared/lobby';
import type { GameKind } from '../../shared/api';
import { createHarness, type Client, type Harness } from './harness';
import { migrate } from '../src/db/pool';

let h: Harness;
let counter = 0;
beforeAll(async () => { h = await createHarness(); });
afterAll(async () => { await h.close(); });
afterEach(() => { h.ctx.limiter.clear(); });
async function member() {
  const account = await h.createAccount({ username: `lobby${++counter}`, planPreset: 'custom', engineIds: ['engine_a', 'engine_c', 'engine_blitz'], activationMode: 'immediate' });
  const client = h.client();
  expect((await client.login(account.username, account.password)).status).toBe(200);
  return { ...account, client };
}
async function mine(c: Client) { return (await c.get('/api/lobby/mine')).body as unknown as LobbyMine; }
async function snapshot() { return (await h.client().get('/api/lobby')).body as unknown as LobbySnapshot; }
async function start(c: Client, game: GameKind, denomination: number, tabId = 'tab_test', allowOverlap = true) {
  return c.put('/api/lobby/playing', { game, denomination, tabId, revision: (await mine(c)).revision, allowOverlap });
}
async function clear() { await h.db.pool.query('delete from app.lobby_entries'); await h.db.pool.query('delete from app.presence'); }

describe('live player lobby', () => {
  it('uses additive, rerunnable migrations with RLS and public roles denied', async () => {
    expect((await migrate(h.db.pool)).applied).toEqual([]);
    const tables = await h.db.pool.query("select relname, relrowsecurity from pg_class where oid in ('app.lobby_profiles'::regclass,'app.lobby_entries'::regclass)");
    expect(tables.rows).toHaveLength(2);
    expect(tables.rows.every(r => r.relrowsecurity)).toBe(true);
  });

  it('accepts all twelve exact amounts and keeps games independent', async () => {
    await clear(); const a = await member();
    for (const d of DENOMINATIONS) expect((await start(a.client, 'triumph', d)).status).toBe(200);
    expect((await start(a.client, 'blitz', 1200)).status).toBe(200);
    let m = await mine(a.client);
    expect(m.games.sort()).toEqual(['blitz','triumph']);
    expect(m.entries).toEqual([{game:'blitz',denomination:1200},{game:'triumph',denomination:12000}]);
    expect((await a.client.post('/api/lobby/stop', { game:'triumph', revision:m.revision })).status).toBe(200);
    m = await mine(a.client);
    expect(m.entries).toEqual([{game:'blitz',denomination:1200}]);
    expect((await a.client.post('/api/lobby/stop', {game:null, revision:m.revision})).status).toBe(200);
    expect((await mine(a.client)).entries).toEqual([]);
  });

  it('rejects invalid amounts, unrecognized games, ownership fields, and anonymous or cross-origin writes', async () => {
    await clear(); const a = await member();
    const body = {game:'triumph',denomination:480,tabId:'tab_test',revision:(await mine(a.client)).revision};
    for (const denomination of [0, 1.2, 121, 480.1, -120, 120000, '480', null]) expect((await a.client.put('/api/lobby/playing', {...body, denomination})).status).toBe(400);
    expect((await a.client.put('/api/lobby/playing', {...body, denomination:undefined})).status).toBe(400);
    expect((await a.client.put('/api/lobby/playing', {...body, game:'solitaire'})).status).toBe(400);
    expect((await a.client.put('/api/lobby/playing', {...body, accountId:a.id})).status).toBe(400);
    expect((await h.client().put('/api/lobby/playing', body)).status).toBe(401);
    expect((await a.client.put('/api/lobby/playing', body, {origin:'https://other.example'})).status).toBe(403);
    expect((await a.client.put('/api/lobby/playing', body, {'x-requested-with':''})).status).toBe(403);
  });

  it('publishes only aliases and fresh status; anonymous reads never refresh presence', async () => {
    await clear(); const a = await member();
    await start(a.client, 'triumph', 480);
    const publicState = await snapshot();
    expect(publicState.players).toHaveLength(1);
    expect(publicState.players[0]!.alias).toMatch(/^Player-/);
    const text = JSON.stringify(publicState);
    for (const secret of [a.username, a.id, 'identity_email', 'session_id', 'lease_token', 'device_label', 'ip', 'adminPath']) expect(text).not.toContain(secret);
    const before = (await h.db.pool.query('select max(last_heartbeat_at) at from app.presence')).rows[0].at;
    const read = await h.client().get('/api/lobby');
    expect(read.headers.get('cache-control')).toBe('no-store');
    expect((await h.db.pool.query('select max(last_heartbeat_at) at from app.presence')).rows[0].at).toEqual(before);
    expect((await h.client().get('/api/lobby/mine')).status).toBe(401);
  });

  it('warns about other users in the same underlying game, with explicit override and live clearing', async () => {
    await clear(); const a = await member(), b = await member();
    await start(a.client, 'triumph', 480);
    const warning = await start(b.client, 'triumph', 480, 'tab_second', false);
    expect(warning.status).toBe(409);
    expect(warning.body.conflicts).toEqual([(await mine(a.client)).alias]);
    expect((await mine(b.client)).entries).toEqual([]);
    expect((await start(b.client,'triumph',480,'tab_second',true)).status).toBe(200);
    const occupied = (await snapshot()).players;
    expect(occupied.filter(p => p.games.some(g => g.game === 'triumph' && g.denomination === 480))).toHaveLength(2);
    expect((await start(a.client,'blitz',480,'tab_test',false)).status).toBe(200);
    expect((await start(b.client,'triumph',960,'tab_second',false)).status).toBe(200);
    expect((await snapshot()).players.find(p => p.alias === (warning.body.conflicts as string[])[0])!.games).toHaveLength(2);
    // Only your own matching entry is not an overlap.
    expect((await start(a.client,'triumph',480,'tab_test',false)).status).toBe(200);
  });

  it('handles near-simultaneous starts and serializes same-account edits without duplicate rows', async () => {
    await clear(); const a = await member(), b = await member();
    const results = await Promise.all([start(a.client,'triumph',180),start(b.client,'triumph',180)]);
    expect(results.map(r=>r.status)).toEqual([200,200]);
    expect((await snapshot()).players.filter(p => p.games.some(g=>g.denomination===180))).toHaveLength(2);
    const revision = (await mine(a.client)).revision;
    const edits = await Promise.all([a.client.put('/api/lobby/playing',{game:'triumph',denomination:240,tabId:'tab_one',revision,allowOverlap:true}),a.client.put('/api/lobby/playing',{game:'triumph',denomination:480,tabId:'tab_two',revision,allowOverlap:true})]);
    expect(edits.map(r=>r.status).sort()).toEqual([200,409]);
    expect(Number((await h.db.pool.query('select count(*) n from app.lobby_entries where account_id=$1',[a.id])).rows[0].n)).toBe(1);
  });

  it('expires lost game leases even when account presence remains online; renewal cannot resurrect them', async () => {
    await clear(); const a = await member();
    const result = (await start(a.client,'triumph',480)).body as unknown as LobbyMutation;
    const lease = result.lease!;
    await h.db.pool.query("update app.lobby_entries set refreshed_at = now() - interval '121 seconds' where account_id=$1",[a.id]);
    const renewed = await a.client.post('/api/lobby/heartbeat',{tabId:'tab_test',leases:[{game:lease.game,token:lease.token}]});
    expect(renewed.body.games).toEqual([]);
    expect((await mine(a.client)).entries).toEqual([]);
    expect((await snapshot()).players[0]!.games).toEqual([]);
    const b = await member();
    expect((await start(b.client,'triumph',480,'tab_other',false)).status).toBe(200);
  });

  it('rotates tokens and prevents delayed renewals/edits from reversing stop or changes in another tab', async () => {
    await clear(); const a = await member();
    const first = (await start(a.client,'triumph',480)).body as unknown as LobbyMutation;
    const second = (await start(a.client,'triumph',960,'tab_newer')).body as unknown as LobbyMutation;
    const renewOld = await a.client.post('/api/lobby/heartbeat',{tabId:'tab_test',leases:[{game:'triumph',token:first.lease!.token}]});
    expect(renewOld.body.games).toEqual([]);
    const renewOther = await a.client.post('/api/lobby/heartbeat',{tabId:'tab_test',leases:[{game:'triumph',token:second.lease!.token}]});
    expect(renewOther.body.games).toEqual([]);
    const renewCorrect = await a.client.post('/api/lobby/heartbeat',{tabId:'tab_newer',leases:[{game:'triumph',token:second.lease!.token}]});
    expect(renewCorrect.body.games).toEqual(['triumph']);
    await a.client.post('/api/lobby/stop',{game:'triumph',revision:second.mine.revision});
    expect((await a.client.post('/api/lobby/heartbeat',{tabId:'tab_newer',leases:[{game:'triumph',token:second.lease!.token}]})).body.games).toEqual([]);
    expect((await a.client.put('/api/lobby/playing',{game:'triumph',denomination:960,revision:first.mine.revision,tabId:'tab_test'})).status).toBe(409);
    expect((await mine(a.client)).entries).toEqual([]);
  });

  it('does not let another account renew or stop a member’s game', async () => {
    await clear(); const a = await member(), b = await member();
    const result = (await start(a.client,'triumph',480)).body as unknown as LobbyMutation;
    expect((await b.client.post('/api/lobby/heartbeat',{tabId:'tab_test',leases:[{game:'triumph',token:result.lease!.token}]})).body.games).toEqual([]);
    await b.client.post('/api/lobby/stop',{game:null,revision:(await mine(b.client)).revision});
    expect((await mine(a.client)).entries).toEqual([{game:'triumph',denomination:480}]);
  });

  it('aggregates tabs, clears a leaving tab’s game, and hides logout/disabled/expired/stale users', async () => {
    await clear(); const a = await member();
    await start(a.client,'triumph',480,'tab_first');
    await a.client.post('/api/presence/heartbeat',{tabId:'tab_still_here',visible:true,view:'lobby'});
    await a.client.post('/api/presence/leave',{tabId:'tab_first'});
    expect((await snapshot()).players).toHaveLength(1);
    expect((await snapshot()).players[0]!.games).toEqual([]);
    await start(a.client,'triumph',480,'tab_still_here');
    await h.db.pool.query('update app.accounts set enabled=false where id=$1',[a.id]);
    expect((await snapshot()).players).toEqual([]);
    expect((await start(a.client,'blitz',1200)).status).toBe(403);
    await h.db.pool.query("update app.accounts set enabled=true, remaining_ms=0, expires_at=now()-interval '1 second' where id=$1",[a.id]);
    expect((await snapshot()).players).toEqual([]);
    await h.db.pool.query("update app.accounts set remaining_ms=86400000, usage_updated_at=now(), expires_at=now()+interval '1 day' where id=$1",[a.id]);
    await h.db.pool.query("update app.presence set last_heartbeat_at=now()-interval '91 seconds' where account_id=$1",[a.id]);
    expect((await snapshot()).players).toEqual([]);
    await a.client.post('/api/presence/heartbeat',{tabId:'tab_still_here',visible:true,view:'lobby'});
    await a.client.post('/api/auth/logout');
    expect((await snapshot()).players).toEqual([]);
  });

  it('honors game entitlement revocation immediately', async () => {
    await clear(); const a = await member();
    await start(a.client,'blitz',1200);
    await h.repo.setEngines(a.id,['engine_a'],null);
    expect((await snapshot()).players[0]!.games).toEqual([]);
    expect((await start(a.client,'blitz',1200)).status).toBe(403);
  });

  it('supports explicit public nicknames without exposing private usernames', async () => {
    await clear(); const a = await member();
    const m = await mine(a.client);
    expect((await a.client.put('/api/lobby/profile',{alias:'Paris',revision:m.revision})).status).toBe(200);
    await start(a.client,'triumph',480);
    expect((await snapshot()).players[0]!.alias).toBe('Paris');
    expect(JSON.stringify(await snapshot())).not.toContain(a.username);
    const b = await member(), mb = await mine(b.client);
    expect((await b.client.put('/api/lobby/profile',{alias:'paris',revision:mb.revision})).status).toBe(409);
    expect((await b.client.put('/api/lobby/profile',{alias:'<script>alert(1)</script>',revision:mb.revision})).status).toBe(400);
    expect((await b.client.put('/api/lobby/profile',{alias:'Player B',revision:mb.revision,accountId:a.id})).status).toBe(400);
    expect((await h.client().put('/api/lobby/profile',{alias:'Someone',revision:0})).status).toBe(401);
  });
});
