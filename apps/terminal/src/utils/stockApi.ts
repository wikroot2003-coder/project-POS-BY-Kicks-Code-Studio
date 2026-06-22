import type { StockMovement, StockMovementType, StockSnapshotItem } from "@pos/shared";

type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

const API_BASE = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env
  .VITE_API_BASE ?? "http://localhost:4001";

async function requestJson<T>(path: string, options?: RequestInit): Promise<ApiResponse<T>> {
  try {
    const res = await fetch(`${API_BASE}${path}`, options);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed" };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: "network_error" };
  }
}

export type StockMovementFilters = {
  from?: string;
  to?: string;
  menuId?: string;
  type?: StockMovementType;
  limit?: number;
};

export async function getStockMovements(
  filters?: StockMovementFilters
): Promise<ApiResponse<{ movements: StockMovement[] }>> {
  const params = new URLSearchParams();
  if (filters?.from) params.set("from", filters.from);
  if (filters?.to) params.set("to", filters.to);
  if (filters?.menuId) params.set("menuId", filters.menuId);
  if (filters?.type) params.set("type", filters.type);
  if (filters?.limit) params.set("limit", String(filters.limit));
  const query = params.toString() ? `?${params.toString()}` : "";
  return requestJson<{ movements: StockMovement[] }>(`/stock/movements${query}`, {
    method: "GET"
  });
}

export type StockMovementPayload = {
  menuId: string;
  type: StockMovementType;
  qty: number;
  reason?: string;
  reference?: string;
  performedBy?: string;
  unitCost?: number;
};

export async function recordStockMovement(
  payload: StockMovementPayload
): Promise<ApiResponse<{ movement: StockMovement; menu: { id: string; stock: number; soldOut?: boolean } }>> {
  return requestJson<{ movement: StockMovement; menu: { id: string; stock: number; soldOut?: boolean } }>(
    "/stock/movement",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }
  );
}

export type StockSnapshotKpi = {
  total: number;
  tracked: number;
  lowStock: number;
  soldOut: number;
  movementsToday: number;
  receivedToday: number;
  wastedToday: number;
  soldToday: number;
  inventoryValue: number;
  cogsToday: number;
  wasteValueToday: number;
  reorderCount: number;
};

export type SaleLine = { menuId: string; qty: number };

export async function recordSale(
  items: SaleLine[],
  performedBy: string,
  reference?: string
): Promise<ApiResponse<{ menu: { items: { id: string; stock: number; soldOut?: boolean }[] }; movements: StockMovement[] }>> {
  return requestJson("/stock/sale", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items, performedBy, reference })
  });
}

export async function getStockSnapshot(): Promise<ApiResponse<{
  items: StockSnapshotItem[];
  kpi: StockSnapshotKpi;
  generatedAt: number;
}>> {
  return requestJson<{ items: StockSnapshotItem[]; kpi: StockSnapshotKpi; generatedAt: number }>(
    "/stock/snapshot",
    { method: "GET" }
  );
}
