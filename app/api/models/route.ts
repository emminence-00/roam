import { NextResponse } from "next/server";
import { getModelRuntimeInfo } from "@/lib/llm";

export const dynamic = "force-dynamic";

/**
 * Catalog of every model Roam can talk to, the effective configuration and
 * which providers have credentials configured. Never returns key material.
 */
export async function GET() {
  try {
    const info = await getModelRuntimeInfo();
    return NextResponse.json(info);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load model catalog" },
      { status: 500 }
    );
  }
}
