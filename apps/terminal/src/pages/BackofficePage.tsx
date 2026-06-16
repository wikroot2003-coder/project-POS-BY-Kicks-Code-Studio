import { DEFAULT_ROLE_PERMISSIONS } from "@pos/shared";
import type { Printer, PrinterId, PrinterStatus, PermissionId, AttendanceRecord, AttendanceStatus } from "@pos/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import { KOT_TYPE, STATUS } from "../state/types";
import type { MenuItem as AppMenuItem } from "../state/types";
import { formatTime, pad, makeId } from "../utils/helpers";
import { generateBarcodeSVG, generateCustomerCode } from "../utils/barcode";
import {
  bulkCreateTables,
  createZone,
  deleteTable,
  deleteZone,
  getTables,
  getZones,
  upsertTable,
  type TableRecord,
  type ZoneRecord
} from "../utils/floorApi";
import {
  getDaysOffStore,
  getScheduleStore,
  getShiftStore,
  getStaffStore,
  saveDaysOffStore,
  saveScheduleStore,
  saveShiftStore,
  getAttendance,
  checkIn,
  checkOut,
  savePermissions,
  createOrUpdateStaffMember,
  deleteStaffMember,
  verifyPin
} from "../utils/staffApi";
import {
  getPrinters,
  savePrinter as savePrinterApi,
  deletePrinter as deletePrinterApi,
  getPrinterStatuses
} from "../utils/printerApi";
import type {
  DaysOffMode,
  ShiftPlanSlots,
  ShiftSlot,
  ShiftSlotId,
  StaffMember,
  StaffRoleId,
  StaffStatus
} from "../state/staffTypes";

type ChartRange = "today" | "week" | "month";

const chartMeta: Record<ChartRange, { label: string; compare: string; subtitle: string }> = {
  today: {
    label: "วันนี้",
    compare: "เมื่อวาน",
    subtitle: "เปรียบเทียบ วันนี้ vs เมื่อวาน"
  },
  week: {
    label: "สัปดาห์นี้",
    compare: "สัปดาห์ก่อน",
    subtitle: "เปรียบเทียบ สัปดาห์นี้ vs สัปดาห์ก่อน"
  },
  month: {
    label: "เดือนนี้",
    compare: "เดือนก่อน",
    subtitle: "เปรียบเทียบ เดือนนี้ vs เดือนก่อน"
  }
};

type OrderStatus = "COOKING" | "READY" | "PENDING_PAYMENT" | "PAID" | "VOID";
type OrderType = "DINE_IN" | "TAKEAWAY" | "DELIVERY";
type OrderItem = { menuId?: string; name: string; qty: number; price: number };
type OrderRecord = {
  id: string;
  billNo: string;
  tableId: string;
  tableLabel: string;
  orderType: OrderType;
  status: OrderStatus;
  total: number;
  createdAt: number;
  paidAt?: number;
  staff: string;
  cashier: string;
  items: OrderItem[];
  voidReason?: string;
  source: "active" | "history";
};
type SalesPoint = { time: string; today: number; yesterday: number };

type MenuModifierOption = { label: string; price: number };
type MenuModifier = { id: string; name: string; options: MenuModifierOption[] };
type MenuItemRecord = {
  id: string;
  name: string;
  priceInclVat: number;
  category: string;
  printerIds: PrinterId[];
  desc: string;
  image: string;
  stockTracking: boolean;
  stock: number;
  lowStock: number;
  soldOut: boolean;
  modifiers: MenuModifier[];
};
type MenuDraft = MenuItemRecord & { imageName: string };
type MenuStockFilter = "all" | "in_stock" | "low_stock" | "sold_out" | "not_tracking";
type MenuStockStatus = Exclude<MenuStockFilter, "all">;
type TopProduct = {
  id: string;
  name: string;
  category: string;
  sales: number;
  revenue: number;
  stockStatus: MenuStockStatus;
  stockLabel: string;
  image: string;
};

function toMenuItemRecord(item: AppMenuItem): MenuItemRecord {
  const priceInclVat = Number(item.priceInclVat);
  const stock = Number(item.stock);
  const lowStock = Number(item.lowStock);
  return {
    id: item.id || makeId("menu"),
    name: item.name ?? "",
    priceInclVat: Number.isFinite(priceInclVat) ? priceInclVat : 0,
    category: item.category ?? "",
    printerIds: Array.isArray(item.printerIds) ? item.printerIds : [],
    desc: item.desc ?? "",
    image: item.image ?? "🍽️",
    stockTracking: typeof item.stockTracking === "boolean" ? item.stockTracking : true,
    stock: Number.isFinite(stock) ? stock : 0,
    lowStock: Number.isFinite(lowStock) ? lowStock : 0,
    soldOut: Boolean(item.soldOut),
    modifiers: Array.isArray(item.modifiers) ? item.modifiers : []
  };
}

type CustomerTier = "Bronze" | "Silver" | "Gold" | "Platinum";
type CustomerOrder = { id: string; date: number; items: string[]; total: number };
type CustomerRecord = {
  id: string;
  code: string;
  name: string;
  phone: string;
  email: string;
  birthday: string;
  tier: CustomerTier;
  totalSpent: number;
  lastVisit: number;
  notes: string;
  orders: CustomerOrder[];
};
type CustomerDraft = {
  name: string;
  phone: string;
  email: string;
  birthday: string;
  tier: CustomerTier;
  notes: string;
};


const weekdayLabels = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

type TrafficPoint = { label: string; direct: number; online: number; current?: boolean };

const monthLabels = [
  "ม.ค.",
  "ก.พ.",
  "มี.ค.",
  "เม.ย.",
  "พ.ค.",
  "มิ.ย.",
  "ก.ค.",
  "ส.ค.",
  "ก.ย.",
  "ต.ค.",
  "พ.ย.",
  "ธ.ค."
];

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function startOfDay(ts: number) {
  const date = new Date(ts);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function sumPaidOrders(orders: OrderRecord[], start: number, end: number) {
  let total = 0;
  for (const order of orders) {
    if (order.status !== "PAID" || typeof order.paidAt !== "number") continue;
    if (order.paidAt >= start && order.paidAt < end) {
      total += order.total;
    }
  }
  return total;
}

function sumPaidRevenueByType(orders: OrderRecord[], start: number, end: number) {
  let direct = 0;
  let online = 0;
  for (const order of orders) {
    if (order.status !== "PAID" || typeof order.paidAt !== "number") continue;
    if (order.paidAt < start || order.paidAt >= end) continue;
    if (order.orderType === "DINE_IN") {
      direct += order.total;
    } else {
      online += order.total;
    }
  }
  return { direct, online };
}

function buildSalesSeries(options: {
  orders: OrderRecord[];
  nowTs: number;
  bucketMs: number;
  count: number;
  labelForIndex: (bucketStart: number, index: number) => string;
}): SalesPoint[] {
  const end = startOfDay(options.nowTs) + DAY_MS;
  const start = end - options.count * options.bucketMs;
  const prevStart = start - options.count * options.bucketMs;
  const points: SalesPoint[] = [];

  for (let i = 0; i < options.count; i += 1) {
    const bucketStart = start + i * options.bucketMs;
    const bucketEnd = bucketStart + options.bucketMs;
    const prevBucketStart = prevStart + i * options.bucketMs;
    const prevBucketEnd = prevBucketStart + options.bucketMs;
    points.push({
      time: options.labelForIndex(bucketStart, i),
      today: sumPaidOrders(options.orders, bucketStart, bucketEnd),
      yesterday: sumPaidOrders(options.orders, prevBucketStart, prevBucketEnd)
    });
  }

  return points;
}

function buildTrafficDays(orders: OrderRecord[], count: number, nowTs: number) {
  const end = startOfDay(nowTs) + DAY_MS;
  const start = end - count * DAY_MS;
  const items: TrafficPoint[] = [];

  for (let i = 0; i < count; i += 1) {
    const dayStart = start + i * DAY_MS;
    const dayEnd = dayStart + DAY_MS;
    const { direct, online } = sumPaidRevenueByType(orders, dayStart, dayEnd);
    const label = weekdayLabels[new Date(dayStart).getDay()];
    items.push({ label, direct, online, current: i === count - 1 });
  }

  return items;
}

function buildTrafficMonths(orders: OrderRecord[], count: number, nowTs: number) {
  const now = new Date(nowTs);
  const items: TrafficPoint[] = [];

  for (let i = count - 1; i >= 0; i -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const start = date.getTime();
    const end = new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime();
    const { direct, online } = sumPaidRevenueByType(orders, start, end);
    const label = monthLabels[date.getMonth()];
    items.push({ label, direct, online, current: i === 0 });
  }

  return items;
}

type TrafficRange = "week" | "3m" | "6m" | "12m";

type OrderTab = "in_progress" | "completed_today" | "voided" | "history";
type DonutItem = { name: string; count: number; percent: number; color: string };

type NavId = "dashboard" | "orders" | "menu" | "crm" | "floor" | "reports" | "staff" | "settings";

const navMain: { id: NavId; label: string; short: string; badge?: string }[] = [
  { id: "dashboard", label: "Dashboard", short: "DB" },
  { id: "orders", label: "ออเดอร์ (Orders)", short: "OR" },
  { id: "menu", label: "เมนู & สินค้า", short: "MN" },
  { id: "crm", label: "ลูกค้า (CRM)", short: "CR" },
  { id: "floor", label: "ผังร้าน (Floor Plan)", short: "FP" }
];

const navAdmin: { id: NavId; label: string; short: string }[] = [
  { id: "reports", label: "รายงาน (Reports)", short: "RP" },
  { id: "staff", label: "พนักงาน", short: "ST" },
  { id: "settings", label: "ตั้งค่าระบบ", short: "SE" }
];

const navMeta: Record<NavId, { title: string; subtitle: string }> = {
  dashboard: {
    title: "Dashboard ภาพรวม",
    subtitle: "ภาพรวมยอดขายและออเดอร์วันนี้"
  },
  orders: {
    title: "ออเดอร์ (Orders)",
    subtitle: "ติดตามสถานะออเดอร์และความเคลื่อนไหวล่าสุด"
  },
  menu: {
    title: "เมนู & สินค้า",
    subtitle: "ยอดขายและสต็อกสินค้าขายดี"
  },
  crm: {
    title: "ลูกค้า (CRM)",
    subtitle: "ข้อมูลลูกค้าและพฤติกรรมการสั่งซื้อ"
  },
  floor: {
    title: "ผังร้าน (Floor Plan)",
    subtitle: "ภาพรวมการใช้งานโต๊ะและโซน"
  },
  reports: {
    title: "รายงาน (Reports)",
    subtitle: "รายงานยอดขายและผลประกอบการ"
  },
  staff: {
    title: "พนักงาน",
    subtitle: "จัดการสิทธิ์และการเข้างาน"
  },
  settings: {
    title: "ตั้งค่าระบบ",
    subtitle: "ตั้งค่าร้านค้าและระบบหลังบ้าน"
  }
};

function toDateInput(date: Date) {
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1, 2);
  const dd = pad(date.getDate(), 2);
  return `${yyyy}-${mm}-${dd}`;
}

function formatDate(ts: number) {
  return new Date(ts).toLocaleDateString("th-TH", { day: "2-digit", month: "short" });
}

function formatBirthday(value: string) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("th-TH", { day: "2-digit", month: "short", year: "numeric" });
}

function isSameDay(a: number, b: number) {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear()
    && da.getMonth() === db.getMonth()
    && da.getDate() === db.getDate();
}

function formatCurrency(value: number) {
  return `฿${value.toLocaleString("th-TH")}`;
}



const ORDER_BADGE_STORAGE_KEY = "pos:backoffice:lastSeenOrderHistory";
const CUSTOMER_STORAGE_KEY = "pos:backoffice:customers";

function readNumberStorage(key: string, fallback: number) {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function writeNumberStorage(key: string, value: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // ignore storage errors
  }
}

function readJsonStorage<T>(key: string, fallback: T) {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

function buildBillNo(orderType: OrderType, openedAt: number) {
  const prefix = orderType === "TAKEAWAY" ? "TK" : orderType === "DELIVERY" ? "DL" : "BK";
  const suffix = String(openedAt).slice(-4);
  return `${prefix}-${suffix}`;
}

function buildTableLabel(orderType: OrderType, tableId: string) {
  return orderType === "TAKEAWAY" ? `คิว ${tableId}` : `โต๊ะ ${tableId}`;
}

function formatRelativeTime(ts: number, nowTs: number) {
  const diffMs = Math.max(0, nowTs - ts);
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "เมื่อสักครู่";
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} ชั่วโมงที่แล้ว`;
  return `${formatDate(ts)} ${formatTime(ts)}`;
}

function formatLastSeen(minutes: number) {
  if (minutes <= 0) return "ออนไลน์ตอนนี้";
  if (minutes < 60) return `${minutes} นาทีที่แล้ว`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ชม.ที่แล้ว`;
  const days = Math.floor(hours / 24);
  return `${days} วันก่อน`;
}

function parseTimeToMinutes(value: string) {
  if (!value) return null;
  const parts = value.split(":");
  if (parts.length !== 2) return null;
  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function buildShiftRange(slot: ShiftSlot) {
  const start = parseTimeToMinutes(slot.start);
  const end = parseTimeToMinutes(slot.end);
  if (start === null || end === null) return null;
  const adjustedEnd = end <= start ? end + 24 * 60 : end;
  return { start, end: adjustedEnd };
}

function rangesOverlap(a: { start: number; end: number }, b: { start: number; end: number }) {
  return a.start < b.end && b.start < a.end;
}

function normalizeShiftPlan(plan: Record<string, ShiftPlanSlots>, slots: ShiftSlot[]) {
  const slotIds = slots.map((slot) => slot.id);
  const slotIdSet = new Set(slotIds);
  let changed = false;
  const next: Record<string, ShiftPlanSlots> = {};

  for (const day of staffShiftDays) {
    const dayPlan = plan[day] ?? {};
    if (!plan[day]) changed = true;
    const normalized: ShiftPlanSlots = {};
    for (const slotId of slotIds) {
      const list = Array.isArray(dayPlan[slotId]) ? dayPlan[slotId] : [];
      if (!Array.isArray(dayPlan[slotId])) changed = true;
      normalized[slotId] = list;
    }
    for (const slotId of Object.keys(dayPlan)) {
      if (!slotIdSet.has(slotId)) changed = true;
    }
    next[day] = normalized;
  }

  for (const day of Object.keys(plan)) {
    if (!staffShiftDays.includes(day)) changed = true;
  }

  return changed ? next : plan;
}

function calcOrderTotal(items: OrderItem[]) {
  return items.reduce((sum, item) => sum + item.qty * item.price, 0);
}

function inferOrderStatus(items: { status: string; served?: boolean }[], isBilled?: boolean): OrderStatus {
  if (isBilled) return "PENDING_PAYMENT";
  if (items.length === 0) return "COOKING";
  const sentItems = items.filter((item) => item.status === STATUS.SENT);
  if (sentItems.length === 0) return "COOKING";
  const allServed = sentItems.every((item) => item.served);
  return allServed ? "READY" : "COOKING";
}

function buildMenuDraft(categories: string[], item?: MenuItemRecord): MenuDraft {
  if (item) {
    return { ...item, imageName: "" };
  }
  return {
    id: "",
    name: "",
    priceInclVat: 0,
    category: categories[0] ?? "",
    printerIds: [],
    desc: "",
    image: "🍽️",
    stockTracking: true,
    stock: 20,
    lowStock: 5,
    soldOut: false,
    modifiers: [],
    imageName: ""
  };
}

function getMenuStockStatus(item: MenuItemRecord): MenuStockStatus {
  if (!item.stockTracking) return "not_tracking";
  if (item.soldOut) return "sold_out";
  if (item.stock <= item.lowStock) return "low_stock";
  return "in_stock";
}

const menuStatusMeta: Record<MenuStockStatus, { label: string; tone: string }> = {
  in_stock: { label: "พร้อมขาย", tone: "success" },
  low_stock: { label: "ใกล้หมด", tone: "warning" },
  sold_out: { label: "Sold Out วันนี้", tone: "danger" },
  not_tracking: { label: "ไม่ตัดสต็อก", tone: "neutral" }
};

const menuStockFilters: { id: MenuStockFilter; label: string }[] = [
  { id: "all", label: "ทั้งหมด" },
  { id: "in_stock", label: "พร้อมขาย" },
  { id: "low_stock", label: "ใกล้หมด" },
  { id: "sold_out", label: "Sold Out" },
  { id: "not_tracking", label: "ไม่ตัดสต็อก" }
];

function buildCustomerDraft(): CustomerDraft {
  return {
    name: "",
    phone: "",
    email: "",
    birthday: "",
    tier: "Bronze",
    notes: ""
  };
}

const customerTierMeta: Record<CustomerTier, { label: string; tone: string }> = {
  Bronze: { label: "Bronze", tone: "bronze" },
  Silver: { label: "Silver", tone: "silver" },
  Gold: { label: "Gold", tone: "gold" },
  Platinum: { label: "Platinum", tone: "platinum" }
};

const staffRoleMeta: Record<StaffRoleId, { label: string; tone: string }> = {
  OWNER: { label: "Owner", tone: "owner" },
  SUPERVISOR: { label: "Supervisor", tone: "supervisor" },
  CASHIER: { label: "Cashier", tone: "cashier" },
  ORDER: { label: "Order", tone: "order" },
  SERVICE: { label: "Service", tone: "service" },
  TAKEAWAY: { label: "Takeaway", tone: "takeaway" }
};

const staffStatusMeta: Record<StaffStatus, { label: string; tone: string }> = {
  active: { label: "Active", tone: "active" },
  leave: { label: "ลาพัก", tone: "leave" },
  inactive: { label: "Inactive", tone: "inactive" }
};

const attendanceStatusMeta: Record<AttendanceStatus, { label: string; tone: string }> = {
  on_time: { label: "ตรงเวลา", tone: "success" },
  late: { label: "สาย", tone: "warning" },
  absent: { label: "ขาด", tone: "danger" },
  leave: { label: "ลา", tone: "neutral" },
  early_leave: { label: "ออกก่อน", tone: "warning" }
};

const staffPermissionMeta: { id: PermissionId; label: string }[] = [
  { id: "reports", label: "ดูรายงาน" },
  { id: "void_bill", label: "ยกเลิกบิล" },
  { id: "menu_manage", label: "จัดการเมนู" },
  { id: "stock_adjust", label: "ปรับสต็อก" },
  { id: "floor_manage", label: "จัดการผังร้าน" },
  { id: "staff_manage", label: "จัดการพนักงาน" },
  { id: "discount_apply", label: "ให้ส่วนลด" },
  { id: "price_override", label: "แก้ไขราคา" },
  { id: "settings_manage", label: "ตั้งค่าระบบ" },
  { id: "attendance_manage", label: "จัดการเวลาเข้างาน" }
];

const rolePermissions = DEFAULT_ROLE_PERMISSIONS;

const staffShiftSlotsSeed: ShiftSlot[] = [
  { id: "open", label: "กะเปิด", start: "09:00", end: "16:00" },
  { id: "mid", label: "กะกลาง", start: "11:00", end: "19:00" },
  { id: "close", label: "กะปิด", start: "16:00", end: "23:00" }
];

const staffShiftDays = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];

const staffMembersSeed: StaffMember[] = [
  {
    id: "staff-001",
    name: "กานต์",
    nickname: "Kan",
    role: "SUPERVISOR",
    team: "หน้าร้าน",
    status: "active",
    phone: "080-123-4567",
    pin: "1111",
    lastSeenMinutes: 7
  },
  {
    id: "staff-002",
    name: "มินท์",
    nickname: "Mint",
    role: "SERVICE",
    team: "หน้าร้าน",
    status: "active",
    phone: "081-222-3344",
    pin: "2222",
    lastSeenMinutes: 0
  },
  {
    id: "staff-003",
    name: "อาร์ต",
    nickname: "Art",
    role: "CASHIER",
    team: "แคชเชียร์",
    status: "active",
    phone: "082-345-5678",
    pin: "3333",
    lastSeenMinutes: 18
  },
  {
    id: "staff-004",
    name: "แบงค์",
    nickname: "Bank",
    role: "ORDER",
    team: "ครัว",
    status: "leave",
    phone: "083-456-7788",
    pin: "4444",
    lastSeenMinutes: 240
  },
  {
    id: "staff-005",
    name: "ฝน",
    nickname: "Fon",
    role: "TAKEAWAY",
    team: "เดลิเวอรี",
    status: "active",
    phone: "084-555-7788",
    pin: "5555",
    lastSeenMinutes: 54
  },
  {
    id: "staff-006",
    name: "โอม",
    nickname: "Ohm",
    role: "OWNER",
    team: "ผู้บริหาร",
    status: "inactive",
    phone: "089-222-1188",
    pin: "9999",
    lastSeenMinutes: 1440
  }
];

const staffShiftPlanSeed: Record<string, ShiftPlanSlots> = {
  จ: { open: ["staff-002", "staff-003"], mid: ["staff-001", "staff-005"], close: ["staff-003"] },
  อ: { open: ["staff-002"], mid: ["staff-001", "staff-003"], close: ["staff-005"] },
  พ: { open: ["staff-002", "staff-003"], mid: ["staff-001"], close: ["staff-005", "staff-003"] },
  พฤ: { open: ["staff-002"], mid: ["staff-001", "staff-003"], close: ["staff-005"] },
  ศ: { open: ["staff-002", "staff-003"], mid: ["staff-001"], close: ["staff-005", "staff-003"] },
  ส: { open: ["staff-002"], mid: ["staff-001", "staff-005"], close: ["staff-003"] },
  อา: { open: ["staff-002"], mid: ["staff-001"], close: ["staff-005"] }
};

const staffMinimumPerShiftSeed: Record<ShiftSlotId, number> = { open: 2, mid: 2, close: 2 };

const inProgressStatuses: OrderStatus[] = ["COOKING", "READY", "PENDING_PAYMENT"];

const orderTabs: { id: OrderTab; label: string; hint: string }[] = [
  { id: "in_progress", label: "กำลังดำเนินการ", hint: "ออเดอร์ที่กำลังปรุงหรือรอชำระ" },
  { id: "completed_today", label: "ปิดบิลวันนี้", hint: "ชำระเงินเรียบร้อยแล้ววันนี้" },
  { id: "voided", label: "ยกเลิก", hint: "บิลที่ถูกยกเลิก" },
  { id: "history", label: "ประวัติ", hint: "ค้นหาออเดอร์ย้อนหลัง" }
];

const orderTypeLabel: Record<OrderType, string> = {
  DINE_IN: "ทานที่ร้าน",
  TAKEAWAY: "กลับบ้าน",
  DELIVERY: "Delivery"
};

const ORDER_TYPE_KEYS: OrderType[] = ["DINE_IN", "TAKEAWAY", "DELIVERY"];

const orderChannelColors: Record<OrderType, string> = {
  DINE_IN: "#ff7a00",
  TAKEAWAY: "#f5a524",
  DELIVERY: "#ffd2a1"
};

const orderTypeClass: Record<OrderType, string> = {
  DINE_IN: "dine",
  TAKEAWAY: "takeaway",
  DELIVERY: "delivery"
};

const orderStatusMeta: Record<OrderStatus, { label: string; tone: string }> = {
  COOKING: { label: "กำลังปรุง", tone: "info" },
  READY: { label: "พร้อมเสิร์ฟ", tone: "ready" },
  PENDING_PAYMENT: { label: "รอชำระเงิน", tone: "pending" },
  PAID: { label: "จ่ายแล้ว", tone: "success" },
  VOID: { label: "ยกเลิก", tone: "danger" }
};

function escapeCsv(value: string | number) {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }
  return text;
}

type OrderSummary = {
  totalRevenue: number;
  totalOrders: number;
  paidOrders: number;
  cookingOrders: number;
  readyOrders: number;
  voidOrders: number;
  pendingPaymentOrders: number;
  averageOrderValue: number;
  dineInCount: number;
  takeawayCount: number;
  deliveryCount: number;
};

