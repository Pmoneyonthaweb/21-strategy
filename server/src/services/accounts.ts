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
  const identity = identityEmail(`u${randomBytes(16).toString('hex')}`, ctx.config.identityDomain);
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
