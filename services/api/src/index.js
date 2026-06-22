import http from "node:http";
import net from "node:net";
import os from "node:os";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { URL, fileURLToPath } from "node:url";
import { buildPrintBytes } from "./escpos.js";

const PORT = Number(process.env.PORT || 4001);
const DEFAULT_TTL_MS = Number(process.env.LOCK_TTL_MS || 120000);
const MAX_TTL_MS = Number(process.env.LOCK_TTL_MAX_MS || 600000);
const MIN_TTL_MS = 10000;

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, "data");
const FLOOR_PATH = join(DATA_DIR, "floor.json");
const MENU_PATH = join(DATA_DIR, "menu.json");
const KOT_PATH = join(DATA_DIR, "kots.json");
const STAFF_PATH = join(DATA_DIR, "staff.json");
const SHIFT_PATH = join(DATA_DIR, "shifts.json");
const SCHEDULE_PATH = join(DATA_DIR, "schedule.json");
const DAYS_OFF_PATH = join(DATA_DIR, "days_off.json");
const ATTENDANCE_PATH = join(DATA_DIR, "attendance.json");
const PERMISSIONS_PATH = join(DATA_DIR, "permissions.json");
const AUDIT_PATH = join(DATA_DIR, "audit.json");
const PRINTER_PATH = join(DATA_DIR, "printers.json");
const LEAVE_REQUEST_PATH = join(DATA_DIR, "leave_requests.json");
const STOCK_PATH = join(DATA_DIR, "stock_movements.json");

const locks = new Map();
const tickets = new Map();
let ticketVersion = 1;
let floorStore = null;
let menuStore = null;
let kotStore = null;
let staffStore = null;
let shiftStore = null;
let scheduleStore = null;
let daysOffStore = null;
let attendanceStore = null;
let permissionsStore = null;
let auditStore = null;
let printerStore = null;
let leaveRequestStore = null;
let stockStore = null;

function now() {
  return Date.now();
}

