import { DEFAULT_ROLE_PERMISSIONS } from "@pos/shared";
import type { AttendanceStatus, PermissionId } from "@pos/shared";
import type { ShiftPlanSlots, ShiftSlot, ShiftSlotId, StaffMember, StaffRoleId, StaffStatus } from "../../state/staffTypes";
import type {
  ChartRange,
  CustomerTier,
  MenuStockFilter,
  MenuStockStatus,
  NavId,
  OrderStatus,
  OrderTab,
  OrderType
} from "./types";

export const chartMeta: Record<ChartRange, { label: string; compare: string; subtitle: string }> = {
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

export const weekdayLabels = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

export const monthLabels = [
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

export const navMain: { id: NavId; label: string; short: string; badge?: string }[] = [
  { id: "dashboard", label: "Dashboard", short: "DB" },
  { id: "orders", label: "ออเดอร์ (Orders)", short: "OR" },
  { id: "menu", label: "เมนู & สินค้า", short: "MN" },
  { id: "stock", label: "สต็อก (Stock)", short: "SK" },
  { id: "crm", label: "ลูกค้า (CRM)", short: "CR" },
  { id: "floor", label: "ผังร้าน (Floor Plan)", short: "FP" }
];

export const navAdmin: { id: NavId; label: string; short: string }[] = [
  { id: "reports", label: "ประวัติการกระทำ", short: "AL" },
  { id: "staff", label: "พนักงาน", short: "ST" },
  { id: "settings", label: "ตั้งค่าระบบ", short: "SE" }
];

export const navMeta: Record<NavId, { title: string; subtitle: string }> = {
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
  stock: {
    title: "สต็อก (Stock Management)",
    subtitle: "นับสต็อก รับเข้า บันทึกของเสีย และรายงาน"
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
    title: "ประวัติการกระทำ (Activity Log)",
    subtitle: "ประวัติทุกการกระทำในระบบ พร้อมชื่อผู้กระทำ"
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

export const menuStatusMeta: Record<MenuStockStatus, { label: string; tone: string }> = {
  in_stock: { label: "พร้อมขาย", tone: "success" },
  low_stock: { label: "ใกล้หมด", tone: "warning" },
  sold_out: { label: "Sold Out วันนี้", tone: "danger" },
  not_tracking: { label: "ไม่ตัดสต็อก", tone: "neutral" }
};

export const menuStockFilters: { id: MenuStockFilter; label: string }[] = [
  { id: "all", label: "ทั้งหมด" },
  { id: "in_stock", label: "พร้อมขาย" },
  { id: "low_stock", label: "ใกล้หมด" },
  { id: "sold_out", label: "Sold Out" },
  { id: "not_tracking", label: "ไม่ตัดสต็อก" }
];

export const customerTierMeta: Record<CustomerTier, { label: string; tone: string }> = {
  Bronze: { label: "Bronze", tone: "bronze" },
  Silver: { label: "Silver", tone: "silver" },
  Gold: { label: "Gold", tone: "gold" },
  Platinum: { label: "Platinum", tone: "platinum" }
};

export const staffRoleMeta: Record<StaffRoleId, { label: string; tone: string }> = {
  OWNER: { label: "Owner", tone: "owner" },
  SUPERVISOR: { label: "Supervisor", tone: "supervisor" },
  CASHIER: { label: "Cashier", tone: "cashier" },
  ORDER: { label: "Order", tone: "order" },
  SERVICE: { label: "Service", tone: "service" },
  TAKEAWAY: { label: "Takeaway", tone: "takeaway" }
};

export const staffStatusMeta: Record<StaffStatus, { label: string; tone: string }> = {
  active: { label: "Active", tone: "active" },
  leave: { label: "ลาพัก", tone: "leave" },
  inactive: { label: "Inactive", tone: "inactive" }
};

export const attendanceStatusMeta: Record<AttendanceStatus, { label: string; tone: string }> = {
  on_time: { label: "ตรงเวลา", tone: "success" },
  late: { label: "สาย", tone: "warning" },
  absent: { label: "ขาด", tone: "danger" },
  leave: { label: "ลา", tone: "neutral" },
  early_leave: { label: "ออกก่อน", tone: "warning" }
};

export const staffPermissionMeta: { id: PermissionId; label: string }[] = [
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

export const rolePermissions = DEFAULT_ROLE_PERMISSIONS;

export const staffShiftSlotsSeed: ShiftSlot[] = [
  { id: "open", label: "กะเปิด", start: "09:00", end: "16:00" },
  { id: "mid", label: "กะกลาง", start: "11:00", end: "19:00" },
  { id: "close", label: "กะปิด", start: "16:00", end: "23:00" }
];

export const staffShiftDays = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];

export const staffMembersSeed: StaffMember[] = [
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

export const staffShiftPlanSeed: Record<string, ShiftPlanSlots> = {
  จ: { open: ["staff-002", "staff-003"], mid: ["staff-001", "staff-005"], close: ["staff-003"] },
  อ: { open: ["staff-002"], mid: ["staff-001", "staff-003"], close: ["staff-005"] },
  พ: { open: ["staff-002", "staff-003"], mid: ["staff-001"], close: ["staff-005", "staff-003"] },
  พฤ: { open: ["staff-002"], mid: ["staff-001", "staff-003"], close: ["staff-005"] },
  ศ: { open: ["staff-002", "staff-003"], mid: ["staff-001"], close: ["staff-005", "staff-003"] },
  ส: { open: ["staff-002"], mid: ["staff-001", "staff-005"], close: ["staff-003"] },
  อา: { open: ["staff-002"], mid: ["staff-001"], close: ["staff-005"] }
};

export const staffMinimumPerShiftSeed: Record<ShiftSlotId, number> = { open: 2, mid: 2, close: 2 };

export const inProgressStatuses: OrderStatus[] = ["COOKING", "READY", "PENDING_PAYMENT"];

export const orderTabs: { id: OrderTab; label: string; hint: string }[] = [
  { id: "in_progress", label: "กำลังดำเนินการ", hint: "ออเดอร์ที่กำลังปรุงหรือรอชำระ" },
  { id: "completed_today", label: "ปิดบิลวันนี้", hint: "ชำระเงินเรียบร้อยแล้ววันนี้" },
  { id: "voided", label: "ยกเลิก", hint: "บิลที่ถูกยกเลิก" },
  { id: "history", label: "ประวัติ", hint: "ค้นหาออเดอร์ย้อนหลัง" }
];

export const orderTypeLabel: Record<OrderType, string> = {
  DINE_IN: "ทานที่ร้าน",
  TAKEAWAY: "กลับบ้าน",
  DELIVERY: "Delivery"
};

export const ORDER_TYPE_KEYS: OrderType[] = ["DINE_IN", "TAKEAWAY", "DELIVERY"];

export const orderChannelColors: Record<OrderType, string> = {
  DINE_IN: "#ff7a00",
  TAKEAWAY: "#f5a524",
  DELIVERY: "#ffd2a1"
};

export const orderTypeClass: Record<OrderType, string> = {
  DINE_IN: "dine",
  TAKEAWAY: "takeaway",
  DELIVERY: "delivery"
};

export const orderStatusMeta: Record<OrderStatus, { label: string; tone: string }> = {
  COOKING: { label: "กำลังปรุง", tone: "info" },
  READY: { label: "พร้อมเสิร์ฟ", tone: "ready" },
  PENDING_PAYMENT: { label: "รอชำระเงิน", tone: "pending" },
  PAID: { label: "จ่ายแล้ว", tone: "success" },
  VOID: { label: "ยกเลิก", tone: "danger" }
};

export const stockTone: Record<MenuStockStatus, string> = {
  in_stock: "in",
  low_stock: "low",
  sold_out: "out",
  not_tracking: "in"
};
