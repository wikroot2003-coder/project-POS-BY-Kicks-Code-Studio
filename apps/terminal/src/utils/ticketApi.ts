import type { Ticket } from "../state/types";

type TicketListResponse =
  | { ok: true; version: number; tickets: Record<string, Ticket> | null }
  | { ok: false; error: string };

type TicketAckResponse =
  | { ok: true; version: number }
  | { ok: false; error: string };

const API_BASE = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env
  .VITE_API_BASE ?? "http://localhost:4001";

export const TICKET_POLL_MS = Number(
  (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env.VITE_TICKET_POLL_MS
) || 1500;

export async function getTickets(since?: number): Promise<TicketListResponse> {
  try {
    const url = new URL(`${API_BASE}/tickets`);
    if (since) url.searchParams.set("since", String(since));
    const res = await fetch(url, { method: "GET" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed" };
    }
    return { ok: true, version: data?.version ?? 0, tickets: data?.tickets ?? null };
  } catch {
    return { ok: false, error: "network_error" };
  }
}

export async function upsertTicket(ticket: Ticket): Promise<TicketAckResponse> {
  try {
    const res = await fetch(`${API_BASE}/tickets/upsert`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed" };
    }
    return { ok: true, version: data?.version ?? 0 };
  } catch {
    return { ok: false, error: "network_error" };
  }
}

export async function deleteTicket(tableId: string): Promise<TicketAckResponse> {
  try {
    const res = await fetch(`${API_BASE}/tickets/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tableId })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed" };
    }
    return { ok: true, version: data?.version ?? 0 };
  } catch {
    return { ok: false, error: "network_error" };
  }
}
