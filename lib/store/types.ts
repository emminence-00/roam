export type StoreKind = "supabase" | "local";

export interface QueryOptions {
  /** Exact-match filters (`col = value`). */
  eq?: Record<string, unknown>;
  /** `col >= value` filters, used for date ranges. */
  gte?: Record<string, string>;
  /** `col IN (...)` filters. */
  in?: Record<string, unknown[]>;
  /** Sort order, applied in array order. */
  order?: Array<{ column: string; ascending: boolean }>;
  limit?: number;
}

/**
 * Minimal persistence contract. `lib/db.ts` talks to this instead of the
 * Supabase client directly, so Roam keeps working when Supabase is paused
 * (local JSON backend) and moves to Postgres as soon as it is reachable.
 */
export interface StoreBackend {
  readonly kind: StoreKind;
  /** Human readable description of where the data lives. */
  readonly location: string;
  list<T extends object>(
    table: string,
    options?: QueryOptions
  ): Promise<T[]>;
  findOne<T extends object>(
    table: string,
    options: QueryOptions
  ): Promise<T | null>;
  insert<T extends object>(
    table: string,
    row: T & Record<string, unknown>
  ): Promise<T>;
  update<T extends object>(
    table: string,
    id: string,
    patch: Partial<T>
  ): Promise<T>;
  upsert<T extends object>(
    table: string,
    row: T & Record<string, unknown>,
    conflictKey: string
  ): Promise<T>;
  remove(table: string, id: string): Promise<void>;
}