function calculateOrderSummary(orders: OrderRecord[]): OrderSummary {
  const summary: OrderSummary = {
    totalRevenue: 0,
    totalOrders: orders.length,
    paidOrders: 0,
    cookingOrders: 0,
    readyOrders: 0,
    voidOrders: 0,
    pendingPaymentOrders: 0,
    averageOrderValue: 0,
    dineInCount: 0,
    takeawayCount: 0,
    deliveryCount: 0
  };

  for (const order of orders) {
    summary.totalRevenue += order.total;
    if (order.status === "PAID") summary.paidOrders += 1;
    if (order.status === "COOKING") summary.cookingOrders += 1;
    if (order.status === "READY") summary.readyOrders += 1;
    if (order.status === "VOID") summary.voidOrders += 1;
    if (order.status === "PENDING_PAYMENT") summary.pendingPaymentOrders += 1;
    if (order.orderType === "DINE_IN") summary.dineInCount += 1;
    if (order.orderType === "TAKEAWAY") summary.takeawayCount += 1;
    if (order.orderType === "DELIVERY") summary.deliveryCount += 1;
  }

  summary.averageOrderValue = summary.totalOrders > 0 ? summary.totalRevenue / summary.totalOrders : 0;
  return summary;
}

function buildOrdersCsvWithSummary(orders: OrderRecord[], dateRange?: { start: number; end: number }) {
  const summary = calculateOrderSummary(orders);
  const headerLine = [
    "===== ORDERS EXPORT REPORT ====="
  ];
  
  let reportDateLine: string[] = [];
  let timeRangeLine: string[] = [];
  if (dateRange) {
    reportDateLine = [
      `Report Date,${formatDate(Date.now())}`
    ];
    timeRangeLine = [
      `Time Range,${formatDate(dateRange.start)} ${formatTime(dateRange.start)} - ${formatDate(dateRange.end)} ${formatTime(dateRange.end)}`
    ];
  }

  const metaLines = [
    `Total Records,${summary.totalOrders}`,
    "---------------------------------"
  ];

  const header = [
    "Bill No",
    "Table",
    "Type",
    "Status",
    "Total",
    "Ordered At",
    "Paid At",
    "Staff",
    "Cashier",
    "Void Reason"
  ];

  const rows = orders.map((order) => {
    const paidAt = order.paidAt ? `${formatDate(order.paidAt)} ${formatTime(order.paidAt)}` : "";
    return [
      order.billNo,
      order.tableLabel,
      orderTypeLabel[order.orderType],
      orderStatusMeta[order.status].label,
      order.total,
      `${formatDate(order.createdAt)} ${formatTime(order.createdAt)}`,
      paidAt,
      order.staff,
      order.cashier,
      order.voidReason ?? ""
    ]
      .map(escapeCsv)
      .join(",");
  });

  const summaryLines = [
    "",
    "---------------------------------",
    "Summary:",
    `Total Revenue,${summary.totalRevenue.toFixed(2)}`,
    `Total Orders,${summary.totalOrders}`,
    `Paid Orders,${summary.paidOrders}`,
    `Pending Payment,${summary.pendingPaymentOrders}`,
    `Void Orders,${summary.voidOrders}`,
    `Average Order Value,${summary.averageOrderValue.toFixed(2)}`,
    "",
    "Order Type Breakdown:",
    `Dine In,${summary.dineInCount}`,
    `Takeaway,${summary.takeawayCount}`,
    `Delivery,${summary.deliveryCount}`,
    "",
    "Order Status Breakdown:",
    `Cooking,${summary.cookingOrders}`,
    `Ready,${summary.readyOrders}`,
    `Pending Payment,${summary.pendingPaymentOrders}`,
    `Paid,${summary.paidOrders}`,
    `Void,${summary.voidOrders}`
  ];

  const parts = [
    ...headerLine,
    ...reportDateLine,
    ...timeRangeLine,
    ...metaLines,
    header.join(","),
    ...rows,
    ...summaryLines
  ];

  return parts.join("\n");
}

function buildChangeMeta(current: number, previous: number) {
  if (previous <= 0) {
    return {
      trend: current >= previous ? "up" : "down",
      label: "เทียบเมื่อวาน -"
    } as const;
  }
  const diff = current - previous;
  const percent = Math.abs((diff / previous) * 100);
  return {
    trend: diff >= 0 ? "up" : "down",
    label: `${percent.toFixed(1)}% เทียบเมื่อวาน`
  } as const;
}

