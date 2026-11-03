/**
 * DEV_INMEMORY seed: an owner and a demo customer so the app can be driven locally without Supabase. Passwords come
 * from DEV_OWNER_PASSWORD / DEV_CUSTOMER_PASSWORD or are generated and printed ONCE to the log. Never runs in
 * production (DEV_INMEMORY is refused there).
 */
import { createCustomer } from './services/accounts';
import type { ServerContext } from './services/context';
import { engineRegistry } from './engine/registry';

export async function seedDev(ctx: ServerContext): Promise<void> {
  if (!ctx.config.inMemory) return;
  if ((await ctx.repo.countAccounts()) > 0) return;
  const engines = Object.values(engineRegistry())
    .filter((e) => e.available)
    .map((e) => e.id);
  const owner = await createCustomer(ctx, { username: process.env['DEV_OWNER_USERNAME'] ?? 'owner', password: process.env['DEV_OWNER_PASSWORD'] ?? null, role: 'owner', planPreset: 'custom', engineIds: engines, durationKind: 'custom', hours: 24 * 3650, activationMode: 'immediate', note: 'dev owner' }, null);
  const customer = await createCustomer(ctx, { username: process.env['DEV_CUSTOMER_USERNAME'] ?? 'demo', password: process.env['DEV_CUSTOMER_PASSWORD'] ?? null, planPreset: 'regular', durationKind: 'weekly', activationMode: 'immediate', note: 'dev customer' }, owner.account.id);
  await ctx.repo.setConfig('instagram', { handle: '@example', url: 'https://instagram.com/example' });
  ctx.log.warn('DEV seed accounts created (in-memory auth, local database)', {
    owner: owner.account.username,
    ownerPasswordShownOnce: owner.password,
    customer: customer.account.username,
    customerPasswordShownOnce: customer.password,
  });
}
