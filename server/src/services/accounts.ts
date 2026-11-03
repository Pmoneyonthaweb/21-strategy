/**
 * Account provisioning – the only code path that creates or changes credentials. Consistency rule: the Auth
 * user is created first; if the database row cannot be written the Auth user is deleted again (compensation),
 * so an account never exists in one store without the other. An Auth user without an account row cannot log
 * in anyway (the username lookup is the account table).
 */
import { randomBytes } from 'node:crypto';
import type { EngineId } from '../../../shared/api';
import { isEngineId } from '../../../shared/api';
import { durationHours } from '../access/entitlement';
import { identityEmail } from '../auth/provider';
import { generatePassword, passwordProblem } from '../auth/sessions';
import type { AccountRow, ActivationMode, DurationKind, Role } from '../db/repo';
import { engineRegistry } from '../engine/registry';
import { HttpError, RESERVED_USERNAMES, USERNAME, type ServerContext } from './context';

export interface CreateCustomerInput {
  readonly username: string;
  readonly password?: string | null;
  readonly role?: Role;
  readonly planPreset: string;
  /** Explicit engine set (Custom plans, or an override); default: the preset's engines. */
  readonly engineIds?: readonly string[] | null;
  readonly durationKind: DurationKind;
  readonly hours?: number | null;
  readonly activationMode: ActivationMode;
  readonly maxSessions?: number | null;
  readonly paymentRef?: string | null;
  readonly note?: string | null;
  /**
   * The Supabase Auth identity for this account (private; never shown to the customer, who logs in with the
   * username). Required when the server has no INTERNAL_IDENTITY_DOMAIN; otherwise an opaque address is generated.
   */
  readonly identityEmail?: string | null;
}

export interface CreatedCustomer {
  readonly account: AccountRow;
  readonly engines: EngineId[];
  /** Shown ONCE to the owner, never stored. */
  readonly password: string;
}

