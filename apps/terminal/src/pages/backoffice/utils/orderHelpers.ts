import type { MenuItem as AppMenuItem } from "../../../state/types";
import { STATUS } from "../../../state/types";
import { makeId } from "../../../utils/helpers";
import { weekdayLabels, monthLabels } from "../constants";
import { DAY_MS, startOfDay } from "./format";
import type {
  CustomerDraft,
  MenuDraft,
  MenuItemRecord,
  MenuStockStatus,
  OrderItem,
  OrderRecord,
  OrderStatus,
  OrderSummary,
  SalesPoint,
  TrafficPoint
} from "../types";

export function toMenuItemRecord(item: AppMenuItem): MenuItemRecord {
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

export function sumPaidOrders(orders: OrderRecord[], start: number, end: number) {
  let total = 0;
  for (const order of orders) {
    if (order.status !== "PAID" || typeof order.paidAt !== "number") continue;
    if (order.paidAt >= start && order.paidAt < end) {
      total += order.total;
    }
  }
  return total;
}

export function sumPaidRevenueByType(orders: OrderRecord[], start: number, end: number) {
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

export function buildSalesSeries(options: {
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

export function buildTrafficDays(orders: OrderRecord[], count: number, nowTs: number) {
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

export function buildTrafficMonths(orders: OrderRecord[], count: number, nowTs: number) {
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

export function calcOrderTotal(items: OrderItem[]) {
  return items.reduce((sum, item) => sum + item.qty * item.price, 0);
}

export function inferOrderStatus(items: { status: string; served?: boolean }[], isBilled?: boolean): OrderStatus {
  if (isBilled) return "PENDING_PAYMENT";
  if (items.length === 0) return "COOKING";
  const sentItems = items.filter((item) => item.status === STATUS.SENT);
  if (sentItems.length === 0) return "COOKING";
  const allServed = sentItems.every((item) => item.served);
  return allServed ? "READY" : "COOKING";
}

export function buildMenuDraft(categories: string[], item?: MenuItemRecord): MenuDraft {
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

export function getMenuStockStatus(item: MenuItemRecord): MenuStockStatus {
  if (!item.stockTracking) return "not_tracking";
  if (item.soldOut) return "sold_out";
  if (item.stock <= item.lowStock) return "low_stock";
  return "in_stock";
}

export function buildCustomerDraft(): CustomerDraft {
  return {
    name: "",
    phone: "",
    email: "",
    birthday: "",
    tier: "Bronze",
    notes: ""
  };
}

export function calculateOrderSummary(orders: OrderRecord[]): OrderSummary {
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
