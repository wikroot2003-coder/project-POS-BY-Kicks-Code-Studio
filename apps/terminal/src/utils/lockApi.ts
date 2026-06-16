export type LockInfo = {
  tableId: string;
  sessionId: string;
  holder?: string | null;
  lockedAt: number;
  expiresAt: number;
};

type LockResponse =
  | { ok: true; lock: LockInfo }
  | { ok: false; error: string; lock?: LockInfo };

type LockListResponse =
  | { ok: true; locks: LockInfo[] }
  | { ok: false; error: string };

type LockPayload = {
  tableId: string;
  sessionId: string;
  holder?: string;
  ttlMs?: number;
};

const API_BASE = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env
  .VITE_API_BASE ?? "http://localhost:4001";

export const LOCK_TTL_MS = Number(
  (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env.VITE_LOCK_TTL_MS
) || 120000;

export const LOCK_HEARTBEAT_MS = Number(
  (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env.VITE_LOCK_HEARTBEAT_MS
) || 30000;

export const LOCK_POLL_MS = Number(
  (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env.VITE_LOCK_POLL_MS
) || 1000;

async function postJson(path: string, payload: LockPayload): Promise<LockResponse> {
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed", lock: data?.lock };
    }
    return { ok: true, lock: data.lock };
  } catch {
    return { ok: false, error: "network_error" };
  }
}

async function getJson(path: string): Promise<LockListResponse> {
  try {
    const res = await fetch(`${API_BASE}${path}`, { method: "GET" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed" };
    }
    return { ok: true, locks: data?.locks ?? [] };
  } catch {
    return { ok: false, error: "network_error" };
  }
}

export function acquireLock(payload: LockPayload) {
  return postJson("/locks/acquire", payload);
}

export function heartbeatLock(payload: LockPayload) {
  return postJson("/locks/heartbeat", payload);
}

export function getLocks() {
  return getJson("/locks");
}

export async function releaseLock(payload: LockPayload) {
  try {
    const res = await fetch(`${API_BASE}/locks/release`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function releaseLockBeacon(payload: LockPayload) {
  if (typeof navigator === "undefined") return false;
  const url = `${API_BASE}/locks/release`;
  try {
    const body = JSON.stringify(payload);
    let beaconOk = false;
    if (typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      beaconOk = navigator.sendBeacon(url, blob);
    }
    void fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true
    });
    return beaconOk;
  } catch {
    return false;
  }
}
