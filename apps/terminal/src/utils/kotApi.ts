import type { Kot } from "../state/types";

type KotListResponse =
  | { ok: true; kots: Kot[] }
  | { ok: false; error: string };

const API_BASE = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env
  .VITE_API_BASE ?? "http://localhost:4001";

export async function getKots(ids?: string[]): Promise<KotListResponse> {
  try {
    const url = new URL(`${API_BASE}/kots`);
    if (ids && ids.length) {
      url.searchParams.set("ids", ids.join(","));
    }
    const res = await fetch(url, { method: "GET" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed" };
    }
    return { ok: true, kots: data?.kots ?? [] };
  } catch {
    return { ok: false, error: "network_error" };
  }
}

export async function appendKots(kots: Kot[]): Promise<KotListResponse> {
  try {
    const res = await fetch(`${API_BASE}/kots`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kots })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed" };
    }
    return { ok: true, kots: data?.kots ?? [] };
  } catch {
    return { ok: false, error: "network_error" };
  }
}