function padNumber(value, len) {
  return String(value).padStart(len, "0");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseTableIndex(tableId, zoneId) {
  const pattern = new RegExp(`^${escapeRegExp(zoneId)}-?(\\d+)$`);
  const match = tableId.match(pattern);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : null;
}

function defaultFloorStore() {
  const dineZones = [
    { id: "OUT", label: "OUT", type: "DINE_IN", count: 100, seats: 4 },
    { id: "AIR_A", label: "AIR_A", type: "DINE_IN", count: 25, seats: 4 },
    { id: "AIR_B", label: "AIR_B", type: "DINE_IN", count: 8, seats: 4 },
    { id: "AIR_C", label: "AIR_C", type: "DINE_IN", count: 16, seats: 4 },
    { id: "AIR_D", label: "AIR_D", type: "DINE_IN", count: 28, seats: 4 },
    { id: "VIP1", label: "VIP1", type: "DINE_IN", count: 1, seats: 6 },
    { id: "VIP2", label: "VIP2", type: "DINE_IN", count: 1, seats: 6 },
    { id: "VIP3", label: "VIP3", type: "DINE_IN", count: 1, seats: 6 },
    { id: "VIP4", label: "VIP4", type: "DINE_IN", count: 1, seats: 6 }
  ];
  const takeawayZones = [
    { id: "GF", label: "GrabFood", type: "TAKEAWAY", count: 30, seats: 0 },
    { id: "LM", label: "LINE MAN", type: "TAKEAWAY", count: 30, seats: 0 },
    { id: "RBH", label: "Robinhood", type: "TAKEAWAY", count: 30, seats: 0 },
    { id: "SP", label: "ShopeeFood", type: "TAKEAWAY", count: 30, seats: 0 }
  ];

  const zones = [...dineZones, ...takeawayZones].map((zone) => ({
    id: zone.id,
    label: zone.label,
    type: zone.type
  }));

  const tables = [...dineZones, ...takeawayZones].flatMap((zone) => (
    Array.from({ length: zone.count }, (_, index) => {
      const suffix = padNumber(index + 1, 3);
      const id = `${zone.id}-${suffix}`;
      return {
        id,
        label: id,
        zoneId: zone.id,
        seats: zone.seats
      };
    })
  ));

  return { zones, tables, updatedAt: now() };
}

function loadFloorStore() {
  if (floorStore) return floorStore;
  if (!existsSync(FLOOR_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    floorStore = defaultFloorStore();
    writeFileSync(FLOOR_PATH, JSON.stringify(floorStore, null, 2));
    return floorStore;
  }
  try {
    const raw = readFileSync(FLOOR_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.zones) || !Array.isArray(data.tables)) {
      throw new Error("invalid_store");
    }
    floorStore = { ...data, updatedAt: data.updatedAt ?? now() };
    return floorStore;
  } catch {
    floorStore = defaultFloorStore();
    writeFileSync(FLOOR_PATH, JSON.stringify(floorStore, null, 2));
    return floorStore;
  }
}

function saveFloorStore(next) {
  floorStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(FLOOR_PATH, JSON.stringify(floorStore, null, 2));
  return floorStore;
}

function defaultMenuStore() {
  return { categories: [], items: [], updatedAt: now() };
}

function migrateMenuItems(items) {
  let changed = false;
  for (const item of items) {
    if (item.station && !item.printerIds) {
      const s = item.station;
      if (s === "DRINK") {
        item.printerIds = ["printer-drink"];
      } else if (s === "CASHIER") {
        item.printerIds = ["printer-cashier"];
      } else {
        item.printerIds = ["printer-kitchen"];
      }
      delete item.station;
      changed = true;
    }
  }
  return changed;
}

function loadMenuStore() {
  if (menuStore) return menuStore;
  if (!existsSync(MENU_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    menuStore = defaultMenuStore();
    writeFileSync(MENU_PATH, JSON.stringify(menuStore, null, 2));
    return menuStore;
  }
  try {
    const raw = readFileSync(MENU_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.categories) || !Array.isArray(data.items)) {
      throw new Error("invalid_store");
    }
    const migrated = migrateMenuItems(data.items);
    menuStore = { ...data, updatedAt: data.updatedAt ?? now() };
    if (migrated) {
      writeFileSync(MENU_PATH, JSON.stringify(menuStore, null, 2));
    }
    return menuStore;
  } catch {
    menuStore = defaultMenuStore();
    writeFileSync(MENU_PATH, JSON.stringify(menuStore, null, 2));
    return menuStore;
  }
}

function saveMenuStore(next) {
  menuStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(MENU_PATH, JSON.stringify(menuStore, null, 2));
  return menuStore;
}

function defaultKotStore() {
  return { kots: [], updatedAt: now() };
}

function migrateKots(kots) {
  let changed = false;
  for (const kot of kots) {
    if (kot.station && !kot.printerId) {
      const s = kot.station;
      if (s === "DRINK") {
        kot.printerId = "printer-drink";
      } else if (s === "CASHIER") {
        kot.printerId = "printer-cashier";
      } else {
        kot.printerId = "printer-kitchen";
      }
      delete kot.station;
      changed = true;
    }
  }
  return changed;
}

function loadKotStore() {
  if (kotStore) return kotStore;
  if (!existsSync(KOT_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    kotStore = defaultKotStore();
    writeFileSync(KOT_PATH, JSON.stringify(kotStore, null, 2));
    return kotStore;
  }
  try {
    const raw = readFileSync(KOT_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.kots)) {
      throw new Error("invalid_store");
    }
    const migrated = migrateKots(data.kots);
    kotStore = { ...data, updatedAt: data.updatedAt ?? now() };
    if (migrated) {
      writeFileSync(KOT_PATH, JSON.stringify(kotStore, null, 2));
    }
    return kotStore;
  } catch {
    kotStore = defaultKotStore();
    writeFileSync(KOT_PATH, JSON.stringify(kotStore, null, 2));
    return kotStore;
  }
}

function saveKotStore(next) {
  kotStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(KOT_PATH, JSON.stringify(kotStore, null, 2));
  return kotStore;
}

function defaultStaffStore() {
  return {
    members: [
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
    ],
    updatedAt: now()
  };
}

function loadStaffStore() {
  if (staffStore) return staffStore;
  if (!existsSync(STAFF_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    staffStore = defaultStaffStore();
    writeFileSync(STAFF_PATH, JSON.stringify(staffStore, null, 2));
    return staffStore;
  }
  try {
    const raw = readFileSync(STAFF_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.members)) {
      throw new Error("invalid_store");
    }
    staffStore = { ...data, updatedAt: data.updatedAt ?? now() };
    return staffStore;
  } catch {
    staffStore = defaultStaffStore();
    writeFileSync(STAFF_PATH, JSON.stringify(staffStore, null, 2));
    return staffStore;
  }
}

function saveStaffStore(next) {
  staffStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(STAFF_PATH, JSON.stringify(staffStore, null, 2));
  return staffStore;
}

function defaultShiftStore() {
  return {
    slots: [
      { id: "open", label: "กะเปิด", start: "09:00", end: "16:00" },
      { id: "mid", label: "กะกลาง", start: "11:00", end: "19:00" },
      { id: "close", label: "กะปิด", start: "16:00", end: "23:00" }
    ],
    minimum: { open: 2, mid: 2, close: 2 },
    updatedAt: now()
  };
}

function loadShiftStore() {
  if (shiftStore) return shiftStore;
  if (!existsSync(SHIFT_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    shiftStore = defaultShiftStore();
    writeFileSync(SHIFT_PATH, JSON.stringify(shiftStore, null, 2));
    return shiftStore;
  }
  try {
    const raw = readFileSync(SHIFT_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.slots)) {
      throw new Error("invalid_store");
    }
    shiftStore = { ...data, updatedAt: data.updatedAt ?? now() };
    return shiftStore;
  } catch {
    shiftStore = defaultShiftStore();
    writeFileSync(SHIFT_PATH, JSON.stringify(shiftStore, null, 2));
    return shiftStore;
  }
}

function saveShiftStore(next) {
  shiftStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(SHIFT_PATH, JSON.stringify(shiftStore, null, 2));
  return shiftStore;
}

function defaultScheduleStore() {
  return {
    plan: {
      "จ": { open: ["staff-002", "staff-003"], mid: ["staff-001", "staff-005"], close: ["staff-003"] },
      "อ": { open: ["staff-002"], mid: ["staff-001", "staff-003"], close: ["staff-005"] },
      "พ": { open: ["staff-002", "staff-003"], mid: ["staff-001"], close: ["staff-005", "staff-003"] },
      "พฤ": { open: ["staff-002"], mid: ["staff-001", "staff-003"], close: ["staff-005"] },
      "ศ": { open: ["staff-002", "staff-003"], mid: ["staff-001"], close: ["staff-005", "staff-003"] },
      "ส": { open: ["staff-002"], mid: ["staff-001", "staff-005"], close: ["staff-003"] },
      "อา": { open: ["staff-002"], mid: ["staff-001"], close: ["staff-005"] }
    },
    updatedAt: now()
  };
}

function loadScheduleStore() {
  if (scheduleStore) return scheduleStore;
  if (!existsSync(SCHEDULE_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    scheduleStore = defaultScheduleStore();
    writeFileSync(SCHEDULE_PATH, JSON.stringify(scheduleStore, null, 2));
    return scheduleStore;
  }
  try {
    const raw = readFileSync(SCHEDULE_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || typeof data.plan !== "object") {
      throw new Error("invalid_store");
    }
    scheduleStore = { ...data, updatedAt: data.updatedAt ?? now() };
    return scheduleStore;
  } catch {
    scheduleStore = defaultScheduleStore();
    writeFileSync(SCHEDULE_PATH, JSON.stringify(scheduleStore, null, 2));
    return scheduleStore;
  }
}

function saveScheduleStore(next) {
  scheduleStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(SCHEDULE_PATH, JSON.stringify(scheduleStore, null, 2));
  return scheduleStore;
}

function defaultDaysOffStore() {
  return {
    mode: "auto",
    manual: {
      "staff-001": 2,
      "staff-002": 2,
      "staff-003": 2,
      "staff-004": 2,
      "staff-005": 2,
      "staff-006": 2
    },
    minPerWeek: 1,
    maxPerWeek: 3,
    allowDoubleShift: false,
    updatedAt: now()
  };
}

function loadDaysOffStore() {
  if (daysOffStore) return daysOffStore;
  if (!existsSync(DAYS_OFF_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    daysOffStore = defaultDaysOffStore();
    writeFileSync(DAYS_OFF_PATH, JSON.stringify(daysOffStore, null, 2));
    return daysOffStore;
  }
  try {
    const raw = readFileSync(DAYS_OFF_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || typeof data.mode !== "string") {
      throw new Error("invalid_store");
    }
    daysOffStore = { ...data, updatedAt: data.updatedAt ?? now() };
    return daysOffStore;
  } catch {
    daysOffStore = defaultDaysOffStore();
    writeFileSync(DAYS_OFF_PATH, JSON.stringify(daysOffStore, null, 2));
    return daysOffStore;
  }
}

function saveDaysOffStore(next) {
  daysOffStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(DAYS_OFF_PATH, JSON.stringify(daysOffStore, null, 2));
  return daysOffStore;
}

function defaultAttendanceStore() {
  return { records: [], updatedAt: now() };
}

function loadAttendanceStore() {
  if (attendanceStore) return attendanceStore;
  if (!existsSync(ATTENDANCE_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    attendanceStore = defaultAttendanceStore();
    writeFileSync(ATTENDANCE_PATH, JSON.stringify(attendanceStore, null, 2));
    return attendanceStore;
  }
  try {
    const raw = readFileSync(ATTENDANCE_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.records)) {
      throw new Error("invalid_store");
    }
    attendanceStore = { ...data, updatedAt: data.updatedAt ?? now() };
    return attendanceStore;
  } catch {
    attendanceStore = defaultAttendanceStore();
    writeFileSync(ATTENDANCE_PATH, JSON.stringify(attendanceStore, null, 2));
    return attendanceStore;
  }
}

function saveAttendanceStore(next) {
  attendanceStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(ATTENDANCE_PATH, JSON.stringify(attendanceStore, null, 2));
  return attendanceStore;
}

function defaultPermissionsStore() {
  return { custom: [], updatedAt: now() };
}

function loadPermissionsStore() {
  if (permissionsStore) return permissionsStore;
  if (!existsSync(PERMISSIONS_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    permissionsStore = defaultPermissionsStore();
    writeFileSync(PERMISSIONS_PATH, JSON.stringify(permissionsStore, null, 2));
    return permissionsStore;
  }
  try {
    const raw = readFileSync(PERMISSIONS_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.custom)) {
      throw new Error("invalid_store");
    }
    permissionsStore = { ...data, updatedAt: data.updatedAt ?? now() };
    return permissionsStore;
  } catch {
    permissionsStore = defaultPermissionsStore();
    writeFileSync(PERMISSIONS_PATH, JSON.stringify(permissionsStore, null, 2));
    return permissionsStore;
  }
}

function savePermissionsStore(next) {
  permissionsStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(PERMISSIONS_PATH, JSON.stringify(permissionsStore, null, 2));
  return permissionsStore;
}

function defaultLeaveRequestStore() {
  return { requests: [], updatedAt: now() };
}

function loadLeaveRequestStore() {
  if (leaveRequestStore) return leaveRequestStore;
  if (!existsSync(LEAVE_REQUEST_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    leaveRequestStore = defaultLeaveRequestStore();
    writeFileSync(LEAVE_REQUEST_PATH, JSON.stringify(leaveRequestStore, null, 2));
    return leaveRequestStore;
  }
  try {
    const raw = readFileSync(LEAVE_REQUEST_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.requests)) {
      throw new Error("invalid_store");
    }
    leaveRequestStore = { ...data, updatedAt: data.updatedAt ?? now() };
    return leaveRequestStore;
  } catch {
    leaveRequestStore = defaultLeaveRequestStore();
    writeFileSync(LEAVE_REQUEST_PATH, JSON.stringify(leaveRequestStore, null, 2));
    return leaveRequestStore;
  }
}

function saveLeaveRequestStore(next) {
  leaveRequestStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(LEAVE_REQUEST_PATH, JSON.stringify(leaveRequestStore, null, 2));
  return leaveRequestStore;
}

function defaultAuditStore() {
  return { logs: [], updatedAt: now() };
}

function loadAuditStore() {
  if (auditStore) return auditStore;
  if (!existsSync(AUDIT_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    auditStore = defaultAuditStore();
    writeFileSync(AUDIT_PATH, JSON.stringify(auditStore, null, 2));
    return auditStore;
  }
  try {
    const raw = readFileSync(AUDIT_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.logs)) {
      throw new Error("invalid_store");
    }
    auditStore = { ...data, updatedAt: data.updatedAt ?? now() };
    return auditStore;
  } catch {
    auditStore = defaultAuditStore();
    writeFileSync(AUDIT_PATH, JSON.stringify(auditStore, null, 2));
    return auditStore;
  }
}

function saveAuditStore(next) {
  auditStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(AUDIT_PATH, JSON.stringify(auditStore, null, 2));
  return auditStore;
}

function defaultPrinterStore() {
  return {
    printers: [],
    updatedAt: 0
  };
}

function loadPrinterStore() {
  if (printerStore) return printerStore;
  if (!existsSync(PRINTER_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    printerStore = defaultPrinterStore();
    writeFileSync(PRINTER_PATH, JSON.stringify(printerStore, null, 2));
    return printerStore;
  }
  try {
    const raw = readFileSync(PRINTER_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.printers)) {
      throw new Error("invalid_store");
    }
    const allowedTypes = ["kitchen", "cashier"];
    const normalized = data.printers.map((p) => ({
      ...p,
      type: allowedTypes.includes(p?.type) ? p.type : "kitchen",
      cols: Number.isFinite(Number(p?.cols)) && Number(p.cols) > 0 ? Number(p.cols) : 32,
      port: Number(p?.port) || 9100
    }));
    printerStore = { ...data, printers: normalized, updatedAt: data.updatedAt ?? now() };
    return printerStore;
  } catch {
    printerStore = defaultPrinterStore();
    writeFileSync(PRINTER_PATH, JSON.stringify(printerStore, null, 2));
    return printerStore;
  }
}

function savePrinterStore(next) {
  printerStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(PRINTER_PATH, JSON.stringify(printerStore, null, 2));
  return printerStore;
}

function defaultStockStore() {
  return { movements: [], updatedAt: now() };
}

function loadStockStore() {
  if (stockStore) return stockStore;
  if (!existsSync(STOCK_PATH)) {
    mkdirSync(DATA_DIR, { recursive: true });
    stockStore = defaultStockStore();
    writeFileSync(STOCK_PATH, JSON.stringify(stockStore, null, 2));
    return stockStore;
  }
  try {
    const raw = readFileSync(STOCK_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.movements)) throw new Error("invalid_store");
    stockStore = { movements: data.movements, updatedAt: data.updatedAt ?? now() };
    return stockStore;
  } catch {
    stockStore = defaultStockStore();
    writeFileSync(STOCK_PATH, JSON.stringify(stockStore, null, 2));
    return stockStore;
  }
}

function saveStockStore(next) {
  stockStore = { ...next, updatedAt: now() };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(STOCK_PATH, JSON.stringify(stockStore, null, 2));
  return stockStore;
}

function sendBytesOnce(printer, buf) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: printer.ip, port: printer.port || 9100 });
    const timeout = setTimeout(() => {
      socket.destroy();
      resolve({ ok: false, error: "timeout" });
    }, 5000);
    socket.on("connect", () => {
      socket.write(buf, (err) => {
        if (err) {
          clearTimeout(timeout);
          socket.destroy();
          resolve({ ok: false, error: err.message || "write_failed" });
          return;
        }
        // Give the printer ~150ms to drain before closing
        setTimeout(() => {
          clearTimeout(timeout);
          socket.end();
          resolve({ ok: true });
        }, 150);
      });
    });
    socket.on("error", (err) => {
      clearTimeout(timeout);
      socket.destroy();
      resolve({ ok: false, error: err.message || "socket_error" });
    });
  });
}

