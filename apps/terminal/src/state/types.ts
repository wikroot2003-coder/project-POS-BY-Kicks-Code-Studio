import { ITEM_STATUS } from "@pos/shared";
import type {
  Zone,
  PrinterId,
  Printer,
  MenuItem as SharedMenuItem,
  OrderItem as SharedOrderItem,
  Ticket as SharedTicket,
  Discount as SharedDiscount,
  ItemStatus as SharedItemStatus,
  MenuCategoryId as SharedMenuCategoryId
} from "@pos/shared";

export type Role = "SERVICE" | "ORDER" | "CASHIER" | "TAKEAWAY" | "SUPERVISOR" | "OWNER";
export type OrderMode = "DINE_IN" | "TAKEAWAY" | "BACKOFFICE";
export type Screen =
  | "login"
  | "mode_select"
  | "zones"
  | "tables"
  | "table"
  | "menu"
  | "followup"
  | "kot_preview"
  | "takeaway"
  | "backoffice";

export type TableStatus = "AVAILABLE" | "OCCUPIED" | "BILLED" | "RESERVED";

export const STATUS = ITEM_STATUS;
export type ItemStatus = SharedItemStatus;

export const KOT_TYPE = { NEW: "NEW", FOLLOW_UP: "FOLLOW_UP" } as const;
export type KotType = (typeof KOT_TYPE)[keyof typeof KOT_TYPE];

export type MenuCategoryId = SharedMenuCategoryId;
export type MenuItem = SharedMenuItem;
export type OrderItem = SharedOrderItem;
export type Ticket = SharedTicket;
export type Discount = SharedDiscount;

export type OrderType = "DINE_IN" | "TAKEAWAY";

export type OrderHistoryStatus = "PAID" | "VOID";

export type OrderHistoryEntry = {
  id: string;
  tableId: string;
  zone: Zone;
  orderType: OrderType;
  openedAt: number;
  openedBy?: Role;
  billedAt?: number;
  billedBy?: Role;
  closedAt?: number;
  status: OrderHistoryStatus;
  items: OrderItem[];
  discount?: Discount;
  voidReason?: string;
};

export type ActivityType = 
  | "order" | "payment" | "alert" | "void"
  | "staff_add" | "staff_edit" | "staff_delete"
  | "menu_add" | "menu_edit" | "menu_delete" | "menu_stock" | "menu_soldout"
  | "category_add" | "category_delete"
  | "customer_add" | "customer_edit" | "customer_delete"
  | "floor_zone_add" | "floor_zone_delete" | "floor_table_add" | "floor_table_edit" | "floor_table_delete"
  | "settings_change"
  | "login" | "logout";
export type ActivityStatus = "pending" | "completed" | "warning" | "danger";

export type ActivityLogEntry = {
  id: string;
  type: ActivityType;
  status: ActivityStatus;
  message: string;
  createdAt: number;
  role?: Role;
  actorName?: string;
  tableId?: string;
  orderId?: string;
};

export type KotLine = {
  name: string;
  qty: number;
  modifiers: string[];
  note: string;
};

export type Kot = {
  id: string;
  tableId: string;
  zone: Zone;
  printerId: PrinterId;
  createdAt: number;
  type: KotType;
  seq: number;
  lines: KotLine[];
};

export type AppSettings = {
  storeName: string;
  branchName: string;
  currency: string;
  vatRate: number;
  serviceChargeRate: number;
  autoPrintKot: boolean;
  autoPrintBill: boolean;
};

export type PrintNotice = {
  id: string;
  createdAt: number;
  tone: "ok" | "error";
  message: string;
};

export type AppState = {
  screen: Screen;
  sessionId: string;
  orderMode: OrderMode | null;
  role: Role | null;
  staffId: string | null;
  staffName: string | null;
  staffNickname: string | null;
  zone: Zone;
  activeTable: string | null;
  viewOnly: boolean;
  tickets: Record<string, Ticket>;
  kotHistory: Kot[];
  previewKotIds: string[];
  orderHistory: OrderHistoryEntry[];
  activityLog: ActivityLogEntry[];
  menuItems: MenuItem[];
  menuCategories: string[];
  menuLoading: boolean;
  menuError: string;
  settings: AppSettings;
  printers: Printer[];
  printNotices: PrintNotice[];
};