function buildChartPaths(data: SalesPoint[]) {
  const width = 300;
  const height = 140;
  const values = data.flatMap((item) => [item.today, item.yesterday]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(1, max - min);
  const count = Math.max(1, data.length - 1);
  const round = (value: number) => Number(value.toFixed(2));

  const pointsFor = (key: "today" | "yesterday") =>
    data.map((item, index) => {
      const x = (index / count) * width;
      const y = height - ((item[key] - min) / range) * height;
      return [round(x), round(y)] as const;
    });

  const smoothPath = (points: readonly (readonly [number, number])[]) => {
    if (points.length === 0) return "";
    if (points.length === 1) return `M ${points[0][0]} ${points[0][1]}`;
    let d = `M ${points[0][0]} ${points[0][1]}`;
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[i - 1] ?? points[i];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[i + 2] ?? p2;
      const cp1x = round(p1[0] + (p2[0] - p0[0]) / 6);
      const cp1y = round(p1[1] + (p2[1] - p0[1]) / 6);
      const cp2x = round(p2[0] - (p3[0] - p1[0]) / 6);
      const cp2y = round(p2[1] - (p3[1] - p1[1]) / 6);
      d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2[0]} ${p2[1]}`;
    }
    return d;
  };

  const toArea = (path: string) =>
    `${path} L ${width} ${height} L 0 ${height} Z`;

  const todayPoints = pointsFor("today");
  const yesterdayPoints = pointsFor("yesterday");
  const todayLine = smoothPath(todayPoints);
  const yesterdayLine = smoothPath(yesterdayPoints);

  return {
    width,
    height,
    todayLine,
    todayArea: toArea(todayLine),
    yesterdayLine,
    yesterdayArea: toArea(yesterdayLine)
  };
}

function buildConicGradient(items: DonutItem[]) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  if (total <= 0) return "conic-gradient(#f1f5f9 0% 100%)";
  let current = 0;
  const stops = items.map((item) => {
    const start = current;
    const end = current + (item.count / total) * 100;
    current = end;
    return `${item.color} ${start}% ${end}%`;
  });
  return `conic-gradient(${stops.join(", ")})`;
}

const stockTone: Record<MenuStockStatus, string> = {
  in_stock: "in",
  low_stock: "low",
  sold_out: "out",
  not_tracking: "in"
};

type ActivityFilter = "all" | "alerts" | "payments";

function SidebarItem({
  label,
  short,
  active,
  badge,
  onClick
}: {
  label: string;
  short: string;
  active?: boolean;
  badge?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`bo-nav-item${active ? " active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
    >
      <span className="bo-nav-icon" aria-hidden="true">{short}</span>
      <span className="bo-nav-label">{label}</span>
      {badge ? <span className="bo-nav-badge">{badge}</span> : null}
    </button>
  );
}

function StatCard({
  title,
  value,
  subValue,
  icon,
  trend,
  variant
}: {
  title: string;
  value: string;
  subValue: string;
  icon: string;
  trend: "up" | "down";
  variant: string;
}) {
  return (
    <div className="bo-panel bo-stat-card">
      <div>
        <div className="bo-stat-title">{title}</div>
        <div className="bo-stat-value">{value}</div>
        <div className={`bo-stat-meta ${trend}`}>
          <span className={`bo-trend ${trend}`} aria-hidden="true">
            {trend === "up" ? "▲" : "▼"}
          </span>
          <span>{subValue}</span>
        </div>
      </div>
      <span className={`bo-stat-icon ${variant}`} aria-hidden="true">{icon}</span>
    </div>
  );
}

export default function BackofficePage() {
  const { state, actions } = useApp();

  const currentUserPermissions = useMemo<PermissionId[]>(() => {
    const role = state.role as StaffRoleId | null;
    if (!role) return [];
    return rolePermissions[role] ?? [];
  }, [state.role]);

  const hasPermission = useCallback((permId: PermissionId) => {
    return currentUserPermissions.includes(permId);
  }, [currentUserPermissions]);

  const canManageStaff = hasPermission("staff_manage");
  const canManageMenu = hasPermission("menu_manage");
  const canAdjustStock = hasPermission("stock_adjust");
  const canManageFloor = hasPermission("floor_manage");
  const canViewReports = hasPermission("reports");
  const canVoidBill = hasPermission("void_bill");
  const canManageAttendance = hasPermission("attendance_manage");
  const canManageSettings = hasPermission("settings_manage");

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeNavId, setActiveNavId] = useState<NavId>("dashboard");
  const [lastSeenOrderTs, setLastSeenOrderTs] = useState(() => readNumberStorage(ORDER_BADGE_STORAGE_KEY, 0));
  const [searchQuery, setSearchQuery] = useState("");
  const [showNotifications, setShowNotifications] = useState(false);
  const [showActivityMenu, setShowActivityMenu] = useState(false);
  const [showAllProducts, setShowAllProducts] = useState(false);
  const [chartRange, setChartRange] = useState<ChartRange>("today");
  const [trafficRange, setTrafficRange] = useState<TrafficRange>("week");
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("all");
  const [orderTab, setOrderTab] = useState<OrderTab>("in_progress");
  const [refreshTick, setRefreshTick] = useState(0);
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [voidOrder, setVoidOrder] = useState<OrderRecord | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidError, setVoidError] = useState("");
  const [deleteOrder, setDeleteOrder] = useState<OrderRecord | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [historyStart, setHistoryStart] = useState(() => toDateInput(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)));
  const [historyEnd, setHistoryEnd] = useState(() => toDateInput(new Date()));
  const [historyStartTime, setHistoryStartTime] = useState("00:00");
  const [historyEndTime, setHistoryEndTime] = useState("23:59");
  const [orderStatusFilter, setOrderStatusFilter] = useState<OrderStatus | "all">("all");
  const [orderTypeFilter, setOrderTypeFilter] = useState<OrderType | "all">("all");
  const [orderSortBy, setOrderSortBy] = useState<"createdAt" | "total">("createdAt");
  const rawMenuItems = state.menuItems;
  const menuItems = useMemo(() => rawMenuItems.map(toMenuItemRecord), [rawMenuItems]);
  const menuCategories = state.menuCategories;
  const menuLoading = state.menuLoading;
  const menuError = state.menuError;
  const [menuCategoryFilter, setMenuCategoryFilter] = useState<string>("all");
  const [menuStockFilter, setMenuStockFilter] = useState<MenuStockFilter>("all");
  const [menuEditorOpen, setMenuEditorOpen] = useState(false);
  const [editingMenu, setEditingMenu] = useState<MenuItemRecord | null>(null);
  const [menuDraft, setMenuDraft] = useState<MenuDraft>(() => buildMenuDraft(menuCategories));
  const [menuFormError, setMenuFormError] = useState("");
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [categoryDraft, setCategoryDraft] = useState("");
  const [categoryError, setCategoryError] = useState("");
  const [customers, setCustomers] = useState<CustomerRecord[]>(() => (
    readJsonStorage<CustomerRecord[]>(CUSTOMER_STORAGE_KEY, [])
  ));
  const [crmQuery, setCrmQuery] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerRecord | null>(null);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerDraft, setCustomerDraft] = useState<CustomerDraft>(() => buildCustomerDraft());
  const [customerFormError, setCustomerFormError] = useState("");
  const [customerNoteDraft, setCustomerNoteDraft] = useState("");
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>(() => staffMembersSeed);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState("");
  const [staffQuery, setStaffQuery] = useState("");
  const [staffRoleFilter, setStaffRoleFilter] = useState<StaffRoleId | "all">("all");
  const [staffTeamFilter, setStaffTeamFilter] = useState<string>("all");
  const [staffStatusFilter, setStaffStatusFilter] = useState<StaffStatus | "all">("all");
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [staffDraft, setStaffDraft] = useState({
    name: "",
    nickname: "",
    role: "SERVICE" as StaffRoleId,
    team: "",
    phone: "",
    email: "",
    pin: "",
    status: "active" as StaffStatus
  });
  const [staffFormError, setStaffFormError] = useState("");
  const [staffSaving, setStaffSaving] = useState(false);
  const [deleteStaffModal, setDeleteStaffModal] = useState<StaffMember | null>(null);
  const [permissionModalOpen, setPermissionModalOpen] = useState(false);
  const [permissionStaff, setPermissionStaff] = useState<StaffMember | null>(null);
  const [permissionDraft, setPermissionDraft] = useState<PermissionId[]>([]);
  const [permissionSaving, setPermissionSaving] = useState(false);
  const [attendanceShiftFilter, setAttendanceShiftFilter] = useState<ShiftSlotId | "all">("all");
  const [attendanceStatusFilter, setAttendanceStatusFilter] = useState<AttendanceStatus | "all">("all");
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [checkInModalOpen, setCheckInModalOpen] = useState(false);
  const [checkInPin, setCheckInPin] = useState("");
  const [checkInError, setCheckInError] = useState("");
  const [checkInStaff, setCheckInStaff] = useState<{ id: string; name: string; role: StaffRoleId } | null>(null);
  const [checkInShift, setCheckInShift] = useState<ShiftSlotId>("");
  const [showStaffPin, setShowStaffPin] = useState(false);
  const [shiftSlots, setShiftSlots] = useState<ShiftSlot[]>(() => staffShiftSlotsSeed);
  const [shiftPlan, setShiftPlan] = useState<Record<string, ShiftPlanSlots>>(() => staffShiftPlanSeed);
  const [shiftMinimum, setShiftMinimum] = useState<Record<ShiftSlotId, number>>(() => staffMinimumPerShiftSeed);
  const [daysOffMode, setDaysOffMode] = useState<DaysOffMode>("auto");
  const [manualDaysOff, setManualDaysOff] = useState<Record<string, number>>(() => {
    const defaults: Record<string, number> = {};
    for (const member of staffMembersSeed) {
      defaults[member.id] = 2;
    }
    return defaults;
  });
  const [daysOffMin, setDaysOffMin] = useState(1);
  const [daysOffMax, setDaysOffMax] = useState(3);
  const [allowDoubleShift, setAllowDoubleShift] = useState(false);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleSaveNote, setScheduleSaveNote] = useState("");
  const [scheduleAlert, setScheduleAlert] = useState("");
  const [floorZones, setFloorZones] = useState<ZoneRecord[]>([]);
  const [floorTables, setFloorTables] = useState<TableRecord[]>([]);
  const [floorLoading, setFloorLoading] = useState(false);
  const [floorError, setFloorError] = useState("");
  const [floorType, setFloorType] = useState<"DINE_IN" | "TAKEAWAY">("DINE_IN");
  const [floorZoneId, setFloorZoneId] = useState("");
  const [floorZoneModalOpen, setFloorZoneModalOpen] = useState(false);
  const [floorZoneDraft, setFloorZoneDraft] = useState({ id: "", label: "", count: 0, seats: 4 });
  const [floorZoneError, setFloorZoneError] = useState("");
  const [floorBulkModalOpen, setFloorBulkModalOpen] = useState(false);
  const [floorBulkDraft, setFloorBulkDraft] = useState({ count: 10, seats: 4 });
  const [floorTableModalOpen, setFloorTableModalOpen] = useState(false);
  const [floorTableDraft, setFloorTableDraft] = useState({ id: "", label: "", seats: 4 });
  const [floorTableError, setFloorTableError] = useState("");
  const [printers, setPrinters] = useState<Printer[]>([]);
  const [printerStatuses, setPrinterStatuses] = useState<Record<string, PrinterStatus>>({});
  const [printerMenuOpen, setPrinterMenuOpen] = useState(false);
  const prevNavRef = useRef<NavId | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setFloorLoading(true);
      setFloorError("");
      const [zonesRes, tablesRes] = await Promise.all([getZones(), getTables()]);
      if (!alive) return;
      if (!zonesRes.ok || !tablesRes.ok) {
        setFloorError("โหลดข้อมูลโซน/โต๊ะไม่สำเร็จ");
        setFloorLoading(false);
        return;
      }
      setFloorZones(zonesRes.zones);
      setFloorTables(tablesRes.tables);
      setFloorLoading(false);
    };
    load();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const loadPrinters = async () => {
      const res = await getPrinters();
      if (!alive || !res.ok) return;
      setPrinters(res.data.printers);
    };
    const pollStatuses = async () => {
      const res = await getPrinterStatuses();
      if (!alive || !res.ok) return;
      setPrinterStatuses(res.data.statuses);
    };
    loadPrinters();
    pollStatuses();
    const id = setInterval(pollStatuses, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const loadStaffPlanner = async () => {
      setStaffLoading(true);
      setStaffError("");
      const [staffRes, shiftRes, scheduleRes, daysOffRes] = await Promise.all([
        getStaffStore(),
        getShiftStore(),
        getScheduleStore(),
        getDaysOffStore()
      ]);
      if (!alive) return;
      const errors: string[] = [];

      let nextSlots = staffShiftSlotsSeed;
      if (staffRes.ok) {
        setStaffMembers(staffRes.data?.staff?.members ?? []);
      } else {
        errors.push("โหลดข้อมูลพนักงานไม่สำเร็จ");
      }

      if (shiftRes.ok) {
        const shifts = shiftRes.data?.shifts;
        nextSlots = Array.isArray(shifts?.slots) && shifts.slots.length > 0 ? shifts.slots : staffShiftSlotsSeed;
        setShiftSlots(nextSlots);
        setShiftMinimum(shifts?.minimum ?? {});
      } else {
        errors.push("โหลดข้อมูลกะไม่สำเร็จ");
      }

      if (scheduleRes.ok) {
        const schedule = scheduleRes.data?.schedule;
        const plan = schedule?.plan ?? {};
        setShiftPlan(normalizeShiftPlan(plan, nextSlots));
      } else {
        errors.push("โหลดข้อมูลตารางกะไม่สำเร็จ");
      }

      if (daysOffRes.ok) {
        const daysOff = daysOffRes.data?.daysOff;
        if (daysOff) {
          setDaysOffMode(daysOff.mode ?? "auto");
          setManualDaysOff(daysOff.manual ?? {});
          setDaysOffMin(Number.isFinite(daysOff.minPerWeek) ? daysOff.minPerWeek : 1);
          setDaysOffMax(Number.isFinite(daysOff.maxPerWeek) ? daysOff.maxPerWeek : 3);
          setAllowDoubleShift(Boolean(daysOff.allowDoubleShift));
        }
      } else {
        errors.push("โหลดข้อมูลวันหยุดไม่สำเร็จ");
      }

      setStaffError(errors.join(" • "));
      setStaffLoading(false);
    };
    loadStaffPlanner();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    writeJsonStorage(CUSTOMER_STORAGE_KEY, customers);
  }, [customers]);

  useEffect(() => {
    setShiftPlan((prev) => normalizeShiftPlan(prev, shiftSlots));
  }, [shiftSlots]);

  useEffect(() => {
    setShiftMinimum((prev) => {
      let changed = false;
      const next: Record<ShiftSlotId, number> = { ...prev };
      for (const slot of shiftSlots) {
        if (!Number.isFinite(next[slot.id])) {
          next[slot.id] = 2;
          changed = true;
        }
      }
      for (const slotId of Object.keys(next)) {
        if (!shiftSlots.some((slot) => slot.id === slotId)) {
          delete next[slotId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [shiftSlots]);

  useEffect(() => {
    setManualDaysOff((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const member of staffMembers) {
        if (!Number.isFinite(next[member.id])) {
          next[member.id] = 2;
          changed = true;
        }
      }
      for (const staffId of Object.keys(next)) {
        if (!staffMembers.some((member) => member.id === staffId)) {
          delete next[staffId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [staffMembers]);

  useEffect(() => {
    if (scheduleSaveNote) setScheduleSaveNote("");
  }, [allowDoubleShift, daysOffMax, daysOffMin, daysOffMode, manualDaysOff, shiftPlan, shiftSlots]);

  const userLabel = state.staffNickname || state.staffName || state.role || "ผู้ใช้";
  const userInitial = userLabel ? userLabel[0] : "U";
  const performedBy = state.staffId ?? state.role ?? "system";
  const activeMeta = navMeta[activeNavId];
  const menuById = useMemo(() => (
    new Map(menuItems.map((item) => [item.id, item]))
  ), [menuItems]);
  const nowTs = useMemo(
    () => Date.now(),
    [refreshTick, state.activityLog, state.orderHistory, state.tickets]
  );
  const orderHistoryEntries = useMemo(
    () => state.orderHistory.filter((entry) => entry.closedAt || entry.status === "VOID"),
    [state.orderHistory]
  );
  const latestHistoryTs = useMemo(() => {
    let latest = 0;
    for (const entry of orderHistoryEntries) {
      const stamp = entry.closedAt ?? entry.billedAt ?? entry.openedAt ?? 0;
      if (stamp > latest) latest = stamp;
    }
    return latest;
  }, [orderHistoryEntries]);
  const unreadOrderCount = useMemo(() => {
    if (!orderHistoryEntries.length) return 0;
    return orderHistoryEntries.filter((entry) => {
      const stamp = entry.closedAt ?? entry.billedAt ?? entry.openedAt ?? 0;
      return stamp > lastSeenOrderTs;
    }).length;
  }, [orderHistoryEntries, lastSeenOrderTs]);
  const ordersBadge = unreadOrderCount > 0 ? String(unreadOrderCount) : undefined;
  const activeOrders = useMemo(() => {
    return Object.values(state.tickets)
      .filter((ticket) => ticket.items.length > 0 || ticket.isBilled)
      .map((ticket) => {
      const orderType: OrderType = ticket.orderType === "TAKEAWAY" ? "TAKEAWAY" : "DINE_IN";
      const items: OrderItem[] = ticket.items.map((item) => ({
        menuId: item.menuId,
        name: item.name,
        qty: item.qty,
        price: item.priceInclVat
      }));
      const status = inferOrderStatus(ticket.items, ticket.isBilled);
      return {
        id: ticket.orderId ?? `${ticket.tableId}-${ticket.openedAt}`,
        billNo: buildBillNo(orderType, ticket.openedAt),
        tableId: ticket.tableId,
        tableLabel: buildTableLabel(orderType, ticket.tableId),
        orderType,
        status,
        total: calcOrderTotal(items),
        createdAt: ticket.openedAt,
        paidAt: ticket.billedAt,
        staff: ticket.openedBy ?? "-",
        cashier: ticket.billedBy ?? "-",
        items,
        source: "active"
      } as OrderRecord;
    });
  }, [state.tickets]);
  const historyOrders = useMemo(() => {
    return orderHistoryEntries.map((entry) => {
      const items: OrderItem[] = entry.items.map((item) => ({
        menuId: item.menuId,
        name: item.name,
        qty: item.qty,
        price: item.priceInclVat
      }));
      return {
        id: entry.id,
        billNo: buildBillNo(entry.orderType, entry.openedAt),
        tableId: entry.tableId,
        tableLabel: buildTableLabel(entry.orderType, entry.tableId),
        orderType: entry.orderType,
        status: entry.status,
        total: calcOrderTotal(items),
        createdAt: entry.openedAt,
        paidAt: entry.closedAt ?? entry.billedAt,
        staff: entry.openedBy ?? "-",
        cashier: entry.billedBy ?? "-",
        items,
        voidReason: entry.voidReason,
        source: "history"
      } as OrderRecord;
    });
  }, [orderHistoryEntries]);
  const paidHistoryOrders = useMemo(
    () => historyOrders.filter((order): order is OrderRecord & { paidAt: number } => (
      order.status === "PAID" && typeof order.paidAt === "number"
    )),
    [historyOrders]
  );
  const allOrders = useMemo(() => {
    const map = new Map<string, OrderRecord>();
    for (const order of activeOrders) {
      map.set(order.id, order);
    }
    for (const order of historyOrders) {
      map.set(order.id, order);
    }
    return Array.from(map.values());
  }, [activeOrders, historyOrders]);
  const chartRanges = useMemo(() => ({
    today: {
      ...chartMeta.today,
      data: buildSalesSeries({
        orders: paidHistoryOrders,
        nowTs,
        bucketMs: HOUR_MS,
        count: 24,
        labelForIndex: (bucketStart) => `${pad(new Date(bucketStart).getHours(), 2)}:00`
      })
    },
    week: {
      ...chartMeta.week,
      data: buildSalesSeries({
        orders: paidHistoryOrders,
        nowTs,
        bucketMs: DAY_MS,
        count: 7,
        labelForIndex: (bucketStart) => weekdayLabels[new Date(bucketStart).getDay()]
      })
    },
    month: {
      ...chartMeta.month,
      data: buildSalesSeries({
        orders: paidHistoryOrders,
        nowTs,
        bucketMs: DAY_MS * 7,
        count: 4,
        labelForIndex: (_, index) => `สัปดาห์ ${index + 1}`
      })
    }
  }), [nowTs, paidHistoryOrders]);
  const rangeMeta = chartRanges[chartRange];
  const chart = buildChartPaths(rangeMeta.data);
  const chartTicks = rangeMeta.data.filter((_, index) => index % 2 === 0).map((point) => point.time);
  const trafficRanges = useMemo(() => ({
    week: { label: "รายสัปดาห์", data: buildTrafficDays(paidHistoryOrders, 7, nowTs) },
    "3m": { label: "3 เดือน", data: buildTrafficMonths(paidHistoryOrders, 3, nowTs) },
    "6m": { label: "6 เดือน", data: buildTrafficMonths(paidHistoryOrders, 6, nowTs) },
    "12m": { label: "12 เดือน", data: buildTrafficMonths(paidHistoryOrders, 12, nowTs) }
  }), [nowTs, paidHistoryOrders]);
  const trafficData = trafficRanges[trafficRange].data;
  const trafficMax = Math.max(
    ...trafficData.map((item) => item.direct + item.online),
    1
  );
  const dashboardStats = useMemo(() => {
    const todayStart = startOfDay(nowTs);
    const todayEnd = todayStart + DAY_MS;
    const yesterdayStart = todayStart - DAY_MS;
    const paidRevenueToday = sumPaidOrders(paidHistoryOrders, todayStart, todayEnd);
    const paidRevenueYesterday = sumPaidOrders(paidHistoryOrders, yesterdayStart, todayStart);
    const ordersTodayCount = allOrders.filter((order) => isSameDay(order.createdAt, todayStart)).length;
    const ordersYesterdayCount = allOrders.filter((order) => isSameDay(order.createdAt, yesterdayStart)).length;
    const voidOrdersToday = historyOrders.filter((order) => (
      order.status === "VOID" && isSameDay(order.paidAt ?? order.createdAt, todayStart)
    )).length;
    const voidOrdersYesterday = historyOrders.filter((order) => (
      order.status === "VOID" && isSameDay(order.paidAt ?? order.createdAt, yesterdayStart)
    )).length;
    const paidOrdersToday = paidHistoryOrders.filter((order) => (
      order.paidAt >= todayStart && order.paidAt < todayEnd
    ));
    const orderChannelCounts: Record<OrderType, number> = {
      DINE_IN: 0,
      TAKEAWAY: 0,
      DELIVERY: 0
    };
    for (const order of paidOrdersToday) {
      orderChannelCounts[order.orderType] += 1;
    }
    const orderChannelTotal = paidOrdersToday.length;
    const orderChannelItems: DonutItem[] = ORDER_TYPE_KEYS
      .map((type) => {
        const count = orderChannelCounts[type];
        const percent = orderChannelTotal > 0 ? Math.round((count / orderChannelTotal) * 100) : 0;
        return {
          name: orderTypeLabel[type],
          count,
          percent,
          color: orderChannelColors[type]
        };
      })
      .filter((item) => item.count > 0);
    return {
      paidRevenueToday,
      paidRevenueYesterday,
      ordersTodayCount,
      ordersYesterdayCount,
      voidOrdersToday,
      voidOrdersYesterday,
      orderChannelItems,
      orderChannelTotal
    };
  }, [allOrders, historyOrders, nowTs, paidHistoryOrders]);
  const orderChannelGradient = useMemo(
    () => buildConicGradient(dashboardStats.orderChannelItems),
    [dashboardStats.orderChannelItems]
  );
  const menuSales = useMemo(() => {
    const map = new Map<string, { qty: number; revenue: number }>();
    const menuIdByName = new Map(menuItems.map((item) => [item.name, item.id]));
    for (const kot of state.kotHistory) {
      if (kot.type !== KOT_TYPE.NEW) continue;
      if (!isSameDay(kot.createdAt, nowTs)) continue;
      for (const line of kot.lines) {
        const menuId = menuIdByName.get(line.name);
        if (!menuId) continue;
        const menuItem = menuById.get(menuId);
        const price = menuItem?.priceInclVat ?? 0;
        const prev = map.get(menuId) ?? { qty: 0, revenue: 0 };
        map.set(menuId, {
          qty: prev.qty + line.qty,
          revenue: prev.revenue + line.qty * price
        });
      }
    }
    return map;
  }, [menuById, menuItems, nowTs, state.kotHistory]);
  const topProducts = useMemo(() => {
    const items: TopProduct[] = [];
    for (const [menuId, data] of menuSales.entries()) {
      const menuItem = menuById.get(menuId);
      if (!menuItem) continue;
      const status = getMenuStockStatus(menuItem);
      const stockLabel = menuItem.stockTracking && status !== "sold_out"
        ? `เหลือ ${menuItem.stock}`
        : menuStatusMeta[status].label;
      items.push({
        id: menuId,
        name: menuItem.name,
        category: menuItem.category,
        sales: data.qty,
        revenue: data.revenue,
        stockStatus: status,
        stockLabel,
        image: menuItem.image
      });
    }
    return items.sort((a, b) => b.sales - a.sales);
  }, [menuById, menuSales]);
  const totalSoldQty = useMemo(() => {
    let total = 0;
    for (const entry of menuSales.values()) total += entry.qty;
    return total;
  }, [menuSales]);
  const lowStockCount = useMemo(() => (
    menuItems.filter((item) => item.stockTracking && item.stock <= item.lowStock).length
  ), [menuItems]);
  const query = searchQuery.trim().toLowerCase();
  const filteredProducts = query
    ? topProducts.filter((product) => (
      product.name.toLowerCase().includes(query)
      || product.category.toLowerCase().includes(query)
    ))
    : topProducts;
  const activityFeed = useMemo(() => (
    state.activityLog.map((activity) => ({
      ...activity,
      time: formatRelativeTime(activity.createdAt, nowTs)
    }))
  ), [nowTs, state.activityLog]);
  const filteredActivities = query
    ? activityFeed.filter((activity) => activity.message.toLowerCase().includes(query))
    : activityFeed;
  const activityItems = filteredActivities.filter((activity) => {
    if (activityFilter === "alerts") {
      return activity.status === "warning" || activity.status === "danger";
    }
    if (activityFilter === "payments") {
      return activity.type === "payment";
    }
    return true;
  });
  const displayedProducts = showAllProducts ? filteredProducts : filteredProducts.slice(0, 3);
  const canToggleProducts = filteredProducts.length > 3;
  const notificationItems = activityFeed.slice(0, 3);
  const canVoid = !state.viewOnly && canVoidBill;
  const staffTeams = useMemo(
    () => Array.from(new Set(staffMembers.map((member) => member.team))),
    [staffMembers]
  );
  const staffRoleOptions = Object.keys(staffRoleMeta) as StaffRoleId[];
  const shiftSlotById = useMemo(
    () => new Map(shiftSlots.map((slot) => [slot.id, slot])),
    [shiftSlots]
  );
  const staffById = useMemo(
    () => new Map(staffMembers.map((member) => [member.id, member])),
    [staffMembers]
  );
  const staffQueryValue = staffQuery.trim().toLowerCase();
  const filteredStaffMembers = staffMembers.filter((member) => {
    if (staffRoleFilter !== "all" && member.role !== staffRoleFilter) return false;
    if (staffTeamFilter !== "all" && member.team !== staffTeamFilter) return false;
    if (staffStatusFilter !== "all" && member.status !== staffStatusFilter) return false;
    if (!staffQueryValue) return true;
    const haystack = `${member.name} ${member.nickname ?? ""} ${member.phone}`.toLowerCase();
    return haystack.includes(staffQueryValue);
  });
  const attendanceSummary = useMemo(() => {
    const summary: Record<AttendanceStatus, number> = { on_time: 0, late: 0, absent: 0, leave: 0, early_leave: 0 };
    for (const record of attendanceRecords) {
      summary[record.status] += 1;
    }
    return summary;
  }, [attendanceRecords]);
  const filteredAttendanceRecords = attendanceRecords.filter((record) => {
    if (attendanceShiftFilter !== "all" && record.shiftId !== attendanceShiftFilter) return false;
    if (attendanceStatusFilter !== "all" && record.status !== attendanceStatusFilter) return false;
    return true;
  });
  const activeStaffCount = staffMembers.filter((member) => member.status === "active").length;
  const checkedInCount = attendanceRecords.filter((record) => Boolean(record.checkIn)).length;
  const missingCheckInCount = attendanceRecords.filter((record) => (
    !record.checkIn && record.status !== "leave"
  )).length;
  const shiftMinimumSummary = useMemo(
    () => shiftSlots
      .map((slot) => `${slot.label} ${shiftMinimum[slot.id] ?? 0} คน`)
      .join(" • "),
    [shiftSlots, shiftMinimum]
  );
  const daysOffAuto = useMemo(() => {
    const workedDays: Record<string, Set<string>> = {};
    for (const member of staffMembers) {
      workedDays[member.id] = new Set<string>();
    }
    for (const day of staffShiftDays) {
      const dayPlan = shiftPlan[day] ?? {};
      for (const slotId of Object.keys(dayPlan)) {
        for (const staffId of dayPlan[slotId] ?? []) {
          workedDays[staffId]?.add(day);
        }
      }
    }
    const result: Record<string, number> = {};
    for (const member of staffMembers) {
      const daysWorked = workedDays[member.id]?.size ?? 0;
      result[member.id] = Math.max(0, staffShiftDays.length - daysWorked);
    }
    return result;
  }, [shiftPlan, staffMembers]);
  const shiftRanges = useMemo(() => {
    const map = new Map<ShiftSlotId, { start: number; end: number }>();
    for (const slot of shiftSlots) {
      const range = buildShiftRange(slot);
      if (range) map.set(slot.id, range);
    }
    return map;
  }, [shiftSlots]);
  const scheduleIssues = useMemo(() => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const workload: {
      staffId: string;
      name: string;
      shifts: number;
      hours: number;
      daysWorked: number;
      daysOff: number;
    }[] = [];

    if (daysOffMin > daysOffMax) {
      errors.push("จำนวนวันหยุดขั้นต่ำมากกว่าสูงสุด");
    }

    for (const day of staffShiftDays) {
      const dayPlan = shiftPlan[day] ?? {};
      for (const slot of shiftSlots) {
        const assigned = dayPlan[slot.id] ?? [];
        const required = shiftMinimum[slot.id] ?? 0;
        if (required > 0 && assigned.length < required) {
          warnings.push(`วัน${day} ${slot.label} ขาดอีก ${required - assigned.length} คน`);
        }
      }
    }

    const staffDayAssignments: Record<string, Record<string, ShiftSlotId[]>> = {};
    for (const member of staffMembers) {
      staffDayAssignments[member.id] = {};
    }
    for (const day of staffShiftDays) {
      const dayPlan = shiftPlan[day] ?? {};
      for (const slotId of Object.keys(dayPlan)) {
        for (const staffId of dayPlan[slotId] ?? []) {
          const entry = staffDayAssignments[staffId] ?? {};
          const slots = entry[day] ?? [];
          if (!slots.includes(slotId)) slots.push(slotId);
          entry[day] = slots;
          staffDayAssignments[staffId] = entry;
        }
      }
    }

    for (const member of staffMembers) {
      const dayMap = staffDayAssignments[member.id] ?? {};
      let totalMinutes = 0;
      let totalShifts = 0;
      let daysWorked = 0;

      for (const day of staffShiftDays) {
        const slots = dayMap[day] ?? [];
        if (slots.length > 0) daysWorked += 1;
        totalShifts += slots.length;

        if (!allowDoubleShift && slots.length > 1) {
          errors.push(`พนักงาน ${member.name} มีมากกว่า 1 กะในวัน${day}`);
        }
        if (allowDoubleShift && slots.length > 2) {
          errors.push(`พนักงาน ${member.name} มีมากกว่า 2 กะในวัน${day}`);
        }

        const ranges = slots
          .map((slotId) => shiftRanges.get(slotId))
          .filter((range): range is { start: number; end: number } => Boolean(range))
          .sort((a, b) => a.start - b.start);
        for (let i = 1; i < ranges.length; i += 1) {
          if (rangesOverlap(ranges[i - 1], ranges[i])) {
            errors.push(`พนักงาน ${member.name} มีกะเวลาซ้อนกันในวัน${day}`);
            break;
          }
        }

        for (const slotId of slots) {
          const range = shiftRanges.get(slotId);
          if (range) totalMinutes += range.end - range.start;
        }
      }

      const daysOffValue = daysOffMode === "manual"
        ? (manualDaysOff[member.id] ?? 0)
        : (daysOffAuto[member.id] ?? 0);
      if (daysOffValue < daysOffMin) {
        errors.push(`วันหยุดของ ${member.name} ต่ำกว่า ${daysOffMin} วัน`);
      }
      if (daysOffValue > daysOffMax) {
        warnings.push(`วันหยุดของ ${member.name} มากกว่า ${daysOffMax} วัน`);
      }

      workload.push({
        staffId: member.id,
        name: member.name,
        shifts: totalShifts,
        hours: Number((totalMinutes / 60).toFixed(1)),
        daysWorked,
        daysOff: daysOffValue
      });
    }

    if (workload.length > 0) {
      const totalShifts = workload.reduce((sum, row) => sum + row.shifts, 0);
      const totalHours = workload.reduce((sum, row) => sum + row.hours, 0);
      const avgShifts = totalShifts / workload.length;
      const avgHours = totalHours / workload.length;
      for (const row of workload) {
        if (row.shifts > avgShifts + 1) {
          warnings.push(`ภาระงานของ ${row.name} สูงกว่าค่าเฉลี่ย (${row.shifts} กะ)`);
        }
        if (row.hours > avgHours + 4) {
          warnings.push(`ชั่วโมงของ ${row.name} สูงกว่าค่าเฉลี่ย (${row.hours} ชม.)`);
        }
      }
    }

    return { errors, warnings, workload };
  }, [
    allowDoubleShift,
    daysOffAuto,
    daysOffMax,
    daysOffMin,
    daysOffMode,
    manualDaysOff,
    shiftPlan,
    shiftSlots,
    shiftMinimum,
    shiftRanges,
    staffMembers
  ]);
  const workloadByStaff = useMemo(() => (
    new Map(scheduleIssues.workload.map((row) => [row.staffId, row]))
  ), [scheduleIssues.workload]);
  const workloadStats = useMemo(() => {
    if (scheduleIssues.workload.length === 0) {
      return { avgShifts: 0, avgHours: 0 };
    }
    const totalShifts = scheduleIssues.workload.reduce((sum, row) => sum + row.shifts, 0);
    const totalHours = scheduleIssues.workload.reduce((sum, row) => sum + row.hours, 0);
    return {
      avgShifts: totalShifts / scheduleIssues.workload.length,
      avgHours: totalHours / scheduleIssues.workload.length
    };
  }, [scheduleIssues.workload]);
  const canAssignStaffToSlot = useCallback((day: string, slotId: ShiftSlotId, staffId: string) => {
    const dayPlan = shiftPlan[day] ?? {};
    const assignedSlots = Object.keys(dayPlan).filter((id) => (dayPlan[id] ?? []).includes(staffId));
    if (!allowDoubleShift && assignedSlots.length >= 1) return false;
    if (allowDoubleShift && assignedSlots.length >= 2) return false;
    const newRange = shiftRanges.get(slotId);
    if (!newRange) return true;
    for (const existingSlotId of assignedSlots) {
      const existingRange = shiftRanges.get(existingSlotId);
      if (existingRange && rangesOverlap(existingRange, newRange)) {
        return false;
      }
    }
    return true;
  }, [allowDoubleShift, shiftPlan, shiftRanges]);
  const updateShiftSlot = (slotId: ShiftSlotId, patch: Partial<ShiftSlot>) => {
    setShiftSlots((prev) => prev.map((slot) => (slot.id === slotId ? { ...slot, ...patch } : slot)));
  };
  const handleAddShiftSlot = () => {
    const newId = makeId("shift");
    setShiftSlots((prev) => ([
      ...prev,
      { id: newId, label: "กะใหม่", start: "09:00", end: "17:00" }
    ]));
    setShiftMinimum((prev) => ({ ...prev, [newId]: 2 }));
    setShiftPlan((prev) => {
      const next: Record<string, ShiftPlanSlots> = {};
      for (const day of staffShiftDays) {
        next[day] = { ...(prev[day] ?? {}), [newId]: [] };
      }
      return next;
    });
  };
  const handleRemoveShiftSlot = (slotId: ShiftSlotId) => {
    setShiftSlots((prev) => prev.filter((slot) => slot.id !== slotId));
    setShiftMinimum((prev) => {
      const next = { ...prev };
      delete next[slotId];
      return next;
    });
    setShiftPlan((prev) => {
      const next: Record<string, ShiftPlanSlots> = {};
      for (const day of staffShiftDays) {
        const dayPlan = { ...(prev[day] ?? {}) };
        delete dayPlan[slotId];
        next[day] = dayPlan;
      }
      return next;
    });
  };
  const handleAddStaffToPlan = (day: string, slotId: ShiftSlotId, staffId: string) => {
    if (!canAssignStaffToSlot(day, slotId, staffId)) {
      setScheduleAlert("ไม่สามารถเพิ่มพนักงานได้ เนื่องจากซ้อนกะหรือเกินจำนวนควงกะ");
      return;
    }
    setShiftPlan((prev) => {
      const dayPlan = { ...(prev[day] ?? {}) };
      const current = dayPlan[slotId] ?? [];
      if (current.includes(staffId)) return prev;
      if (scheduleAlert) setScheduleAlert("");
      return {
        ...prev,
        [day]: {
          ...dayPlan,
          [slotId]: [...current, staffId]
        }
      };
    });
  };
  const handleRemoveStaffFromPlan = (day: string, slotId: ShiftSlotId, staffId: string) => {
    setShiftPlan((prev) => {
      const dayPlan = { ...(prev[day] ?? {}) };
      const current = dayPlan[slotId] ?? [];
      return {
        ...prev,
        [day]: {
          ...dayPlan,
          [slotId]: current.filter((id) => id !== staffId)
        }
      };
    });
    if (scheduleAlert) setScheduleAlert("");
  };

  const autoFillSchedule = () => {
    const nextPlan: Record<string, ShiftPlanSlots> = {};
    for (const day of staffShiftDays) {
      const dayPlan = shiftPlan[day] ?? {};
      const nextDay: ShiftPlanSlots = {};
      for (const slot of shiftSlots) {
        nextDay[slot.id] = [...(dayPlan[slot.id] ?? [])];
      }
      nextPlan[day] = nextDay;
    }

    const stats = new Map<string, { shifts: number; hours: number; daysWorked: Set<string> }>();
    for (const member of staffMembers) {
      stats.set(member.id, { shifts: 0, hours: 0, daysWorked: new Set() });
    }

    for (const day of staffShiftDays) {
      const dayPlan = nextPlan[day] ?? {};
      for (const slotId of Object.keys(dayPlan)) {
        for (const staffId of dayPlan[slotId] ?? []) {
          const stat = stats.get(staffId);
          if (!stat) continue;
          stat.shifts += 1;
          const range = shiftRanges.get(slotId);
          if (range) stat.hours += (range.end - range.start) / 60;
          stat.daysWorked.add(day);
        }
      }
    }

    const canAssignToPlan = (plan: Record<string, ShiftPlanSlots>, day: string, slotId: ShiftSlotId, staffId: string) => {
      const dayPlan = plan[day] ?? {};
      const assignedSlots = Object.keys(dayPlan).filter((id) => (dayPlan[id] ?? []).includes(staffId));
      if (!allowDoubleShift && assignedSlots.length >= 1) return false;
      if (allowDoubleShift && assignedSlots.length >= 2) return false;
      const newRange = shiftRanges.get(slotId);
      if (!newRange) return true;
      for (const existingSlotId of assignedSlots) {
        const existingRange = shiftRanges.get(existingSlotId);
        if (existingRange && rangesOverlap(existingRange, newRange)) return false;
      }
      return true;
    };

    let filled = 0;
    let remaining = 0;

    for (const day of staffShiftDays) {
      for (const slot of shiftSlots) {
        const required = shiftMinimum[slot.id] ?? 0;
        const assigned = nextPlan[day]?.[slot.id] ?? [];
        while (assigned.length < required) {
          const candidates = staffMembers
            .filter((member) => !assigned.includes(member.id) && canAssignToPlan(nextPlan, day, slot.id, member.id))
            .sort((a, b) => {
              const aStat = stats.get(a.id);
              const bStat = stats.get(b.id);
              const shiftDiff = (aStat?.shifts ?? 0) - (bStat?.shifts ?? 0);
              if (shiftDiff !== 0) return shiftDiff;
              const hourDiff = (aStat?.hours ?? 0) - (bStat?.hours ?? 0);
              if (hourDiff !== 0) return hourDiff;
              const dayDiff = (aStat?.daysWorked.size ?? 0) - (bStat?.daysWorked.size ?? 0);
              if (dayDiff !== 0) return dayDiff;
              return a.name.localeCompare(b.name);
            });

          if (candidates.length === 0) {
            remaining += required - assigned.length;
            break;
          }

          const chosen = candidates[0];
          assigned.push(chosen.id);
          const stat = stats.get(chosen.id);
          if (stat) {
            stat.shifts += 1;
            const range = shiftRanges.get(slot.id);
            if (range) stat.hours += (range.end - range.start) / 60;
            stat.daysWorked.add(day);
          }
          filled += 1;
        }
        nextPlan[day][slot.id] = assigned;
      }
    }

    setShiftPlan(nextPlan);
    if (remaining > 0) {
      setScheduleAlert(`เติมอัตโนมัติแล้ว ${filled} คน แต่ยังขาด ${remaining} ตำแหน่ง`);
    } else {
      setScheduleAlert(`เติมอัตโนมัติครบ ${filled} คน`);
    }
  };

  const openStaffModal = (member?: StaffMember) => {
    if (member) {
      setEditingStaff(member);
      setStaffDraft({
        name: member.name,
        nickname: member.nickname ?? "",
        role: member.role,
        team: member.team,
        phone: member.phone,
        email: member.email ?? "",
        pin: member.pin ?? "",
        status: member.status
      });
    } else {
      setEditingStaff(null);
      setStaffDraft({
        name: "",
        nickname: "",
        role: "SERVICE",
        team: "",
        phone: "",
        email: "",
        pin: "",
        status: "active"
      });
    }
    setStaffFormError("");
    setStaffModalOpen(true);
  };

  const closeStaffModal = () => {
    setStaffModalOpen(false);
    setEditingStaff(null);
    setStaffFormError("");
  };

  const handleSaveStaff = async () => {
    if (!staffDraft.name.trim()) {
      setStaffFormError("กรุณากรอกชื่อพนักงาน");
      return;
    }
    if (!staffDraft.pin.trim() || staffDraft.pin.length < 4) {
      setStaffFormError("กรุณากรอก PIN อย่างน้อย 4 หลัก");
      return;
    }
    setStaffSaving(true);
    setStaffFormError("");
    const memberData = {
      id: editingStaff?.id,
      name: staffDraft.name.trim(),
      nickname: staffDraft.nickname.trim(),
      role: staffDraft.role,
      team: staffDraft.team.trim(),
      phone: staffDraft.phone.trim(),
      email: staffDraft.email.trim(),
      pin: staffDraft.pin.trim(),
      status: staffDraft.status
    };
    const res = await createOrUpdateStaffMember(memberData, performedBy);
    if (!res.ok) {
      setStaffFormError(res.error === "pin_already_used" ? "PIN นี้ถูกใช้แล้ว" : "บันทึกไม่สำเร็จ");
      setStaffSaving(false);
      return;
    }
    if (editingStaff) {
      setStaffMembers((prev) => prev.map((m) => (m.id === res.data.member.id ? res.data.member : m)));
    } else {
      setStaffMembers((prev) => [...prev, res.data.member]);
    }
    setStaffSaving(false);
    closeStaffModal();
  };

  const handleDeleteStaff = async () => {
    if (!deleteStaffModal) return;
    const res = await deleteStaffMember(deleteStaffModal.id, performedBy);
    if (res.ok) {
      setStaffMembers((prev) => prev.filter((m) => m.id !== deleteStaffModal.id));
    }
    setDeleteStaffModal(null);
  };

  const openPermissionModal = (member: StaffMember) => {
    setPermissionStaff(member);
    const basePerms = rolePermissions[member.role] ?? [];
    const customPerms = member.customPermissions ?? [];
    setPermissionDraft([...new Set([...basePerms, ...customPerms])]);
    setPermissionModalOpen(true);
  };

  const closePermissionModal = () => {
    setPermissionModalOpen(false);
    setPermissionStaff(null);
  };

  const handleSavePermissions = async () => {
    if (!permissionStaff) return;
    setPermissionSaving(true);
    const res = await savePermissions(permissionStaff.id, permissionDraft, performedBy);
    if (res.ok) {
      setStaffMembers((prev) => prev.map((m) => (
        m.id === permissionStaff.id ? { ...m, customPermissions: permissionDraft } : m
      )));
    }
    setPermissionSaving(false);
    closePermissionModal();
  };

  const togglePermission = (permId: PermissionId) => {
    setPermissionDraft((prev) => (
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId]
    ));
  };

  const loadAttendance = useCallback(async () => {
    setAttendanceLoading(true);
    const res = await getAttendance();
    if (res.ok) {
      setAttendanceRecords(res.data.records);
    }
    setAttendanceLoading(false);
  }, []);

  const openCheckInModal = () => {
    setCheckInPin("");
    setCheckInError("");
    setCheckInStaff(null);
    setCheckInShift(shiftSlots[0]?.id ?? "");
    setCheckInModalOpen(true);
  };

  const handleVerifyPin = async () => {
    if (checkInPin.length < 4) {
      setCheckInError("กรุณากรอก PIN อย่างน้อย 4 หลัก");
      return;
    }
    const res = await verifyPin(checkInPin);
    if (!res.ok) {
      setCheckInError("PIN ไม่ถูกต้อง");
      return;
    }
    setCheckInStaff(res.data.staff);
    setCheckInError("");
  };

  const handleCheckIn = async () => {
    if (!checkInStaff || !checkInShift) return;
    const res = await checkIn(checkInStaff.id, checkInShift, performedBy);
    if (!res.ok) {
      setCheckInError(res.error === "already_checked_in" ? "เช็คอินแล้ว" : "เช็คอินไม่สำเร็จ");
      return;
    }
    await loadAttendance();
    setCheckInModalOpen(false);
  };

  const handleCheckOut = async (staffId: string) => {
    const res = await checkOut(staffId, performedBy);
    if (res.ok) {
      await loadAttendance();
    }
  };

  const handleSaveSchedule = async () => {
    setScheduleSaveNote("");
    if (scheduleIssues.errors.length > 0) {
      setScheduleSaveNote("พบข้อผิดพลาดในแผนกะ กรุณาแก้ไขก่อนบันทึก");
      return;
    }
    setScheduleSaving(true);
    const [shiftRes, scheduleRes, daysOffRes] = await Promise.all([
      saveShiftStore({ slots: shiftSlots, minimum: shiftMinimum }),
      saveScheduleStore({ plan: shiftPlan }),
      saveDaysOffStore({
        mode: daysOffMode,
        manual: manualDaysOff,
        minPerWeek: daysOffMin,
        maxPerWeek: daysOffMax,
        allowDoubleShift
      })
    ]);
    if (!shiftRes.ok || !scheduleRes.ok || !daysOffRes.ok) {
      setScheduleSaveNote("บันทึกแผนกะไม่สำเร็จ");
    } else {
      setScheduleSaveNote("บันทึกแผนกะเรียบร้อย");
    }
    setScheduleSaving(false);
  };
  const dineZones = useMemo(() => floorZones.filter((zone) => zone.type === "DINE_IN"), [floorZones]);
  const takeawayZones = useMemo(() => floorZones.filter((zone) => zone.type === "TAKEAWAY"), [floorZones]);
  const activeFloorZones = floorType === "DINE_IN" ? dineZones : takeawayZones;
  const floorZoneCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const table of floorTables) {
      map[table.zoneId] = (map[table.zoneId] ?? 0) + 1;
    }
    return map;
  }, [floorTables]);
  const activeFloorZone = activeFloorZones.find((zone) => zone.id === floorZoneId) ?? null;
  const activeFloorTables = useMemo(
    () => floorTables.filter((table) => table.zoneId === floorZoneId),
    [floorTables, floorZoneId]
  );
  const floorZoneLabel = floorType === "DINE_IN" ? "โซน" : "ช่องทาง";
  const floorTableLabel = floorType === "DINE_IN" ? "โต๊ะ" : "คิว";
  const floorSeatDefault = floorType === "DINE_IN" ? 4 : 0;

  useEffect(() => {
    if (activeFloorZones.length === 0) {
      if (floorZoneId) setFloorZoneId("");
      return;
    }
    if (!activeFloorZones.some((zone) => zone.id === floorZoneId)) {
      setFloorZoneId(activeFloorZones[0].id);
    }
  }, [activeFloorZones, floorZoneId]);
  useEffect(() => {
    if (attendanceShiftFilter === "all") return;
    if (!shiftSlots.some((slot) => slot.id === attendanceShiftFilter)) {
      setAttendanceShiftFilter("all");
    }
  }, [attendanceShiftFilter, shiftSlots]);
  useEffect(() => {
    const prev = prevNavRef.current;
    if (activeNavId === "orders" && prev !== "orders") {
      setLastSeenOrderTs(latestHistoryTs);
      writeNumberStorage(ORDER_BADGE_STORAGE_KEY, latestHistoryTs);
    }
    if (activeNavId === "staff" && prev !== "staff") {
      loadAttendance();
    }
    prevNavRef.current = activeNavId;
  }, [activeNavId, latestHistoryTs, loadAttendance]);
  const historyStartStamp = new Date(`${historyStart}T${historyStartTime || "00:00"}`).getTime();
  const historyEndStamp = new Date(`${historyEnd}T${historyEndTime || "23:59"}`).getTime();
  const safeHistoryStart = Number.isNaN(historyStartStamp) ? 0 : historyStartStamp;
  const safeHistoryEnd = Number.isNaN(historyEndStamp) ? nowTs : historyEndStamp;
  const rangeStart = Math.min(safeHistoryStart, safeHistoryEnd);
  const rangeEnd = Math.max(safeHistoryStart, safeHistoryEnd);
  const inProgressOrders = activeOrders.filter((order) => inProgressStatuses.includes(order.status));
  const completedTodayOrders = historyOrders.filter((order) => (
    order.status === "PAID" && typeof order.paidAt === "number" && isSameDay(order.paidAt, nowTs)
  ));
  const voidedOrders = historyOrders.filter((order) => order.status === "VOID");
  const historyOrdersInRange = historyOrders.filter((order) => {
    const stamp = order.paidAt ?? order.createdAt;
    return stamp >= rangeStart && stamp <= rangeEnd;
  });
  const orderCounts = {
    in_progress: inProgressOrders.length,
    completed_today: completedTodayOrders.length,
    voided: voidedOrders.length,
    history: historyOrdersInRange.length
  };
  const statCards = useMemo(() => {
    const revenueChange = buildChangeMeta(dashboardStats.paidRevenueToday, dashboardStats.paidRevenueYesterday);
    const orderChange = buildChangeMeta(dashboardStats.ordersTodayCount, dashboardStats.ordersYesterdayCount);
    const dineZoneIds = new Set(dineZones.map((zone) => zone.id));
    const dineTables = floorTables.filter((table) => dineZoneIds.has(table.zoneId));
    const occupiedTables = dineTables.filter((table) => Boolean(state.tickets[table.id])).length;
    const totalTables = dineTables.length;
    const occupancyRate = totalTables > 0 ? Math.round((occupiedTables / totalTables) * 100) : 0;
    const voidRate = dashboardStats.ordersTodayCount > 0
      ? (dashboardStats.voidOrdersToday / dashboardStats.ordersTodayCount) * 100
      : 0;
    const voidRateYesterday = dashboardStats.ordersYesterdayCount > 0
      ? (dashboardStats.voidOrdersYesterday / dashboardStats.ordersYesterdayCount) * 100
      : 0;
    const voidTrend: "up" | "down" = voidRate <= voidRateYesterday ? "down" : "up";
    return [
      {
        title: "ยอดขายวันนี้",
        value: formatCurrency(dashboardStats.paidRevenueToday),
        subValue: revenueChange.label,
        icon: "฿",
        trend: revenueChange.trend,
        variant: "emerald"
      },
      {
        title: "จำนวนออเดอร์",
        value: `${dashboardStats.ordersTodayCount} บิล`,
        subValue: orderChange.label,
        icon: "ORD",
        trend: orderChange.trend,
        variant: "blue"
      },
      {
        title: "สถานะโต๊ะ",
        value: `${occupiedTables} / ${totalTables}`,
        subValue: `Occupy ${occupancyRate}%`,
        icon: "TB",
        trend: occupiedTables > 0 ? "up" : "down",
        variant: "teal"
      },
      {
        title: "Void / Cancel",
        value: `${dashboardStats.voidOrdersToday} บิล`,
        subValue: `Loss Rate ${voidRate.toFixed(1)}%`,
        icon: "!",
        trend: voidTrend,
        variant: "orange"
      }
    ] satisfies {
      title: string;
      value: string;
      subValue: string;
      icon: string;
      trend: "up" | "down";
      variant: string;
    }[];
  }, [dashboardStats, dineZones, floorTables, state.tickets]);
  const tabOrders = (() => {
    switch (orderTab) {
      case "in_progress":
        return inProgressOrders;
      case "completed_today":
        return completedTodayOrders;
      case "voided":
        return voidedOrders;
      case "history":
        return historyOrdersInRange;
      default:
        return inProgressOrders;
    }
  })();
  const orderMatchesQuery = (order: OrderRecord) => {
    if (!query) return true;
    const info = [
      order.billNo,
      order.tableLabel,
      orderTypeLabel[order.orderType],
      orderStatusMeta[order.status].label,
      order.staff,
      order.cashier
    ]
      .join(" ")
      .toLowerCase();
    if (info.includes(query)) return true;
    return order.items.some((item) => item.name.toLowerCase().includes(query));
  };
  const orderMatchesFilters = (order: OrderRecord) => {
    if (orderStatusFilter !== "all" && order.status !== orderStatusFilter) return false;
    if (orderTypeFilter !== "all" && order.orderType !== orderTypeFilter) return false;
    return true;
  };
  const filteredOrders = tabOrders.filter((order) => orderMatchesQuery(order) && orderMatchesFilters(order));
  const sortedOrders = [...filteredOrders].sort((a, b) => {
    if (orderSortBy === "total") {
      return b.total - a.total;
    }
    return b.createdAt - a.createdAt;
  });
  const handleExportOrders = () => {
    if (sortedOrders.length === 0) return;
    const dateRange = orderTab === "history" ? { start: rangeStart, end: rangeEnd } : undefined;
    const csv = buildOrdersCsvWithSummary(sortedOrders, dateRange);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `orders-${toDateInput(new Date(nowTs))}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };
  const handleRefreshOrders = () => {
    setRefreshTick((prev) => prev + 1);
  };
  const handleReprint = (order: OrderRecord) => {
    window.alert(`สั่งพิมพ์ซ้ำบิล ${order.billNo}`);
  };
  const handleMarkPaid = (order: OrderRecord) => {
    if (order.status === "PAID" || order.status === "VOID") return;
    if (order.source !== "active") return;
    actions.setTableStatus(order.tableId, "BILLED");
    actions.setTableStatus(order.tableId, "AVAILABLE");
    setSelectedOrder(null);
  };
  const handleOpenVoid = (order: OrderRecord) => {
    if (order.source !== "history") return;
    setSelectedOrder(null);
    setVoidOrder(order);
    setVoidReason("");
    setVoidError("");
  };
  const handleDeleteOrder = (order: OrderRecord) => {
    if (order.source !== "history") return;
    if (!canVoid) return;
    setDeleteOrder(order);
    setDeleteError("");
  };
  const handleConfirmVoid = () => {
    if (!voidOrder) return;
    const reason = voidReason.trim();
    if (reason.length < 4) {
      setVoidError("กรุณาระบุเหตุผลอย่างน้อย 4 ตัวอักษร");
      return;
    }
    const ok = actions.voidOrder(voidOrder.id, reason);
    if (!ok) {
      setVoidError("ยกเลิกบิลไม่สำเร็จ");
      return;
    }
    if (selectedOrder?.id === voidOrder.id) {
      setSelectedOrder({
        ...selectedOrder,
        status: "VOID",
        voidReason: reason
      });
    }
    setVoidOrder(null);
    setVoidReason("");
    setVoidError("");
  };
  const handleConfirmDelete = () => {
    if (!deleteOrder) return;
    const deleted = actions.deleteOrderHistory(deleteOrder.id);
    if (!deleted) {
      setDeleteError("ลบข้อมูลไม่สำเร็จ");
      return;
    }
    if (selectedOrder?.id === deleteOrder.id) {
      setSelectedOrder(null);
    }
    setDeleteOrder(null);
    setDeleteError("");
  };
  const usedCategories = new Set(menuItems.map((item) => item.category));
  const filteredMenuItems = menuItems.filter((item) => {
    if (menuCategoryFilter !== "all" && item.category !== menuCategoryFilter) {
      return false;
    }
    const status = getMenuStockStatus(item);
    if (menuStockFilter !== "all" && status !== menuStockFilter) {
      return false;
    }
    if (!query) return true;
    const info = `${item.name} ${item.category} ${item.desc}`.toLowerCase();
    return info.includes(query);
  });
  const sortedMenuItems = [...filteredMenuItems].sort((a, b) => a.name.localeCompare(b.name, "th-TH"));
  const openNewMenu = () => {
    setEditingMenu(null);
    setMenuDraft(buildMenuDraft(menuCategories));
    setMenuFormError("");
    setMenuEditorOpen(true);
  };
  const openEditMenu = (item: MenuItemRecord) => {
    setEditingMenu(item);
    setMenuDraft(buildMenuDraft(menuCategories, item));
    setMenuFormError("");
    setMenuEditorOpen(true);
  };
  const handleSaveMenu = () => {
    const name = menuDraft.name.trim();
    if (!name) {
      setMenuFormError("กรุณากรอกชื่อเมนู");
      return;
    }
    if (!menuDraft.category) {
      setMenuFormError("กรุณาเลือกหมวดหมู่");
      return;
    }
    const priceInclVat = Number.isFinite(menuDraft.priceInclVat) ? menuDraft.priceInclVat : 0;
    const stock = Number.isFinite(menuDraft.stock) ? menuDraft.stock : 0;
    const lowStock = Number.isFinite(menuDraft.lowStock) ? menuDraft.lowStock : 0;
    const payload: MenuItemRecord = {
      id: menuDraft.id || makeId("menu"),
      name,
      priceInclVat,
      category: menuDraft.category,
      printerIds: menuDraft.printerIds,
      desc: menuDraft.desc.trim(),
      image: menuDraft.image || "🍽️",
      stockTracking: menuDraft.stockTracking,
      stock,
      lowStock,
      soldOut: menuDraft.soldOut,
      modifiers: menuDraft.modifiers
        .filter((mod) => mod.name.trim())
        .map((mod) => ({
          ...mod,
          name: mod.name.trim(),
          options: mod.options.filter((opt) => opt.label.trim())
        }))
    };
    const nextItems = editingMenu
      ? menuItems.map((item) => (item.id === editingMenu.id ? payload : item))
      : [payload, ...menuItems];
    const nextCategories = menuCategories.includes(payload.category)
      ? menuCategories
      : [...menuCategories, payload.category];
    actions.setMenuStore({ items: nextItems, categories: nextCategories });
    setMenuEditorOpen(false);
    setEditingMenu(null);
    setMenuFormError("");
  };
  const handleToggleSoldOut = (item: MenuItemRecord) => {
    const nextItems = menuItems.map((menuItem) => (
      menuItem.id === item.id ? { ...menuItem, soldOut: !menuItem.soldOut } : menuItem
    ));
    actions.setMenuStore({ items: nextItems, categories: menuCategories });
  };
  const handleAdjustStock = (item: MenuItemRecord) => {
    if (!item.stockTracking) return;
    const raw = window.prompt(`ปรับสต็อก ${item.name} (+ เพิ่ม / - ลด)`, "0");
    if (raw === null) return;
    const delta = Number(raw);
    if (!Number.isFinite(delta) || delta === 0) {
      window.alert("กรุณากรอกจำนวนสต็อกที่ถูกต้อง");
      return;
    }
    const nextItems = menuItems.map((menuItem) => {
      if (menuItem.id !== item.id) return menuItem;
      const nextStock = Math.max(0, menuItem.stock + delta);
      const nextSoldOut = menuItem.soldOut || nextStock === 0;
      return { ...menuItem, stock: nextStock, soldOut: nextSoldOut };
    });
    actions.setMenuStore({ items: nextItems, categories: menuCategories });
  };
  const handleAddCategory = () => {
    const value = categoryDraft.trim();
    if (!value) return;
    if (menuCategories.includes(value)) {
      setCategoryError("มีหมวดหมู่นี้แล้ว");
      return;
    }
    actions.setMenuStore({ items: menuItems, categories: [...menuCategories, value] });
    setCategoryDraft("");
    setCategoryError("");
  };
  const handleRemoveCategory = (category: string) => {
    if (usedCategories.has(category)) return;
    actions.setMenuStore({
      items: menuItems,
      categories: menuCategories.filter((item) => item !== category)
    });
    if (menuCategoryFilter === category) {
      setMenuCategoryFilter("all");
    }
  };
  const handleAddModifierGroup = () => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: [
        ...prev.modifiers,
        { id: makeId("mod"), name: "", options: [{ label: "", price: 0 }] }
      ]
    }));
  };
  const handleRemoveModifierGroup = (index: number) => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: prev.modifiers.filter((_, i) => i !== index)
    }));
  };
  const handleModifierNameChange = (index: number, value: string) => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: prev.modifiers.map((mod, i) => (i === index ? { ...mod, name: value } : mod))
    }));
  };
  const handleAddModifierOption = (index: number) => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: prev.modifiers.map((mod, i) => (
        i === index
          ? { ...mod, options: [...mod.options, { label: "", price: 0 }] }
          : mod
      ))
    }));
  };
  const handleRemoveModifierOption = (groupIndex: number, optionIndex: number) => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: prev.modifiers.map((mod, i) => {
        if (i !== groupIndex) return mod;
        return { ...mod, options: mod.options.filter((_, idx) => idx !== optionIndex) };
      })
    }));
  };
  const handleModifierOptionChange = (
    groupIndex: number,
    optionIndex: number,
    field: "label" | "price",
    value: string
  ) => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: prev.modifiers.map((mod, i) => {
        if (i !== groupIndex) return mod;
        const options = mod.options.map((opt, idx) => {
          if (idx !== optionIndex) return opt;
          if (field === "label") {
            return { ...opt, label: value };
          }
          return { ...opt, price: Number(value) || 0 };
        });
        return { ...mod, options };
      })
    }));
  };
  const normalizedCrmQuery = crmQuery.trim().toLowerCase();
  const filteredCustomers = customers.filter((customer) => {
    if (!normalizedCrmQuery) return true;
    const info = `${customer.name} ${customer.phone} ${customer.email} ${customer.tier} ${customer.code ?? ""}`.toLowerCase();
    return info.includes(normalizedCrmQuery);
  });
  const sortedCustomers = [...filteredCustomers].sort((a, b) => b.lastVisit - a.lastVisit);
  const openCustomerModal = () => {
    setCustomerDraft(buildCustomerDraft());
    setCustomerFormError("");
    setCustomerModalOpen(true);
  };
  const handleSaveCustomer = () => {
    const name = customerDraft.name.trim();
    const phone = customerDraft.phone.trim();
    if (!name) {
      setCustomerFormError("กรุณากรอกชื่อ-สกุลลูกค้า");
      return;
    }
    if (!phone) {
      setCustomerFormError("กรุณากรอกเบอร์โทรศัพท์");
      return;
    }
    const payload: CustomerRecord = {
      id: makeId("cus"),
      code: generateCustomerCode(),
      name,
      phone,
      email: customerDraft.email.trim(),
      birthday: customerDraft.birthday,
      tier: customerDraft.tier,
      totalSpent: 0,
      lastVisit: Date.now(),
      notes: customerDraft.notes.trim(),
      orders: []
    };
    setCustomers((prev) => [payload, ...prev]);
    setCustomerModalOpen(false);
    setCustomerFormError("");
  };
  const openCustomerProfile = (customer: CustomerRecord) => {
    setSelectedCustomer(customer);
    setCustomerNoteDraft(customer.notes);
  };
  const handleSaveCustomerNote = () => {
    if (!selectedCustomer) return;
    const notes = customerNoteDraft.trim();
    setCustomers((prev) => prev.map((customer) => (
      customer.id === selectedCustomer.id ? { ...customer, notes } : customer
    )));
    setSelectedCustomer({ ...selectedCustomer, notes });
  };
  const handleFloorReload = async () => {
    setFloorLoading(true);
    setFloorError("");
    const [zonesRes, tablesRes] = await Promise.all([getZones(), getTables()]);
    if (!zonesRes.ok || !tablesRes.ok) {
      setFloorError("โหลดข้อมูลโซน/โต๊ะไม่สำเร็จ");
      setFloorLoading(false);
      return;
    }
    setFloorZones(zonesRes.zones);
    setFloorTables(tablesRes.tables);
    setFloorLoading(false);
  };
  const handleFloorCreateZone = async () => {
    const id = floorZoneDraft.id.trim();
    const label = floorZoneDraft.label.trim() || id;
    const count = Number(floorZoneDraft.count || 0);
    const seats = floorType === "DINE_IN" ? Number(floorZoneDraft.seats || 0) : 0;
    if (!id) {
      setFloorZoneError(`กรุณากรอกชื่อ${floorZoneLabel}`);
      return;
    }
    const res = await createZone({ id, label, type: floorType });
    if (!res.ok) {
      setFloorZoneError(`เพิ่ม${floorZoneLabel}ไม่สำเร็จ`);
      return;
    }
    if (count > 0) {
      await bulkCreateTables({ zoneId: id, count, seats });
    }
    setFloorZoneModalOpen(false);
    setFloorZoneDraft({ id: "", label: "", count: 0, seats: floorSeatDefault });
    setFloorZoneError("");
    setFloorZoneId(id);
    await handleFloorReload();
  };
  const handleFloorDeleteZone = async (zoneId: string) => {
    const tablesInZone = floorTables.filter((table) => table.zoneId === zoneId);
    const hasActive = tablesInZone.some((table) => Boolean(state.tickets[table.id]));
    if (hasActive) {
      const ok = window.confirm(`${floorZoneLabel} ${zoneId} มีออเดอร์กำลังใช้งานอยู่ ต้องการลบทั้งหมดหรือไม่?`);
      if (!ok) return;
    }
    const ok = window.confirm(`ยืนยันลบ${floorZoneLabel} ${zoneId} และ${floorTableLabel}ทั้งหมดหรือไม่?`);
    if (!ok) return;
    const res = await deleteZone(zoneId);
    if (!res.ok) {
      setFloorError(`ลบ${floorZoneLabel}ไม่สำเร็จ`);
      return;
    }
    await handleFloorReload();
  };
  const handleFloorBulkCreate = async () => {
    const count = Number(floorBulkDraft.count || 0);
    const seats = floorType === "DINE_IN" ? Number(floorBulkDraft.seats || 0) : 0;
    if (!floorZoneId || count <= 0) {
      setFloorError(`กรุณาเลือก${floorZoneLabel}และระบุจำนวน${floorTableLabel}ให้ถูกต้อง`);
      return;
    }
    await bulkCreateTables({ zoneId: floorZoneId, count, seats });
    setFloorBulkModalOpen(false);
    await handleFloorReload();
  };
  const handleFloorSaveTable = async () => {
    const id = floorTableDraft.id.trim();
    const label = floorTableDraft.label.trim() || id;
    const seats = floorType === "DINE_IN" ? Number(floorTableDraft.seats || 0) : 0;
    if (!floorZoneId) {
      setFloorTableError(`กรุณาเลือก${floorZoneLabel}ก่อน`);
      return;
    }
    if (!id) {
      setFloorTableError(`กรุณากรอกรหัส${floorTableLabel}`);
      return;
    }
    const res = await upsertTable({ id, label, zoneId: floorZoneId, seats });
    if (!res.ok) {
      setFloorTableError(`บันทึก${floorTableLabel}ไม่สำเร็จ`);
      return;
    }
    setFloorTableModalOpen(false);
    setFloorTableDraft({ id: "", label: "", seats: floorSeatDefault });
    setFloorTableError("");
    await handleFloorReload();
  };
  const handleFloorDeleteTable = async (tableId: string) => {
    const hasActive = Boolean(state.tickets[tableId]);
    if (hasActive) {
      const ok = window.confirm(`${floorTableLabel} ${tableId} มีออเดอร์อยู่ ต้องการลบหรือไม่?`);
      if (!ok) return;
    }
    const ok = window.confirm(`ยืนยันลบ${floorTableLabel} ${tableId} หรือไม่?`);
    if (!ok) return;
    const res = await deleteTable(tableId);
    if (!res.ok) {
      setFloorError(`ลบ${floorTableLabel}ไม่สำเร็จ`);
      return;
    }
    await handleFloorReload();
  };

  return (
    <div className="app-shell">
      <Topbar
        title="หลังบ้าน"
        right={
          <>
            <span className="badge">{state.role}</span>
            <button className="btn btn-ghost" onClick={actions.goModeSelect}>กลับหน้าเลือกประเภท</button>
            <button className="btn btn-ghost" onClick={actions.logout}>ออกจากระบบ</button>
          </>
        }
      />

      <div className="workspace">
        <div className={`backoffice-shell ${sidebarOpen ? "is-open" : "is-collapsed"}`}>
          <aside className="backoffice-sidebar">
            <div className="bo-brand">
              <div className="bo-brand-badge">P</div>
              <div className="bo-brand-text">
                <div className="bo-brand-title">POS ADMIN</div>
                <div className="bo-brand-sub">Backoffice</div>
              </div>
            </div>

            <nav className="bo-nav">
              <div className="bo-nav-group">
                <div className="bo-nav-group-title">Main</div>
                {navMain.map((item) => (
                  <SidebarItem
                    key={item.id}
                    label={item.label}
                    short={item.short}
                    active={activeNavId === item.id}
                    badge={item.id === "orders" ? ordersBadge : item.badge}
                    onClick={() => setActiveNavId(item.id)}
                  />
                ))}
              </div>
              <div className="bo-nav-group">
                <div className="bo-nav-group-title">Admin</div>
                {navAdmin.map((item) => (
                  <SidebarItem
                    key={item.id}
                    label={item.label}
                    short={item.short}
                    active={activeNavId === item.id}
                    onClick={() => setActiveNavId(item.id)}
                  />
                ))}
              </div>
            </nav>

            <div className="bo-sidebar-footer">
              <button type="button" className="bo-logout" onClick={actions.logout}>
                <span className="bo-nav-icon" aria-hidden="true">LG</span>
                <span className="bo-logout-label">ออกจากระบบ</span>
              </button>
            </div>
          </aside>

          <main className="backoffice-main">
            <header className="bo-header">
              <div className="bo-header-left">
                <label className="bo-burger">
                  <input
                    type="checkbox"
                    checked={sidebarOpen}
                    onChange={() => setSidebarOpen((open) => !open)}
                    aria-label={sidebarOpen ? "ย่อเมนู" : "ขยายเมนู"}
                  />
                  <span></span>
                  <span></span>
                  <span></span>
                </label>
                <div>
                  <div className="bo-header-title">{activeMeta.title}</div>
                  <div className="bo-header-sub">{activeMeta.subtitle}</div>
                </div>
              </div>

              <div className="bo-header-right">
                <div className="bo-search">
                  <svg viewBox="0 0 24 24" className="bo-search-icon" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" />
                    <line x1="16.5" y1="16.5" x2="21" y2="21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  <input
                    type="text"
                    placeholder="ค้นหาเมนู, ออเดอร์..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                <div className="bo-notify-wrap">
                  <button
                    type="button"
                    className="bo-notify"
                    aria-label="การแจ้งเตือน"
                    onClick={() => setShowNotifications((open) => !open)}
                  >
                    <svg className="bo-notify-icon" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="none" d="M0 0h24v24H0z" />
                      <path fill="currentColor" d="M20 17h2v2H2v-2h2v-7a8 8 0 1 1 16 0v7zm-2 0v-7a6 6 0 1 0-12 0v7h12zm-9 4h6v2H9v-2z" />
                    </svg>
                    <span className="bo-indicator" aria-hidden="true"></span>
                  </button>
                  {showNotifications ? (
                    <div className="bo-dropdown">
                      <div className="bo-dropdown-header">การแจ้งเตือนล่าสุด</div>
                      <div className="bo-dropdown-list">
                        {notificationItems.map((item) => (
                          <div key={item.id} className="bo-dropdown-item">
                            <span className={`bo-activity-icon ${item.status}`} aria-hidden="true">
                              {item.type === "order"
                                ? "O"
                                : item.type === "payment"
                                  ? "P"
                                  : item.type === "alert"
                                    ? "!"
                                    : "X"}
                            </span>
                            <div>
                              <div className="bo-dropdown-message">{item.message}</div>
                              <div className="bo-dropdown-time">{item.time}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="bo-dropdown-action"
                        onClick={() => {
                          setActiveNavId("orders");
                          setShowNotifications(false);
                        }}
                      >
                        ดูทั้งหมด
                      </button>
                    </div>
                  ) : null}
                </div>

                <div className="bo-user">
                  <div className="bo-user-meta">
                    <div className="bo-user-name">{userLabel}</div>
                    <div className="bo-user-branch">สาขา: {state.settings.branchName}</div>
                  </div>
                  <div className="bo-user-avatar">{userInitial}</div>
                </div>
              </div>
            </header>

            <div className="bo-content">
              {activeNavId === "orders" ? (
                <>
                  <section className="bo-panel bo-orders-panel">
                    <div className="bo-orders-toolbar">
                      <div className="bo-orders-tabs">
                        {orderTabs.map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            className={`bo-tab${orderTab === tab.id ? " active" : ""}`}
                            onClick={() => setOrderTab(tab.id)}
                          >
                            <span>{tab.label}</span>
                            <span className="bo-tab-count">{orderCounts[tab.id]}</span>
                          </button>
                        ))}
                      </div>
                      <div className="bo-orders-actions">
                        <span className="bo-live-pill">
                          <span className="bo-live-dot" aria-hidden="true"></span>
                          Live
                        </span>
                        <button
                          type="button"
                          className="bo-btn ghost"
                          onClick={handleRefreshOrders}
                        >
                          รีเฟรช
                        </button>
                        <button
                          type="button"
                          className="bo-btn"
                          onClick={handleExportOrders}
                          disabled={sortedOrders.length === 0}
                        >
                          Export CSV
                        </button>
                      </div>
                    </div>

                    {orderTab === "history" ? (
                      <div className="bo-history-filters">
                        <div className="bo-history-group">
                          <span className="bo-history-label">เริ่ม</span>
                          <input
                            type="date"
                            className="bo-history-input"
                            value={historyStart}
                            onChange={(e) => setHistoryStart(e.target.value)}
                          />
                          <input
                            type="time"
                            className="bo-history-input time"
                            value={historyStartTime}
                            onChange={(e) => setHistoryStartTime(e.target.value)}
                          />
                        </div>
                        <div className="bo-history-group">
                          <span className="bo-history-label">สิ้นสุด</span>
                          <input
                            type="date"
                            className="bo-history-input"
                            value={historyEnd}
                            onChange={(e) => setHistoryEnd(e.target.value)}
                          />
                          <input
                            type="time"
                            className="bo-history-input time"
                            value={historyEndTime}
                            onChange={(e) => setHistoryEndTime(e.target.value)}
                          />
                        </div>
                        <div className="bo-history-note">
                          ช่วงที่เลือก {formatDate(rangeStart)} {formatTime(rangeStart)} - {formatDate(rangeEnd)} {formatTime(rangeEnd)}
                        </div>
                      </div>
                    ) : null}

                    <div className="bo-orders-filter-bar">
                      <div className="bo-filter-group">
                        <label className="bo-filter-label">สถานะ</label>
                        <select
                          className="bo-filter-select"
                          value={orderStatusFilter}
                          onChange={(e) => setOrderStatusFilter(e.target.value as OrderStatus | "all")}
                        >
                          <option value="all">ทั้งหมด</option>
                          <option value="COOKING">กำลังปรุง</option>
                          <option value="READY">พร้อมเสิร์ฟ</option>
                          <option value="PENDING_PAYMENT">รอชำระเงิน</option>
                          <option value="PAID">จ่ายแล้ว</option>
                          <option value="VOID">ยกเลิก</option>
                        </select>
                      </div>
                      <div className="bo-filter-group">
                        <label className="bo-filter-label">ประเภท</label>
                        <select
                          className="bo-filter-select"
                          value={orderTypeFilter}
                          onChange={(e) => setOrderTypeFilter(e.target.value as OrderType | "all")}
                        >
                          <option value="all">ทั้งหมด</option>
                          <option value="DINE_IN">ทานที่ร้าน</option>
                          <option value="TAKEAWAY">กลับบ้าน</option>
                          <option value="DELIVERY">Delivery</option>
                        </select>
                      </div>
                      <div className="bo-filter-group">
                        <label className="bo-filter-label">เรียงตาม</label>
                        <select
                          className="bo-filter-select"
                          value={orderSortBy}
                          onChange={(e) => setOrderSortBy(e.target.value as "createdAt" | "total")}
                        >
                          <option value="createdAt">เวลาล่าสุด</option>
                          <option value="total">ยอดรวมมากสุด</option>
                        </select>
                      </div>
                    </div>

                    <div className="bo-table-wrap">
                      <table className="bo-table bo-orders-table">
                        <thead>
                          <tr>
                            <th>เลขที่บิล</th>
                            <th>โต๊ะ / ประเภท</th>
                            <th className="bo-center">สถานะ</th>
                            <th className="bo-right">ยอดรวม</th>
                            <th className="bo-center">เวลาที่สั่ง</th>
                            <th>พนักงาน</th>
                            <th className="bo-center">การกระทำ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sortedOrders.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="bo-empty">ไม่พบออเดอร์ในรายการนี้</td>
                            </tr>
                          ) : (
                            sortedOrders.map((order) => {
                              const statusMeta = orderStatusMeta[order.status];
                              return (
                                <tr key={order.id}>
                                  <td>
                                    <div className="bo-order-bill">{order.billNo}</div>
                                    <div className="bo-order-sub">#{order.id}</div>
                                  </td>
                                  <td>
                                    <div className="bo-order-table">{order.tableLabel}</div>
                                    <span className={`bo-type-pill ${orderTypeClass[order.orderType]}`}>
                                      {orderTypeLabel[order.orderType]}
                                    </span>
                                  </td>
                                  <td className="bo-center">
                                    <span className={`bo-status-pill ${statusMeta.tone}`}>{statusMeta.label}</span>
                                  </td>
                                  <td className="bo-right">
                                    <div className="bo-order-total">{formatCurrency(order.total)}</div>
                                    {order.status === "VOID" && order.voidReason ? (
                                      <div className="bo-order-void">{order.voidReason}</div>
                                    ) : null}
                                  </td>
                                  <td className="bo-center">
                                    <div className="bo-order-time">{formatTime(order.createdAt)}</div>
                                    <div className="bo-order-sub">{formatDate(order.createdAt)}</div>
                                  </td>
                                  <td>
                                    <div className="bo-order-staff">{order.staff}</div>
                                    <div className="bo-order-sub">แคชเชียร์ {order.cashier}</div>
                                  </td>
                                  <td className="bo-center">
                                    <div className="bo-order-actions">
                                      <button
                                        type="button"
                                        className="bo-action-btn"
                                        onClick={() => setSelectedOrder(order)}
                                      >
                                        ดูรายละเอียด
                                      </button>
                                      <button
                                        type="button"
                                        className="bo-action-btn ghost"
                                        onClick={() => handleReprint(order)}
                                        disabled={order.status === "VOID"}
                                      >
                                        พิมพ์ซ้ำ
                                      </button>
                                      <button
                                        type="button"
                                        className="bo-action-btn danger"
                                        onClick={() => handleOpenVoid(order)}
                                        disabled={!canVoid || order.status === "VOID" || order.source !== "history"}
                                        title={canVoid ? "ยกเลิกบิล" : "เฉพาะ Supervisor/Owner"}
                                      >
                                        ยกเลิกบิล
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                        <tfoot>
                          {sortedOrders.length > 0 ? (() => {
                            const summary = calculateOrderSummary(sortedOrders);
                            return (
                              <>
                                <tr className="bo-summary-row">
                                  <td colSpan={3} className="bo-summary-label">รวมทั้งสิ้น</td>
                                  <td className="bo-right bo-summary-value">
                                    <strong>{formatCurrency(summary.totalRevenue)}</strong>
                                  </td>
                                  <td className="bo-center bo-summary-value">{summary.totalOrders} บิล</td>
                                  <td colSpan={2}></td>
                                </tr>
                                <tr className="bo-summary-detail-row">
                                  <td colSpan={7}>
                                    <div className="bo-summary-details">
                                      <div className="bo-summary-item">
                                        <span className="bo-summary-stat-label">ค่าเฉลี่ย</span>
                                        <span className="bo-summary-stat-value">{formatCurrency(summary.averageOrderValue)}</span>
                                      </div>
                                      <div className="bo-summary-item">
                                        <span className="bo-summary-stat-label">ทานที่ร้าน</span>
                                        <span className="bo-summary-stat-value">{summary.dineInCount}</span>
                                      </div>
                                      <div className="bo-summary-item">
                                        <span className="bo-summary-stat-label">กลับบ้าน</span>
                                        <span className="bo-summary-stat-value">{summary.takeawayCount}</span>
                                      </div>
                                      <div className="bo-summary-item">
                                        <span className="bo-summary-stat-label">Delivery</span>
                                        <span className="bo-summary-stat-value">{summary.deliveryCount}</span>
                                      </div>
                                      <div className="bo-summary-item">
                                        <span className="bo-summary-stat-label">จ่ายแล้ว</span>
                                        <span className="bo-summary-stat-value success">{summary.paidOrders}</span>
                                      </div>
                                      <div className="bo-summary-item">
                                        <span className="bo-summary-stat-label">รอชำระ</span>
                                        <span className="bo-summary-stat-value pending">{summary.pendingPaymentOrders}</span>
                                      </div>
                                      <div className="bo-summary-item">
                                        <span className="bo-summary-stat-label">ยกเลิก</span>
                                        <span className="bo-summary-stat-value danger">{summary.voidOrders}</span>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              </>
                            );
                          })() : null}
                        </tfoot>
                      </table>
                    </div>

                    {!canVoid ? (
                      <div className="bo-orders-note">* ยกเลิกบิลได้เฉพาะ Supervisor/Owner</div>
                    ) : null}
                  </section>
                </>
              ) : activeNavId === "menu" ? (
                <>
                  <section className="bo-panel bo-menu-panel">
                    <div className="bo-menu-header">
                      <div>
                        <div className="bo-panel-title">เมนู & สินค้า</div>
                        <div className="bo-panel-sub">จัดการรายการอาหาร ราคา หมวดหมู่ และสต็อก</div>
                      </div>
                      <div className="bo-menu-actions">
                        <button
                          type="button"
                          className="bo-btn ghost"
                          onClick={() => setCategoryModalOpen(true)}
                        >
                          จัดการหมวดหมู่
                        </button>
                        <button type="button" className="bo-btn" onClick={openNewMenu}>
                          + เพิ่มเมนูใหม่
                        </button>
                      </div>
                    </div>

                    <div className="bo-menu-filters">
                      <div className="bo-filter-group">
                        <span className="bo-filter-label">หมวดหมู่</span>
                        <select
                          className="bo-select"
                          value={menuCategoryFilter}
                          onChange={(e) => setMenuCategoryFilter(e.target.value)}
                        >
                          <option value="all">ทั้งหมด</option>
                          {menuCategories.map((category) => (
                            <option key={category} value={category}>{category}</option>
                          ))}
                        </select>
                      </div>
                      <div className="bo-filter-group">
                        <span className="bo-filter-label">สถานะสต็อก</span>
                        <select
                          className="bo-select"
                          value={menuStockFilter}
                          onChange={(e) => setMenuStockFilter(e.target.value as MenuStockFilter)}
                        >
                          {menuStockFilters.map((filter) => (
                            <option key={filter.id} value={filter.id}>{filter.label}</option>
                          ))}
                        </select>
                      </div>
                      <div className="bo-menu-summary">
                        พบ {sortedMenuItems.length} รายการ • ขายแล้ว {totalSoldQty} จาน • ใกล้หมด {lowStockCount} รายการ
                      </div>
                    </div>

                    <div className="bo-table-wrap">
                      <table className="bo-table bo-menu-table">
                        <thead>
                          <tr>
                            <th>เมนู</th>
                            <th>หมวดหมู่</th>
                            <th className="bo-right">ราคา</th>
                            <th className="bo-center">ขายวันนี้</th>
                            <th className="bo-center">สต็อก</th>
                            <th className="bo-center">สถานะ</th>
                            <th className="bo-center">Modifiers</th>
                            <th className="bo-center">การกระทำ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sortedMenuItems.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="bo-empty">
                                {menuLoading ? "กำลังโหลดเมนู..." : menuError || "ไม่พบเมนูที่ตรงกับตัวกรอง"}
                              </td>
                            </tr>
                          ) : (
                            sortedMenuItems.map((item) => {
                              const status = getMenuStockStatus(item);
                              const meta = menuStatusMeta[status];
                              const salesEntry = menuSales.get(item.id);
                              return (
                                <tr key={item.id}>
                                  <td>
                                    <div className="bo-product">
                                      <div className="bo-product-icon">{item.image}</div>
                                      <div>
                                        <div className="bo-product-name">{item.name}</div>
                                        <div className="bo-product-sub">{item.desc}</div>
                                      </div>
                                    </div>
                                  </td>
                                  <td>{item.category}</td>
                                  <td className="bo-right">{formatCurrency(item.priceInclVat)}</td>
                                  <td className="bo-center">{salesEntry?.qty ?? 0}</td>
                                  <td className="bo-center">
                                    {item.stockTracking ? (
                                      <div className="bo-menu-stock">
                                        <div className="bo-menu-stock-value">{item.stock}</div>
                                        <div className="bo-menu-stock-sub">Low {item.lowStock}</div>
                                      </div>
                                    ) : (
                                      <span className="bo-menu-stock-off">ไม่ตัดสต็อก</span>
                                    )}
                                  </td>
                                  <td className="bo-center">
                                    <span className={`bo-menu-status ${meta.tone}`}>{meta.label}</span>
                                  </td>
                                  <td className="bo-center">
                                    {item.modifiers.length > 0 ? `${item.modifiers.length} กลุ่ม` : "ไม่มี"}
                                  </td>
                                  <td className="bo-center">
                                    <div className="bo-order-actions">
                                      <button
                                        type="button"
                                        className="bo-action-btn"
                                        onClick={() => openEditMenu(item)}
                                      >
                                        แก้ไข
                                      </button>
                                      <button
                                        type="button"
                                        className="bo-action-btn ghost"
                                        onClick={() => handleAdjustStock(item)}
                                        disabled={!item.stockTracking}
                                      >
                                        ปรับสต็อก
                                      </button>
                                      <button
                                        type="button"
                                        className="bo-action-btn ghost"
                                        onClick={() => handleToggleSoldOut(item)}
                                      >
                                        {item.soldOut ? "เปิดขาย" : "ปิดขายวันนี้"}
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              ) : activeNavId === "crm" ? (
                <>
                  <section className="bo-panel bo-crm-panel">
                    <div className="bo-crm-header">
                      <div>
                        <div className="bo-panel-title">ลูกค้า (CRM)</div>
                        <div className="bo-panel-sub">จัดการสมาชิกและลูกค้า เพื่อทำโปรโมชันหรือสะสมคะแนน</div>
                      </div>
                      <button type="button" className="bo-btn" onClick={openCustomerModal}>
                        + เพิ่มลูกค้าใหม่
                      </button>
                    </div>

                    <div className="bo-crm-toolbar">
                      <div className="bo-crm-search">
                        <svg viewBox="0 0 24 24" className="bo-search-icon" aria-hidden="true">
                          <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" />
                          <line x1="16.5" y1="16.5" x2="21" y2="21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                        </svg>
                        <input
                          type="text"
                          placeholder="ค้นหาชื่อ, เบอร์โทร, อีเมล"
                          value={crmQuery}
                          onChange={(event) => setCrmQuery(event.target.value)}
                        />
                      </div>
                      <div className="bo-crm-summary">พบ {sortedCustomers.length} สมาชิก</div>
                    </div>

                    <div className="bo-table-wrap">
                      <table className="bo-table bo-crm-table">
                        <thead>
                          <tr>
                            <th>รหัสสมาชิก</th>
                            <th>ชื่อลูกค้า</th>
                            <th>เบอร์โทรศัพท์</th>
                            <th className="bo-right">ยอดใช้จ่ายสะสม</th>
                            <th className="bo-center">ใช้งานล่าสุด</th>
                            <th className="bo-center">ระดับสมาชิก</th>
                            <th className="bo-center">การกระทำ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sortedCustomers.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="bo-empty">ไม่พบลูกค้าที่ค้นหา</td>
                            </tr>
                          ) : (
                            sortedCustomers.map((customer) => {
                              const tierMeta = customerTierMeta[customer.tier];
                              const customerCode = customer.code ?? "00000000";
                              return (
                                <tr key={customer.id}>
                                  <td>
                                    <div className="bo-crm-code-cell">
                                      <div className="bo-crm-barcode-mini" dangerouslySetInnerHTML={{ __html: generateBarcodeSVG(customerCode, 24, 1) }} />
                                      <span className="bo-crm-code-text">{customerCode}</span>
                                    </div>
                                  </td>
                                  <td>
                                    <div className="bo-crm-name">{customer.name}</div>
                                    <div className="bo-order-sub">{customer.email || "-"}</div>
                                  </td>
                                  <td>{customer.phone}</td>
                                  <td className="bo-right">{formatCurrency(customer.totalSpent)}</td>
                                  <td className="bo-center">
                                    <div className="bo-order-time">{formatTime(customer.lastVisit)}</div>
                                    <div className="bo-order-sub">{formatDate(customer.lastVisit)}</div>
                                  </td>
                                  <td className="bo-center">
                                    <span className={`bo-tier-pill ${tierMeta.tone}`}>{tierMeta.label}</span>
                                  </td>
                                  <td className="bo-center">
                                    <button
                                      type="button"
                                      className="bo-action-btn"
                                      onClick={() => openCustomerProfile(customer)}
                                    >
                                      ดูโปรไฟล์
                                    </button>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              ) : activeNavId === "staff" ? (
                <>
                  <section className="bo-panel bo-staff-panel">
                    <div className="bo-staff-header">
                      <div>
                        <div className="bo-panel-title">พนักงาน</div>
                        <div className="bo-panel-sub">จัดการสิทธิ์และการเข้างานของทีม</div>
                      </div>
                      <div className="bo-panel-actions">
                        <button type="button" className="bo-btn ghost">ส่งออก</button>
                        <button type="button" className="bo-btn" onClick={() => openStaffModal()}>+ เพิ่มพนักงาน</button>
                      </div>
                    </div>
                    <div className="bo-staff-metrics">
                      <div className="bo-staff-metric">
                        <div>
                          <div className="bo-staff-metric-label">พนักงานทั้งหมด</div>
                          <div className="bo-staff-metric-value">{staffMembers.length}</div>
                        </div>
                        <div className="bo-staff-metric-sub">Active {activeStaffCount}</div>
                      </div>
                      <div className="bo-staff-metric">
                        <div>
                          <div className="bo-staff-metric-label">เช็คอินแล้ว</div>
                          <div className="bo-staff-metric-value">{checkedInCount}</div>
                        </div>
                        <div className="bo-staff-metric-sub">รอเช็คอิน {missingCheckInCount}</div>
                      </div>
                      <div className="bo-staff-metric">
                        <div>
                          <div className="bo-staff-metric-label">ตรงเวลา</div>
                          <div className="bo-staff-metric-value">{attendanceSummary.on_time}</div>
                        </div>
                        <div className="bo-staff-metric-sub">สาย {attendanceSummary.late}</div>
                      </div>
                      <div className="bo-staff-metric">
                        <div>
                          <div className="bo-staff-metric-label">ขาด/ลา</div>
                          <div className="bo-staff-metric-value">
                            {attendanceSummary.absent + attendanceSummary.leave}
                          </div>
                        </div>
                        <div className="bo-staff-metric-sub">ขาด {attendanceSummary.absent} • ลา {attendanceSummary.leave}</div>
                      </div>
                    </div>
                    {staffError ? <div className="bo-error">{staffError}</div> : null}
                    {staffLoading ? <div className="bo-empty">กำลังโหลดข้อมูลพนักงาน...</div> : null}
                  </section>

                  <div className="bo-grid bo-grid-3">
                    <section className="bo-panel bo-span-2 bo-staff-table-panel">
                      <div className="bo-panel-header">
                        <div>
                          <div className="bo-panel-title">รายชื่อพนักงาน</div>
                          <div className="bo-panel-sub">ค้นหาและจัดการสิทธิ์รายบุคคล</div>
                        </div>
                      </div>
                      <div className="bo-staff-toolbar">
                        <div className="bo-staff-search">
                          <svg viewBox="0 0 24 24" className="bo-search-icon" aria-hidden="true">
                            <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" />
                            <line x1="16.5" y1="16.5" x2="21" y2="21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                          </svg>
                          <input
                            type="text"
                            placeholder="ค้นหาชื่อ, เบอร์โทร, ชื่อเล่น"
                            value={staffQuery}
                            onChange={(event) => setStaffQuery(event.target.value)}
                          />
                        </div>
                        <div className="bo-filter-group">
                          <span className="bo-filter-label">บทบาท</span>
                          <select
                            className="bo-filter-select"
                            value={staffRoleFilter}
                            onChange={(event) => setStaffRoleFilter(event.target.value as StaffRoleId | "all")}
                          >
                            <option value="all">ทั้งหมด</option>
                            {staffRoleOptions.map((role) => (
                              <option key={role} value={role}>{staffRoleMeta[role].label}</option>
                            ))}
                          </select>
                        </div>
                        <div className="bo-filter-group">
                          <span className="bo-filter-label">ทีม</span>
                          <select
                            className="bo-filter-select"
                            value={staffTeamFilter}
                            onChange={(event) => setStaffTeamFilter(event.target.value)}
                          >
                            <option value="all">ทั้งหมด</option>
                            {staffTeams.map((team) => (
                              <option key={team} value={team}>{team}</option>
                            ))}
                          </select>
                        </div>
                        <div className="bo-filter-group">
                          <span className="bo-filter-label">สถานะ</span>
                          <select
                            className="bo-filter-select"
                            value={staffStatusFilter}
                            onChange={(event) => setStaffStatusFilter(event.target.value as StaffStatus | "all")}
                          >
                            <option value="all">ทั้งหมด</option>
                            {Object.keys(staffStatusMeta).map((status) => (
                              <option key={status} value={status}>{staffStatusMeta[status as StaffStatus].label}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div className="bo-table-wrap">
                        <table className="bo-table bo-staff-table">
                          <thead>
                            <tr>
                              <th>พนักงาน</th>
                              <th>บทบาท</th>
                              <th>ทีม</th>
                              <th className="bo-center">สถานะ</th>
                              <th className="bo-center">ล่าสุดออนไลน์</th>
                              <th className="bo-center">การกระทำ</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredStaffMembers.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="bo-empty">ไม่พบพนักงานที่ตรงกับตัวกรอง</td>
                              </tr>
                            ) : (
                              filteredStaffMembers.map((member) => {
                                const roleMeta = staffRoleMeta[member.role];
                                const statusMeta = staffStatusMeta[member.status];
                                return (
                                  <tr key={member.id}>
                                    <td>
                                      <div className="bo-staff-name">{member.name}</div>
                                      <div className="bo-staff-meta">
                                        {member.nickname ? `(${member.nickname}) • ` : ""}{member.phone}
                                      </div>
                                    </td>
                                    <td>
                                      <span className={`bo-role-pill ${roleMeta.tone}`}>{roleMeta.label}</span>
                                    </td>
                                    <td>{member.team}</td>
                                    <td className="bo-center">
                                      <span className={`bo-staff-pill ${statusMeta.tone}`}>{statusMeta.label}</span>
                                    </td>
                                    <td className="bo-center">{formatLastSeen(member.lastSeenMinutes)}</td>
                                    <td className="bo-center">
                                      <div className="bo-order-actions">
                                        <button type="button" className="bo-action-btn" onClick={() => openStaffModal(member)}>แก้ไข</button>
                                        <button type="button" className="bo-action-btn ghost" onClick={() => openPermissionModal(member)}>ปรับสิทธิ์</button>
                                        <button type="button" className="bo-action-btn danger" onClick={() => setDeleteStaffModal(member)}>ลบ</button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    <section className="bo-panel bo-staff-permission-panel">
                      <div>
                        <div className="bo-panel-title">สิทธิ์การเข้าถึง</div>
                        <div className="bo-panel-sub">กำหนดสิทธิ์ตามบทบาทและปรับเฉพาะราย</div>
                      </div>
                      <div className="bo-table-wrap">
                        <table className="bo-table bo-permission-table">
                          <thead>
                            <tr>
                              <th>สิทธิ์</th>
                              {staffRoleOptions.map((role) => (
                                <th key={role} className="bo-center">{staffRoleMeta[role].label}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {staffPermissionMeta.map((permission) => (
                              <tr key={permission.id}>
                                <td>{permission.label}</td>
                                {staffRoleOptions.map((role) => {
                                  const allowed = rolePermissions[role].includes(permission.id);
                                  return (
                                    <td key={`${permission.id}-${role}`} className="bo-center">
                                      <span className={`bo-permission-flag ${allowed ? "allowed" : "denied"}`}>
                                        {allowed ? "✓" : "–"}
                                      </span>
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="bo-staff-note">
                        * ปรับสิทธิ์รายคนได้จากปุ่ม “ปรับสิทธิ์” ในตารางพนักงาน
                      </div>
                    </section>
                  </div>

                  <section className="bo-panel bo-staff-attendance">
                    <div className="bo-panel-header">
                      <div>
                        <div className="bo-panel-title">การเข้างานวันนี้</div>
                        <div className="bo-panel-sub">ติดตามการเช็คอินและสถานะรายกะ {attendanceLoading && "(กำลังโหลด...)"}</div>
                      </div>
                      <div className="bo-panel-actions">
                        <button type="button" className="bo-btn ghost" onClick={loadAttendance}>รีเฟรช</button>
                        <button type="button" className="bo-btn" onClick={openCheckInModal}>เช็คอิน</button>
                      </div>
                    </div>
                    <div className="bo-attendance-summary">
                      <span className="bo-attendance-pill success">ตรงเวลา {attendanceSummary.on_time}</span>
                      <span className="bo-attendance-pill warning">สาย {attendanceSummary.late}</span>
                      <span className="bo-attendance-pill danger">ขาด {attendanceSummary.absent}</span>
                      <span className="bo-attendance-pill neutral">ลา {attendanceSummary.leave}</span>
                    </div>
                    <div className="bo-staff-toolbar">
                      <div className="bo-filter-group">
                        <span className="bo-filter-label">กะ</span>
                        <select
                          className="bo-filter-select"
                          value={attendanceShiftFilter}
                          onChange={(event) => setAttendanceShiftFilter(event.target.value as ShiftSlotId | "all")}
                        >
                          <option value="all">ทั้งหมด</option>
                          {shiftSlots.map((slot) => (
                            <option key={slot.id} value={slot.id}>{slot.label}</option>
                          ))}
                        </select>
                      </div>
                      <div className="bo-filter-group">
                        <span className="bo-filter-label">สถานะ</span>
                        <select
                          className="bo-filter-select"
                          value={attendanceStatusFilter}
                          onChange={(event) => setAttendanceStatusFilter(event.target.value as AttendanceStatus | "all")}
                        >
                          <option value="all">ทั้งหมด</option>
                          {Object.keys(attendanceStatusMeta).map((status) => (
                            <option key={status} value={status}>{attendanceStatusMeta[status as AttendanceStatus].label}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="bo-table-wrap">
                      <table className="bo-table bo-attendance-table">
                        <thead>
                          <tr>
                            <th>พนักงาน</th>
                            <th>กะ</th>
                            <th className="bo-center">เวลาเข้างาน</th>
                            <th className="bo-center">เวลาออก</th>
                            <th className="bo-center">สถานะ</th>
                            <th>หมายเหตุ</th>
                            <th className="bo-center">การกระทำ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredAttendanceRecords.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="bo-empty">{attendanceLoading ? "กำลังโหลด..." : "ไม่พบข้อมูลการเข้างาน"}</td>
                            </tr>
                          ) : (
                            filteredAttendanceRecords.map((record) => {
                              const staff = staffById.get(record.staffId);
                              const shift = shiftSlotById.get(record.shiftId);
                              const statusMeta = attendanceStatusMeta[record.status];
                              const shiftTime = shift ? `${shift.start} - ${shift.end}` : "-";
                              const checkInTime = record.checkIn ? new Date(record.checkIn).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : record.scheduledStart;
                              const checkOutTime = record.checkOut ? new Date(record.checkOut).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : record.scheduledEnd;
                              const canCheckOut = record.checkIn && !record.checkOut;
                              return (
                                <tr key={record.id}>
                                  <td>
                                    <div className="bo-staff-name">{staff?.name ?? "-"}</div>
                                    <div className="bo-staff-meta">{staff?.team ?? "-"}</div>
                                  </td>
                                  <td>
                                    <div className="bo-shift-title">{shift?.label ?? "-"}</div>
                                    <div className="bo-staff-meta">{shiftTime}</div>
                                  </td>
                                  <td className="bo-center">{checkInTime || "-"}</td>
                                  <td className="bo-center">{checkOutTime || "-"}</td>
                                  <td className="bo-center">
                                    <span className={`bo-attendance-pill ${statusMeta.tone}`}>{statusMeta.label}</span>
                                  </td>
                                  <td>{record.notes || "-"}</td>
                                  <td className="bo-center">
                                    {canCheckOut && (
                                      <button
                                        type="button"
                                        className="bo-action-btn"
                                        onClick={() => handleCheckOut(record.staffId)}
                                      >
                                        เช็คเอาท์
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section className="bo-panel bo-staff-schedule">
                    <div className="bo-panel-header">
                      <div>
                        <div className="bo-panel-title">วางแผนการทำงานรายสัปดาห์</div>
                        <div className="bo-panel-sub">กำหนดคนต่อกะและติดตามช่องว่างของทีม</div>
                      </div>
                      <div className="bo-panel-actions">
                        <button type="button" className="bo-btn ghost">คัดลอกสัปดาห์ก่อน</button>
                        <button type="button" className="bo-btn ghost" onClick={autoFillSchedule}>เติมอัตโนมัติ</button>
                        <button
                          type="button"
                          className="bo-btn"
                          onClick={handleSaveSchedule}
                          disabled={scheduleSaving || scheduleIssues.errors.length > 0}
                        >
                          {scheduleSaving ? "กำลังบันทึก..." : "บันทึกแผนกะ"}
                        </button>
                      </div>
                    </div>
                    <div className="bo-shift-editor">
                      <div>
                        <div className="bo-panel-title">ตั้งค่ากะ</div>
                        <div className="bo-panel-sub">แก้ไขชื่อ เวลา และจำนวนขั้นต่ำต่อกะ</div>
                      </div>
                      <div className="bo-shift-editor-grid">
                        {shiftSlots.map((slot) => {
                          const minRequired = shiftMinimum[slot.id] ?? 0;
                          return (
                            <div key={slot.id} className="bo-shift-edit-row">
                              <input
                                type="text"
                                className="bo-shift-input"
                                value={slot.label}
                                onChange={(event) => updateShiftSlot(slot.id, { label: event.target.value })}
                                placeholder="ชื่อกะ"
                              />
                              <input
                                type="time"
                                className="bo-shift-time"
                                value={slot.start}
                                onChange={(event) => updateShiftSlot(slot.id, { start: event.target.value })}
                              />
                              <span className="bo-shift-sep">-</span>
                              <input
                                type="time"
                                className="bo-shift-time"
                                value={slot.end}
                                onChange={(event) => updateShiftSlot(slot.id, { end: event.target.value })}
                              />
                              <div className="bo-shift-min">
                                <span className="bo-staff-meta">ขั้นต่ำ</span>
                                <input
                                  type="number"
                                  min="0"
                                  value={minRequired}
                                  onChange={(event) => {
                                    const value = Number(event.target.value);
                                    setShiftMinimum((prev) => ({ ...prev, [slot.id]: Number.isFinite(value) ? value : 0 }));
                                  }}
                                />
                              </div>
                              <button
                                type="button"
                                className="bo-action-btn danger"
                                onClick={() => handleRemoveShiftSlot(slot.id)}
                                disabled={shiftSlots.length <= 1}
                              >
                                ลบกะ
                              </button>
                            </div>
                          );
                        })}
                        <button type="button" className="bo-btn ghost" onClick={handleAddShiftSlot}>
                          + เพิ่มกะ
                        </button>
                      </div>
                    </div>
                    <div className="bo-shift-note">
                      ตั้งค่าเป้าหมายขั้นต่ำต่อกะ: {shiftMinimumSummary || "-"}
                    </div>
                    <div className="bo-shift-alerts">
                      {scheduleAlert ? (
                        <div className="bo-shift-alert error">{scheduleAlert}</div>
                      ) : null}
                      {scheduleIssues.errors.length > 0 ? (
                        <div className="bo-shift-alert error">
                          <div className="bo-shift-alert-title">ข้อผิดพลาด {scheduleIssues.errors.length} รายการ</div>
                          <ul>
                            {scheduleIssues.errors.slice(0, 5).map((item, index) => (
                              <li key={`schedule-error-${index}`}>{item}</li>
                            ))}
                          </ul>
                          {scheduleIssues.errors.length > 5 ? (
                            <div className="bo-shift-alert-more">และอีก {scheduleIssues.errors.length - 5} รายการ</div>
                          ) : null}
                        </div>
                      ) : null}
                      {scheduleIssues.warnings.length > 0 ? (
                        <div className="bo-shift-alert warning">
                          <div className="bo-shift-alert-title">คำเตือน {scheduleIssues.warnings.length} รายการ</div>
                          <ul>
                            {scheduleIssues.warnings.slice(0, 5).map((item, index) => (
                              <li key={`schedule-warning-${index}`}>{item}</li>
                            ))}
                          </ul>
                          {scheduleIssues.warnings.length > 5 ? (
                            <div className="bo-shift-alert-more">และอีก {scheduleIssues.warnings.length - 5} รายการ</div>
                          ) : null}
                        </div>
                      ) : null}
                      {scheduleSaveNote ? (
                        <div className="bo-shift-alert success">{scheduleSaveNote}</div>
                      ) : null}
                    </div>
                    <div className="bo-shift-wrap">
                      <div className="bo-shift-grid">
                        <div className="bo-shift-head">กะ/วัน</div>
                        {staffShiftDays.map((day) => (
                          <div key={day} className="bo-shift-head">{day}</div>
                        ))}
                        {shiftSlots.map((slot) => (
                          <div key={slot.id} className="bo-shift-row">
                            <div className="bo-shift-slot">
                              <div className="bo-shift-title">{slot.label}</div>
                              <div className="bo-staff-meta">{slot.start} - {slot.end}</div>
                            </div>
                            {staffShiftDays.map((day) => {
                              const plan = shiftPlan[day]?.[slot.id] ?? [];
                              const required = shiftMinimum[slot.id] ?? 0;
                              const gap = Math.max(0, required - plan.length);
                              const availableStaff = staffMembers
                                .filter((member) => !plan.includes(member.id) && canAssignStaffToSlot(day, slot.id, member.id))
                                .sort((a, b) => {
                                  const aWork = workloadByStaff.get(a.id);
                                  const bWork = workloadByStaff.get(b.id);
                                  const shiftDiff = (aWork?.shifts ?? 0) - (bWork?.shifts ?? 0);
                                  if (shiftDiff !== 0) return shiftDiff;
                                  const hourDiff = (aWork?.hours ?? 0) - (bWork?.hours ?? 0);
                                  if (hourDiff !== 0) return hourDiff;
                                  return a.name.localeCompare(b.name);
                                });
                              return (
                                <div
                                  key={`${slot.id}-${day}`}
                                  className={`bo-shift-cell${gap >= 2 ? " is-critical" : gap === 1 ? " is-gap" : ""}`}
                                >
                                  <div className="bo-shift-names">
                                    {plan.length === 0 ? (
                                      <span className="bo-shift-empty">ยังว่าง</span>
                                    ) : (
                                      plan.map((staffId) => {
                                        const staff = staffById.get(staffId);
                                        return (
                                          <span key={`${slot.id}-${day}-${staffId}`} className="bo-shift-name">
                                            {staff?.name ?? staffId}
                                            <button
                                              type="button"
                                              className="bo-shift-remove"
                                              onClick={() => handleRemoveStaffFromPlan(day, slot.id, staffId)}
                                              aria-label="ลบพนักงาน"
                                            >
                                              ×
                                            </button>
                                          </span>
                                        );
                                      })
                                    )}
                                  </div>
                                  <div className="bo-shift-add">
                                    <select
                                      className="bo-shift-select"
                                      defaultValue=""
                                      disabled={availableStaff.length === 0}
                                      onChange={(event) => {
                                        const staffId = event.target.value;
                                        if (!staffId) return;
                                        handleAddStaffToPlan(day, slot.id, staffId);
                                        event.currentTarget.value = "";
                                      }}
                                    >
                                      <option value="">
                                        {availableStaff.length === 0 ? "เต็มแล้ว" : "+ เพิ่มพนักงาน"}
                                      </option>
                                      {availableStaff.map((member) => (
                                        <option key={`${slot.id}-${day}-${member.id}`} value={member.id}>
                                          {member.name}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  {gap > 0 ? (
                                    <span className="bo-shift-gap">ขาดอีก {gap}</span>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="bo-days-off">
                      <div className="bo-days-off-header">
                        <div>
                          <div className="bo-panel-title">สรุปวันหยุด</div>
                          <div className="bo-panel-sub">คำนวณอัตโนมัติหรือกำหนดเอง</div>
                        </div>
                        <div className="bo-days-off-toggle">
                          <button
                            type="button"
                            className={`bo-filter-pill${daysOffMode === "auto" ? " active" : ""}`}
                            onClick={() => setDaysOffMode("auto")}
                          >
                            อัตโนมัติ
                          </button>
                          <button
                            type="button"
                            className={`bo-filter-pill${daysOffMode === "manual" ? " active" : ""}`}
                            onClick={() => setDaysOffMode("manual")}
                          >
                            กำหนดเอง
                          </button>
                        </div>
                      </div>
                      <div className="bo-days-off-controls">
                        <label className="bo-days-off-rule">
                          <span>ขั้นต่ำ/สัปดาห์</span>
                          <input
                            type="number"
                            min="0"
                            max={staffShiftDays.length}
                            value={daysOffMin}
                            onChange={(event) => {
                              const value = Number(event.target.value);
                              setDaysOffMin(Number.isFinite(value) ? value : 0);
                            }}
                          />
                        </label>
                        <label className="bo-days-off-rule">
                          <span>สูงสุด/สัปดาห์</span>
                          <input
                            type="number"
                            min="0"
                            max={staffShiftDays.length}
                            value={daysOffMax}
                            onChange={(event) => {
                              const value = Number(event.target.value);
                              setDaysOffMax(Number.isFinite(value) ? value : 0);
                            }}
                          />
                        </label>
                        <label className="bo-days-off-rule toggle">
                          <input
                            type="checkbox"
                            checked={allowDoubleShift}
                            onChange={(event) => setAllowDoubleShift(event.target.checked)}
                          />
                          <span>อนุญาตควงกะ (Double Shift)</span>
                        </label>
                      </div>
                      <div className="bo-days-off-grid">
                        {staffMembers.map((member) => {
                          const autoDaysOff = daysOffAuto[member.id] ?? 0;
                          const manualValue = manualDaysOff[member.id] ?? autoDaysOff;
                          return (
                            <div key={member.id} className="bo-days-off-card">
                              <div>
                                <div className="bo-days-off-name">{member.name}</div>
                                <div className="bo-staff-meta">{member.team}</div>
                              </div>
                              {daysOffMode === "auto" ? (
                                <div className="bo-days-off-value">{autoDaysOff} วัน</div>
                              ) : (
                                <input
                                  type="number"
                                  min="0"
                                  max={staffShiftDays.length}
                                  className="bo-days-off-input"
                                  value={manualValue}
                                  onChange={(event) => {
                                    const value = Number(event.target.value);
                                    setManualDaysOff((prev) => ({
                                      ...prev,
                                      [member.id]: Number.isFinite(value) ? value : 0
                                    }));
                                  }}
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    <div className="bo-workload">
                      <div>
                        <div className="bo-panel-title">สรุปภาระงานรายคน</div>
                        <div className="bo-panel-sub">จำนวนกะและชั่วโมงรวมต่อสัปดาห์</div>
                      </div>
                      <div className="bo-table-wrap">
                        <table className="bo-table bo-workload-table">
                          <thead>
                            <tr>
                              <th>พนักงาน</th>
                              <th className="bo-center">จำนวนกะ</th>
                              <th className="bo-center">ชั่วโมงรวม</th>
                              <th className="bo-center">วันทำงาน</th>
                              <th className="bo-center">วันหยุด</th>
                            </tr>
                          </thead>
                          <tbody>
                            {scheduleIssues.workload.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="bo-empty">ยังไม่มีข้อมูลภาระงาน</td>
                              </tr>
                            ) : (
                              scheduleIssues.workload.map((row) => {
                                const isOverload = row.shifts > workloadStats.avgShifts + 1
                                  || row.hours > workloadStats.avgHours + 4;
                                const isHeavy = !isOverload && (
                                  row.shifts > workloadStats.avgShifts
                                  || row.hours > workloadStats.avgHours + 2
                                );
                                return (
                                <tr
                                  key={row.staffId}
                                  className={isOverload ? "is-overload" : isHeavy ? "is-heavy" : undefined}
                                >
                                  <td>{row.name}</td>
                                  <td className="bo-center">{row.shifts}</td>
                                  <td className="bo-center">{row.hours}</td>
                                  <td className="bo-center">{row.daysWorked}</td>
                                  <td className="bo-center">{row.daysOff}</td>
                                </tr>
                              );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </section>
                </>
              ) : activeNavId === "floor" ? (
                <>
                  <section className="bo-panel bo-floor-panel">
                    <div className="bo-panel-header">
                      <div>
                        <div className="bo-panel-title">ผังร้าน (Floor Plan)</div>
                        <div className="bo-panel-sub">จัดการโซนและโต๊ะ พร้อมผังห่อกลับบ้าน</div>
                      </div>
                      {canManageFloor ? (
                        <div className="bo-panel-actions">
                          <button
                            type="button"
                            className="bo-btn ghost"
                            onClick={() => {
                              setFloorZoneDraft({ id: "", label: "", count: 0, seats: floorSeatDefault });
                              setFloorZoneError("");
                              setFloorZoneModalOpen(true);
                            }}
                          >
                            + เพิ่ม{floorZoneLabel}
                          </button>
                          <button
                            type="button"
                            className="bo-btn ghost"
                            disabled={!floorZoneId}
                            onClick={() => {
                              setFloorBulkDraft({ count: 10, seats: floorSeatDefault });
                              setFloorBulkModalOpen(true);
                            }}
                          >
                            + เพิ่ม{floorTableLabel}หลายตัว
                          </button>
                          <button
                            type="button"
                            className="bo-btn ghost"
                            disabled={!floorZoneId}
                            onClick={() => {
                              setFloorTableDraft({ id: "", label: "", seats: floorSeatDefault });
                              setFloorTableError("");
                              setFloorTableModalOpen(true);
                            }}
                          >
                            + เพิ่ม{floorTableLabel}
                          </button>
                        </div>
                      ) : null}
                    </div>

                    <div className="bo-floor-toolbar">
                      <div className="bo-traffic-filters">
                        <button
                          type="button"
                          className={`bo-filter-pill${floorType === "DINE_IN" ? " active" : ""}`}
                          onClick={() => setFloorType("DINE_IN")}
                        >
                          หน้าร้าน
                        </button>
                        <button
                          type="button"
                          className={`bo-filter-pill${floorType === "TAKEAWAY" ? " active" : ""}`}
                          onClick={() => setFloorType("TAKEAWAY")}
                        >
                          ห่อกลับบ้าน
                        </button>
                      </div>
                      <button type="button" className="bo-btn ghost" onClick={handleFloorReload}>
                        รีเฟรช
                      </button>
                    </div>

                    {floorLoading ? <div className="bo-empty">กำลังโหลดข้อมูล...</div> : null}
                    {floorError ? <div className="bo-error">{floorError}</div> : null}

                    <div className="bo-floor-grid">
                      <div className="bo-floor-side">
                        <div className="bo-panel-title">
                          {floorType === "DINE_IN" ? "โซนหน้าร้าน" : "ช่องทางรับออเดอร์"}
                        </div>
                        <div className="bo-floor-list">
                          {activeFloorZones.length === 0 ? (
                            <div className="bo-empty">ยังไม่มี{floorZoneLabel}</div>
                          ) : (
                            activeFloorZones.map((zone) => (
                              <div key={zone.id} className="tile-wrap">
                                <button
                                  type="button"
                                  className={"tile " + (floorZoneId === zone.id ? "active" : "")}
                                  onClick={() => setFloorZoneId(zone.id)}
                                >
                                  <div>
                                    <div className="tile-title">{zone.label}</div>
                                    <div className="tile-sub">{floorZoneCounts[zone.id] ?? 0} {floorTableLabel}</div>
                                  </div>
                                  <div className="status-pill info">{floorZoneCounts[zone.id] ?? 0} {floorTableLabel}</div>
                                </button>
                                {canManageFloor ? (
                                  <button
                                    type="button"
                                    className="bo-action-btn danger bo-floor-delete"
                                    onClick={() => handleFloorDeleteZone(zone.id)}
                                  >
                                    ลบ{floorZoneLabel}
                                  </button>
                                ) : null}
                              </div>
                            ))
                          )}
                        </div>
                      </div>

                      <div className="bo-floor-main">
                        <div className="bo-panel-title">
                          {floorTableLabel}{activeFloorZone ? ` • ${activeFloorZone.label}` : ""}
                        </div>
                        {floorZoneId ? (
                          activeFloorTables.length === 0 ? (
                            <div className="bo-empty">ยังไม่มี{floorTableLabel}ใน{floorZoneLabel}นี้</div>
                          ) : (
                            <div className="table-grid">
                              {activeFloorTables.map((table) => (
                                <div key={table.id} className="table-card-wrap">
                                  <div className="table-card">
                                    <div className="table-id">{table.label}</div>
                                    <div className="table-meta">
                                      {floorType === "DINE_IN" ? (
                                        <span className="status-pill">ที่นั่ง {table.seats}</span>
                                      ) : (
                                        <span className="status-pill info">คิว</span>
                                      )}
                                    </div>
                                  </div>
                                  {canManageFloor ? (
                                    <div className="table-card-actions">
                                      <button
                                        type="button"
                                        className="bo-action-btn"
                                        onClick={() => {
                                          setFloorTableDraft({
                                            id: table.id,
                                            label: table.label,
                                            seats: table.seats
                                          });
                                          setFloorTableError("");
                                          setFloorTableModalOpen(true);
                                        }}
                                      >
                                        แก้ไข
                                      </button>
                                      <button
                                        type="button"
                                        className="bo-action-btn danger"
                                        onClick={() => handleFloorDeleteTable(table.id)}
                                      >
                                        ลบ
                                      </button>
                                    </div>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          )
                        ) : (
                          <div className="bo-empty">ยังไม่มี{floorZoneLabel}ให้เลือก</div>
                        )}
                      </div>
                    </div>
                  </section>
                </>
              ) : (
                <>
                  <section className="bo-grid bo-grid-4">
                {statCards.map((stat) => (
                  <StatCard key={stat.title} {...stat} />
                ))}
              </section>

              <section className="bo-grid bo-grid-3">
                <div className="bo-panel bo-span-2">
                  <div className="bo-panel-header">
                    <div>
                      <div className="bo-panel-title">ยอดขายรายชั่วโมง (Hourly Sales)</div>
                      <div className="bo-panel-sub">{rangeMeta.subtitle}</div>
                    </div>
                    <div className="bo-panel-actions">
                      <select
                        className="bo-select"
                        value={chartRange}
                        onChange={(e) => setChartRange(e.target.value as ChartRange)}
                      >
                        <option value="today">วันนี้</option>
                        <option value="week">สัปดาห์นี้</option>
                        <option value="month">เดือนนี้</option>
                      </select>
                    </div>
                  </div>

                  <div className="bo-chart">
                    <svg viewBox={`0 0 ${chart.width} ${chart.height}`} preserveAspectRatio="none">
                      <defs>
                        <linearGradient id="boArea" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#ff7a00" stopOpacity="0.28" />
                          <stop offset="100%" stopColor="#ff7a00" stopOpacity="0" />
                        </linearGradient>
                        <linearGradient id="boAreaAlt" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#ffd1a6" stopOpacity="0.22" />
                          <stop offset="100%" stopColor="#ffd1a6" stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      <path className="bo-chart-area alt" d={chart.yesterdayArea} fill="url(#boAreaAlt)" />
                      <path className="bo-chart-area main" d={chart.todayArea} fill="url(#boArea)" />
                      <path className="bo-chart-line alt" d={chart.yesterdayLine} stroke="#f3b881" strokeDasharray="6 6" />
                      <path className="bo-chart-line main" d={chart.todayLine} stroke="#ff7a00" />
                    </svg>
                  </div>

                  <div className="bo-chart-legend">
                    <div className="bo-legend-item">
                      <span className="bo-legend-dot today"></span> {rangeMeta.label}
                    </div>
                    <div className="bo-legend-item">
                      <span className="bo-legend-dot yesterday"></span> {rangeMeta.compare}
                    </div>
                  </div>

                  <div className="bo-chart-axis">
                    {chartTicks.map((tick) => (
                      <span key={tick}>{tick}</span>
                    ))}
                  </div>
                </div>

                <div className="bo-panel">
                  <div>
                    <div className="bo-panel-title">ประเภทออเดอร์วันนี้</div>
                    <div className="bo-panel-sub">สัดส่วนออเดอร์ตามช่องทาง</div>
                  </div>

                  <div className="bo-donut" style={{ background: orderChannelGradient }}>
                    <div className="bo-donut-hole">
                      <div className="bo-donut-value">{dashboardStats.orderChannelTotal}</div>
                      <div className="bo-donut-label">บิลวันนี้</div>
                    </div>
                  </div>

                  {dashboardStats.orderChannelItems.length === 0 ? (
                    <div className="bo-empty">ยังไม่มีออเดอร์ที่ชำระวันนี้</div>
                  ) : (
                    <div className="bo-legend-list">
                      {dashboardStats.orderChannelItems.map((item) => (
                        <div key={item.name} className="bo-legend-row">
                          <div className="bo-legend-left">
                            <span className="bo-legend-swatch" style={{ backgroundColor: item.color }}></span>
                            <span>{item.name}</span>
                          </div>
                          <span className="bo-legend-value">{item.percent}%</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="bo-panel bo-traffic">
                <div className="bo-panel-header bo-traffic-header">
                  <div>
                    <div className="bo-panel-title">แท่งเปรียบเทียบยอดขาย</div>
                    <div className="bo-panel-sub">เปรียบเทียบยอดขายทานที่ร้าน vs กลับบ้าน/เดลิเวอรี</div>
                  </div>
                  <div className="bo-traffic-filters">
                    {(Object.keys(trafficRanges) as TrafficRange[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        className={`bo-filter-pill${trafficRange === key ? " active" : ""}`}
                        onClick={() => setTrafficRange(key)}
                      >
                        {trafficRanges[key].label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bo-traffic-legend">
                  <span className="bo-legend-item">
                    <span className="bo-legend-dot direct"></span> ทานที่ร้าน
                  </span>
                  <span className="bo-legend-item">
                    <span className="bo-legend-dot online"></span> กลับบ้าน/เดลิเวอรี
                  </span>
                </div>

                <div className="bo-traffic-chart">
                  {trafficData.map((item) => {
                    const directHeight = (item.direct / trafficMax) * 100;
                    const onlineHeight = (item.online / trafficMax) * 100;
                    return (
                      <div key={item.label} className={`bo-bar${item.current ? " current" : ""}`}>
                        <div className="bo-bar-stack">
                          <span className="bo-bar-segment online" style={{ height: `${onlineHeight}%` }}></span>
                          <span className="bo-bar-segment direct" style={{ height: `${directHeight}%` }}></span>
                        </div>
                        <div className="bo-bar-label">{item.label}</div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="bo-grid bo-grid-3">
                <div className="bo-panel">
                  <div className="bo-panel-header">
                    <div className="bo-panel-title">ความเคลื่อนไหวล่าสุด (Live Feed)</div>
                    <div className="bo-activity-menu">
                      <button
                        type="button"
                        className="bo-icon-btn"
                        aria-label="เมนูเพิ่มเติม"
                        onClick={() => setShowActivityMenu((open) => !open)}
                      >
                        <span className="bo-more-icon">...</span>
                      </button>
                      {showActivityMenu ? (
                        <div className="bo-dropdown">
                          <button
                            type="button"
                            className={`bo-dropdown-item${activityFilter === "all" ? " active" : ""}`}
                            onClick={() => {
                              setActivityFilter("all");
                              setShowActivityMenu(false);
                            }}
                          >
                            ทั้งหมด
                          </button>
                          <button
                            type="button"
                            className={`bo-dropdown-item${activityFilter === "alerts" ? " active" : ""}`}
                            onClick={() => {
                              setActivityFilter("alerts");
                              setShowActivityMenu(false);
                            }}
                          >
                            แจ้งเตือนเท่านั้น
                          </button>
                          <button
                            type="button"
                            className={`bo-dropdown-item${activityFilter === "payments" ? " active" : ""}`}
                            onClick={() => {
                              setActivityFilter("payments");
                              setShowActivityMenu(false);
                            }}
                          >
                            การชำระเงิน
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className={`bo-activity-list${activityItems.length === 0 ? " empty" : ""}`}>
                    {activityItems.length > 0 ? (
                      <span className="bo-activity-line" aria-hidden="true"></span>
                    ) : null}
                    {activityItems.length === 0 ? (
                      <div className="bo-empty">ไม่พบความเคลื่อนไหวที่ค้นหา</div>
                    ) : (
                      activityItems.map((activity) => (
                        <div key={activity.id} className="bo-activity-item">
                          <span className={`bo-activity-icon ${activity.status}`} aria-hidden="true">
                            {activity.type === "order"
                              ? "O"
                              : activity.type === "payment"
                                ? "P"
                                : activity.type === "alert"
                                  ? "!"
                                  : "X"}
                          </span>
                          <div>
                            <div className="bo-activity-message">{activity.message}</div>
                            <div className="bo-activity-time">{activity.time}</div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="bo-panel bo-span-2">
                  <div className="bo-panel-header">
                    <div className="bo-panel-title">สินค้าขายดี & สต็อก (Top Products)</div>
                    {canToggleProducts ? (
                      <button
                        type="button"
                        className="bo-link"
                        onClick={() => setShowAllProducts((prev) => !prev)}
                      >
                        {showAllProducts ? "แสดงน้อยลง" : "ดูทั้งหมด"}
                      </button>
                    ) : null}
                  </div>

                  <div className="bo-table-wrap">
                    <table className="bo-table">
                      <thead>
                        <tr>
                          <th>สินค้า</th>
                          <th className="bo-center">ยอดขาย (จาน)</th>
                          <th className="bo-right">รายรับ (฿)</th>
                          <th className="bo-center">สถานะสต็อก</th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayedProducts.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="bo-empty">ไม่พบสินค้าที่ค้นหา</td>
                          </tr>
                        ) : (
                          displayedProducts.map((product) => {
                            const stockClass = stockTone[product.stockStatus] ?? "in";
                            return (
                              <tr key={product.id}>
                                <td>
                                  <div className="bo-product">
                                    <div className="bo-product-icon">{product.image}</div>
                                    <div>
                                      <div className="bo-product-name">{product.name}</div>
                                      <div className="bo-product-sub">{product.category}</div>
                                    </div>
                                  </div>
                                </td>
                                <td className="bo-center">{product.sales}</td>
                                <td className="bo-right">{product.revenue.toLocaleString()}</td>
                                <td className="bo-center">
                                  <span className={`bo-stock-pill ${stockClass}`}>
                                    <span className="bo-stock-dot"></span>
                                    {product.stockLabel}
                                  </span>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
                </>
              )}
            </div>
          </main>
          {selectedOrder ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setSelectedOrder(null)}
            >
              <div
                className="modal bo-order-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div>
                    <div className="modal-title">รายละเอียดออเดอร์ {selectedOrder.billNo}</div>
                    <div className="bo-modal-sub">
                      {selectedOrder.tableLabel} - {orderTypeLabel[selectedOrder.orderType]}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setSelectedOrder(null)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-order-summary">
                    <div className="bo-order-summary-row bo-order-summary-row-status">
                      <div className="bo-summary-label">สถานะ</div>
                      <span className={`bo-status-pill ${orderStatusMeta[selectedOrder.status].tone}`}>
                        {orderStatusMeta[selectedOrder.status].label}
                      </span>
                    </div>
                    <div className="bo-order-summary-row">
                      <div className="bo-summary-label">เวลาที่สั่ง</div>
                      <div className="bo-summary-value">
                        {formatDate(selectedOrder.createdAt)} {formatTime(selectedOrder.createdAt)}
                      </div>
                    </div>
                    <div className="bo-order-summary-row">
                      <div className="bo-summary-label">เวลาชำระเงิน</div>
                      <div className="bo-summary-value">
                        {selectedOrder.paidAt
                          ? `${formatDate(selectedOrder.paidAt)} ${formatTime(selectedOrder.paidAt)}`
                          : "ยังไม่ชำระ"}
                      </div>
                    </div>
                    <div className="bo-order-summary-row">
                      <div className="bo-summary-label">พนักงานรับออเดอร์</div>
                      <div className="bo-summary-value">{selectedOrder.staff || "-"}</div>
                    </div>
                    <div className="bo-order-summary-row">
                      <div className="bo-summary-label">แคชเชียร์</div>
                      <div className="bo-summary-value">{selectedOrder.cashier || "-"}</div>
                    </div>
                  </div>

                  <div className="bo-order-items">
                    <div className="bo-order-items-head">
                      <div className="bo-summary-label">รายการอาหาร</div>
                      <div className="bo-summary-value">{selectedOrder.items.length} รายการ</div>
                    </div>
                    {selectedOrder.items.length === 0 ? (
                      <div className="bo-empty">ไม่มีรายการอาหาร</div>
                    ) : (
                      selectedOrder.items.map((item, index) => (
                        <div key={`${item.name}-${index}`} className="bo-order-item">
                          <div>
                            <div className="bo-order-item-name">{item.name}</div>
                            <div className="bo-order-item-meta">
                              {item.qty} x {formatCurrency(item.price)}
                            </div>
                          </div>
                          <div className="bo-order-item-total">
                            {formatCurrency(item.qty * item.price)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="bo-order-grand">
                    <span>ยอดรวมสุทธิ</span>
                    <strong>{formatCurrency(selectedOrder.total)}</strong>
                  </div>

                  {selectedOrder.status === "VOID" && selectedOrder.voidReason ? (
                    <div className="bo-order-void-reason">
                      เหตุผลยกเลิก: {selectedOrder.voidReason}
                    </div>
                  ) : null}
                </div>
                <div className="modal-foot">
                  <button type="button" className="bo-btn ghost" onClick={() => setSelectedOrder(null)}>
                    ปิด
                  </button>
                  {selectedOrder.status !== "PAID" && selectedOrder.status !== "VOID" ? (
                    <button
                      type="button"
                      className="bo-btn"
                      onClick={() => handleMarkPaid(selectedOrder)}
                    >
                      รับชำระเงิน
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="bo-btn"
                    onClick={() => handleReprint(selectedOrder)}
                    disabled={selectedOrder.status === "VOID"}
                  >
                    พิมพ์ซ้ำ
                  </button>
                  {selectedOrder.source === "history" ? (
                    <button
                      type="button"
                      className="bo-btn danger"
                      onClick={() => handleDeleteOrder(selectedOrder)}
                      disabled={!canVoid}
                      title={canVoid ? "ลบถาวร" : "เฉพาะ Supervisor/Owner"}
                    >
                      ลบถาวร
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="bo-btn danger"
                    onClick={() => handleOpenVoid(selectedOrder)}
                    disabled={!canVoid || selectedOrder.status === "VOID" || selectedOrder.source !== "history"}
                  >
                    ยกเลิกบิล
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {voidOrder ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setVoidOrder(null)}
            >
              <div
                className="modal bo-void-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">ยกเลิกบิล {voidOrder.billNo}</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setVoidOrder(null)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-void-warning">
                    การยกเลิกบิลจะบันทึกเหตุผลและไม่สามารถย้อนกลับได้
                  </div>
                  <div className="bo-void-meta">
                    {voidOrder.tableLabel} - {orderTypeLabel[voidOrder.orderType]}
                  </div>
                  <label className="bo-field-label" htmlFor="void-reason">เหตุผลการยกเลิก</label>
                  <textarea
                    id="void-reason"
                    className="bo-textarea"
                    rows={3}
                    value={voidReason}
                    onChange={(event) => {
                      setVoidReason(event.target.value);
                      if (voidError) setVoidError("");
                    }}
                  />
                  {voidError ? <div className="bo-error">{voidError}</div> : null}
                </div>
                <div className="modal-foot">
                  <button type="button" className="bo-btn ghost" onClick={() => setVoidOrder(null)}>
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn danger" onClick={handleConfirmVoid}>
                    ยืนยันยกเลิก
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {deleteOrder ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => {
                setDeleteOrder(null);
                setDeleteError("");
              }}
            >
              <div
                className="modal bo-void-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">ลบถาวร {deleteOrder.billNo}</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => {
                      setDeleteOrder(null);
                      setDeleteError("");
                    }}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-void-warning">
                    ข้อมูลนี้จะถูกลบออกจากประวัติและไม่สามารถกู้คืนได้
                  </div>
                  <div className="bo-void-meta">
                    {deleteOrder.tableLabel} - {orderTypeLabel[deleteOrder.orderType]}
                  </div>
                  {deleteError ? <div className="bo-error">{deleteError}</div> : null}
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => {
                      setDeleteOrder(null);
                      setDeleteError("");
                    }}
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    className="bo-btn danger"
                    onClick={handleConfirmDelete}
                    disabled={!canVoid}
                    title={canVoid ? "ลบถาวร" : "เฉพาะ Supervisor/Owner"}
                  >
                    ยืนยันลบถาวร
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {menuEditorOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setMenuEditorOpen(false)}
            >
              <div
                className="modal bo-menu-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">
                    {editingMenu ? "แก้ไขเมนู" : "เพิ่มเมนูใหม่"}
                  </div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setMenuEditorOpen(false)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-form-grid">
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="menu-name">ชื่อเมนู</label>
                      <input
                        id="menu-name"
                        type="text"
                        value={menuDraft.name}
                        onChange={(event) => setMenuDraft((prev) => ({ ...prev, name: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="menu-price">ราคา</label>
                      <input
                        id="menu-price"
                        type="number"
                        min="0"
                        value={menuDraft.priceInclVat}
                        onChange={(event) => setMenuDraft((prev) => ({ ...prev, priceInclVat: Number(event.target.value) }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="menu-category">หมวดหมู่</label>
                      <select
                        id="menu-category"
                        className="bo-select"
                        value={menuDraft.category}
                        onChange={(event) => setMenuDraft((prev) => ({ ...prev, category: event.target.value }))}
                      >
                        {menuCategories.map((category) => (
                          <option key={category} value={category}>{category}</option>
                        ))}
                      </select>
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label">จุดพิมพ์ KOT</label>
                      {printers.length === 0 ? (
                        <div className="bo-printer-empty">ยังไม่มีเครื่องพิมพ์ — เพิ่มในหน้าตั้งค่าระบบ</div>
                      ) : (
                        <div className="bo-printer-menu">
                          <button
                            type="button"
                            className={`bo-printer-trigger${printerMenuOpen ? " open" : ""}`}
                            onClick={() => setPrinterMenuOpen((v) => !v)}
                          >
                            <span className="bo-printer-trigger-dots">
                              {menuDraft.printerIds.length > 0 ? (
                                menuDraft.printerIds.map((pid) => (
                                  <span key={pid} className={`bo-printer-dot-mini${printerStatuses[pid] === "online" ? " online" : ""}`} />
                                ))
                              ) : (
                                <span className="bo-printer-dot-mini" />
                              )}
                            </span>
                            <span className="bo-printer-trigger-label">
                              {menuDraft.printerIds.length === 0
                                ? "เลือกเครื่องพิมพ์"
                                : menuDraft.printerIds.length === 1
                                  ? printers.find((p) => p.id === menuDraft.printerIds[0])?.name ?? "1 เครื่อง"
                                  : `${menuDraft.printerIds.length} เครื่อง`}
                            </span>
                            <span className="bo-printer-trigger-arrow">{printerMenuOpen ? "▲" : "▼"}</span>
                          </button>
                          {printerMenuOpen && (
                            <div className="bo-printer-dropdown">
                              {printers.map((p) => {
                                const isSelected = menuDraft.printerIds.includes(p.id);
                                const isOnline = printerStatuses[p.id] === "online";
                                return (
                                  <button
                                    key={p.id}
                                    type="button"
                                    className={`bo-printer-dropdown-item${isSelected ? " selected" : ""}${isOnline ? " online" : ""}`}
                                    onClick={() => {
                                      setMenuDraft((prev) => {
                                        const has = prev.printerIds.includes(p.id);
                                        return {
                                          ...prev,
                                          printerIds: has
                                            ? prev.printerIds.filter((x) => x !== p.id)
                                            : [...prev.printerIds, p.id]
                                        };
                                      });
                                    }}
                                  >
                                    <span className={`bo-printer-dot-status${isOnline ? " online" : ""}`} />
                                    <span className="bo-printer-dropdown-body">
                                      <span className="bo-printer-dropdown-name">{p.name}</span>
                                      {p.ip ? (
                                        <span className="bo-printer-dropdown-sub">{p.ip}</span>
                                      ) : null}
                                    </span>
                                    {isSelected && <span className="bo-printer-dropdown-check">✓</span>}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="menu-desc">คำอธิบาย</label>
                      <input
                        id="menu-desc"
                        type="text"
                        value={menuDraft.desc}
                        onChange={(event) => setMenuDraft((prev) => ({ ...prev, desc: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field bo-field-full">
                      <label className="bo-field-label">อัปโหลดรูปภาพ</label>
                      <div className="bo-upload">
                        <div className="bo-upload-preview">{menuDraft.image}</div>
                        <div className="bo-upload-meta">
                          <div className="bo-upload-name">
                            {menuDraft.imageName || "ยังไม่ได้เลือกไฟล์"}
                          </div>
                          <label className="bo-upload-btn">
                            เลือกรูปภาพ
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(event) => {
                                const file = event.target.files?.[0];
                                setMenuDraft((prev) => ({
                                  ...prev,
                                  imageName: file?.name ?? "",
                                  image: file ? "📷" : prev.image
                                }));
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="bo-stock-section">
                    <div className="bo-stock-toggle">
                      <input
                        id="stock-tracking"
                        type="checkbox"
                        checked={menuDraft.stockTracking}
                        onChange={(event) => setMenuDraft((prev) => ({ ...prev, stockTracking: event.target.checked }))}
                      />
                      <label htmlFor="stock-tracking">เปิดการนับสต็อกสำหรับเมนูนี้</label>
                    </div>
                    <div className="bo-form-grid">
                      <div className="bo-field">
                        <label className="bo-field-label" htmlFor="menu-stock">สต็อกคงเหลือ</label>
                        <input
                          id="menu-stock"
                          type="number"
                          min="0"
                          disabled={!menuDraft.stockTracking}
                          value={menuDraft.stock}
                          onChange={(event) => setMenuDraft((prev) => ({ ...prev, stock: Number(event.target.value) }))}
                        />
                      </div>
                      <div className="bo-field">
                        <label className="bo-field-label" htmlFor="menu-low">จุดแจ้งเตือนใกล้หมด</label>
                        <input
                          id="menu-low"
                          type="number"
                          min="0"
                          disabled={!menuDraft.stockTracking}
                          value={menuDraft.lowStock}
                          onChange={(event) => setMenuDraft((prev) => ({ ...prev, lowStock: Number(event.target.value) }))}
                        />
                      </div>
                      <div className="bo-field bo-field-full">
                        <label className="bo-toggle">
                          <input
                            type="checkbox"
                            checked={menuDraft.soldOut}
                            onChange={(event) => setMenuDraft((prev) => ({ ...prev, soldOut: event.target.checked }))}
                          />
                          <span>ปิดการขายชั่วคราว (Sold Out วันนี้)</span>
                        </label>
                      </div>
                    </div>
                  </div>

                  <div className="bo-modifiers">
                    <div className="bo-modifiers-head">
                      <div className="bo-panel-title">ตัวเลือกเสริม (Modifiers)</div>
                      <button type="button" className="bo-btn ghost" onClick={handleAddModifierGroup}>
                        + เพิ่มกลุ่มตัวเลือก
                      </button>
                    </div>
                    {menuDraft.modifiers.length === 0 ? (
                      <div className="bo-empty">ยังไม่มีตัวเลือกเสริม</div>
                    ) : (
                      menuDraft.modifiers.map((mod, index) => (
                        <div key={mod.id} className="bo-modifier-group">
                          <div className="bo-modifier-head">
                            <input
                              type="text"
                              placeholder="ชื่อกลุ่มตัวเลือก เช่น ระดับความสุก"
                              value={mod.name}
                              onChange={(event) => handleModifierNameChange(index, event.target.value)}
                            />
                            <button
                              type="button"
                              className="bo-action-btn danger"
                              onClick={() => handleRemoveModifierGroup(index)}
                            >
                              ลบกลุ่ม
                            </button>
                          </div>
                          <div className="bo-modifier-options">
                            {mod.options.map((option, optionIndex) => (
                              <div key={`${mod.id}-${optionIndex}`} className="bo-modifier-option">
                                <input
                                  type="text"
                                  placeholder="ตัวเลือก"
                                  value={option.label}
                                  onChange={(event) => handleModifierOptionChange(index, optionIndex, "label", event.target.value)}
                                />
                                <input
                                  type="number"
                                  min="0"
                                  placeholder="+ ราคา"
                                  value={option.price}
                                  onChange={(event) => handleModifierOptionChange(index, optionIndex, "price", event.target.value)}
                                />
                                <button
                                  type="button"
                                  className="bo-action-btn ghost"
                                  onClick={() => handleRemoveModifierOption(index, optionIndex)}
                                  disabled={mod.options.length <= 1}
                                >
                                  ลบ
                                </button>
                              </div>
                            ))}
                          </div>
                          <button
                            type="button"
                            className="bo-action-btn ghost"
                            onClick={() => handleAddModifierOption(index)}
                          >
                            + เพิ่มตัวเลือก
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  {menuFormError ? <div className="bo-error">{menuFormError}</div> : null}
                </div>
                <div className="modal-foot">
                  <button type="button" className="bo-btn ghost" onClick={() => setMenuEditorOpen(false)}>
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn" onClick={handleSaveMenu}>
                    บันทึกเมนู
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {floorZoneModalOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => {
                setFloorZoneModalOpen(false);
                setFloorZoneError("");
              }}
            >
              <div
                className="modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">เพิ่ม{floorZoneLabel}ใหม่</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => {
                      setFloorZoneModalOpen(false);
                      setFloorZoneError("");
                    }}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="stack">
                    <label className="setting-field">
                      <span className="setting-label">
                        ชื่อ{floorZoneLabel} (เช่น {floorType === "DINE_IN" ? "AIR_E" : "GF"})
                      </span>
                      <input
                        type="text"
                        value={floorZoneDraft.id}
                        onChange={(event) => {
                          setFloorZoneDraft((prev) => ({ ...prev, id: event.target.value }));
                          if (floorZoneError) setFloorZoneError("");
                        }}
                      />
                    </label>
                    <label className="setting-field">
                      <span className="setting-label">ป้ายแสดงผล</span>
                      <input
                        type="text"
                        value={floorZoneDraft.label}
                        onChange={(event) => setFloorZoneDraft((prev) => ({ ...prev, label: event.target.value }))}
                      />
                    </label>
                    <label className="setting-field">
                      <span className="setting-label">จำนวน{floorTableLabel}ที่จะสร้าง</span>
                      <input
                        type="number"
                        min="0"
                        value={floorZoneDraft.count}
                        onChange={(event) => setFloorZoneDraft((prev) => ({ ...prev, count: Number(event.target.value) }))}
                      />
                    </label>
                    {floorType === "DINE_IN" ? (
                      <label className="setting-field">
                        <span className="setting-label">จำนวนที่นั่งต่อโต๊ะ</span>
                        <input
                          type="number"
                          min="0"
                          value={floorZoneDraft.seats}
                          onChange={(event) => setFloorZoneDraft((prev) => ({ ...prev, seats: Number(event.target.value) }))}
                        />
                      </label>
                    ) : null}
                    {floorZoneError ? <div className="bo-error">{floorZoneError}</div> : null}
                  </div>
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => {
                      setFloorZoneModalOpen(false);
                      setFloorZoneError("");
                    }}
                  >
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn" onClick={handleFloorCreateZone}>
                    บันทึก
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {floorBulkModalOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setFloorBulkModalOpen(false)}
            >
              <div
                className="modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">เพิ่ม{floorTableLabel}หลายตัว</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setFloorBulkModalOpen(false)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="stack">
                    <label className="setting-field">
                      <span className="setting-label">จำนวน{floorTableLabel}</span>
                      <input
                        type="number"
                        min="1"
                        value={floorBulkDraft.count}
                        onChange={(event) => setFloorBulkDraft((prev) => ({ ...prev, count: Number(event.target.value) }))}
                      />
                    </label>
                    {floorType === "DINE_IN" ? (
                      <label className="setting-field">
                        <span className="setting-label">จำนวนที่นั่งต่อโต๊ะ</span>
                        <input
                          type="number"
                          min="0"
                          value={floorBulkDraft.seats}
                          onChange={(event) => setFloorBulkDraft((prev) => ({ ...prev, seats: Number(event.target.value) }))}
                        />
                      </label>
                    ) : null}
                  </div>
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => setFloorBulkModalOpen(false)}
                  >
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn" onClick={handleFloorBulkCreate}>
                    บันทึก
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {floorTableModalOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setFloorTableModalOpen(false)}
            >
              <div
                className="modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">เพิ่ม/แก้ไข{floorTableLabel}</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setFloorTableModalOpen(false)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="stack">
                    <label className="setting-field">
                      <span className="setting-label">รหัส{floorTableLabel}</span>
                      <input
                        type="text"
                        value={floorTableDraft.id}
                        onChange={(event) => {
                          setFloorTableDraft((prev) => ({ ...prev, id: event.target.value }));
                          if (floorTableError) setFloorTableError("");
                        }}
                        placeholder={floorZoneId ? `${floorZoneId}-001` : "ZONE-001"}
                      />
                    </label>
                    <label className="setting-field">
                      <span className="setting-label">ป้ายแสดงผล</span>
                      <input
                        type="text"
                        value={floorTableDraft.label}
                        onChange={(event) => setFloorTableDraft((prev) => ({ ...prev, label: event.target.value }))}
                      />
                    </label>
                    {floorType === "DINE_IN" ? (
                      <label className="setting-field">
                        <span className="setting-label">จำนวนที่นั่ง</span>
                        <input
                          type="number"
                          min="0"
                          value={floorTableDraft.seats}
                          onChange={(event) => setFloorTableDraft((prev) => ({ ...prev, seats: Number(event.target.value) }))}
                        />
                      </label>
                    ) : null}
                    {floorTableError ? <div className="bo-error">{floorTableError}</div> : null}
                  </div>
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => setFloorTableModalOpen(false)}
                  >
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn" onClick={handleFloorSaveTable}>
                    บันทึก
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {categoryModalOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => {
                setCategoryModalOpen(false);
                setCategoryDraft("");
                setCategoryError("");
              }}
            >
              <div
                className="modal bo-category-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">จัดการหมวดหมู่</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => {
                      setCategoryModalOpen(false);
                      setCategoryDraft("");
                      setCategoryError("");
                    }}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-category-add">
                    <input
                      type="text"
                      placeholder="เพิ่มหมวดหมู่ใหม่"
                      value={categoryDraft}
                      onChange={(event) => {
                        setCategoryDraft(event.target.value);
                        if (categoryError) setCategoryError("");
                      }}
                    />
                    <button type="button" className="bo-btn" onClick={handleAddCategory}>
                      เพิ่ม
                    </button>
                  </div>
                  {categoryError ? <div className="bo-error">{categoryError}</div> : null}
                  <div className="bo-category-list">
                    {menuCategories.map((category) => {
                      const isUsed = usedCategories.has(category);
                      return (
                        <div key={category} className="bo-category-row">
                          <div className="bo-category-name">{category}</div>
                          <div className="bo-category-actions">
                            {isUsed ? (
                              <span className="bo-category-used">กำลังใช้งาน</span>
                            ) : (
                              <button
                                type="button"
                                className="bo-action-btn danger"
                                onClick={() => handleRemoveCategory(category)}
                              >
                                ลบ
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => {
                      setCategoryModalOpen(false);
                      setCategoryDraft("");
                      setCategoryError("");
                    }}
                  >
                    ปิด
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {customerModalOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => {
                setCustomerModalOpen(false);
                setCustomerFormError("");
              }}
            >
              <div
                className="modal bo-crm-edit-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">เพิ่มลูกค้าใหม่</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => {
                      setCustomerModalOpen(false);
                      setCustomerFormError("");
                    }}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-form-grid">
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="crm-name">ชื่อ-สกุล</label>
                      <input
                        id="crm-name"
                        type="text"
                        value={customerDraft.name}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, name: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="crm-phone">เบอร์โทรศัพท์</label>
                      <input
                        id="crm-phone"
                        type="text"
                        value={customerDraft.phone}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, phone: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="crm-email">อีเมล</label>
                      <input
                        id="crm-email"
                        type="email"
                        value={customerDraft.email}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, email: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="crm-birthday">วันเกิด</label>
                      <input
                        id="crm-birthday"
                        type="date"
                        value={customerDraft.birthday}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, birthday: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="crm-tier">ระดับสมาชิก</label>
                      <select
                        id="crm-tier"
                        className="bo-select"
                        value={customerDraft.tier}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, tier: event.target.value as CustomerTier }))}
                      >
                        {Object.keys(customerTierMeta).map((tier) => (
                          <option key={tier} value={tier}>{tier}</option>
                        ))}
                      </select>
                    </div>
                    <div className="bo-field bo-field-full">
                      <label className="bo-field-label" htmlFor="crm-notes">บันทึก (Notes)</label>
                      <textarea
                        id="crm-notes"
                        className="bo-textarea"
                        rows={3}
                        value={customerDraft.notes}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, notes: event.target.value }))}
                      />
                    </div>
                  </div>
                  {customerFormError ? <div className="bo-error">{customerFormError}</div> : null}
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => {
                      setCustomerModalOpen(false);
                      setCustomerFormError("");
                    }}
                  >
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn" onClick={handleSaveCustomer}>
                    บันทึกลูกค้า
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {selectedCustomer ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setSelectedCustomer(null)}
            >
              <div
                className="modal bo-crm-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">โปรไฟล์ลูกค้า</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setSelectedCustomer(null)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-crm-profile">
                    <div className="bo-crm-profile-head">
                      <div className="bo-crm-avatar">{selectedCustomer.name.charAt(0) || "C"}</div>
                      <div>
                        <div className="bo-crm-name">{selectedCustomer.name}</div>
                        <span className={`bo-tier-pill ${customerTierMeta[selectedCustomer.tier].tone}`}>
                          {customerTierMeta[selectedCustomer.tier].label}
                        </span>
                      </div>
                      <div className="bo-crm-spend">
                        <div className="bo-summary-label">ยอดใช้จ่ายสะสม</div>
                        <div className="bo-summary-value">{formatCurrency(selectedCustomer.totalSpent)}</div>
                      </div>
                    </div>

                    <div className="bo-crm-barcode-section">
                      <div className="bo-crm-barcode-card">
                        <div className="bo-summary-label">รหัสสมาชิก</div>
                        <div className="bo-crm-code-large">{selectedCustomer.code ?? "00000000"}</div>
                        <div className="bo-crm-barcode" dangerouslySetInnerHTML={{ __html: generateBarcodeSVG(selectedCustomer.code ?? "00000000", 48, 2) }} />
                      </div>
                    </div>

                    <div className="bo-crm-info-grid">
                      <div className="bo-crm-info-item">
                        <span className="bo-summary-label">เบอร์โทร</span>
                        <div className="bo-summary-value">{selectedCustomer.phone}</div>
                      </div>
                      <div className="bo-crm-info-item">
                        <span className="bo-summary-label">อีเมล</span>
                        <div className="bo-summary-value">{selectedCustomer.email || "-"}</div>
                      </div>
                      <div className="bo-crm-info-item">
                        <span className="bo-summary-label">วันเกิด</span>
                        <div className="bo-summary-value">{formatBirthday(selectedCustomer.birthday)}</div>
                      </div>
                      <div className="bo-crm-info-item">
                        <span className="bo-summary-label">ใช้งานล่าสุด</span>
                        <div className="bo-summary-value">
                          {formatDate(selectedCustomer.lastVisit)} {formatTime(selectedCustomer.lastVisit)}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="bo-crm-section">
                    <div className="bo-panel-title">ประวัติการสั่งซื้อ</div>
                    {selectedCustomer.orders.length === 0 ? (
                      <div className="bo-empty">ยังไม่มีประวัติการสั่งซื้อ</div>
                    ) : (
                      <div className="bo-crm-history">
                        {selectedCustomer.orders.map((order) => (
                          <div key={order.id} className="bo-crm-history-item">
                            <div>
                              <div className="bo-crm-history-id">{order.id}</div>
                              <div className="bo-crm-history-meta">
                                {formatDate(order.date)} {formatTime(order.date)} • {order.items.join(", ")}
                              </div>
                            </div>
                            <div className="bo-crm-history-total">{formatCurrency(order.total)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bo-crm-section">
                    <div className="bo-panel-title">บันทึก (Notes)</div>
                    <textarea
                      className="bo-textarea"
                      rows={3}
                      value={customerNoteDraft}
                      onChange={(event) => setCustomerNoteDraft(event.target.value)}
                    />
                    <div className="bo-crm-note-actions">
                      <button type="button" className="bo-btn ghost" onClick={() => setCustomerNoteDraft(selectedCustomer.notes)}>
                        รีเซ็ต
                      </button>
                      <button type="button" className="bo-btn" onClick={handleSaveCustomerNote}>
                        บันทึกโน้ต
                      </button>
                    </div>
                  </div>
                </div>
                <div className="modal-foot">
                  <button type="button" className="bo-btn ghost" onClick={() => setSelectedCustomer(null)}>
                    ปิด
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {staffModalOpen && (
            <div
              className="bo-modal-overlay"
              role="button"
              tabIndex={0}
              onClick={closeStaffModal}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Enter" || e.key === " ") closeStaffModal();
              }}
            >
              <div className="bo-modal bo-staff-modal" onClick={(e) => e.stopPropagation()}>
                <div className="bo-modal-header">
                  <div className="bo-modal-title">{editingStaff ? "แก้ไขพนักงาน" : "เพิ่มพนักงานใหม่"}</div>
                </div>
                <div className="bo-modal-body">
                  <div className="bo-form-group">
                    <label>ชื่อ *</label>
                    <input
                      type="text"
                      value={staffDraft.name}
                      onChange={(e) => setStaffDraft((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="ชื่อพนักงาน"
                    />
                  </div>
                  <div className="bo-form-group">
                    <label>ชื่อเล่น</label>
                    <input
                      type="text"
                      value={staffDraft.nickname}
                      onChange={(e) => setStaffDraft((prev) => ({ ...prev, nickname: e.target.value }))}
                      placeholder="ชื่อเล่น"
                    />
                  </div>
                  <div className="bo-form-row">
                    <div className="bo-form-group">
                      <label>บทบาท</label>
                      <select
                        value={staffDraft.role}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, role: e.target.value as StaffRoleId }))}
                      >
                        {Object.entries(staffRoleMeta).map(([id, meta]) => (
                          <option key={id} value={id}>{meta.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="bo-form-group">
                      <label>ทีม</label>
                      <input
                        type="text"
                        value={staffDraft.team}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, team: e.target.value }))}
                        placeholder="เช่น หน้าร้าน, ครัว"
                      />
                    </div>
                  </div>
                  <div className="bo-form-row">
                    <div className="bo-form-group">
                      <label>เบอร์โทร</label>
                      <input
                        type="tel"
                        value={staffDraft.phone}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, phone: e.target.value }))}
                        placeholder="0xx-xxx-xxxx"
                      />
                    </div>
                    <div className="bo-form-group">
                      <label>อีเมล</label>
                      <input
                        type="email"
                        value={staffDraft.email}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, email: e.target.value }))}
                        placeholder="email@example.com"
                      />
                    </div>
                  </div>
                  <div className="bo-form-row">
                    <div className="bo-form-group">
                      <label>PIN (สำหรับเช็คอิน) *</label>
                      <div style={{ display: "flex", gap: "4px" }}>
                        <input
                          type={showStaffPin ? "text" : "password"}
                          value={staffDraft.pin}
                          onChange={(e) => setStaffDraft((prev) => ({ ...prev, pin: e.target.value }))}
                          placeholder="อย่างน้อย 4 หลัก"
                          maxLength={6}
                          style={{ flex: 1 }}
                        />
                        <button
                          type="button"
                          className="bo-btn ghost"
                          onClick={() => setShowStaffPin((v) => !v)}
                          title={showStaffPin ? "ซ่อน PIN" : "แสดง PIN"}
                          style={{ padding: "0 8px", fontSize: "12px" }}
                        >
                          {showStaffPin ? "ซ่อน" : "แสดง"}
                        </button>
                      </div>
                    </div>
                    <div className="bo-form-group">
                      <label>สถานะ</label>
                      <select
                        value={staffDraft.status}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, status: e.target.value as StaffStatus }))}
                      >
                        {Object.entries(staffStatusMeta).map(([id, meta]) => (
                          <option key={id} value={id}>{meta.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {staffFormError && <div className="bo-form-error">{staffFormError}</div>}
                </div>
                <div className="bo-modal-footer">
                  <button type="button" className="bo-btn ghost" onClick={closeStaffModal}>ยกเลิก</button>
                  <button type="button" className="bo-btn" onClick={handleSaveStaff} disabled={staffSaving}>
                    {staffSaving ? "กำลังบันทึก..." : "บันทึก"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {deleteStaffModal && (
            <div
              className="bo-modal-overlay"
              role="button"
              tabIndex={0}
              onClick={() => setDeleteStaffModal(null)}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Enter" || e.key === " ") setDeleteStaffModal(null);
              }}
            >
              <div className="bo-modal bo-confirm-modal" onClick={(e) => e.stopPropagation()}>
                <div className="bo-modal-header">
                  <div className="bo-modal-title">ยืนยันการลบ</div>
                </div>
                <div className="bo-modal-body">
                  <p>คุณต้องการลบพนักงาน <strong>{deleteStaffModal.name}</strong> ใช่หรือไม่?</p>
                  <p className="bo-text-muted">การลบจะไม่สามารถกู้คืนได้</p>
                </div>
                <div className="bo-modal-footer">
                  <button type="button" className="bo-btn ghost" onClick={() => setDeleteStaffModal(null)}>ยกเลิก</button>
                  <button type="button" className="bo-btn danger" onClick={handleDeleteStaff}>ลบพนักงาน</button>
                </div>
              </div>
            </div>
          )}

          {permissionModalOpen && permissionStaff && (
            <div
              className="bo-modal-overlay"
              role="button"
              tabIndex={0}
              onClick={closePermissionModal}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Enter" || e.key === " ") closePermissionModal();
              }}
            >
              <div className="bo-modal bo-permission-modal" onClick={(e) => e.stopPropagation()}>
                <div className="bo-modal-header">
                  <div className="bo-modal-title">ปรับสิทธิ์: {permissionStaff.name}</div>
                  <div className="bo-modal-sub">บทบาท: {staffRoleMeta[permissionStaff.role].label}</div>
                </div>
                <div className="bo-modal-body">
                  <div className="bo-permission-list">
                    {staffPermissionMeta.map((perm) => {
                      const isBase = rolePermissions[permissionStaff.role]?.includes(perm.id);
                      const isChecked = permissionDraft.includes(perm.id);
                      return (
                        <label key={perm.id} className="bo-permission-item">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => togglePermission(perm.id)}
                          />
                          <span className="bo-permission-label">
                            {perm.label}
                            {isBase && <span className="bo-permission-base"> (ค่าเริ่มต้น)</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="bo-modal-footer">
                  <button type="button" className="bo-btn ghost" onClick={closePermissionModal}>ยกเลิก</button>
                  <button type="button" className="bo-btn" onClick={handleSavePermissions} disabled={permissionSaving}>
                    {permissionSaving ? "กำลังบันทึก..." : "บันทึกสิทธิ์"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {checkInModalOpen && (
            <div
              className="bo-modal-overlay"
              role="button"
              tabIndex={0}
              onClick={() => setCheckInModalOpen(false)}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Enter" || e.key === " ") setCheckInModalOpen(false);
              }}
            >
              <div className="bo-modal bo-checkin-modal" onClick={(e) => e.stopPropagation()}>
                <div className="bo-modal-header">
                  <div className="bo-modal-title">เช็คอิน</div>
                </div>
                <div className="bo-modal-body">
                  {!checkInStaff ? (
                    <>
                      <div className="bo-form-group">
                        <label>กรอก PIN</label>
                        <input
                          type="password"
                          value={checkInPin}
                          onChange={(e) => setCheckInPin(e.target.value)}
                          placeholder="PIN 4-6 หลัก"
                          maxLength={6}
                          autoFocus
                        />
                      </div>
                      {checkInError && <div className="bo-form-error">{checkInError}</div>}
                      <button type="button" className="bo-btn" onClick={handleVerifyPin}>ยืนยัน PIN</button>
                    </>
                  ) : (
                    <>
                      <div className="bo-checkin-staff">
                        <div className="bo-checkin-name">{checkInStaff.name}</div>
                        <div className="bo-checkin-role">{staffRoleMeta[checkInStaff.role]?.label}</div>
                      </div>
                      <div className="bo-form-group">
                        <label>เลือกกะ</label>
                        <select
                          value={checkInShift}
                          onChange={(e) => setCheckInShift(e.target.value)}
                        >
                          {shiftSlots.map((slot) => (
                            <option key={slot.id} value={slot.id}>{slot.label} ({slot.start} - {slot.end})</option>
                          ))}
                        </select>
                      </div>
                      {checkInError && <div className="bo-form-error">{checkInError}</div>}
                      <button type="button" className="bo-btn" onClick={handleCheckIn}>เช็คอิน</button>
                    </>
                  )}
                </div>
                <div className="bo-modal-footer">
                  <button type="button" className="bo-btn ghost" onClick={() => setCheckInModalOpen(false)}>ปิด</button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
