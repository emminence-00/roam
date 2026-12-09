import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { open, stat, unlink, type FileHandle } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { QueryOptions, StoreBackend } from "./types";

type Row = Record<string, unknown>;

const DATA_DIR = process.env.ROAM_DATA_DIR ?? join(process.cwd(), "data");
const DB_FILE = join(DATA_DIR, "roam-db.json");
const LOCK_FILE = `${DB_FILE}.lock`;

const EMPTY_DB: Record<string, Row[]> = {
  settings: [],
  runs: [],
  run_steps: [],
  tool_results: [],
  campaigns: [],
  assets: [],
  creatives: [],
  account_snapshots: [],
  creative_metrics: [],
  platform_connections: [],
  publishing_apps: [],
  scheduled_posts: [],
};

function load(): Record<string, Row[]> {
  try {
    if (existsSync(DB_FILE)) {
      const parsed = JSON.parse(readFileSync(DB_FILE, "utf8")) as Record<
        string,
        Row[]
      >;
      return { ...EMPTY_DB, ...parsed };
    }
  } catch {
    throw new Error(`Could not read local database at ${DB_FILE}`);
  }
  return structuredClone(EMPTY_DB);
}

function persist(db: Record<string, Row[]>) {
  mkdirSync(dirname(DB_FILE), { recursive: true });
  const tmp = `${DB_FILE}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(db, null, 2));
    renameSync(tmp, DB_FILE);
  } finally {
    if (existsSync(tmp)) {
      unlinkSync(tmp);
    }
  }
}

async function withDatabaseLock<T>(operation: () => T): Promise<T> {
  mkdirSync(dirname(DB_FILE), { recursive: true });
  const startedAt = Date.now();
  let lock: FileHandle | null = null;

  while (!lock) {
    try {
      lock = await open(LOCK_FILE, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;

      try {
        const info = await stat(LOCK_FILE);
        if (Date.now() - info.mtimeMs > 30_000) {
          await unlink(LOCK_FILE);
          continue;
        }
      } catch (statError) {
        if ((statError as NodeJS.ErrnoException).code !== "ENOENT") {
          throw statError;
        }
        continue;
      }

      if (Date.now() - startedAt > 15_000) {
        throw new Error("Timed out waiting for the local database lock.");
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  try {
    return operation();
  } finally {
    await lock.close();
    lock = null;
    await unlink(LOCK_FILE);
  }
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
    return withDatabaseLock(() => {
      const db = load();
      const rows = db[table] ?? (db[table] = []);
      const now = new Date().toISOString();
      const next = {
        id: row.id ?? crypto.randomUUID(),
        created_at: row.created_at ?? now,
        ...row,
      } as Row;
      rows.push(next);
      persist(db);
      return structuredClone(next) as T;
    });
  },

  async update<T extends object>(
    table: string,
    id: string,
    patch: Partial<T>
  ): Promise<T> {
    return withDatabaseLock(() => {
      const db = load();
      const rows = db[table] ?? [];
      const index = rows.findIndex((row) => row.id === id);
      if (index === -1) throw new Error(`No row with id ${id} in ${table}`);
      const next = { ...rows[index], ...patch, updated_at: new Date().toISOString() };
      rows[index] = next;
      persist(db);
      return structuredClone(next) as T;
    });
  },

  async upsert<T extends object>(
    table: string,
    row: T & Record<string, unknown>,
    conflictKey: string
  ): Promise<T> {
    return withDatabaseLock(() => {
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
        persist(db);
        return structuredClone(next) as T;
      }
      const next = {
        ...rows[index],
        ...row,
        updated_at: now,
      };
      rows[index] = next;
      persist(db);
      return structuredClone(next) as T;
    });
  },

  async remove(table: string, id: string): Promise<void> {
    await withDatabaseLock(() => {
      const db = load();
      db[table] = (db[table] ?? []).filter((row) => row.id !== id);
      persist(db);
    });
  },
};