export function validateEngineIds(ids: readonly unknown[]): EngineId[] {
  const out: EngineId[] = [];
  const registry = engineRegistry();
  for (const id of ids) {
    if (!isEngineId(id)) throw new HttpError(400, 'INVALID_REQUEST', `unknown engine "${String(id)}"`);
    const def = registry[id];
    if (!def.available) throw new HttpError(400, 'ENGINE_UNAVAILABLE', `engine ${id} is not available and cannot be assigned: ${def.unavailableReason ?? 'unavailable'}`);
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

export function normaliseUsername(raw: string): string {
  const u = raw.trim().toLowerCase();
  if (!USERNAME.test(u)) throw new HttpError(400, 'INVALID_REQUEST', 'username: 3–32 characters, lowercase letters, digits, dot, dash or underscore, starting with a letter or digit');
  if (RESERVED_USERNAMES.has(u)) throw new HttpError(400, 'INVALID_REQUEST', 'that username is reserved');
  return u;
}

const IDENTITY_EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

/** The private Auth identity: the owner-supplied e-mail (normalised, unique) or a generated opaque address. */
async function resolveIdentity(ctx: ServerContext, requested: string | null): Promise<string> {
  const given = (requested ?? '').trim().toLowerCase();
  if (given) {
    if (!IDENTITY_EMAIL.test(given) || given.length > 254) throw new HttpError(400, 'INVALID_REQUEST', 'identity e-mail: not a valid e-mail address');
    if (await ctx.repo.getAccountByIdentityEmail(given)) throw new HttpError(409, 'CONFLICT', 'that identity e-mail is already used by another account');
    return given;
  }
  if (!ctx.config.identityDomain) throw new HttpError(400, 'INVALID_REQUEST', 'identity e-mail required: this server has no INTERNAL_IDENTITY_DOMAIN, so each account needs a real e-mail address as its private sign-in identity (the customer still logs in with the username)');
  return identityEmail(`u${randomBytes(16).toString('hex')}`, ctx.config.identityDomain);
}

/** Rename an account. The identity and sessions are untouched; the customer logs in with the new username next time. */
export async function changeUsername(ctx: ServerContext, accountId: string, requested: string, actorId: string | null): Promise<AccountRow> {
  const account = await ctx.repo.getAccount(accountId);
  if (!account) throw new HttpError(404, 'NOT_FOUND', 'no such account');
  const username = normaliseUsername(requested);
  if (username === account.username) return account;
  const taken = await ctx.repo.getAccountByUsername(username);
  if (taken && taken.id !== account.id) throw new HttpError(409, 'CONFLICT', 'that username is already taken');
  const updated = await ctx.repo.updateAccount(accountId, { username });
  await ctx.repo.audit(actorId, 'account.rename', accountId, { from: account.username, to: username });
  return updated!;
}

export async function createCustomer(ctx: ServerContext, input: CreateCustomerInput, actorId: string | null): Promise<CreatedCustomer> {
  const username = normaliseUsername(input.username);
  if (await ctx.repo.getAccountByUsername(username)) throw new HttpError(409, 'CONFLICT', 'that username is already taken');
  const preset = await ctx.repo.getPreset(input.planPreset);
  if (!preset) throw new HttpError(400, 'INVALID_REQUEST', 'unknown plan preset');
  const engines = validateEngineIds(input.engineIds ?? preset.engine_ids);
  const hours = durationHours(input.durationKind, input.hours ?? null);
  let password = input.password ?? '';
  if (password) {
    const problem = passwordProblem(password);
    if (problem) throw new HttpError(400, 'INVALID_REQUEST', `password: ${problem}`);
  } else {
    password = generatePassword();
  }
  const identity = await resolveIdentity(ctx, input.identityEmail ?? null);
  const { id } = await ctx.auth.createUser(identity, password);
  let account: AccountRow;
  try {
    account = await ctx.repo.createAccount({
      id,
      username,
      identityEmail: identity,
      role: input.role ?? 'customer',
      planPreset: preset.id,
      engineIds: engines,
      durationKind: input.durationKind,
      hours,
      activationMode: input.activationMode,
      maxSessions: input.maxSessions ?? null,
      paymentRef: input.paymentRef ?? null,
      note: input.note ?? null,
      createdBy: actorId,
    });
  } catch (error) {
    try {
      await ctx.auth.deleteUser(id);
    } catch (cleanupError) {
      ctx.log.error('account row failed AND the auth user could not be removed – orphaned auth identity', { authUserId: id, error: String(cleanupError) });
    }
    throw error;
  }
  await ctx.repo.audit(actorId, 'account.create', account.id, { username, planPreset: preset.id, engines, durationKind: input.durationKind, hours, activationMode: input.activationMode, role: account.role });
  return { account, engines, password };
}

/** Reset a password (generated unless one is given). The old sessions are revoked. */
export async function resetPassword(ctx: ServerContext, accountId: string, requested: string | null, actorId: string | null): Promise<string> {
  const account = await ctx.repo.getAccount(accountId);
  if (!account) throw new HttpError(404, 'NOT_FOUND', 'no such account');
  let password = requested ?? '';
  if (password) {
    const problem = passwordProblem(password);
    if (problem) throw new HttpError(400, 'INVALID_REQUEST', `password: ${problem}`);
  } else {
    password = generatePassword();
  }
  await ctx.auth.setPassword(account.id, password);
  await ctx.repo.revokeAllSessions(account.id, 'password reset');
  await ctx.repo.audit(actorId, 'account.password_reset', account.id, { generated: !requested });
  return password;
}


/** Disable and revoke first. An external Auth failure leaves a retryable, disabled account, never a usable orphan. */
export async function deleteCustomer(ctx: ServerContext, id: string, username: string, actorId: string): Promise<void> {
  const account=await ctx.repo.getAccount(id);
  if(!account)throw new HttpError(404,'NOT_FOUND','No such account');
  if(account.role==='owner'||account.id===actorId)throw new HttpError(403,'FORBIDDEN','Owner accounts cannot be deleted');
  if(account.username!==username)throw new HttpError(400,'INVALID_REQUEST','Type the exact username to confirm deletion');
  await ctx.repo.updateAccount(id,{enabled:false,disabledReason:'Deletion requested'});
  await ctx.repo.revokeAllSessions(id,'account deleted');
  await ctx.repo.audit(actorId,'account.delete_requested',id,{username});
  try { await ctx.auth.deleteUser(id); }
  catch { throw new HttpError(502,'INTERNAL','Account disabled and signed out. Authentication deletion failed; retry Delete account.'); }
  await ctx.repo.deleteAccount(id);
  await ctx.repo.audit(actorId,'account.delete',id,{username});
}
