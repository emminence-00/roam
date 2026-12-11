import { localStore } from "./local";
import { createSupabaseStore, isSupabaseReachable } from "./supabase";
import type { StoreBackend, StoreKind } from "./types";

export * from "./types";

let activeStore: StoreBackend | null = null;
let probePromise: Promise<boolean> | null = null;
let lastProbeAt = 0;
const PROBE_TTL_MS = 15_000;

async function probe(): Promise<boolean> {
  const now = Date.now();
  if (now - lastProbeAt > PROBE_TTL_MS) {
    probePromise = isSupabaseReachable();
    lastProbeAt = now;
  }
  try {
    return await (probePromise ?? Promise.resolve(false));
  } catch {
    return false;
  }
}

/**
 * Returns the active persistence backend.
 *
 * Supabase is preferred, but a paused/unreachable project must not take the
 * whole product down, so Roam falls back to a local file store and surfaces
 * the active backend in the UI.
 */
export async function getStore(): Promise<StoreBackend> {
  if (activeStore) return activeStore;
  if (await probe()) {
    try {
      const { getSupabase } = await import("@/lib/supabase");
      activeStore = createSupabaseStore(getSupabase());
      return activeStore;
    } catch {
      // fall through to the local store
    }
  }
  activeStore = localStore;
  return activeStore;
}

/** Forces the next `getStore()` call to re-probe Supabase. */
export function invalidateStore(): void {
  activeStore = null;
  probePromise = null;
  lastProbeAt = 0;
}

export interface StoreInfo {
  kind: StoreKind;
  location: string;
  supabaseConfigured: boolean;
  supabaseReachable: boolean;
  warning: string | null;
}

/** Describes the active backend so the UI can warn the user. */
export async function getStoreInfo(): Promise<StoreInfo> {
  const store = await getStore();
  const reachable = await probe();
  const configured = Boolean(
    process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  );
  return {
    kind: store.kind,
    location: store.location,
    supabaseConfigured: configured,
    supabaseReachable: reachable,
    warning:
      store.kind === "local" && configured && !reachable
        ? "Supabase is configured but not reachable (paused project or offline). Roam is running on the local store — data stays in data/roam-db.json."
        : store.kind === "local"
          ? "No Supabase project reachable. Roam is running on the local store (data/roam-db.json)."
          : null,
  };
}
