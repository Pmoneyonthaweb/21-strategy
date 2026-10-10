/** Journal entries without importing the research recorder (which pulls the engine presets into the bundle). */
import type { CardMove, Rank } from '../types/game';
import type { JournalEntry } from '../replay/schema';

export interface JournalInput {
  readonly type: JournalEntry['type'];
  readonly at: number | null;
  readonly moveIndex?: number | null;
  readonly card?: Rank | null;
  readonly move?: CardMove | null;
  readonly supersedes?: number | null;
  readonly note?: string | null;
}

export function journalEntry(id: number, input: JournalInput): JournalEntry {
  return {
    id,
    at: input.at,
    type: input.type,
    moveIndex: input.moveIndex ?? null,
    card: input.card ?? null,
    move: input.move ?? null,
    supersedes: input.supersedes ?? null,
    note: input.note ?? null,
  };
}
