import type { MenuItem } from "../state/types";

export type MenuStore = {
  categories: string[];
  items: MenuItem[];
};

type MenuResponse =
  | { ok: true; menu: MenuStore }
  | { ok: false; error: string };

const API_BASE = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env
  .VITE_API_BASE ?? "http://localhost:4001";

export async function getMenuStore(): Promise<MenuResponse> {
  try {
    const res = await fetch(`${API_BASE}/menu`, { method: "GET" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed" };
    }
    return { ok: true, menu: data?.menu ?? { categories: [], items: [] } };
  } catch {
    return { ok: false, error: "network_error" };
  }
}

export async function saveMenuStore(menu: MenuStore): Promise<MenuResponse> {
  try {
    const res = await fetch(`${API_BASE}/menu`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ menu })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed" };
    }
    return { ok: true, menu: data?.menu ?? menu };
  } catch {
    return { ok: false, error: "network_error" };
  }
}