async function sendBytesToPrinter(printer, buf) {
  const attempts = 2;
  let lastErr = "unknown";
  for (let i = 0; i < attempts; i += 1) {
    const r = await sendBytesOnce(printer, buf);
    if (r.ok) return r;
    lastErr = r.error || "unknown";
    if (i < attempts - 1) {
      await new Promise((res) => setTimeout(res, 400));
    }
  }
  return { ok: false, error: lastErr };
}

function makeId(prefix = "") {
  return `${prefix}${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
}

function getToday() {
  const d = new Date();
  return `${d.getFullYear()}-${padNumber(d.getMonth() + 1, 2)}-${padNumber(d.getDate(), 2)}`;
}

function parseTime(timeStr) {
  const [hours, minutes] = timeStr.split(":").map(Number);
  return hours * 60 + minutes;
}

function getCurrentMinutes() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function calculateAttendanceStatus(checkInTime, scheduledStart, lateThresholdMinutes = 15) {
  if (!checkInTime || !scheduledStart) return { status: "absent", lateMinutes: 0 };
  
  const checkInMinutes = new Date(checkInTime).getHours() * 60 + new Date(checkInTime).getMinutes();
  const scheduledMinutes = parseTime(scheduledStart);
  const diff = checkInMinutes - scheduledMinutes;
  
  if (diff <= 0) {
    return { status: "on_time", lateMinutes: 0 };
  } else if (diff <= lateThresholdMinutes) {
    return { status: "on_time", lateMinutes: diff };
  } else {
    return { status: "late", lateMinutes: diff };
  }
}

function logAudit(action, targetId, targetType, performedBy, details) {
  const store = loadAuditStore();
  const log = {
    id: makeId("audit-"),
    action,
    targetId,
    targetType,
    performedBy,
    timestamp: now(),
    details
  };
  store.logs.unshift(log);
  if (store.logs.length > 1000) {
    store.logs = store.logs.slice(0, 1000);
  }
  saveAuditStore(store);
  return log;
}

function clampTtl(input) {
  const ttl = Number(input);
  if (!Number.isFinite(ttl)) return DEFAULT_TTL_MS;
  return Math.min(MAX_TTL_MS, Math.max(MIN_TTL_MS, ttl));
}

function cleanLock(tableId) {
  const lock = locks.get(tableId);
  if (!lock) return null;
  if (lock.expiresAt <= now()) {
    locks.delete(tableId);
    return null;
  }
  return lock;
}

function listLocks() {
  const out = [];
  for (const tableId of locks.keys()) {
    const lock = cleanLock(tableId);
    if (lock) out.push(lock);
  }
  return out;
}

function listTickets() {
  const out = {};
  for (const [tableId, ticket] of tickets.entries()) {
    out[tableId] = ticket;
  }
  return out;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        req.destroy();
        reject(new Error("payload_too_large"));
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

function json(res, status, payload) {
  const data = JSON.stringify(payload);
  res.writeHead(status, {
    ...corsHeaders,
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(data)
  });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  if (!req.url) {
    json(res, 400, { ok: false, error: "bad_request" });
    return;
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    json(res, 200, { ok: true });
    return;
  }

  if (req.method === "GET" && url.pathname === "/locks") {
    json(res, 200, { ok: true, locks: listLocks() });
    return;
  }

  if (req.method === "GET" && url.pathname === "/floor/zones") {
    const store = loadFloorStore();
    const type = url.searchParams.get("type");
    const zones = type ? store.zones.filter((zone) => zone.type === type) : store.zones;
    json(res, 200, { ok: true, zones });
    return;
  }

  if (req.method === "GET" && url.pathname === "/floor/tables") {
    const store = loadFloorStore();
    const zoneId = url.searchParams.get("zoneId");
    const type = url.searchParams.get("type");
    let tables = store.tables;
    if (zoneId) tables = tables.filter((table) => table.zoneId === zoneId);
    if (type) {
      const zoneIds = new Set(store.zones.filter((zone) => zone.type === type).map((zone) => zone.id));
      tables = tables.filter((table) => zoneIds.has(table.zoneId));
    }
    json(res, 200, { ok: true, tables });
    return;
  }

  if (req.method === "POST" && url.pathname === "/floor/zones") {
    try {
      const body = await readJson(req);
      const id = String(body.id || "").trim();
      const label = String(body.label || id).trim();
      const type = String(body.type || "").trim() || "DINE_IN";

      if (!id || !label) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const store = loadFloorStore();
      if (store.zones.some((zone) => zone.id === id)) {
        json(res, 409, { ok: false, error: "zone_exists" });
        return;
      }

      const zone = { id, label, type };
      const next = saveFloorStore({ ...store, zones: [...store.zones, zone] });
      json(res, 200, { ok: true, zone, zones: next.zones });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/floor/tables") {
    try {
      const body = await readJson(req);
      const table = body?.table ?? body;
      const id = String(table?.id || "").trim();
      const label = String(table?.label || id).trim();
      const zoneId = String(table?.zoneId || "").trim();
      const seats = Number(table?.seats ?? 0);

      if (!id || !label || !zoneId) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const store = loadFloorStore();
      if (!store.zones.some((zone) => zone.id === zoneId)) {
        json(res, 404, { ok: false, error: "zone_not_found" });
        return;
      }

      const tables = store.tables.slice();
      const index = tables.findIndex((item) => item.id === id);
      const payload = { id, label, zoneId, seats: Number.isFinite(seats) ? seats : 0 };
      if (index >= 0) {
        tables[index] = payload;
      } else {
        tables.push(payload);
      }

      const next = saveFloorStore({ ...store, tables });
      json(res, 200, { ok: true, table: payload, tables: next.tables });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/floor/tables/bulk") {
    try {
      const body = await readJson(req);
      const zoneId = String(body?.zoneId || "").trim();
      const count = Number(body?.count || 0);
      const seats = Number(body?.seats ?? 0);

      if (!zoneId || !Number.isFinite(count) || count <= 0) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const store = loadFloorStore();
      if (!store.zones.some((zone) => zone.id === zoneId)) {
        json(res, 404, { ok: false, error: "zone_not_found" });
        return;
      }

      const tables = store.tables.slice();
      const existing = tables.filter((table) => table.zoneId === zoneId);
      const maxIndex = existing.reduce((max, table) => {
        const idx = parseTableIndex(table.id, zoneId);
        return idx && idx > max ? idx : max;
      }, 0);
      const created = [];

      for (let i = 0; i < count; i += 1) {
        const nextIndex = maxIndex + 1 + i;
        const suffix = padNumber(nextIndex, 3);
        const id = `${zoneId}-${suffix}`;
        if (tables.some((table) => table.id === id)) continue;
        const payload = {
          id,
          label: id,
          zoneId,
          seats: Number.isFinite(seats) ? seats : 0
        };
        tables.push(payload);
        created.push(payload);
      }

      const next = saveFloorStore({ ...store, tables });
      json(res, 200, { ok: true, created, tables: next.tables });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/menu") {
    const store = loadMenuStore();
    json(res, 200, { ok: true, menu: store });
    return;
  }

  if (req.method === "POST" && url.pathname === "/menu") {
    try {
      const body = await readJson(req);
      const menu = body?.menu ?? body;
      const categories = Array.isArray(menu?.categories) ? menu.categories : null;
      const items = Array.isArray(menu?.items) ? menu.items : null;
      if (!categories || !items) {
        json(res, 400, { ok: false, error: "invalid_payload" });
        return;
      }
      const next = saveMenuStore({ categories, items });
      json(res, 200, { ok: true, menu: next });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/staff") {
    const store = loadStaffStore();
    json(res, 200, { ok: true, staff: store });
    return;
  }

  if (req.method === "POST" && url.pathname === "/staff") {
    try {
      const body = await readJson(req);
      const staff = body?.staff ?? body;
      const members = Array.isArray(staff?.members) ? staff.members : null;
      if (!members) {
        json(res, 400, { ok: false, error: "invalid_payload" });
        return;
      }
      const next = saveStaffStore({ members });
      json(res, 200, { ok: true, staff: next });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/shifts") {
    const store = loadShiftStore();
    json(res, 200, { ok: true, shifts: store });
    return;
  }

  if (req.method === "POST" && url.pathname === "/shifts") {
    try {
      const body = await readJson(req);
      const shifts = body?.shifts ?? body;
      const slots = Array.isArray(shifts?.slots) ? shifts.slots : null;
      const minimum = shifts?.minimum && typeof shifts.minimum === "object" ? shifts.minimum : null;
      if (!slots || !minimum) {
        json(res, 400, { ok: false, error: "invalid_payload" });
        return;
      }
      const next = saveShiftStore({ slots, minimum });
      json(res, 200, { ok: true, shifts: next });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/schedule/weekly") {
    const store = loadScheduleStore();
    json(res, 200, { ok: true, schedule: store });
    return;
  }

  if (req.method === "POST" && url.pathname === "/schedule/weekly") {
    try {
      const body = await readJson(req);
      const schedule = body?.schedule ?? body;
      const plan = schedule?.plan && typeof schedule.plan === "object" ? schedule.plan : null;
      if (!plan) {
        json(res, 400, { ok: false, error: "invalid_payload" });
        return;
      }
      const next = saveScheduleStore({ plan });
      json(res, 200, { ok: true, schedule: next });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/days-off") {
    const store = loadDaysOffStore();
    json(res, 200, { ok: true, daysOff: store });
    return;
  }

  if (req.method === "POST" && url.pathname === "/days-off") {
    try {
      const body = await readJson(req);
      const daysOff = body?.daysOff ?? body;
      if (!daysOff || typeof daysOff.mode !== "string") {
        json(res, 400, { ok: false, error: "invalid_payload" });
        return;
      }
      const next = saveDaysOffStore({
        mode: daysOff.mode,
        manual: daysOff.manual ?? {},
        minPerWeek: Number(daysOff.minPerWeek ?? 0),
        maxPerWeek: Number(daysOff.maxPerWeek ?? 0),
        allowDoubleShift: Boolean(daysOff.allowDoubleShift)
      });
      json(res, 200, { ok: true, daysOff: next });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/kots") {
    const store = loadKotStore();
    const rawIds = url.searchParams.get("ids");
    if (!rawIds) {
      json(res, 200, { ok: true, kots: store.kots });
      return;
    }
    const ids = new Set(rawIds.split(",").map((id) => id.trim()).filter(Boolean));
    const kots = store.kots.filter((kot) => ids.has(kot.id));
    json(res, 200, { ok: true, kots });
    return;
  }

  if (req.method === "POST" && url.pathname === "/kots") {
    try {
      const body = await readJson(req);
      const list = Array.isArray(body?.kots)
        ? body.kots
        : body?.kot
          ? [body.kot]
          : null;
      if (!list) {
        json(res, 400, { ok: false, error: "invalid_payload" });
        return;
      }
      const store = loadKotStore();
      const next = saveKotStore({ kots: [...list, ...store.kots] });
      json(res, 200, { ok: true, kots: next.kots });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/tickets") {
    const since = Number(url.searchParams.get("since") || 0);
    if (Number.isFinite(since) && since >= ticketVersion) {
      json(res, 200, { ok: true, version: ticketVersion, tickets: null });
      return;
    }
    json(res, 200, { ok: true, version: ticketVersion, tickets: listTickets() });
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/locks/")) {
    const tableId = decodeURIComponent(url.pathname.replace("/locks/", ""));
    const lock = cleanLock(tableId);
    json(res, 200, { ok: true, lock });
    return;
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/floor/zones/")) {
    const zoneId = decodeURIComponent(url.pathname.replace("/floor/zones/", ""));
    const store = loadFloorStore();
    if (!store.zones.some((zone) => zone.id === zoneId)) {
      json(res, 404, { ok: false, error: "zone_not_found" });
      return;
    }
    const remainingZones = store.zones.filter((zone) => zone.id !== zoneId);
    const removedTables = store.tables.filter((table) => table.zoneId === zoneId);
    const remainingTables = store.tables.filter((table) => table.zoneId !== zoneId);

    for (const table of removedTables) {
      tickets.delete(table.id);
    }
    if (removedTables.length > 0) {
      ticketVersion += 1;
    }

    const next = saveFloorStore({ ...store, zones: remainingZones, tables: remainingTables });
    json(res, 200, { ok: true, zones: next.zones, tables: next.tables });
    return;
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/floor/tables/")) {
    const tableId = decodeURIComponent(url.pathname.replace("/floor/tables/", ""));
    const store = loadFloorStore();
    if (!store.tables.some((table) => table.id === tableId)) {
      json(res, 404, { ok: false, error: "table_not_found" });
      return;
    }
    const tables = store.tables.filter((table) => table.id !== tableId);
    tickets.delete(tableId);
    ticketVersion += 1;
    const next = saveFloorStore({ ...store, tables });
    json(res, 200, { ok: true, tables: next.tables });
    return;
  }

  if (req.method === "POST" && url.pathname === "/locks/acquire") {
    try {
      const body = await readJson(req);
      const tableId = String(body.tableId || "").trim();
      const sessionId = String(body.sessionId || "").trim();
      const holder = typeof body.holder === "string" ? body.holder.trim() : null;

      if (!tableId || !sessionId) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const current = cleanLock(tableId);
      if (current && current.sessionId !== sessionId) {
        json(res, 409, { ok: false, error: "locked", lock: current });
        return;
      }

      const ttlMs = clampTtl(body.ttlMs);
      const lockedAt = current?.lockedAt ?? now();
      const lock = {
        tableId,
        sessionId,
        holder: holder || current?.holder || null,
        lockedAt,
        expiresAt: now() + ttlMs
      };

      locks.set(tableId, lock);
      json(res, 200, { ok: true, lock });
    } catch (err) {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/tickets/upsert") {
    try {
      const body = await readJson(req);
      const ticket = body?.ticket;
      const tableId = String(ticket?.tableId || "").trim();
      if (!tableId) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }
      tickets.set(tableId, ticket);
      ticketVersion += 1;
      json(res, 200, { ok: true, version: ticketVersion });
    } catch (err) {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/tickets/delete") {
    try {
      const body = await readJson(req);
      const tableId = String(body.tableId || "").trim();
      if (!tableId) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }
      tickets.delete(tableId);
      ticketVersion += 1;
      json(res, 200, { ok: true, version: ticketVersion });
    } catch (err) {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/locks/heartbeat") {
    try {
      const body = await readJson(req);
      const tableId = String(body.tableId || "").trim();
      const sessionId = String(body.sessionId || "").trim();

      if (!tableId || !sessionId) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const current = cleanLock(tableId);
      if (!current) {
        json(res, 404, { ok: false, error: "not_found" });
        return;
      }

      if (current.sessionId !== sessionId) {
        json(res, 409, { ok: false, error: "locked", lock: current });
        return;
      }

      const ttlMs = clampTtl(body.ttlMs);
      const lock = { ...current, expiresAt: now() + ttlMs };
      locks.set(tableId, lock);
      json(res, 200, { ok: true, lock });
    } catch (err) {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/locks/release") {
    try {
      const body = await readJson(req);
      const tableId = String(body.tableId || "").trim();
      const sessionId = String(body.sessionId || "").trim();

      if (!tableId || !sessionId) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const current = cleanLock(tableId);
      if (current && current.sessionId === sessionId) {
        locks.delete(tableId);
      }

      json(res, 200, { ok: true });
    } catch (err) {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/attendance") {
    const store = loadAttendanceStore();
    const dateParam = url.searchParams.get("date");
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const staffId = url.searchParams.get("staffId");

    let records;
    let summaryDate;
    if (fromParam || toParam) {
      const from = fromParam || "0000-00-00";
      const to = toParam || "9999-99-99";
      records = store.records.filter((r) => r.date >= from && r.date <= to);
      summaryDate = `${from}..${to}`;
    } else {
      const date = dateParam || getToday();
      records = store.records.filter((r) => r.date === date);
      summaryDate = date;
    }
    if (staffId) {
      records = records.filter((r) => r.staffId === staffId);
    }

    const summary = {
      date: summaryDate,
      onTime: records.filter((r) => r.status === "on_time").length,
      late: records.filter((r) => r.status === "late").length,
      absent: records.filter((r) => r.status === "absent").length,
      leave: records.filter((r) => r.status === "leave").length,
      earlyLeave: records.filter((r) => r.status === "early_leave").length,
      total: records.length
    };

    json(res, 200, { ok: true, records, summary });
    return;
  }

  if (req.method === "POST" && url.pathname === "/attendance/checkin") {
    try {
      const body = await readJson(req);
      const staffId = String(body.staffId || "").trim();
      const shiftId = String(body.shiftId || "").trim();
      const performedBy = String(body.performedBy || staffId).trim();

      if (!staffId || !shiftId) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const staffStore = loadStaffStore();
      const staff = staffStore.members.find((m) => m.id === staffId);
      if (!staff) {
        json(res, 404, { ok: false, error: "staff_not_found" });
        return;
      }

      const shiftStore = loadShiftStore();
      const shift = shiftStore.slots.find((s) => s.id === shiftId);
      if (!shift) {
        json(res, 404, { ok: false, error: "shift_not_found" });
        return;
      }

      const today = getToday();
      const store = loadAttendanceStore();
      
      const existing = store.records.find(
        (r) => r.staffId === staffId && r.date === today && r.shiftId === shiftId
      );
      if (existing && existing.checkIn) {
        json(res, 409, { ok: false, error: "already_checked_in", record: existing });
        return;
      }

      const checkInTime = now();
      const { status, lateMinutes } = calculateAttendanceStatus(checkInTime, shift.start);

      const record = existing ? {
        ...existing,
        checkIn: checkInTime,
        status,
        lateMinutes,
        updatedAt: now()
      } : {
        id: makeId("att-"),
        staffId,
        date: today,
        shiftId,
        scheduledStart: shift.start,
        scheduledEnd: shift.end,
        checkIn: checkInTime,
        status,
        lateMinutes,
        createdAt: now()
      };

      if (existing) {
        const index = store.records.findIndex((r) => r.id === existing.id);
        store.records[index] = record;
      } else {
        store.records.push(record);
      }

      saveAttendanceStore(store);
      logAudit("attendance_checkin", staffId, "attendance", performedBy, {
        shiftId,
        checkInTime,
        status,
        lateMinutes
      });

      json(res, 200, { ok: true, record });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/attendance/checkout") {
    try {
      const body = await readJson(req);
      const staffId = String(body.staffId || "").trim();
      const performedBy = String(body.performedBy || staffId).trim();

      if (!staffId) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const today = getToday();
      const store = loadAttendanceStore();
      
      const record = store.records.find(
        (r) => r.staffId === staffId && r.date === today && r.checkIn && !r.checkOut
      );
      
      if (!record) {
        json(res, 404, { ok: false, error: "no_active_checkin" });
        return;
      }

      const checkOutTime = now();
      const scheduledEndMinutes = parseTime(record.scheduledEnd || "23:59");
      const checkOutMinutes = new Date(checkOutTime).getHours() * 60 + new Date(checkOutTime).getMinutes();

      let earlyLeaveMinutes = 0;
      let overtimeMinutes = 0;
      let status = record.status;

      if (checkOutMinutes < scheduledEndMinutes - 15) {
        earlyLeaveMinutes = scheduledEndMinutes - checkOutMinutes;
        status = "early_leave";
      } else if (checkOutMinutes > scheduledEndMinutes) {
        overtimeMinutes = checkOutMinutes - scheduledEndMinutes;
      }

      const breaks = Array.isArray(record.breaks) ? record.breaks.map((b) => ({
        ...b,
        end: b.end || checkOutTime
      })) : [];
      const breakMs = breaks.reduce((sum, b) => sum + (b.end - b.start), 0);
      const breakMinutes = Math.max(0, Math.round(breakMs / 60000));
      const totalMs = checkOutTime - record.checkIn;
      const totalMinutes = Math.max(0, Math.round(totalMs / 60000));
      const netWorkMinutes = Math.max(0, totalMinutes - breakMinutes);

      const updated = {
        ...record,
        checkOut: checkOutTime,
        breaks,
        breakMinutes,
        netWorkMinutes,
        status,
        earlyLeaveMinutes,
        overtimeMinutes,
        updatedAt: now()
      };

      const index = store.records.findIndex((r) => r.id === record.id);
      store.records[index] = updated;

      saveAttendanceStore(store);
      logAudit("attendance_checkout", staffId, "attendance", performedBy, {
        checkOutTime,
        earlyLeaveMinutes,
        overtimeMinutes
      });

      json(res, 200, { ok: true, record: updated });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/attendance/override") {
    try {
      const body = await readJson(req);
      const recordId = String(body.recordId || "").trim();
      const status = String(body.status || "").trim();
      const notes = String(body.notes || "").trim();
      const approvedBy = String(body.approvedBy || "").trim();

      if (!recordId || !status || !approvedBy) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const validStatuses = ["on_time", "late", "absent", "leave", "early_leave"];
      if (!validStatuses.includes(status)) {
        json(res, 400, { ok: false, error: "invalid_status" });
        return;
      }

      const store = loadAttendanceStore();
      const index = store.records.findIndex((r) => r.id === recordId);
      
      if (index < 0) {
        json(res, 404, { ok: false, error: "record_not_found" });
        return;
      }

      const oldRecord = store.records[index];
      const updated = {
        ...oldRecord,
        status,
        notes,
        approvedBy,
        updatedAt: now()
      };

      store.records[index] = updated;
      saveAttendanceStore(store);
      
      logAudit("attendance_override", oldRecord.staffId, "attendance", approvedBy, {
        recordId,
        oldStatus: oldRecord.status,
        newStatus: status,
        notes
      });

      json(res, 200, { ok: true, record: updated });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/attendance/leave") {
    try {
      const body = await readJson(req);
      const staffId = String(body.staffId || "").trim();
      const date = String(body.date || getToday()).trim();
      const shiftId = String(body.shiftId || "").trim();
      const notes = String(body.notes || "").trim();
      const approvedBy = String(body.approvedBy || "").trim();

      if (!staffId || !shiftId || !approvedBy) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const shiftStore = loadShiftStore();
      const shift = shiftStore.slots.find((s) => s.id === shiftId);
      if (!shift) {
        json(res, 404, { ok: false, error: "shift_not_found" });
        return;
      }

      const store = loadAttendanceStore();
      
      const existing = store.records.find(
        (r) => r.staffId === staffId && r.date === date && r.shiftId === shiftId
      );

      if (existing) {
        const index = store.records.findIndex((r) => r.id === existing.id);
        store.records[index] = {
          ...existing,
          status: "leave",
          notes,
          approvedBy,
          updatedAt: now()
        };
      } else {
        store.records.push({
          id: makeId("att-"),
          staffId,
          date,
          shiftId,
          scheduledStart: shift.start,
          scheduledEnd: shift.end,
          status: "leave",
          notes,
          approvedBy,
          createdAt: now()
        });
      }

      saveAttendanceStore(store);
      logAudit("attendance_override", staffId, "attendance", approvedBy, {
        date,
        shiftId,
        status: "leave",
        notes
      });

      json(res, 200, { ok: true, attendance: store });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/permissions") {
    const store = loadPermissionsStore();
    const staffId = url.searchParams.get("staffId");
    
    if (staffId) {
      const custom = store.custom.find((p) => p.staffId === staffId);
      json(res, 200, { ok: true, permissions: custom || null });
    } else {
      json(res, 200, { ok: true, permissions: store });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/permissions") {
    try {
      const body = await readJson(req);
      const staffId = String(body.staffId || "").trim();
      const permissions = Array.isArray(body.permissions) ? body.permissions : [];
      const updatedBy = String(body.updatedBy || "").trim();

      if (!staffId || !updatedBy) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const store = loadPermissionsStore();
      const index = store.custom.findIndex((p) => p.staffId === staffId);
      
      const record = {
        staffId,
        permissions,
        customPermissions: permissions,
        updatedAt: now(),
        updatedBy
      };

      if (index >= 0) {
        const oldPerms = store.custom[index].permissions;
        store.custom[index] = record;
        logAudit("permission_change", staffId, "permission", updatedBy, {
          oldPermissions: oldPerms,
          newPermissions: permissions
        });
      } else {
        store.custom.push(record);
        logAudit("permission_change", staffId, "permission", updatedBy, {
          oldPermissions: [],
          newPermissions: permissions
        });
      }

      savePermissionsStore(store);
      json(res, 200, { ok: true, permissions: record });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/permissions/")) {
    const staffId = decodeURIComponent(url.pathname.replace("/permissions/", ""));
    const store = loadPermissionsStore();
    const index = store.custom.findIndex((p) => p.staffId === staffId);
    
    if (index < 0) {
      json(res, 404, { ok: false, error: "not_found" });
      return;
    }

    store.custom.splice(index, 1);
    savePermissionsStore(store);
    
    json(res, 200, { ok: true });
    return;
  }

  if (req.method === "GET" && url.pathname === "/audit") {
    const store = loadAuditStore();
    const action = url.searchParams.get("action");
    const targetId = url.searchParams.get("targetId");
    const targetType = url.searchParams.get("targetType");
    const limit = Math.min(Number(url.searchParams.get("limit") || 100), 500);
    
    let logs = store.logs;
    
    if (action) {
      logs = logs.filter((l) => l.action === action);
    }
    if (targetId) {
      logs = logs.filter((l) => l.targetId === targetId);
    }
    if (targetType) {
      logs = logs.filter((l) => l.targetType === targetType);
    }
    
    logs = logs.slice(0, limit);
    
    json(res, 200, { ok: true, logs });
    return;
  }

  if (req.method === "POST" && url.pathname === "/staff/verify-pin") {
    try {
      const body = await readJson(req);
      const pin = String(body.pin || "").trim();

      if (!pin) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const store = loadStaffStore();
      const staff = store.members.find((m) => m.pin === pin && m.status === "active");
      
      if (!staff) {
        json(res, 401, { ok: false, error: "invalid_pin" });
        return;
      }

      json(res, 200, { ok: true, staff: { id: staff.id, name: staff.name, nickname: staff.nickname, role: staff.role } });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/staff/member") {
    try {
      const body = await readJson(req);
      const member = body?.member ?? body;
      const performedBy = String(body.performedBy || "system").trim();
      
      const id = member.id || makeId("staff-");
      const name = String(member.name || "").trim();
      const role = String(member.role || "SERVICE").trim();
      const pin = String(member.pin || "").trim();

      if (!name || !pin) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const store = loadStaffStore();
      const existingIndex = store.members.findIndex((m) => m.id === id);
      const existingPin = store.members.find((m) => m.pin === pin && m.id !== id);
      
      if (existingPin) {
        json(res, 409, { ok: false, error: "pin_already_used" });
        return;
      }

      const allowedSalaryTypes = ["hourly", "daily", "monthly"];
      const salaryType = allowedSalaryTypes.includes(member.salaryType) ? member.salaryType : undefined;
      const numericOrUndef = (v) => {
        const n = Number(v);
        return Number.isFinite(n) && n >= 0 ? n : undefined;
      };

      const record = {
        id,
        name,
        nickname: member.nickname || "",
        role,
        team: member.team || "",
        status: member.status || "active",
        phone: member.phone || "",
        email: member.email || "",
        pin,
        avatar: member.avatar || "",
        hireDate: member.hireDate || getToday(),
        emergencyContact: member.emergencyContact || null,
        salaryType,
        hourlyWage: numericOrUndef(member.hourlyWage),
        dailyWage: numericOrUndef(member.dailyWage),
        monthlySalary: numericOrUndef(member.monthlySalary),
        leaveQuotaSick: numericOrUndef(member.leaveQuotaSick),
        leaveQuotaPersonal: numericOrUndef(member.leaveQuotaPersonal),
        leaveQuotaVacation: numericOrUndef(member.leaveQuotaVacation),
        customPermissions: member.customPermissions || [],
        lastSeenMinutes: 0,
        createdAt: existingIndex >= 0 ? store.members[existingIndex].createdAt : now(),
        updatedAt: now()
      };

      if (existingIndex >= 0) {
        store.members[existingIndex] = record;
        logAudit("staff_update", id, "staff", performedBy, { name, role });
      } else {
        store.members.push(record);
        logAudit("staff_create", id, "staff", performedBy, { name, role });
      }

      saveStaffStore(store);
      json(res, 200, { ok: true, member: record });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/staff/member/")) {
    const staffId = decodeURIComponent(url.pathname.replace("/staff/member/", ""));
    const performedBy = url.searchParams.get("performedBy") || "system";
    
    const store = loadStaffStore();
    const index = store.members.findIndex((m) => m.id === staffId);
    
    if (index < 0) {
      json(res, 404, { ok: false, error: "staff_not_found" });
      return;
    }

    const deleted = store.members[index];
    store.members.splice(index, 1);
    saveStaffStore(store);
    
    logAudit("staff_delete", staffId, "staff", performedBy, { name: deleted.name, role: deleted.role });

    json(res, 200, { ok: true });
    return;
  }

  if (req.method === "GET" && url.pathname === "/printers") {
    const store = loadPrinterStore();
    json(res, 200, { ok: true, printers: store.printers });
    return;
  }

  if (req.method === "GET" && url.pathname === "/printers/status") {
    const store = loadPrinterStore();
    const checks = store.printers.map((printer) => {
      if (!printer.ip) {
        return Promise.resolve({ id: printer.id, status: "offline" });
      }
      return new Promise((resolve) => {
        const socket = net.createConnection({
          host: printer.ip,
          port: printer.port || 9100
        });
        const timeout = setTimeout(() => {
          socket.destroy();
          resolve({ id: printer.id, status: "offline" });
        }, 2000);
        socket.on("connect", () => {
          clearTimeout(timeout);
          socket.destroy();
          resolve({ id: printer.id, status: "online" });
        });
        socket.on("error", () => {
          clearTimeout(timeout);
          socket.destroy();
          resolve({ id: printer.id, status: "offline" });
        });
      });
    });
    const results = await Promise.allSettled(checks);
    const statuses = {};
    for (const result of results) {
      const val = result.status === "fulfilled" ? result.value : null;
      if (val) statuses[val.id] = val.status;
    }
    json(res, 200, { ok: true, statuses });
    return;
  }

  if (req.method === "POST" && url.pathname === "/printers") {
    try {
      const body = await readJson(req);
      const input = body?.printer;
      if (!input || !input.name) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }
      const store = loadPrinterStore();
      const printers = store.printers.slice();
      const id = input.id || makeId("printer-");
      const allowedTypes = ["kitchen", "cashier"];
      const type = allowedTypes.includes(input.type) ? input.type : "kitchen";
      const colsRaw = Number(input.cols);
      const cols = Number.isFinite(colsRaw) && colsRaw > 0 ? Math.min(64, Math.max(24, Math.round(colsRaw))) : 32;
      const printer = {
        id,
        name: String(input.name).trim(),
        ip: String(input.ip || "").trim(),
        port: Number(input.port) || 9100,
        type,
        cols
      };
      const index = printers.findIndex((p) => p.id === id);
      if (index >= 0) {
        printers[index] = printer;
      } else {
        printers.push(printer);
      }
      const next = savePrinterStore({ ...store, printers });
      json(res, 200, { ok: true, printer, printers: next.printers });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/printers/")) {
    const printerId = decodeURIComponent(url.pathname.replace("/printers/", ""));
    const store = loadPrinterStore();
    const index = store.printers.findIndex((p) => p.id === printerId);
    if (index < 0) {
      json(res, 404, { ok: false, error: "not_found" });
      return;
    }
    store.printers.splice(index, 1);
    const next = savePrinterStore(store);
    json(res, 200, { ok: true, printers: next.printers });
    return;
  }

  if (req.method === "POST" && url.pathname === "/print") {
    try {
      const body = await readJson(req);
      const printerId = String(body?.printerId || "").trim();
      const kind = String(body?.kind || "").trim();
      const payload = body?.payload ?? {};
      if (!printerId || !kind) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }

      const store = loadPrinterStore();
      const printer = store.printers.find((p) => p.id === printerId);
      if (!printer) {
        json(res, 404, { ok: false, error: "printer_not_found" });
        return;
      }
      if (!printer.ip) {
        json(res, 400, { ok: false, error: "printer_no_ip" });
        return;
      }

      let bytes;
      try {
        bytes = buildPrintBytes(kind, payload, printer.cols || 32);
      } catch (err) {
        json(res, 400, { ok: false, error: err?.message || "encode_failed" });
        return;
      }

      const result = await sendBytesToPrinter(printer, Buffer.from(bytes));
      if (!result.ok) {
        json(res, 502, { ok: false, error: result.error || "send_failed" });
        return;
      }
      json(res, 200, { ok: true, bytes: bytes.length });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/stock/movements") {
    const store = loadStockStore();
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const menuId = url.searchParams.get("menuId");
    const type = url.searchParams.get("type");
    const limitParam = Number(url.searchParams.get("limit"));
    const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(2000, Math.round(limitParam)) : 500;

    let movements = store.movements;
    if (from) {
      const t = Date.parse(from);
      if (!Number.isNaN(t)) movements = movements.filter((m) => m.performedAt >= t);
    }
    if (to) {
      const t = Date.parse(to);
      if (!Number.isNaN(t)) movements = movements.filter((m) => m.performedAt <= t);
    }
    if (menuId) movements = movements.filter((m) => m.menuId === menuId);
    if (type) movements = movements.filter((m) => m.type === type);

    movements = [...movements].sort((a, b) => b.performedAt - a.performedAt).slice(0, limit);
    json(res, 200, { ok: true, movements });
    return;
  }

  if (req.method === "POST" && url.pathname === "/stock/movement") {
    try {
      const body = await readJson(req);
      const menuId = String(body?.menuId || "").trim();
      const type = String(body?.type || "").trim();
      const qtyRaw = Number(body?.qty);
      const reason = String(body?.reason || "").trim();
      const reference = String(body?.reference || "").trim();
      const performedBy = String(body?.performedBy || "system").trim();
      const unitCostRaw = Number(body?.unitCost);
      const allowedTypes = ["receive", "waste", "count", "adjust", "sale", "transfer"];

      if (!menuId || !allowedTypes.includes(type) || !Number.isFinite(qtyRaw)) {
        json(res, 400, { ok: false, error: "missing_or_invalid_fields" });
        return;
      }

      // For type=count, qtyRaw is the *new* physical count (absolute).
      // For receive/waste/adjust/sale, qtyRaw is a delta (positive number; sign inferred from type).
      const menu = loadMenuStore();
      const items = menu.items.slice();
      const idx = items.findIndex((it) => it.id === menuId);
      if (idx < 0) {
        json(res, 404, { ok: false, error: "menu_not_found" });
        return;
      }
      const menuItem = items[idx];
      const beforeStock = Number.isFinite(Number(menuItem.stock)) ? Number(menuItem.stock) : 0;
      let signedQty;
      let afterStock;
      if (type === "count") {
        afterStock = Math.max(0, Math.round(qtyRaw));
        signedQty = afterStock - beforeStock;
      } else if (type === "receive") {
        signedQty = Math.abs(qtyRaw);
        afterStock = beforeStock + signedQty;
      } else if (type === "waste" || type === "sale" || type === "transfer") {
        signedQty = -Math.abs(qtyRaw);
        afterStock = Math.max(0, beforeStock + signedQty);
      } else {
        // adjust — can be either sign, take raw
        signedQty = Math.round(qtyRaw);
        afterStock = Math.max(0, beforeStock + signedQty);
      }

      const movement = {
        id: makeId("stk-"),
        menuId,
        menuName: menuItem.name,
        category: menuItem.category,
        type,
        qty: signedQty,
        beforeStock,
        afterStock,
        unitCost: Number.isFinite(unitCostRaw) ? unitCostRaw : undefined,
        reason: reason || undefined,
        reference: reference || undefined,
        performedBy,
        performedAt: now()
      };

      // Apply to menu store
      items[idx] = {
        ...menuItem,
        stock: afterStock,
        soldOut: afterStock === 0 ? true : (menuItem.stockTracking === false ? Boolean(menuItem.soldOut) : false)
      };
      saveMenuStore({ ...menu, items });

      // Append movement
      const store = loadStockStore();
      const movements = [movement, ...store.movements];
      saveStockStore({ ...store, movements });

      logAudit("stock_movement", movement.id, "stock", performedBy, { menuId, type, qty: signedQty, before: beforeStock, after: afterStock, reason });

      json(res, 200, { ok: true, movement, menu: { id: menuId, stock: afterStock, soldOut: items[idx].soldOut } });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/stock/snapshot") {
    const menu = loadMenuStore();
    const store = loadStockStore();
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const todayTs = startOfDay.getTime();
    const todayMovements = store.movements.filter((m) => m.performedAt >= todayTs);

    const lastMovementByMenu = new Map();
    // Weighted-average cost (moving average) from receive movements that carry a unit cost.
    const costAgg = new Map(); // menuId -> { qty, cost }
    for (const m of store.movements) {
      const prev = lastMovementByMenu.get(m.menuId);
      if (!prev || prev.performedAt < m.performedAt) lastMovementByMenu.set(m.menuId, m);
      if (m.type === "receive" && Number.isFinite(Number(m.unitCost)) && Number(m.unitCost) > 0) {
        const agg = costAgg.get(m.menuId) ?? { qty: 0, cost: 0 };
        const q = Math.abs(m.qty);
        agg.qty += q;
        agg.cost += q * Number(m.unitCost);
        costAgg.set(m.menuId, agg);
      }
    }
    const avgCostOf = (menuId) => {
      const agg = costAgg.get(menuId);
      if (!agg || agg.qty === 0) return 0;
      return agg.cost / agg.qty;
    };

    const items = menu.items.map((mi) => {
      const stock = Number.isFinite(Number(mi.stock)) ? Number(mi.stock) : 0;
      const lowStock = Number.isFinite(Number(mi.lowStock)) ? Number(mi.lowStock) : 0;
      const tracking = mi.stockTracking !== false;
      const soldOut = Boolean(mi.soldOut) || (tracking && stock <= 0);
      let status;
      if (!tracking) status = "not_tracking";
      else if (soldOut) status = "sold_out";
      else if (lowStock > 0 && stock <= lowStock) status = "low_stock";
      else status = "in_stock";
      const last = lastMovementByMenu.get(mi.id);
      const movementsToday = todayMovements.filter((m) => m.menuId === mi.id).length;
      const soldTodayQty = todayMovements
        .filter((m) => m.menuId === mi.id && m.type === "sale")
        .reduce((s, m) => s + Math.abs(m.qty), 0);
      const unitCost = +avgCostOf(mi.id).toFixed(2);
      const stockValue = +(stock * unitCost).toFixed(2);
      const needsReorder = tracking && lowStock > 0 && stock <= lowStock;
      return {
        menuId: mi.id,
        menuName: mi.name,
        category: mi.category || "",
        stock,
        lowStock,
        stockTracking: tracking,
        soldOut,
        status,
        lastMovementAt: last?.performedAt,
        movementsToday,
        unitCost,
        stockValue,
        soldTodayQty,
        needsReorder
      };
    });

    const sumValue = (predicate) =>
      +todayMovements
        .filter(predicate)
        .reduce((s, m) => s + Math.abs(m.qty) * avgCostOf(m.menuId), 0)
        .toFixed(2);

    const kpi = {
      total: items.length,
      tracked: items.filter((i) => i.stockTracking).length,
      lowStock: items.filter((i) => i.status === "low_stock").length,
      soldOut: items.filter((i) => i.status === "sold_out").length,
      movementsToday: todayMovements.length,
      receivedToday: todayMovements.filter((m) => m.type === "receive").reduce((s, m) => s + Math.abs(m.qty), 0),
      wastedToday: todayMovements.filter((m) => m.type === "waste").reduce((s, m) => s + Math.abs(m.qty), 0),
      soldToday: todayMovements.filter((m) => m.type === "sale").reduce((s, m) => s + Math.abs(m.qty), 0),
      inventoryValue: +items.reduce((s, i) => s + i.stockValue, 0).toFixed(2),
      cogsToday: sumValue((m) => m.type === "sale"),
      wasteValueToday: sumValue((m) => m.type === "waste"),
      reorderCount: items.filter((i) => i.needsReorder).length
    };

    json(res, 200, { ok: true, items, kpi, generatedAt: now() });
    return;
  }

  if (req.method === "POST" && url.pathname === "/stock/sale") {
    try {
      const body = await readJson(req);
      const inputItems = Array.isArray(body?.items) ? body.items : [];
      const performedBy = String(body?.performedBy || "pos").trim();
      const reference = String(body?.reference || "").trim();
      if (inputItems.length === 0) {
        json(res, 400, { ok: false, error: "no_items" });
        return;
      }

      const menu = loadMenuStore();
      const items = menu.items.slice();
      const store = loadStockStore();
      const newMovements = [];

      for (const entry of inputItems) {
        const menuId = String(entry?.menuId || "").trim();
        const qty = Math.abs(Number(entry?.qty));
        if (!menuId || !Number.isFinite(qty) || qty <= 0) continue;
        const idx = items.findIndex((it) => it.id === menuId);
        if (idx < 0) continue;
        const menuItem = items[idx];
        if (menuItem.stockTracking === false) continue; // not tracked, skip ledger
        const beforeStock = Number.isFinite(Number(menuItem.stock)) ? Number(menuItem.stock) : 0;
        const afterStock = Math.max(0, beforeStock - qty);
        items[idx] = {
          ...menuItem,
          stock: afterStock,
          soldOut: afterStock === 0 ? true : Boolean(menuItem.soldOut)
        };
        newMovements.push({
          id: makeId("stk-"),
          menuId,
          menuName: menuItem.name,
          category: menuItem.category,
          type: "sale",
          qty: -qty,
          beforeStock,
          afterStock,
          reference: reference || undefined,
          performedBy,
          performedAt: now()
        });
      }

      if (newMovements.length === 0) {
        // Nothing tracked — still OK, just return current menu
        json(res, 200, { ok: true, menu: { items }, movements: [] });
        return;
      }

      saveMenuStore({ ...menu, items });
      saveStockStore({ ...store, movements: [...newMovements, ...store.movements] });

      json(res, 200, { ok: true, menu: { items }, movements: newMovements });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/printers/discover") {
    const interfaces = os.networkInterfaces();
    const ipsToScan = [];
    for (const name of Object.keys(interfaces)) {
      for (const net of interfaces[name]) {
        // Find non-internal IPv4
        if (net.family === "IPv4" && !net.internal) {
          const parts = net.address.split(".");
          if (parts.length === 4) {
            const base = `${parts[0]}.${parts[1]}.${parts[2]}`;
            for (let i = 1; i <= 254; i++) {
              const ip = `${base}.${i}`;
              if (ip !== net.address) {
                ipsToScan.push(ip);
              }
            }
          }
        }
      }
    }

    const discovered = [];
    const chunkSize = 50;
    for (let i = 0; i < ipsToScan.length; i += chunkSize) {
      const chunk = ipsToScan.slice(i, i + chunkSize);
      await Promise.allSettled(chunk.map(ip => {
        return new Promise((resolve, reject) => {
          const socket = new net.Socket();
          socket.setTimeout(800);
          socket.on("connect", () => {
            discovered.push(ip);
            socket.destroy();
            resolve();
          });
          socket.on("timeout", () => {
            socket.destroy();
            reject();
          });
          socket.on("error", () => {
            socket.destroy();
            reject();
          });
          socket.connect(9100, ip);
        });
      }));
    }

    json(res, 200, { ok: true, ips: discovered });
    return;
  }

  if (req.method === "GET" && url.pathname === "/leave-requests") {
    const staffId = url.searchParams.get("staffId");
    const status = url.searchParams.get("status");
    const store = loadLeaveRequestStore();
    let requests = store.requests;
    if (staffId) requests = requests.filter((r) => r.staffId === staffId);
    if (status) requests = requests.filter((r) => r.status === status);
    requests = [...requests].sort((a, b) => b.requestedAt - a.requestedAt);
    json(res, 200, { ok: true, requests });
    return;
  }

  if (req.method === "POST" && url.pathname === "/leave-requests") {
    try {
      const body = await readJson(req);
      const staffId = String(body.staffId || "").trim();
      const type = String(body.type || "").trim();
      const startDate = String(body.startDate || "").trim();
      const endDate = String(body.endDate || "").trim();
      const reason = String(body.reason || "").trim();
      const performedBy = String(body.performedBy || staffId).trim();

      if (!staffId || !type || !startDate || !endDate) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }
      if (!["sick", "personal", "vacation"].includes(type)) {
        json(res, 400, { ok: false, error: "invalid_type" });
        return;
      }
      const start = new Date(startDate);
      const end = new Date(endDate);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
        json(res, 400, { ok: false, error: "invalid_date_range" });
        return;
      }
      const days = Math.round((end - start) / (24 * 60 * 60 * 1000)) + 1;

      const staffStore = loadStaffStore();
      const staff = staffStore.members.find((m) => m.id === staffId);
      if (!staff) {
        json(res, 404, { ok: false, error: "staff_not_found" });
        return;
      }

      const store = loadLeaveRequestStore();
      const request = {
        id: makeId("leave-"),
        staffId,
        type,
        startDate,
        endDate,
        days,
        reason,
        status: "pending",
        requestedAt: now()
      };
      store.requests.push(request);
      saveLeaveRequestStore(store);
      logAudit("leave_request_create", request.id, "leave", performedBy, { staffId, type, days });

      json(res, 200, { ok: true, request });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname.startsWith("/leave-requests/") &&
      (url.pathname.endsWith("/approve") || url.pathname.endsWith("/reject") || url.pathname.endsWith("/cancel"))) {
    try {
      const body = await readJson(req);
      const parts = url.pathname.split("/");
      const requestId = parts[2];
      const action = parts[3];
      const reviewedBy = String(body.reviewedBy || "system").trim();
      const reviewNote = String(body.reviewNote || "").trim();

      const store = loadLeaveRequestStore();
      const index = store.requests.findIndex((r) => r.id === requestId);
      if (index < 0) {
        json(res, 404, { ok: false, error: "request_not_found" });
        return;
      }
      const existing = store.requests[index];
      if (existing.status !== "pending") {
        json(res, 409, { ok: false, error: "already_reviewed" });
        return;
      }
      const nextStatus = action === "approve" ? "approved" : action === "reject" ? "rejected" : "cancelled";
      const updated = {
        ...existing,
        status: nextStatus,
        reviewedAt: now(),
        reviewedBy,
        reviewNote
      };
      store.requests[index] = updated;
      saveLeaveRequestStore(store);
      logAudit(`leave_request_${action}`, requestId, "leave", reviewedBy, { staffId: existing.staffId, note: reviewNote });

      json(res, 200, { ok: true, request: updated });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/attendance/break-start") {
    try {
      const body = await readJson(req);
      const staffId = String(body.staffId || "").trim();
      const performedBy = String(body.performedBy || staffId).trim();
      if (!staffId) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }
      const today = getToday();
      const store = loadAttendanceStore();
      const record = store.records.find(
        (r) => r.staffId === staffId && r.date === today && r.checkIn && !r.checkOut
      );
      if (!record) {
        json(res, 404, { ok: false, error: "no_active_checkin" });
        return;
      }
      const breaks = Array.isArray(record.breaks) ? [...record.breaks] : [];
      const openBreak = breaks.find((b) => !b.end);
      if (openBreak) {
        json(res, 409, { ok: false, error: "break_already_active", record });
        return;
      }
      breaks.push({ start: now() });
      const updated = { ...record, breaks, updatedAt: now() };
      const idx = store.records.findIndex((r) => r.id === record.id);
      store.records[idx] = updated;
      saveAttendanceStore(store);
      logAudit("attendance_break_start", staffId, "attendance", performedBy, {});
      json(res, 200, { ok: true, record: updated });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/attendance/break-end") {
    try {
      const body = await readJson(req);
      const staffId = String(body.staffId || "").trim();
      const performedBy = String(body.performedBy || staffId).trim();
      if (!staffId) {
        json(res, 400, { ok: false, error: "missing_fields" });
        return;
      }
      const today = getToday();
      const store = loadAttendanceStore();
      const record = store.records.find(
        (r) => r.staffId === staffId && r.date === today && r.checkIn && !r.checkOut
      );
      if (!record) {
        json(res, 404, { ok: false, error: "no_active_checkin" });
        return;
      }
      const breaks = Array.isArray(record.breaks) ? [...record.breaks] : [];
      const openIdx = breaks.findIndex((b) => !b.end);
      if (openIdx < 0) {
        json(res, 409, { ok: false, error: "no_active_break" });
        return;
      }
      breaks[openIdx] = { ...breaks[openIdx], end: now() };
      const updated = { ...record, breaks, updatedAt: now() };
      const idx = store.records.findIndex((r) => r.id === record.id);
      store.records[idx] = updated;
      saveAttendanceStore(store);
      logAudit("attendance_break_end", staffId, "attendance", performedBy, {});
      json(res, 200, { ok: true, record: updated });
    } catch {
      json(res, 400, { ok: false, error: "invalid_json" });
    }
    return;
  }

  json(res, 404, { ok: false, error: "not_found" });
});

server.listen(PORT, () => {
  console.log(`API lock service listening on ${PORT}`);
});
