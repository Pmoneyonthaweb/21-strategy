/**
 * Fresh deck roles for the setup research round.
 *
 * These seeds are independent of the decision-lab roles and of every archived
 * run. The round keeps discovery, tuning and confirmation disjoint; the setup
 * runner writes the role and seed into every checkpoint manifest.
 */
import { ROLE_SEEDS } from './decks';

export const SETUP_SEEDS = Object.freeze({
  discovery: ROLE_SEEDS['setup-discovery'],
  tuning: ROLE_SEEDS['setup-tuning'],
  confirm: ROLE_SEEDS['setup-confirm'],
});

export type SetupRole = keyof typeof SETUP_SEEDS;
