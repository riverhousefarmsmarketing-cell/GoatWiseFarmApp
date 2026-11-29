import type { SupabaseClient } from '@supabase/supabase-js';
import { enqueue } from '@/lib/outbox';
import type { Database } from '@/types/database';

type TableName = keyof Database['public']['Tables'];

// Shared "insert a row, or queue it if offline" used by the create mutations so
// a farmer's entry (milk, health, inspection, animal) survives a dead zone and
// syncs on reconnect. Online failures that are NOT network errors (e.g. a
// validation/constraint error) are re-thrown so they surface normally.

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function isNetworkError(e: unknown): boolean {
  const err = e as { name?: string; message?: string };
  const m = (err?.message || '').toLowerCase();
  return (
    err?.name === 'TypeError' ||
    m.includes('fetch') ||
    m.includes('network') ||
    m.includes('failed to')
  );
}

export interface CreateResult<T = Record<string, unknown>> {
  queued: boolean;
  data: T;
}

/**
 * Insert `payload` into `table`. If offline (or the request fails with a network
 * error), queue it to the outbox and return `{ queued: true }` with the payload
 * (carrying a client id, which doubles as the row PK for idempotent replay).
 * A non-network error is re-thrown for the caller to handle.
 */
export async function createOrQueue<T = Record<string, unknown>>(
  supabase: SupabaseClient<Database>,
  uid: string,
  table: TableName,
  payload: Record<string, unknown>,
  opts: { label?: string } = {}
): Promise<CreateResult<T>> {
  const id = (payload.id as string) || newId();
  const row = { ...payload, id };
  const label = opts.label || table;

  const queue = () => enqueue(uid, { id, table, payload: row, label, createdAt: Date.now() });

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    queue();
    return { queued: true, data: row as T };
  }

  try {
    const { data, error } = await supabase
      .from(table)
      .insert(row as never)
      .select()
      .single();
    if (error) throw error;
    return { queued: false, data: data as T };
  } catch (e) {
    if (isNetworkError(e)) {
      queue();
      return { queued: true, data: row as T };
    }
    throw e;
  }
}
