import type { PrinterId } from "@pos/shared";

export type ChartRange = "today" | "week" | "month";

export type OrderStatus = "COOKING" | "READY" | "PENDING_PAYMENT" | "PAID" | "VOID";
export type OrderType = "DINE_IN" | "TAKEAWAY" | "DELIVERY";
export type OrderItem = { menuId?: string; name: string; qty: number; price: number };
export type OrderRecord = {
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

export type SalesPoint = { time: string; today: number; yesterday: number };

export type MenuModifierOption = { label: string; price: number };
export type MenuModifier = { id: string; name: string; options: MenuModifierOption[] };
export type MenuItemRecord = {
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
export type MenuDraft = MenuItemRecord & { imageName: string };
export type MenuStockFilter = "all" | "in_stock" | "low_stock" | "sold_out" | "not_tracking";
export type MenuStockStatus = Exclude<MenuStockFilter, "all">;
export type TopProduct = {
  id: string;
  name: string;
  category: string;
  sales: number;
  revenue: number;
  stockStatus: MenuStockStatus;
  stockLabel: string;
  image: string;
};

export type CustomerTier = "Bronze" | "Silver" | "Gold" | "Platinum";
export type CustomerOrder = { id: string; date: number; items: string[]; total: number };
export type CustomerRecord = {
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
export type CustomerDraft = {
  name: string;
  phone: string;
  email: string;
  birthday: string;
  tier: CustomerTier;
  notes: string;
};

export type TrafficPoint = { label: string; direct: number; online: number; current?: boolean };
export type TrafficRange = "week" | "3m" | "6m" | "12m";

export type OrderTab = "in_progress" | "completed_today" | "voided" | "history";
export type DonutItem = { name: string; count: number; percent: number; color: string };

export type NavId = "dashboard" | "orders" | "menu" | "stock" | "crm" | "floor" | "reports" | "staff" | "settings";

export type StockTab = "overview" | "receive" | "waste" | "count" | "reports";

export type ActivityFilter = "all" | "alerts" | "payments";

export type OrderSummary = {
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
