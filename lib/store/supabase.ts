import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabase } from "@/lib/supabase";
import type { QueryOptions, StoreBackend } from "./types";

type Row = Record<string, unknown>;

function buildQuery(client: SupabaseClient, table: string, options: QueryOptions) {
  let query = client.from(table).select("*");
  for (const [column, value] of Object.entries(options.eq ?? {})) {
    query = query.eq(column, value as never);
  }
  for (const [column, value] of Object.entries(options.gte ?? {})) {
    query = query.gte(column, value);
  }
  for (const [column, values] of Object.entries(options.in ?? {})) {
    query = query.in(column, values as never[]);
  }
  for (const { column, ascending } of options.order ?? []) {
    query = query.order(column, { ascending });
  }
  if (typeof options.limit === "number") query = query.limit(options.limit);
  return query;
}

function toStoreError(context: string, error: { message: string } | null): Error {
  return new Error(`${context}: ${error?.message ?? "unknown Supabase error"}`);
}

export function createSupabaseStore(client: SupabaseClient): StoreBackend {
  return {
    kind: "supabase",
    location: "Postgres (Supabase)",

    async list<T extends object>(
      table: string,
      options: QueryOptions = {}
    ): Promise<T[]> {
      const { data, error } = await buildQuery(client, table, options);
      if (error) throw toStoreError(`Failed to list ${table}`, error);
      return (data ?? []) as T[];
    },

    async findOne<T extends object>(
      table: string,
      options: QueryOptions
    ): Promise<T | null> {
      const { data, error } = await buildQuery(client, table, {
        ...options,
        limit: 1,
      });
      if (error) throw toStoreError(`Failed to load ${table}`, error);
      return ((data ?? [])[0] as T) ?? null;
    },

    async insert<T extends object>(
      table: string,
      row: T & Record<string, unknown>
    ): Promise<T> {
      const { data, error } = await client
        .from(table)
        .insert(row as never)
        .select("*")
        .single();
      if (error || !data) throw toStoreError(`Failed to insert into ${table}`, error);
      return data as T;
    },

    async update<T extends object>(
      table: string,
      id: string,
      patch: Partial<T>
    ): Promise<T> {
      const { data, error } = await client
        .from(table)
        .update(patch as never)
        .eq("id", id)
        .select("*")
        .single();
      if (error || !data) throw toStoreError(`Failed to update ${table}`, error);
      return data as T;
    },

    async upsert<T extends object>(
      table: string,
      row: T & Record<string, unknown>,
      conflictKey: string
    ): Promise<T> {
      const { data, error } = await client
        .from(table)
        .upsert(row as never, { onConflict: conflictKey })
        .select("*")
        .single();
      if (error || !data) throw toStoreError(`Failed to upsert ${table}`, error);
      return data as T;
    },

    async remove(table: string, id: string): Promise<void> {
      const { error } = await client.from(table).delete().eq("id", id);
      if (error) throw toStoreError(`Failed to delete from ${table}`, error);
    },
  };
}

/**
 * Cheap reachability probe. A paused Supabase project fails DNS/TCP, which
 * surfaces here as a rejected fetch.
 */
export async function isSupabaseReachable(): Promise<boolean> {
  if (!process.env.SUPABASE_URL && !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return false;
  }
  try {
    const client = getSupabase();
    const { error } = await client.from("settings").select("id").limit(1);
    return !error;
  } catch {
    return false;
  }
}
