import { formatTime, pad } from "../../../utils/helpers";
import type { OrderType } from "../types";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;

export function toDateInput(date: Date) {
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1, 2);
  const dd = pad(date.getDate(), 2);
  return `${yyyy}-${mm}-${dd}`;
}

export function formatDate(ts: number) {
  return new Date(ts).toLocaleDateString("th-TH", { day: "2-digit", month: "short" });
}

export function formatBirthday(value: string) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("th-TH", { day: "2-digit", month: "short", year: "numeric" });
}

export function isSameDay(a: number, b: number) {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear()
    && da.getMonth() === db.getMonth()
    && da.getDate() === db.getDate();
}

export function formatCurrency(value: number) {
  return `฿${value.toLocaleString("th-TH")}`;
}

export function buildBillNo(orderType: OrderType, openedAt: number) {
  const prefix = orderType === "TAKEAWAY" ? "TK" : orderType === "DELIVERY" ? "DL" : "BK";
  const suffix = String(openedAt).slice(-4);
  return `${prefix}-${suffix}`;
}

export function buildTableLabel(orderType: OrderType, tableId: string) {
  return orderType === "TAKEAWAY" ? `คิว ${tableId}` : `โต๊ะ ${tableId}`;
}

export function formatRelativeTime(ts: number, nowTs: number) {
  const diffMs = Math.max(0, nowTs - ts);
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "เมื่อสักครู่";
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} ชั่วโมงที่แล้ว`;
  return `${formatDate(ts)} ${formatTime(ts)}`;
}

export function formatLastSeen(minutes: number) {
  if (minutes <= 0) return "ออนไลน์ตอนนี้";
  if (minutes < 60) return `${minutes} นาทีที่แล้ว`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ชม.ที่แล้ว`;
  const days = Math.floor(hours / 24);
  return `${days} วันก่อน`;
}

export function startOfDay(ts: number) {
  const date = new Date(ts);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}
