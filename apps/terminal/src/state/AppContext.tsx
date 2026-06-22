import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Zone, PrinterId, Printer } from "@pos/shared";
import type {
  AppState,
  AppSettings,
  Role,
  TableStatus,
  Ticket,
  OrderItem,
  Kot,
  OrderMode,
  MenuItem,
  Discount,
  OrderType,
  OrderHistoryEntry,
  OrderHistoryStatus,
  ActivityLogEntry,
  PrintNotice
} from "./types";
import type { MenuStore } from "../utils/menuApi";
import { STATUS, KOT_TYPE } from "./types";
import { makeId, now } from "../utils/helpers";
import { acquireLock, heartbeatLock, releaseLock, releaseLockBeacon, LOCK_HEARTBEAT_MS, LOCK_TTL_MS } from "../utils/lockApi";
import { deleteTicket, getTickets, TICKET_POLL_MS, upsertTicket } from "../utils/ticketApi";
import { getMenuStore, saveMenuStore } from "../utils/menuApi";
import { appendKots, getKots } from "../utils/kotApi";
import { verifyPin } from "../utils/staffApi";
import { getPrinters, sendPrint } from "../utils/printerApi";
import { recordSale, recordStockMovement } from "../utils/stockApi";

const MENU_POLL_MS = Number(
  (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env.VITE_MENU_POLL_MS
) || 2000;

const KOT_POLL_MS = Number(
  (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env.VITE_KOT_POLL_MS
) || 2000;

const RELEASE_RETRY_ATTEMPTS = 3;
const RELEASE_RETRY_DELAY_MS = 300;
const LOCK_STORAGE_KEY = "pos:terminal:activeLock";
const ORDER_HISTORY_STORAGE_KEY = "pos:terminal:orderHistory";
const ACTIVITY_LOG_STORAGE_KEY = "pos:terminal:activityLog";

type StoredLock = {
  tableId: string;
  sessionId: string;
  storedAt: number;
  pendingRelease?: boolean;
};

function wait(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function releaseLockWithRetry(payload: { tableId: string; sessionId: string }) {
  for (let attempt = 0; attempt < RELEASE_RETRY_ATTEMPTS; attempt += 1) {
    const ok = await releaseLock(payload);
    if (ok) return true;
    if (attempt < RELEASE_RETRY_ATTEMPTS - 1) {
      await wait(RELEASE_RETRY_DELAY_MS * (attempt + 1));
    }
  }
  return false;
}

function readStoredLock(): StoredLock | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LOCK_STORAGE_KEY)
      ?? window.sessionStorage.getItem(LOCK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLock>;
    if (!parsed || typeof parsed.tableId !== "string" || typeof parsed.sessionId !== "string") return null;
    const storedAt = typeof parsed.storedAt === "number" ? parsed.storedAt : 0;
    const pendingRelease = Boolean(parsed.pendingRelease);
    return { tableId: parsed.tableId, sessionId: parsed.sessionId, storedAt, pendingRelease };
  } catch {
    return null;
  }
}

function readStorage<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

function removeStorage(key: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

const ALL_ROLES: Role[] = ["SERVICE", "ORDER", "CASHIER", "TAKEAWAY", "SUPERVISOR", "OWNER"];

function mergeById<T extends { id: string }>(lists: T[][], stamp: (item: T) => number) {
  const map = new Map<string, T>();
  for (const list of lists) {
    for (const item of list) {
      if (!item || typeof item.id !== "string") continue;
      const existing = map.get(item.id);
      if (!existing) {
        map.set(item.id, item);
        continue;
      }
      const nextStamp = stamp(item);
      const prevStamp = stamp(existing);
      if (nextStamp >= prevStamp) {
        map.set(item.id, { ...existing, ...item });
      }
    }
  }
  return Array.from(map.values());
}

function loadOrderHistory() {
  const lists = [
    readStorage<OrderHistoryEntry[]>(ORDER_HISTORY_STORAGE_KEY, [])
  ];
  for (const role of ALL_ROLES) {
    lists.push(readStorage<OrderHistoryEntry[]>(`${ORDER_HISTORY_STORAGE_KEY}:${role}`, []));
  }
  const merged = mergeById(lists, (entry) => (
    entry.closedAt ?? entry.billedAt ?? entry.openedAt ?? 0
  ));
  for (const role of ALL_ROLES) {
    removeStorage(`${ORDER_HISTORY_STORAGE_KEY}:${role}`);
  }
  writeStorage(ORDER_HISTORY_STORAGE_KEY, merged);
  return merged.sort((a, b) => (
    (b.closedAt ?? b.billedAt ?? b.openedAt ?? 0) - (a.closedAt ?? a.billedAt ?? a.openedAt ?? 0)
  ));
}

function loadActivityLog() {
  const lists = [
    readStorage<ActivityLogEntry[]>(ACTIVITY_LOG_STORAGE_KEY, [])
  ];
  for (const role of ALL_ROLES) {
    lists.push(readStorage<ActivityLogEntry[]>(`${ACTIVITY_LOG_STORAGE_KEY}:${role}`, []));
  }
  const merged = mergeById(lists, (entry) => entry.createdAt ?? 0);
  for (const role of ALL_ROLES) {
    removeStorage(`${ACTIVITY_LOG_STORAGE_KEY}:${role}`);
  }
  writeStorage(ACTIVITY_LOG_STORAGE_KEY, merged);
  return merged.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
}

function parseStorageArray<T>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as T[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function areListsEqual<T>(a: T[], b: T[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function writeStoredLock(lock: StoredLock) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCK_STORAGE_KEY, JSON.stringify(lock));
  } catch {
    // ignore storage errors
  }
}

function clearStoredLock(match?: { tableId: string; sessionId: string }) {
  if (typeof window === "undefined") return;
  try {
    if (!match) {
      window.localStorage.removeItem(LOCK_STORAGE_KEY);
      window.sessionStorage.removeItem(LOCK_STORAGE_KEY);
      return;
    }
    const current = readStoredLock();
    if (!current) return;
    if (current.tableId === match.tableId && current.sessionId === match.sessionId) {
      window.localStorage.removeItem(LOCK_STORAGE_KEY);
      window.sessionStorage.removeItem(LOCK_STORAGE_KEY);
    }
  } catch {
    return;
  }
}

function areTicketsEqual(a: Ticket, b: Ticket) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergeTickets(
  current: Record<string, Ticket>,
  incoming: Record<string, Ticket>,
  keepTableId: string | null
) {
  let changed = false;
  const next: Record<string, Ticket> = {};

  for (const [tableId, ticket] of Object.entries(incoming)) {
    const currentTicket = current[tableId];
    if (keepTableId && tableId === keepTableId && currentTicket) {
      next[tableId] = currentTicket;
      continue;
    }

    if (currentTicket && areTicketsEqual(currentTicket, ticket)) {
      next[tableId] = currentTicket;
      continue;
    }

    next[tableId] = ticket;
    changed = true;
  }

  if (keepTableId && current[keepTableId] && !next[keepTableId]) {
    next[keepTableId] = current[keepTableId];
    changed = true;
  }

  for (const tableId of Object.keys(current)) {
    if (keepTableId && tableId === keepTableId) continue;
    if (!incoming[tableId]) {
      changed = true;
    }
  }

  return changed ? next : null;
}

function normalizeMenuItem(input: Partial<MenuItem>): MenuItem {
  const rawId = typeof input.id === "string" ? input.id.trim() : "";
  const priceInclVat = Number(input.priceInclVat);
  const stock = Number(input.stock);
  const lowStock = Number(input.lowStock);
  const image = typeof input.image === "string" && input.image.trim() ? input.image : "🍽️";
  const printerIds: PrinterId[] = Array.isArray(input.printerIds) ? input.printerIds : [];

  return {
    id: rawId || makeId("menu"),
    name: typeof input.name === "string" ? input.name.trim() : "",
    priceInclVat: Number.isFinite(priceInclVat) ? priceInclVat : 0,
    category: typeof input.category === "string" ? input.category.trim() : "",
    printerIds,
    desc: typeof input.desc === "string" ? input.desc : "",
    image,
    stockTracking: typeof input.stockTracking === "boolean" ? input.stockTracking : true,
    stock: Number.isFinite(stock) ? stock : 0,
    lowStock: Number.isFinite(lowStock) ? lowStock : 0,
    soldOut: Boolean(input.soldOut),
    modifiers: Array.isArray(input.modifiers) ? input.modifiers : []
  };
}

function normalizeMenuStore(store: MenuStore): MenuStore {
  const items = Array.isArray(store.items)
    ? store.items.map((item) => normalizeMenuItem(item)).filter((item) => item.name)
    : [];
  const categories = Array.isArray(store.categories)
    ? store.categories.map((category) => String(category).trim()).filter(Boolean)
    : [];
  const categorySet = new Set(categories);

  for (const item of items) {
    if (item.category && !categorySet.has(item.category)) {
      categorySet.add(item.category);
      categories.push(item.category);
    }
  }

  return { categories, items };
}

function areMenuStoresEqual(a: MenuStore, b: MenuStore) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function inferZoneFromTableId(tableId: string, fallback: Zone): Zone {
  const prefix = tableId.split("-")[0]?.trim();
  return prefix ? prefix : fallback;
}

function applyMenuStockChange(
  menuItems: MenuItem[],
  orderItems: OrderItem[],
  direction: "deduct" | "restock"
) {
  const changes = new Map<string, number>();
  for (const item of orderItems) {
    const menuId = item.menuId;
    if (!menuId) continue;
    changes.set(menuId, (changes.get(menuId) ?? 0) + item.qty);
  }
  if (changes.size === 0) {
    return { items: menuItems, changed: false };
  }
  const multiplier = direction === "deduct" ? -1 : 1;
  let changed = false;
  const items = menuItems.map((menuItem) => {
    const qty = changes.get(menuItem.id);
    if (!qty) return menuItem;
    if (menuItem.stockTracking === false) return menuItem;
    const currentStock = Number.isFinite(menuItem.stock) ? menuItem.stock : 0;
    const nextStock = Math.max(0, currentStock + multiplier * qty);
    const nextSoldOut = Boolean(menuItem.soldOut) || nextStock === 0;
    changed = true;
    return { ...menuItem, stock: nextStock, soldOut: nextSoldOut };
  });
  return { items: changed ? items : menuItems, changed };
}

function inferOrderTypeFromTicket(ticket: Ticket): OrderType {
  if (ticket.orderType === "TAKEAWAY") return "TAKEAWAY";
  if (ticket.orderType === "DINE_IN") return "DINE_IN";
  return ticket.zone === "OUT" ? "TAKEAWAY" : "DINE_IN";
}

function resolveOrderId(ticket: Ticket) {
  return ticket.orderId ?? `${ticket.tableId}-${ticket.openedAt}`;
}

function buildOrderHistoryEntry(
  ticket: Ticket,
  patch: {
    status?: OrderHistoryStatus;
    billedAt?: number;
    billedBy?: Role;
    closedAt?: number;
    voidReason?: string;
  }
): OrderHistoryEntry {
  return {
    id: resolveOrderId(ticket),
    tableId: ticket.tableId,
    zone: ticket.zone,
    orderType: inferOrderTypeFromTicket(ticket),
    openedAt: ticket.openedAt,
    openedBy: ticket.openedBy as Role | undefined,
    billedAt: patch.billedAt ?? ticket.billedAt,
    billedBy: (patch.billedBy ?? ticket.billedBy) as Role | undefined,
    closedAt: patch.closedAt,
    status: patch.status ?? "PAID",
    items: ticket.items,
    discount: ticket.discount,
    voidReason: patch.voidReason
  };
}

function upsertOrderHistory(
  history: OrderHistoryEntry[],
  entry: OrderHistoryEntry
) {
  const idx = history.findIndex((item) => item.id === entry.id);
  if (idx === -1) {
    return [entry, ...history];
  }
  const next = [...history];
  next[idx] = { ...next[idx], ...entry };
  return next;
}

function createInitialState(): AppState {
  return {
    screen: "login",
    sessionId: makeId("session"),
    orderMode: null,
    role: null,
    staffId: null,
    staffName: null,
    staffNickname: null,
    zone: "OUT",
    activeTable: null,
    viewOnly: false,
    tickets: {},
    kotHistory: [],
    previewKotIds: [],
    orderHistory: loadOrderHistory(),
    activityLog: loadActivityLog(),
    menuItems: [],
    menuCategories: [],
    menuLoading: false,
    menuError: "",
    settings: {
      storeName: "ร้านอาหาร",
      branchName: "สาขาหลัก",
      currency: "THB",
      vatRate: 7,
      serviceChargeRate: 0,
      autoPrintKot: true,
      autoPrintBill: false
    },
    printers: [],
    printNotices: []
  };
}

type PrintPayload = {
  header: string;
  tableId: string;
  zone: Zone;
  printerId: PrinterId;
  createdAt: number;
  seq: number;
  isReminder?: boolean;
  lines: { name: string; qty: number; modifiers: string[]; note: string }[];
};

type MoveResult = { ok: true } | { ok: false; error: string };

type Actions = {
  login: (pin: string) => Promise<void>;
  logout: () => void;
  chooseMode: (mode: OrderMode) => void;
  goModeSelect: () => void;
  goOrderMap: () => void;

  openZone: (zone: Zone) => void;
  openTable: (tableId: string, opts?: { viewOnly?: boolean }) => void;

  goTables: () => void;
  goZones: () => void;
  goTable: () => void;
  goMenu: () => void;
  goFollowUp: () => void;
  goKotPreview: (kotIds: string[]) => void;

  setTableStatus: (tableId: string, status: TableStatus) => void;
  moveTable: (targetTableId: string) => Promise<MoveResult>;

  addOrderItem: (payload: {
    menuId: string;
    name: string;
    qty: number;
    priceInclVat: number;
    printerIds: PrinterId[];
    modifiers: string[];
    note: string;
  }) => void;

  changeQtyDraft: (orderItemId: string, delta: number) => void;
  removeDraftItem: (orderItemId: string) => void;
  toggleServed: (orderItemId: string) => void;
  setTicketCustomer: (tableId: string, customer: { id: string; name: string; phone?: string } | null) => boolean;

  printKOT: (printerId: PrinterId, payload: PrintPayload) => void;
  fireDraftItems: () => void;
  sendToKitchen: () => void;
  createFollowUpKots: (selectedOrderItemIds: string[]) => void;

  setTicketDiscount: (tableId: string, discount: Discount | null) => boolean;

  setMenuStore: (menu: MenuStore) => void;

  updateSettings: (patch: Partial<AppSettings>) => void;

  deleteOrderHistory: (orderId: string) => boolean;
  voidOrder: (orderId: string, reason: string) => boolean;
  appendActivity: (payload: Omit<ActivityLogEntry, "id" | "createdAt"> & { createdAt?: number }) => void;

  printInvoice: (tableId: string) => Promise<{ ok: boolean; error?: string }>;
  dismissPrintNotice: (id: string) => void;
  recordStockAdjustment: (menuId: string, delta: number, reason?: string) => Promise<{ ok: boolean; error?: string }>;
};

const Ctx = createContext<{ state: AppState; actions: Actions } | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AppState>(() => createInitialState());
  const stateRef = useRef(state);
  const prevActiveRef = useRef<string | null>(null);
  const ticketVersionRef = useRef(0);
  const prevTicketsRef = useRef<Record<string, Ticket>>({});

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const stored = readStoredLock();
    if (!stored) return;
    if (stored.storedAt && Date.now() - stored.storedAt > LOCK_TTL_MS * 2) {
      clearStoredLock();
      return;
    }
    void releaseLockWithRetry({ tableId: stored.tableId, sessionId: stored.sessionId })
      .then((ok) => {
        if (ok) clearStoredLock(stored);
      });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePageHide = () => {
      const snapshot = stateRef.current;
      if (!snapshot.activeTable) return;
      const payload = { tableId: snapshot.activeTable, sessionId: snapshot.sessionId };
      writeStoredLock({ ...payload, storedAt: Date.now(), pendingRelease: true });
      releaseLockBeacon(payload);
    };
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("beforeunload", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("beforeunload", handlePageHide);
    };
  }, []);

  useEffect(() => {
    if (!state.activeTable || state.viewOnly) return;
    const current = readStoredLock();
    const pendingRelease = Boolean(
      current
      && current.tableId === state.activeTable
      && current.sessionId === state.sessionId
      && current.pendingRelease
    );
    writeStoredLock({
      tableId: state.activeTable,
      sessionId: state.sessionId,
      storedAt: Date.now(),
      pendingRelease
    });
  }, [state.activeTable, state.sessionId, state.viewOnly]);

  useEffect(() => {
    let alive = true;
    const loadMenu = async (opts?: { initial?: boolean }) => {
      const isInitial = Boolean(opts?.initial);
      if (isInitial) {
        setState((s) => ({ ...s, menuLoading: true, menuError: "" }));
      }
      const res = await getMenuStore();
      if (!alive) return;
      if (!res.ok) {
        if (isInitial) {
          setState((s) => ({ ...s, menuLoading: false, menuError: "โหลดเมนูไม่สำเร็จ" }));
        }
        return;
      }
      const normalized = normalizeMenuStore(res.menu);
      const current = normalizeMenuStore({
        items: stateRef.current.menuItems,
        categories: stateRef.current.menuCategories
      });
      const changed = !areMenuStoresEqual(current, normalized);
      if (changed || isInitial) {
        setState((s) => ({
          ...s,
          menuItems: normalized.items,
          menuCategories: normalized.categories,
          menuLoading: false,
          menuError: ""
        }));
      } else if (isInitial) {
        setState((s) => ({ ...s, menuLoading: false }));
      }
    };
    loadMenu({ initial: true });
    const id = setInterval(() => {
      void loadMenu();
    }, MENU_POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const loadKots = async () => {
      const res = await getKots();
      if (!alive || !res.ok) return;
      const current = stateRef.current.kotHistory;
      const next = res.kots;
      const same = current.length === next.length && current[0]?.id === next[0]?.id;
      if (!same) {
        setState((s) => ({ ...s, kotHistory: next }));
      }
    };
    loadKots();
    const id = setInterval(() => {
      void loadKots();
    }, KOT_POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const loadPrinters = async () => {
      const res = await getPrinters();
      if (!alive || !res.ok) return;
      setState((s) => {
        if (JSON.stringify(s.printers) === JSON.stringify(res.data.printers)) return s;
        return { ...s, printers: res.data.printers };
      });
    };
    void loadPrinters();
    const id = setInterval(() => void loadPrinters(), 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    const prev = prevActiveRef.current;
    if (prev && prev !== state.activeTable) {
      const payload = { tableId: prev, sessionId: state.sessionId };
      void releaseLockWithRetry(payload).then((ok) => {
        if (ok) clearStoredLock(payload);
      });
    }
    prevActiveRef.current = state.activeTable;
  }, [state.activeTable, state.sessionId]);

  useEffect(() => {
    if (!state.activeTable || state.viewOnly) return;
    const tableId = state.activeTable;
    const sessionId = state.sessionId;
    const tick = () => {
      void heartbeatLock({ tableId, sessionId, ttlMs: LOCK_TTL_MS });
      const current = readStoredLock();
      const pendingRelease = Boolean(
        current
        && current.tableId === tableId
        && current.sessionId === sessionId
        && current.pendingRelease
      );
      writeStoredLock({ tableId, sessionId, storedAt: Date.now(), pendingRelease });
    };
    tick();
    const id = setInterval(tick, LOCK_HEARTBEAT_MS);
    return () => clearInterval(id);
  }, [state.activeTable, state.sessionId]);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const res = await getTickets(ticketVersionRef.current);
      if (!alive || !res.ok) return;
      ticketVersionRef.current = res.version;
      if (!res.tickets) return;

      setState((s) => {
        const keepActive = Boolean(s.activeTable && !s.viewOnly);
        const nextTickets = mergeTickets(s.tickets, res.tickets ?? {}, keepActive ? s.activeTable : null);
        if (!nextTickets) return s;
        return { ...s, tickets: nextTickets };
      });
    };

    tick();
    const id = setInterval(tick, TICKET_POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    const prev = prevTicketsRef.current;
    const next = state.tickets;
    prevTicketsRef.current = next;

    for (const tableId of Object.keys(prev)) {
      if (!next[tableId]) {
        void deleteTicket(tableId);
      }
    }

    for (const [tableId, ticket] of Object.entries(next)) {
      const prevTicket = prev[tableId];
      if (!prevTicket || !areTicketsEqual(prevTicket, ticket)) {
        void upsertTicket(ticket);
      }
    }
  }, [state.tickets]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleStorage = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage) return;
      if (event.key === ORDER_HISTORY_STORAGE_KEY) {
        const next = parseStorageArray<OrderHistoryEntry>(event.newValue);
        setState((s) => (areListsEqual(s.orderHistory, next) ? s : { ...s, orderHistory: next }));
      }
      if (event.key === ACTIVITY_LOG_STORAGE_KEY) {
        const next = parseStorageArray<ActivityLogEntry>(event.newValue);
        setState((s) => (areListsEqual(s.activityLog, next) ? s : { ...s, activityLog: next }));
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  useEffect(() => {
    writeStorage(ORDER_HISTORY_STORAGE_KEY, state.orderHistory);
  }, [state.orderHistory]);

  useEffect(() => {
    writeStorage(ACTIVITY_LOG_STORAGE_KEY, state.activityLog);
  }, [state.activityLog]);

  const actions: Actions = useMemo(() => {
    const pushPrintNotice = (notice: Omit<PrintNotice, "id" | "createdAt">) => {
      const entry: PrintNotice = {
        id: makeId("pn"),
        createdAt: Date.now(),
        ...notice
      };
      setState((s) => ({ ...s, printNotices: [...s.printNotices.slice(-4), entry] }));
    };

    const printKOT: Actions["printKOT"] = (printerId, payload) => {
      if (!stateRef.current.settings.autoPrintKot) {
        console.log("[PRINT] skipped (autoPrintKot off)", printerId);
        return;
      }
      const printer = stateRef.current.printers.find((p) => p.id === printerId);
      const printerLabel = printer?.name ?? printerId;
      void sendPrint(printerId, "kot", {
        header: payload.header,
        tableId: payload.tableId,
        zone: payload.zone,
        seq: payload.seq,
        createdAt: payload.createdAt,
        isReminder: payload.isReminder ?? false,
        lines: payload.lines
      }).then((res) => {
        if (res.ok) {
          pushPrintNotice({ tone: "ok", message: `✓ ส่ง KOT → ${printerLabel}` });
        } else {
          pushPrintNotice({
            tone: "error",
            message: `พิมพ์ KOT ไม่สำเร็จ (${printerLabel}): ${res.error}`
          });
        }
      });
    };

    const printInvoice: Actions["printInvoice"] = async (tableId) => {
      const snapshot = stateRef.current;
      const ticket = snapshot.tickets[tableId];
      if (!ticket) {
        pushPrintNotice({ tone: "error", message: "ไม่พบข้อมูลออเดอร์ที่จะพิมพ์" });
        return { ok: false, error: "ticket_not_found" };
      }
      const cashier = snapshot.printers.find((p) => p.type === "cashier");
      const fallback = !cashier ? snapshot.printers.find((p) => p.type !== "kitchen") : null;
      const printer = cashier ?? fallback ?? snapshot.printers[0];
      if (!printer) {
        pushPrintNotice({ tone: "error", message: "ยังไม่ได้ตั้งค่าเครื่องพิมพ์แคชเชียร์" });
        return { ok: false, error: "no_printer" };
      }

      const vatRate = snapshot.settings.vatRate;
      const serviceChargeRate = snapshot.settings.serviceChargeRate;
      const totalInclVat = ticket.items.reduce((sum, it) => sum + it.priceInclVat * it.qty, 0);
      const factor = 1 + vatRate / 100;
      const baseBeforeDiscount = +(totalInclVat / factor).toFixed(2);
      let discountAmount = 0;
      if (ticket.discount) {
        const raw = ticket.discount.type === "percent"
          ? baseBeforeDiscount * (ticket.discount.value / 100)
          : ticket.discount.value;
        discountAmount = +Math.max(0, Math.min(baseBeforeDiscount, raw)).toFixed(2);
      }
      const baseAfterDiscount = +Math.max(0, baseBeforeDiscount - discountAmount).toFixed(2);
      const vat = +(baseAfterDiscount * (vatRate / 100)).toFixed(2);
      const serviceCharge = +(baseAfterDiscount * (serviceChargeRate / 100)).toFixed(2);
      const totalWithService = +(baseAfterDiscount + vat + serviceCharge).toFixed(2);

      const orderType: OrderType = ticket.orderType ?? (ticket.zone === "OUT" ? "TAKEAWAY" : "DINE_IN");
      const orderLabel = orderType === "TAKEAWAY" ? "คิว" : "โต๊ะ";

      const res = await sendPrint(printer.id, "invoice", {
        storeName: snapshot.settings.storeName,
        branchName: snapshot.settings.branchName,
        tableId: ticket.tableId,
        openedAt: ticket.openedAt,
        billedAt: ticket.billedAt ?? Date.now(),
        items: ticket.items.map((it) => ({
          name: it.name,
          qty: it.qty,
          priceInclVat: it.priceInclVat,
          modifiers: it.modifiers
        })),
        totals: { baseAfterDiscount, discountAmount, vat, serviceCharge, totalWithService },
        customer: ticket.customerName
          ? { name: ticket.customerName, phone: ticket.customerPhone }
          : null,
        vatRate,
        serviceChargeRate,
        staffName: snapshot.staffName ?? snapshot.staffNickname ?? snapshot.role ?? "-",
        orderLabel
      });

      if (res.ok) {
        pushPrintNotice({ tone: "ok", message: `✓ พิมพ์ใบเสร็จ → ${printer.name}` });
        return { ok: true };
      }
      pushPrintNotice({ tone: "error", message: `พิมพ์ใบเสร็จไม่สำเร็จ: ${res.error}` });
      return { ok: false, error: res.error };
    };

    const dismissPrintNotice: Actions["dismissPrintNotice"] = (id) => {
      setState((s) => ({ ...s, printNotices: s.printNotices.filter((n) => n.id !== id) }));
    };

    const setMenuStore: Actions["setMenuStore"] = (menu) => {
      const normalized = normalizeMenuStore(menu);
      setState((s) => ({
        ...s,
        menuItems: normalized.items,
        menuCategories: normalized.categories,
        menuLoading: false,
        menuError: ""
      }));
      void saveMenuStore(normalized);
    };

    const appendActivity = (payload: Omit<ActivityLogEntry, "id" | "createdAt"> & { createdAt?: number }) => {
      const createdAt = payload.createdAt ?? now();
      const id = makeId("act");
      setState((s) => {
        const entry: ActivityLogEntry = { id, createdAt, ...payload };
        return { ...s, activityLog: [entry, ...s.activityLog] };
      });
    };

    const ensureEditable = () => {
      if (stateRef.current.viewOnly) {
        alert("โหมดดูอย่างเดียว");
        return false;
      }
      return true;
    };

    const moveTable: Actions["moveTable"] = async (targetTableId) => {
      if (!ensureEditable()) return { ok: false, error: "โหมดดูอย่างเดียว" };
      const target = targetTableId.trim();
      const snapshot = stateRef.current;
      const sourceId = snapshot.activeTable;
      if (!sourceId) return { ok: false, error: "ยังไม่ได้เลือกโต๊ะ" };
      if (!target) return { ok: false, error: "กรุณาระบุหมายเลขโต๊ะปลายทาง" };
      if (target === sourceId) return { ok: false, error: "โต๊ะปลายทางต้องต่างจากโต๊ะเดิม" };
      if (snapshot.tickets[target]) return { ok: false, error: "โต๊ะปลายทางมีออเดอร์อยู่แล้ว" };

      const res = await acquireLock({
        tableId: target,
        sessionId: snapshot.sessionId,
        holder: snapshot.role ?? undefined,
        ttlMs: LOCK_TTL_MS
      });

      if (!res.ok || !res.lock) {
        if (res.lock) {
          const holder = res.lock.holder ? ` (${res.lock.holder})` : "";
          return { ok: false, error: `โต๊ะปลายทางกำลังถูกใช้งานอยู่${holder}` };
        }
        return { ok: false, error: "เชื่อมต่อระบบล็อกไม่สำเร็จ" };
      }

      const lock = res.lock;
      let moved = false;
      setState((s) => {
        if (s.activeTable !== sourceId) return s;
        const current = s.tickets[sourceId];
        if (!current || s.tickets[target]) return s;
        moved = true;
        const nextTickets = { ...s.tickets };
        delete nextTickets[sourceId];
        const zoneFallback = current.zone ?? s.zone;
        const nextTicket: Ticket = {
          ...current,
          tableId: target,
          zone: inferZoneFromTableId(target, zoneFallback),
          lockedBy: lock.sessionId,
          lockedAt: lock.lockedAt
        };
        return {
          ...s,
          tickets: { ...nextTickets, [target]: nextTicket },
          activeTable: target,
          viewOnly: false,
          screen: "table"
        };
      });

      if (!moved) {
        void releaseLockWithRetry({ tableId: target, sessionId: lock.sessionId });
        return { ok: false, error: "ไม่สามารถย้ายโต๊ะได้ กรุณาลองใหม่" };
      }

      writeStoredLock({
        tableId: target,
        sessionId: lock.sessionId,
        storedAt: Date.now(),
        pendingRelease: false
      });

      const releasePayload = { tableId: sourceId, sessionId: snapshot.sessionId };
      void releaseLockWithRetry(releasePayload).then((ok) => {
        if (ok) clearStoredLock(releasePayload);
      });

      return { ok: true };
    };

    const setTicketDiscount: Actions["setTicketDiscount"] = (tableId, discount) => {
      if (!ensureEditable()) return false;
      let updated = false;
      setState((s) => {
        const current = s.tickets[tableId];
        if (!current) return s;
        updated = true;
        const nextTicket = { ...current };
        if (!discount) {
          delete nextTicket.discount;
        } else {
          nextTicket.discount = discount;
        }
        return { ...s, tickets: { ...s.tickets, [tableId]: nextTicket } };
      });
      return updated;
    };

    const syncStockLevels = (updates: { id: string; stock: number; soldOut?: boolean }[]) => {
      if (updates.length === 0) return;
      const byId = new Map(updates.map((u) => [u.id, u]));
      setState((s) => {
        let changed = false;
        const nextItems = s.menuItems.map((mi) => {
          const u = byId.get(mi.id);
          if (!u) return mi;
          if (mi.stock === u.stock && mi.soldOut === (u.soldOut ?? mi.soldOut)) return mi;
          changed = true;
          return { ...mi, stock: u.stock, soldOut: u.soldOut ?? mi.soldOut };
        });
        return changed ? { ...s, menuItems: nextItems } : s;
      });
    };

    const fireDraftItems = () => {
      if (!ensureEditable()) return;
      let saleLines: { menuId: string; qty: number }[] = [];
      let activity: Omit<ActivityLogEntry, "id" | "createdAt"> | null = null;
      setState((s) => {
        if (!s.activeTable) return s;
        const t = s.tickets[s.activeTable];
        if (!t) return s;

        const draft = t.items.filter((it) => it.status === STATUS.DRAFT);
        if (draft.length === 0) {
          alert("ไม่มีรายการใหม่ที่จะส่งครัว");
          return s;
        }

        const defaultKitchenId =
          s.printers.find((p) => p.type === "kitchen")?.id ??
          s.printers[0]?.id;

        const byPrinter = new Map<PrinterId, OrderItem[]>();
        for (const it of draft) {
          const pids = it.printerIds.length > 0
            ? it.printerIds
            : (defaultKitchenId ? [defaultKitchenId] : []);
          for (const pid of pids) {
            const arr = byPrinter.get(pid) ?? [];
            arr.push(it);
            byPrinter.set(pid, arr);
          }
        }

        const createdAt = now();
        let nextSeq = t.kotSeq;
        const newKots: Kot[] = [];

        for (const [pid, items] of byPrinter.entries()) {
          nextSeq += 1;
          const lines = items.map((x) => ({
            name: x.name,
            qty: x.qty,
            modifiers: x.modifiers,
            note: x.note
          }));

          printKOT(pid, {
            header: "KOT",
            tableId: t.tableId,
            zone: t.zone,
            printerId: pid,
            createdAt,
            seq: nextSeq,
            lines
          });

          newKots.push({
            id: makeId("kot"),
            tableId: s.activeTable,
            zone: t.zone,
            printerId: pid,
            createdAt,
            type: KOT_TYPE.NEW,
            seq: nextSeq,
            lines
          });
        }

        const items: OrderItem[] = t.items.map((it): OrderItem => {
          if (it.status === STATUS.DRAFT) return { ...it, status: STATUS.SENT, sentAt: createdAt };
          return it;
        });

        const nextTicket: Ticket = { ...t, items, kotSeq: nextSeq, isBilled: false, isReserved: false };
        // Optimistic local deduction for instant UI; the authoritative deduction
        // + ledger record happens server-side via recordSale (see side-effect below).
        const stockResult = applyMenuStockChange(s.menuItems, draft, "deduct");
        const trackedById = new Map(s.menuItems.map((mi) => [mi.id, mi.stockTracking !== false]));
        const aggregate = new Map<string, number>();
        for (const it of draft) {
          if (!it.menuId || !trackedById.get(it.menuId)) continue;
          aggregate.set(it.menuId, (aggregate.get(it.menuId) ?? 0) + it.qty);
        }
        saleLines = Array.from(aggregate.entries()).map(([menuId, qty]) => ({ menuId, qty }));
        if (newKots.length) {
          void appendKots(newKots);
        }

        const orderType = inferOrderTypeFromTicket(t);
        const tableLabel = orderType === "TAKEAWAY" ? "คิว" : "โต๊ะ";
        activity = {
          type: "order",
          status: "completed",
          message: `${tableLabel} ${t.tableId} ส่งครัว ${draft.length} รายการ`,
          role: s.role ?? undefined,
          tableId: t.tableId,
          orderId: resolveOrderId(t)
        };

        return {
          ...s,
          menuItems: stockResult.changed ? stockResult.items : s.menuItems,
          tickets: { ...s.tickets, [s.activeTable]: nextTicket },
          kotHistory: [...newKots, ...s.kotHistory],
          previewKotIds: newKots.map((k) => k.id)
        };
      });
      if (saleLines.length > 0) {
        const performedBy = stateRef.current.staffId ?? stateRef.current.role ?? "pos";
        void recordSale(saleLines, performedBy).then((res) => {
          if (res.ok) {
            // Reconcile local stock with the server's authoritative levels.
            syncStockLevels(res.data.menu.items.map((i) => ({ id: i.id, stock: i.stock, soldOut: i.soldOut })));
          }
        });
      }
      if (activity) appendActivity(activity);
    };

    const recordStockAdjustment: Actions["recordStockAdjustment"] = async (menuId, delta, reason) => {
      if (!ensureEditable()) return { ok: false, error: "view_only" };
      if (!Number.isFinite(delta) || delta === 0) return { ok: false, error: "invalid_delta" };
      const performedBy = stateRef.current.staffId ?? stateRef.current.role ?? "system";
      const res = await recordStockMovement({
        menuId,
        type: "adjust",
        qty: delta,
        reason,
        performedBy
      });
      if (!res.ok) return { ok: false, error: res.error };
      syncStockLevels([{ id: res.data.menu.id, stock: res.data.menu.stock }]);
      const item = stateRef.current.menuItems.find((mi) => mi.id === menuId);
      appendActivity({
        type: "menu_stock",
        status: "completed",
        message: `ปรับสต็อก ${item?.name ?? menuId} (${delta > 0 ? "+" : ""}${delta})${reason ? ` — ${reason}` : ""}`,
        role: stateRef.current.role ?? undefined
      });
      return { ok: true };
    };

    return {
      appendActivity,
      printInvoice,
      dismissPrintNotice,
      recordStockAdjustment,
      async login(pin) {
        const res = await verifyPin(pin);
        if (!res.ok) {
          alert("PIN ไม่ถูกต้อง");
          return;
        }
        const match = res.data.staff;
        if (match) {
          const staffName = match.nickname || match.name;
          setState((s) => ({
            ...s,
            screen: "mode_select",
            role: match.role,
            staffId: match.id,
            staffName: match.name,
            staffNickname: match.nickname
          }));
          appendActivity({
            type: "login",
            status: "completed",
            message: `เข้าสู่ระบบ`,
            role: match.role,
            actorName: staffName
          });
        }
      },

      logout() {
        const snapshot = stateRef.current;
        const staffName = snapshot.staffNickname || snapshot.staffName;
        if (staffName) {
          appendActivity({
            type: "logout",
            status: "completed",
            message: `ออกจากระบบ`,
            role: snapshot.role ?? undefined,
            actorName: staffName
          });
        }
        if (snapshot.activeTable) {
          const payload = { tableId: snapshot.activeTable, sessionId: snapshot.sessionId };
          void releaseLockWithRetry(payload)
            .then((ok) => {
              if (ok) {
                clearStoredLock(payload);
              } else {
                releaseLockBeacon(payload);
              }
            })
            .finally(() => {
              const latest = stateRef.current;
              setState((s) => ({
                ...createInitialState(),
                tickets: latest.tickets,
                menuItems: latest.menuItems,
                menuCategories: latest.menuCategories,
                menuLoading: latest.menuLoading,
                menuError: latest.menuError,
                kotHistory: latest.kotHistory,
                orderHistory: latest.orderHistory,
                activityLog: latest.activityLog,
                settings: s.settings
              }));
            });
          return;
        }
        setState((s) => ({
          ...createInitialState(),
          tickets: snapshot.tickets,
          menuItems: snapshot.menuItems,
          menuCategories: snapshot.menuCategories,
          menuLoading: snapshot.menuLoading,
          menuError: snapshot.menuError,
          kotHistory: snapshot.kotHistory,
          orderHistory: snapshot.orderHistory,
          activityLog: snapshot.activityLog,
          settings: s.settings
        }));
      },

      chooseMode(mode) {
        setState((s) => {
          if (mode === "DINE_IN") return { ...s, orderMode: mode, screen: "zones" };
          if (mode === "TAKEAWAY") return { ...s, orderMode: mode, screen: "takeaway" };
          return { ...s, orderMode: mode, screen: "backoffice" };
        });
      },

      goModeSelect() {
        setState((s) => ({ ...s, screen: "mode_select", viewOnly: false }));
      },

      goOrderMap() {
        setState((s) => {
          if (s.orderMode === "TAKEAWAY") return { ...s, screen: "takeaway", viewOnly: false, activeTable: null };
          if (s.orderMode === "BACKOFFICE") return { ...s, screen: "backoffice", viewOnly: false, activeTable: null };
          if (s.orderMode === "DINE_IN") return { ...s, screen: "zones", viewOnly: false, activeTable: null };
          return { ...s, screen: "mode_select", viewOnly: false, activeTable: null };
        });
      },

      openZone(zone) {
        setState((s) => ({ ...s, zone }));
      },

      openTable(tableId, opts) {
        const snapshot = stateRef.current;
        const label = snapshot.orderMode === "TAKEAWAY" ? "คิว" : "โต๊ะ";
        const viewOnly = Boolean(opts?.viewOnly);
        if (viewOnly) {
          setState((s) => ({
            ...s,
            activeTable: tableId,
            screen: "table",
            viewOnly: true
          }));
          return;
        }

        void acquireLock({
          tableId,
          sessionId: snapshot.sessionId,
          holder: snapshot.role ?? undefined,
          ttlMs: LOCK_TTL_MS
        }).then((res) => {
          if (!res.ok || !res.lock) {
            if (res.lock) {
              const holder = res.lock.holder ? ` (${res.lock.holder})` : "";
              alert(`${label} ${tableId} มีพนักงานอีกคนกำลังใช้งานอยู่${holder}`);
              return;
            }
            alert("เชื่อมต่อระบบล็อกไม่สำเร็จ");
            return;
          }

        const lock = res.lock;
        writeStoredLock({
          tableId,
          sessionId: lock.sessionId,
          storedAt: Date.now(),
          pendingRelease: false
        });
        setState((s) => {
          const zone = s.orderMode === "TAKEAWAY" ? "OUT" : s.zone;
          const current = s.tickets[tableId];
          const orderType: OrderType = current?.orderType ?? (s.orderMode === "TAKEAWAY" ? "TAKEAWAY" : "DINE_IN");
          const orderId = current?.orderId ?? makeId("order");
          const openedBy = (current?.openedBy ?? snapshot.role ?? undefined) as Role | undefined;
          const nextTicket: Ticket = current
            ? {
              ...current,
              isReserved: false,
              isBilled: false,
              orderType,
              orderId,
              openedBy,
              lockedBy: lock.sessionId,
              lockedAt: lock.lockedAt
            }
            : { tableId, zone, openedAt: now(), items: [], kotSeq: 0, lockedBy: lock.sessionId, lockedAt: lock.lockedAt };

          if (!current) {
            nextTicket.orderType = orderType;
            nextTicket.orderId = orderId;
            nextTicket.openedBy = openedBy;
          }

          return {
            ...s,
            activeTable: tableId,
            screen: "table",
            viewOnly: false,
              tickets: { ...s.tickets, [tableId]: nextTicket }
            };
          });
        }).catch(() => {
          alert("เชื่อมต่อระบบล็อกไม่สำเร็จ");
        });
      },

      goTables() {
        setState((s) => ({ ...s, screen: "zones", viewOnly: false }));
      },
      goZones() {
        setState((s) => ({ ...s, screen: "zones", viewOnly: false }));
      },
      goTable() {
        setState((s) => ({ ...s, screen: "table" }));
      },
      goMenu() {
        setState((s) => ({ ...s, screen: "menu" }));
      },
      goFollowUp() {
        if (!ensureEditable()) return;
        setState((s) => ({ ...s, screen: "followup" }));
      },
      goKotPreview(kotIds) {
        setState((s) => ({ ...s, previewKotIds: kotIds, screen: "kot_preview" }));
      },

      setTableStatus(tableId, status) {
        if (!ensureEditable()) return;
        let activity: Omit<ActivityLogEntry, "id" | "createdAt"> | null = null;
        if (status === "AVAILABLE") {
          const snapshot = stateRef.current;
          const payload = { tableId, sessionId: snapshot.sessionId };
          void releaseLockWithRetry(payload).then((ok) => {
            if (ok) clearStoredLock(payload);
          });
        }
        if (status === "BILLED" && stateRef.current.settings.autoPrintBill) {
          // Fire-and-forget — printInvoice reads the latest state when it runs
          setTimeout(() => {
            void printInvoice(tableId);
          }, 0);
        }
        setState((s) => {
          const current = s.tickets[tableId];
          if (status === "AVAILABLE") {
            if (!current) return s;
            const orderType = inferOrderTypeFromTicket(current);
            const tableLabel = orderType === "TAKEAWAY" ? "คิว" : "โต๊ะ";
            const closedAt = now();
            const historyEntry = buildOrderHistoryEntry(current, {
              closedAt,
              status: "PAID"
            });
            const nextHistory = upsertOrderHistory(s.orderHistory, historyEntry);
            activity = {
              type: "payment",
              status: "completed",
              message: `${tableLabel} ${tableId} ปิดออเดอร์`,
              role: s.role ?? undefined,
              tableId,
              orderId: historyEntry.id
            };
            const nextTickets = { ...s.tickets };
            delete nextTickets[tableId];
            const isActive = s.activeTable === tableId;
            const nextActive = isActive ? null : s.activeTable;
            const nextScreen = isActive
              ? (s.orderMode === "TAKEAWAY"
                ? "takeaway"
                : s.orderMode === "BACKOFFICE"
                  ? "backoffice"
                  : s.orderMode === "DINE_IN"
                    ? "zones"
                    : "mode_select")
              : s.screen;
            return {
              ...s,
              tickets: nextTickets,
              activeTable: nextActive,
              screen: nextScreen,
              orderHistory: nextHistory
            };
          }

          const baseTicket: Ticket = current ?? {
            tableId,
            zone: s.orderMode === "TAKEAWAY" ? "OUT" : s.zone,
            openedAt: now(),
            items: [],
            kotSeq: 0
          };

          const nextTicket: Ticket = {
            ...baseTicket,
            isReserved: status === "RESERVED",
            isBilled: status === "BILLED"
          };
          const orderType: OrderType = nextTicket.orderType ?? (s.orderMode === "TAKEAWAY" ? "TAKEAWAY" : "DINE_IN");
          nextTicket.orderType = orderType;
          nextTicket.orderId = nextTicket.orderId ?? makeId("order");
          nextTicket.openedBy = (nextTicket.openedBy ?? s.role ?? undefined) as Role | undefined;

          if (status === "OCCUPIED") {
            nextTicket.isReserved = false;
            nextTicket.isBilled = false;
          }

          if (status === "BILLED") {
            const billedAt = now();
            nextTicket.billedAt = billedAt;
            nextTicket.billedBy = s.role ?? undefined;
            const tableLabel = orderType === "TAKEAWAY" ? "คิว" : "โต๊ะ";
            const historyEntry = buildOrderHistoryEntry(nextTicket, {
              billedAt,
              billedBy: s.role ?? undefined,
              closedAt: billedAt,
              status: "PAID"
            });
            activity = {
              type: "payment",
              status: "completed",
              message: `${tableLabel} ${tableId} เช็กบิล`,
              role: s.role ?? undefined,
              tableId,
              orderId: historyEntry.id
            };
            const nextHistory = upsertOrderHistory(s.orderHistory, historyEntry);
            return { ...s, tickets: { ...s.tickets, [tableId]: nextTicket }, orderHistory: nextHistory };
          }

          return { ...s, tickets: { ...s.tickets, [tableId]: nextTicket } };
        });
        if (activity) appendActivity(activity);
      },
      moveTable,

      addOrderItem(payload) {
        if (!ensureEditable()) return;
        let activity: Omit<ActivityLogEntry, "id" | "createdAt"> | null = null;
        setState((s) => {
          if (!s.activeTable) return s;
          const t = s.tickets[s.activeTable];
          if (!t) return s;

          const newItem: OrderItem = {
            id: makeId("oi"),
            menuId: payload.menuId,
            name: payload.name,
            qty: payload.qty,
            priceInclVat: payload.priceInclVat,
            printerIds: payload.printerIds,
            modifiers: payload.modifiers,
            note: payload.note.trim(),
            status: STATUS.DRAFT,
            served: false
          };

          const nextTicket: Ticket = { ...t, items: [...t.items, newItem], isReserved: false, isBilled: false };
          const orderType = inferOrderTypeFromTicket(t);
          const tableLabel = orderType === "TAKEAWAY" ? "คิว" : "โต๊ะ";
          activity = {
            type: "order",
            status: "pending",
            message: `${tableLabel} ${t.tableId} เพิ่ม ${payload.name} x${payload.qty}`,
            role: s.role ?? undefined,
            tableId: t.tableId,
            orderId: resolveOrderId(t)
          };
          return { ...s, tickets: { ...s.tickets, [s.activeTable]: nextTicket } };
        });
        if (activity) appendActivity(activity);
      },

      changeQtyDraft(orderItemId, delta) {
        if (!ensureEditable()) return;
        setState((s) => {
          if (!s.activeTable) return s;
          const t = s.tickets[s.activeTable];
          if (!t) return s;

          const items: OrderItem[] = t.items.map((it): OrderItem => {
            if (it.id !== orderItemId) return it;
            if (it.status !== STATUS.DRAFT) return it;
            const nextQty = Math.max(1, it.qty + delta);
            return { ...it, qty: nextQty };
          });

          return { ...s, tickets: { ...s.tickets, [s.activeTable]: { ...t, items } } };
        });
      },

      removeDraftItem(orderItemId) {
        if (!ensureEditable()) return;
        let activity: Omit<ActivityLogEntry, "id" | "createdAt"> | null = null;
        setState((s) => {
          if (!s.activeTable) return s;
          const t = s.tickets[s.activeTable];
          if (!t) return s;
          const target = t.items.find((it) => it.id === orderItemId && it.status === STATUS.DRAFT);
          if (!target) return s;
          const items = t.items.filter((it) => it.id !== orderItemId);
          const orderType = inferOrderTypeFromTicket(t);
          const tableLabel = orderType === "TAKEAWAY" ? "คิว" : "โต๊ะ";
          activity = {
            type: "order",
            status: "warning",
            message: `${tableLabel} ${t.tableId} ลบ ${target.name} x${target.qty}`,
            role: s.role ?? undefined,
            tableId: t.tableId,
            orderId: resolveOrderId(t)
          };
          return { ...s, tickets: { ...s.tickets, [s.activeTable]: { ...t, items } } };
        });
        if (activity) appendActivity(activity);
      },

      setTicketCustomer(tableId, customer) {
        if (!ensureEditable()) return false;
        let updated = false;
        setState((s) => {
          const current = s.tickets[tableId];
          if (!current) return s;
          updated = true;
          const nextTicket: Ticket = { ...current };
          if (!customer) {
            delete nextTicket.customerId;
            delete nextTicket.customerName;
            delete nextTicket.customerPhone;
          } else {
            nextTicket.customerId = customer.id;
            nextTicket.customerName = customer.name;
            if (customer.phone) nextTicket.customerPhone = customer.phone;
          }
          return { ...s, tickets: { ...s.tickets, [tableId]: nextTicket } };
        });
        return updated;
      },

      toggleServed(orderItemId) {
        if (!ensureEditable()) return;
        setState((s) => {
          if (!s.activeTable) return s;
          const t = s.tickets[s.activeTable];
          if (!t) return s;

          const items: OrderItem[] = t.items.map((it): OrderItem => {
            if (it.id !== orderItemId) return it;
            if (it.status !== STATUS.SENT) return it;
            return { ...it, served: !it.served };
          });

          return { ...s, tickets: { ...s.tickets, [s.activeTable]: { ...t, items } } };
        });
      },

      printKOT,
      fireDraftItems,
      sendToKitchen: fireDraftItems,

      createFollowUpKots(selectedOrderItemIds) {
        if (!ensureEditable()) return;
        let activity: Omit<ActivityLogEntry, "id" | "createdAt"> | null = null;
        setState((s) => {
          if (!s.activeTable) return s;
          const t = s.tickets[s.activeTable];
          if (!t) return s;

          const selected = t.items.filter(
            (it) => it.status === STATUS.SENT && !it.served && selectedOrderItemIds.includes(it.id)
          );
          if (selected.length === 0) {
            alert("ยังไม่ได้เลือกรายการที่จะตาม");
            return s;
          }

          const defaultKitchenId =
            s.printers.find((p) => p.type === "kitchen")?.id ??
            s.printers[0]?.id;
          const byPrinter = new Map<PrinterId, OrderItem[]>();
          for (const it of selected) {
            const pids = it.printerIds.length > 0
              ? it.printerIds
              : (defaultKitchenId ? [defaultKitchenId] : []);
            for (const pid of pids) {
              const arr = byPrinter.get(pid) ?? [];
              arr.push(it);
              byPrinter.set(pid, arr);
            }
          }

          const createdAt = now();
          let nextSeq = t.kotSeq;
          const newKots: Kot[] = [];

          for (const [pid, items] of byPrinter.entries()) {
            nextSeq += 1;
            const lines = items.map((x) => ({
              name: x.name,
              qty: x.qty,
              modifiers: x.modifiers,
              note: x.note
            }));

            printKOT(pid, {
              header: "REMIND",
              tableId: t.tableId,
              zone: t.zone,
              printerId: pid,
              createdAt,
              seq: nextSeq,
              isReminder: true,
              lines
            });

            newKots.push({
              id: makeId("kot"),
              tableId: s.activeTable,
              zone: t.zone,
              printerId: pid,
              createdAt,
              type: KOT_TYPE.FOLLOW_UP,
              seq: nextSeq,
              lines
            });
          }

          const nextTicket: Ticket = { ...t, kotSeq: nextSeq };
          if (newKots.length) {
            void appendKots(newKots);
          }

          const orderType = inferOrderTypeFromTicket(t);
          const tableLabel = orderType === "TAKEAWAY" ? "คิว" : "โต๊ะ";
          activity = {
            type: "order",
            status: "warning",
            message: `${tableLabel} ${t.tableId} ตามอาหาร ${selected.length} รายการ`,
            role: s.role ?? undefined,
            tableId: t.tableId,
            orderId: resolveOrderId(t)
          };

          return {
            ...s,
            tickets: { ...s.tickets, [s.activeTable]: nextTicket },
            kotHistory: [...newKots, ...s.kotHistory],
            previewKotIds: newKots.map((k) => k.id),
            screen: "kot_preview"
          };
        });
        if (activity) appendActivity(activity);
      },
      setTicketDiscount,
      setMenuStore,
      updateSettings(patch) {
        setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
      },
      deleteOrderHistory(orderId) {
        if (!ensureEditable()) return false;
        let updated = false;
        setState((s) => {
          if (!s.orderHistory.some((item) => item.id === orderId)) return s;
          updated = true;
          const nextHistory = s.orderHistory.filter((item) => item.id !== orderId);
          const nextActivity = s.activityLog.filter((item) => item.orderId !== orderId);
          return { ...s, orderHistory: nextHistory, activityLog: nextActivity };
        });
        return updated;
      },
      voidOrder(orderId, reason) {
        if (!ensureEditable()) return false;
        const trimmed = reason.trim();
        if (!trimmed) return false;
        let updated = false;
        let label = "";
        setState((s) => {
          const entry = s.orderHistory.find((item) => item.id === orderId);
          if (!entry) return s;
          updated = true;
          const tableLabel = entry.orderType === "TAKEAWAY" ? "คิว" : "โต๊ะ";
          label = `${tableLabel} ${entry.tableId}`;
          const nextEntry: OrderHistoryEntry = {
            ...entry,
            status: "VOID",
            voidReason: trimmed,
            closedAt: entry.closedAt ?? now()
          };
          const nextHistory = s.orderHistory.map((item) => (item.id === orderId ? nextEntry : item));
          return { ...s, orderHistory: nextHistory };
        });
        if (updated) {
          appendActivity({
            type: "void",
            status: "danger",
            message: `${label} ยกเลิกบิล`,
            role: stateRef.current.role ?? undefined,
            orderId
          });
        }
        return updated;
      }
    };
  }, []);

  return <Ctx.Provider value={{ state, actions }}>{children}</Ctx.Provider>;
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppProvider");
  return v;
}
