import type { Zone } from "@pos/shared";

type ZoneType = "DINE_IN" | "TAKEAWAY";

export type ZoneRecord = {
  id: string;
  label: string;
  type: ZoneType;
};

export type TableRecord = {
  id: string;
  label: string;
  zoneId: Zone;
  seats: number;
};

type ZonesResponse =
  | { ok: true; zones: ZoneRecord[] }
  | { ok: false; error: string };

type TablesResponse =
  | { ok: true; tables: TableRecord[] }
  | { ok: false; error: string };

type ZoneResponse =
  | { ok: true; zone: ZoneRecord }
  | { ok: false; error: string };

type TableResponse =
  | { ok: true; table: TableRecord }
  | { ok: false; error: string };

type BulkResponse =
  | { ok: true; created: TableRecord[] }
  | { ok: false; error: string };

const API_BASE = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env
  .VITE_API_BASE ?? "http://localhost:4001";

async function getJson<T>(url: URL): Promise<T | null> {
  try {
    const res = await fetch(url, { method: "GET" });
    const data = await res.json().catch(() => null);
    if (!res.ok) return null;
    return data as T;
  } catch {
    return null;
  }
}

async function postJson<T>(path: string, payload: unknown): Promise<T | null> {
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) return null;
    return data as T;
  } catch {
    return null;
  }
}

async function deleteJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API_BASE}${path}`, { method: "DELETE" });
    const data = await res.json().catch(() => null);
    if (!res.ok) return null;
    return data as T;
  } catch {
    return null;
  }
}

export async function getZones(type?: ZoneType): Promise<ZonesResponse> {
  const url = new URL(`${API_BASE}/floor/zones`);
  if (type) url.searchParams.set("type", type);
  const data = await getJson<ZonesResponse>(url);
  if (!data) return { ok: false, error: "network_error" };
  return data;
}

export async function createZone(payload: ZoneRecord): Promise<ZoneResponse> {
  const data = await postJson<ZoneResponse>("/floor/zones", payload);
  if (!data) return { ok: false, error: "network_error" };
  return data;
}

export async function deleteZone(zoneId: string): Promise<ZonesResponse> {
  const data = await deleteJson<ZonesResponse>(`/floor/zones/${encodeURIComponent(zoneId)}`);
  if (!data) return { ok: false, error: "network_error" };
  return data;
}

export async function getTables(params?: { zoneId?: string; type?: ZoneType }): Promise<TablesResponse> {
  const url = new URL(`${API_BASE}/floor/tables`);
  if (params?.zoneId) url.searchParams.set("zoneId", params.zoneId);
  if (params?.type) url.searchParams.set("type", params.type);
  const data = await getJson<TablesResponse>(url);
  if (!data) return { ok: false, error: "network_error" };
  return data;
}

export async function upsertTable(table: TableRecord): Promise<TableResponse> {
  const data = await postJson<TableResponse>("/floor/tables", { table });
  if (!data) return { ok: false, error: "network_error" };
  return data;
}

export async function deleteTable(tableId: string): Promise<TablesResponse> {
  const data = await deleteJson<TablesResponse>(`/floor/tables/${encodeURIComponent(tableId)}`);
  if (!data) return { ok: false, error: "network_error" };
  return data;
}

export async function bulkCreateTables(payload: { zoneId: string; count: number; seats?: number }): Promise<BulkResponse> {
  const data = await postJson<BulkResponse>("/floor/tables/bulk", payload);
  if (!data) return { ok: false, error: "network_error" };
  return data;
}
