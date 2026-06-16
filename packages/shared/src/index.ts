export type PrinterId = string;

export type Printer = {
  id: PrinterId;
  name: string;
  ip: string;
  port: number;
};

export type PrinterStatus = "online" | "offline";

export type PrinterStore = {
  printers: Printer[];
  updatedAt: number;
};

export const ZONES = [
  "OUT",
  "AIR_A",
  "AIR_B",
  "AIR_C",
  "AIR_D",
  "VIP1",
  "VIP2",
  "VIP3",
  "VIP4"
] as const;

export type Zone = (typeof ZONES)[number] | string;

export const ITEM_STATUS = { DRAFT: "DRAFT", SENT: "SENT" } as const;
export type ItemStatus = (typeof ITEM_STATUS)[keyof typeof ITEM_STATUS];

export type MenuCategoryId = string;

export type MenuModifierOption = { label: string; price: number };
export type MenuModifier = { id: string; name: string; options: MenuModifierOption[] };

export type MenuItem = {
  id: string;
  name: string;
  priceInclVat: number;
  category: MenuCategoryId;
  printerIds: PrinterId[];
  desc?: string;
  image?: string;
  stockTracking?: boolean;
  stock?: number;
  lowStock?: number;
  soldOut?: boolean;
  modifiers?: MenuModifier[];
};

export type OrderItem = {
  id: string;
  menuId: string;
  name: string;
  qty: number;
  priceInclVat: number;
  printerIds: PrinterId[];
  modifiers: string[];
  note: string;
  status: ItemStatus;
  served: boolean;
  sentAt?: number;
};

export type Discount = {
  type: "amount" | "percent";
  value: number;
};

export type Ticket = {
  tableId: string;
  zone: Zone;
  openedAt: number;
  items: OrderItem[];
  kotSeq: number;
  discount?: Discount;
  orderId?: string;
  orderType?: "DINE_IN" | "TAKEAWAY";
  openedBy?: string;
  billedAt?: number;
  billedBy?: string;
  isBilled?: boolean;
  isReserved?: boolean;
  lockedBy?: string;
  lockedAt?: number;
};

export const STAFF_ROLES = ["OWNER", "SUPERVISOR", "CASHIER", "ORDER", "SERVICE", "TAKEAWAY"] as const;
export type StaffRoleId = (typeof STAFF_ROLES)[number];

export const STAFF_STATUSES = ["active", "leave", "inactive"] as const;
export type StaffStatus = (typeof STAFF_STATUSES)[number];

export type ShiftSlotId = string;

export type ShiftSlot = {
  id: ShiftSlotId;
  label: string;
  start: string;
  end: string;
};

export type StaffMember = {
  id: string;
  name: string;
  nickname?: string;
  role: StaffRoleId;
  team: string;
  status: StaffStatus;
  phone: string;
  email?: string;
  pin: string;
  avatar?: string;
  hireDate?: string;
  emergencyContact?: {
    name: string;
    phone: string;
    relation: string;
  };
  customPermissions?: PermissionId[];
  lastSeenMinutes: number;
  createdAt?: number;
  updatedAt?: number;
};

export type ShiftPlanSlots = Record<ShiftSlotId, string[]>;
export type DaysOffMode = "auto" | "manual";

export const ATTENDANCE_STATUSES = ["on_time", "late", "absent", "leave", "early_leave"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export type AttendanceRecord = {
  id: string;
  staffId: string;
  date: string;
  shiftId: ShiftSlotId;
  scheduledStart?: string;
  scheduledEnd?: string;
  checkIn?: number;
  checkOut?: number;
  status: AttendanceStatus;
  lateMinutes?: number;
  earlyLeaveMinutes?: number;
  overtimeMinutes?: number;
  notes?: string;
  approvedBy?: string;
  createdAt: number;
  updatedAt?: number;
};

export type AttendanceSummary = {
  date: string;
  onTime: number;
  late: number;
  absent: number;
  leave: number;
  earlyLeave: number;
  total: number;
};

export const PERMISSIONS = [
  "reports",
  "void_bill",
  "menu_manage",
  "stock_adjust",
  "floor_manage",
  "staff_manage",
  "discount_apply",
  "price_override",
  "settings_manage",
  "attendance_manage"
] as const;
export type PermissionId = (typeof PERMISSIONS)[number];

export const DEFAULT_ROLE_PERMISSIONS: Record<StaffRoleId, PermissionId[]> = {
  OWNER: ["reports", "void_bill", "menu_manage", "stock_adjust", "floor_manage", "staff_manage", "discount_apply", "price_override", "settings_manage", "attendance_manage"],
  SUPERVISOR: ["reports", "void_bill", "menu_manage", "stock_adjust", "floor_manage", "discount_apply", "attendance_manage"],
  CASHIER: ["reports", "void_bill", "discount_apply"],
  ORDER: ["menu_manage", "stock_adjust"],
  SERVICE: ["menu_manage"],
  TAKEAWAY: ["menu_manage"]
};

export type StaffPermissions = {
  staffId: string;
  permissions: PermissionId[];
  customPermissions?: PermissionId[];
  updatedAt: number;
  updatedBy: string;
};

export const AUDIT_ACTIONS = [
  "staff_create",
  "staff_update",
  "staff_delete",
  "permission_change",
  "attendance_checkin",
  "attendance_checkout",
  "attendance_override",
  "shift_create",
  "shift_update",
  "shift_delete",
  "schedule_update"
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditLog = {
  id: string;
  action: AuditAction;
  targetId: string;
  targetType: "staff" | "attendance" | "shift" | "schedule" | "permission";
  performedBy: string;
  timestamp: number;
  details: Record<string, unknown>;
  ipAddress?: string;
};

export type StaffStore = {
  members: StaffMember[];
  updatedAt: number;
};

export type ShiftStore = {
  slots: ShiftSlot[];
  minimum: Record<ShiftSlotId, number>;
  updatedAt: number;
};

export type ScheduleStore = {
  plan: Record<string, ShiftPlanSlots>;
  updatedAt: number;
};

export type DaysOffStore = {
  mode: DaysOffMode;
  manual: Record<string, number>;
  minPerWeek: number;
  maxPerWeek: number;
  allowDoubleShift: boolean;
  updatedAt: number;
};

export type AttendanceStore = {
  records: AttendanceRecord[];
  updatedAt: number;
};

export type PermissionsStore = {
  custom: StaffPermissions[];
  updatedAt: number;
};

export type AuditStore = {
  logs: AuditLog[];
  updatedAt: number;
};
