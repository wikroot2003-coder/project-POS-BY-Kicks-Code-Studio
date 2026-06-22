import type { Printer, PrinterKind, PrinterStatus } from "@pos/shared";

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

export async function getPrinters(): Promise<ApiResponse<{ printers: Printer[] }>> {
  return requestJson<{ printers: Printer[] }>("/printers", { method: "GET" });
}

export async function savePrinter(
  printer: { id?: string; name: string; ip: string; port: number; type?: PrinterKind; cols?: number }
): Promise<ApiResponse<{ printer: Printer }>> {
  return requestJson<{ printer: Printer }>("/printers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ printer })
  });
}

export type PrintKind = "kot" | "invoice" | "raw";

export async function sendPrint(
  printerId: string,
  kind: PrintKind,
  payload: unknown
): Promise<ApiResponse<{ bytes: number }>> {
  return requestJson<{ bytes: number }>("/print", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ printerId, kind, payload })
  });
}

export async function deletePrinter(id: string): Promise<ApiResponse<Record<string, never>>> {
  return requestJson(`/printers/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function getPrinterStatuses(): Promise<ApiResponse<{ statuses: Record<string, PrinterStatus> }>> {
  return requestJson<{ statuses: Record<string, PrinterStatus> }>("/printers/status", { method: "GET" });
}

export async function discoverPrinters(): Promise<ApiResponse<{ ips: string[] }>> {
  return requestJson<{ ips: string[] }>("/printers/discover", { method: "GET" });
}
