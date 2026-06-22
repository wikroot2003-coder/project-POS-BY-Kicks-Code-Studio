import { formatTime } from "../../../utils/helpers";
import { orderStatusMeta, orderTypeLabel } from "../constants";
import { formatDate } from "./format";
import { calculateOrderSummary } from "./orderHelpers";
import type { OrderRecord } from "../types";

export function escapeCsv(value: string | number) {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }
  return text;
}

export function buildOrdersCsvWithSummary(orders: OrderRecord[], dateRange?: { start: number; end: number }) {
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
