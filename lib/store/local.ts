import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { QueryOptions, StoreBackend } from "./types";

type Row = Record<string, unknown>;

const DATA_DIR = process.env.ROAM_DATA_DIR ?? join(process.cwd(), "data");
const DB_FILE = join(DATA_DIR, "roam-db.json");

const EMPTY_DB: Record<string, Row[]> = {
  settings: [],
  runs: [],
  run_steps: [],
  tool_results: [],
  signals: [],
  patterns: [],
  experiments: [],
  metrics: [],
  lessons: [],
  angle_scores: [],
  messages: [],
  campaigns: [],
  assets: [],
  creatives: [],
  account_snapshots: [],
  creative_metrics: [],
  platform_connections: [],
  scheduled_posts: [],
};

let cache: Record<string, Row[]> | null = null;
let writeQueued = false;

function load(): Record<string, Row[]> {
  if (cache) return cache;
  try {
    if (existsSync(DB_FILE)) {
      const parsed = JSON.parse(readFileSync(DB_FILE, "utf8")) as Record<
        string,
        Row[]
      >;
      cache = { ...EMPTY_DB, ...parsed };
      return cache;
    }
  } catch {
    // Corrupt file: start clean rather than crashing the whole app.
  }
  cache = structuredClone(EMPTY_DB);
  return cache;
}

function persist() {
  if (writeQueued) return;
  writeQueued = true;
  queueMicrotask(() => {
    writeQueued = false;
    try {
      mkdirSync(dirname(DB_FILE), { recursive: true });
      const tmp = `${DB_FILE}.tmp`;
      writeFileSync(tmp, JSON.stringify(load(), null, 2));
      renameSync(tmp, DB_FILE);
    } catch {
      // Persistence is best effort; the in-memory copy still works.
    }
  });
}

function matches(row: Row, options: QueryOptions): boolean {
  for (const [column, value] of Object.entries(options.eq ?? {})) {
    if (row[column] !== value) return false;
  }
  for (const [column, value] of Object.entries(options.gte ?? {})) {
    const current = row[column];
    if (typeof current !== "string" || current < value) return false;
  }
  for (const [column, values] of Object.entries(options.in ?? {})) {
    if (!values.includes(row[column])) return false;
  }
  return true;
}

function sortRows(rows: Row[], order: QueryOptions["order"]): Row[] {
  if (!order?.length) return rows;
  return [...rows].sort((a, b) => {
    for (const { column, ascending } of order) {
      const av = a[column];
      const bv = b[column];
      if (av === bv) continue;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      const cmp = av < bv ? -1 : 1;
      return ascending ? cmp : -cmp;
    }
    return 0;
  });
}

/**
 * File-backed store used when Supabase is not reachable. It keeps the exact
 * same semantics as the Postgres backend for the subset of queries Roam runs.
 */
export const localStore: StoreBackend = {
  kind: "local",
  location: DB_FILE,

  async list<T extends object>(table: string, options: QueryOptions = {}): Promise<T[]> {
    const db = load();
    const rows = (db[table] ?? []).filter((row) => matches(row, options));
    const sorted = sortRows(rows, options.order);
    const limited =
      typeof options.limit === "number" ? sorted.slice(0, options.limit) : sorted;
    return structuredClone(limited) as T[];
  },

  async findOne<T extends object>(
    table: string,
    options: QueryOptions
  ): Promise<T | null> {
    const rows = await this.list<T>(table, { ...options, limit: 1 });
    return rows[0] ?? null;
  },

  async insert<T extends object>(
    table: string,
    row: T & Record<string, unknown>
  ): Promise<T> {
    const db = load();
    const rows = db[table] ?? (db[table] = []);
    const now = new Date().toISOString();
    const next = {
      id: row.id ?? crypto.randomUUID(),
      created_at: row.created_at ?? now,
      ...row,
    } as Row;
    rows.push(next);
    persist();
    return structuredClone(next) as T;
  },

  async update<T extends object>(
    table: string,
    id: string,
    patch: Partial<T>
  ): Promise<T> {
    const db = load();
    const rows = db[table] ?? [];
    const index = rows.findIndex((row) => row.id === id);
    if (index === -1) throw new Error(`No row with id ${id} in ${table}`);
    const next = { ...rows[index], ...patch, updated_at: new Date().toISOString() };
    rows[index] = next;
    persist();
    return structuredClone(next) as T;
  },

  async upsert<T extends object>(
    table: string,
    row: T & Record<string, unknown>,
    conflictKey: string
  ): Promise<T> {
    const db = load();
    const rows = db[table] ?? (db[table] = []);
    const key = row[conflictKey];
    const index = rows.findIndex((candidate) => candidate[conflictKey] === key);
    const now = new Date().toISOString();
    if (index === -1) {
      const next = {
        id: row.id ?? crypto.randomUUID(),
        created_at: row.created_at ?? now,
        ...row,
      } as Row;
      rows.push(next);
      persist();
      return structuredClone(next) as T;
    }
    const next = {
      ...rows[index],
      ...row,
      updated_at: now,
    };
    rows[index] = next;
    persist();
    return structuredClone(next) as T;
  },

  async remove(table: string, id: string): Promise<void> {
    const db = load();
    db[table] = (db[table] ?? []).filter((row) => row.id !== id);
    persist();
  },
};
