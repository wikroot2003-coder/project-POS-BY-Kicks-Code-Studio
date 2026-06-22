import { useEffect, useMemo, useState } from "react";
import type { Discount, MenuItem, MenuModifier, Ticket } from "@pos/shared";
import type { StaffRoleId } from "@pos/shared";
import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import { STATUS } from "../state/types";
import { formatTime } from "../utils/helpers";
import { FOOD_PRESETS, DRINK_PRESETS } from "../data/menu";
import { usePermissions } from "../utils/usePermissions";
import { useBarcodeScanner } from "../utils/useBarcodeScanner";
import type { CustomerRecord } from "./backoffice/types";
import { readJsonStorage, CUSTOMER_STORAGE_KEY } from "./backoffice/utils/storage";

function formatDiscountInput(discount?: Discount) {
  if (!discount) return "";
  return discount.type === "percent" ? `${discount.value}%` : `${discount.value}`;
}

function formatDiscountLabel(discount?: Discount) {
  if (!discount) return "";
  return discount.type === "percent" ? `${discount.value}%` : `${discount.value} บาท`;
}

function parseDiscountInput(input: string): { discount?: Discount; error?: string } {
  const raw = input.trim();
  if (!raw) return { discount: undefined };
  const isPercent = raw.endsWith("%");
  const valueText = isPercent ? raw.slice(0, -1).trim() : raw;
  const value = Number(valueText);
  if (!Number.isFinite(value)) {
    return { error: "กรุณากรอกตัวเลขที่มากกว่า 0" };
  }
  if (value === 0) {
    return { discount: undefined };
  }
  if (value < 0) {
    return { error: "กรุณากรอกตัวเลขที่มากกว่า 0" };
  }
  if (isPercent) {
    if (value > 100) {
      return { error: "เปอร์เซ็นต์ส่วนลดต้องไม่เกิน 100" };
    }
    return { discount: { type: "percent", value } };
  }
  return { discount: { type: "amount", value } };
}

function calcDiscountAmount(discount: Discount | undefined, base: number) {
  if (!discount) return 0;
  if (discount.type === "percent") {
    return Math.max(0, Math.min(base, base * (discount.value / 100)));
  }
  return Math.max(0, Math.min(base, discount.value));
}

function elapsedLabel(openedAt: number) {
  const diff = Math.max(0, Date.now() - openedAt);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "เพิ่งเปิด";
  if (mins < 60) return `${mins} นาที`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  return rest === 0 ? `${hours} ชม.` : `${hours} ชม. ${rest} นาที`;
}

function buildInvoiceHtml(args: {
  ticket: Ticket;
  totals: ReturnType<typeof calcTotalsExternal>;
  storeName: string;
  branchName: string;
  vatRate: number;
  serviceChargeRate: number;
  orderLabel: string;
  staffName: string;
}) {
  const { ticket, totals, storeName, branchName, vatRate, serviceChargeRate, orderLabel, staffName } = args;
  const itemRows = ticket.items
    .map(
      (it) => `
        <tr>
          <td>${it.name}${it.modifiers.length ? `<div class="modi">${it.modifiers.join(", ")}</div>` : ""}${it.note ? `<div class="note">${it.note}</div>` : ""}</td>
          <td class="r">x${it.qty}</td>
          <td class="r">${(it.priceInclVat * it.qty).toFixed(2)}</td>
        </tr>`
    )
    .join("");
  const customerLine = ticket.customerName
    ? `<div class="row"><span>ลูกค้า</span><span>${ticket.customerName}${ticket.customerPhone ? ` (${ticket.customerPhone})` : ""}</span></div>`
    : "";
  const discountLine = ticket.discount
    ? `<div class="row"><span>ส่วนลด (${formatDiscountLabel(ticket.discount)})</span><span>-${totals.discountAmount.toFixed(2)}</span></div>`
    : "";
  const serviceLine = serviceChargeRate > 0
    ? `<div class="row"><span>Service (${serviceChargeRate}%)</span><span>${totals.serviceCharge.toFixed(2)}</span></div>`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>ใบแจ้งหนี้ ${ticket.tableId}</title>
<style>
  body{font-family:'Kanit',Tahoma,sans-serif;max-width:360px;margin:16px auto;padding:0 16px;color:#1c2128;}
  h1{font-size:18px;text-align:center;margin:0 0 4px}
  .sub{text-align:center;font-size:12px;color:#6b7280;margin-bottom:12px}
  .meta{font-size:12px;border-top:1px dashed #cbd5e1;border-bottom:1px dashed #cbd5e1;padding:8px 0;margin-bottom:10px}
  .meta .row{display:flex;justify-content:space-between;gap:8px;padding:2px 0}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th{text-align:left;font-weight:600;border-bottom:1px solid #cbd5e1;padding:6px 0}
  td{padding:6px 0;vertical-align:top}
  td.r,th.r{text-align:right}
  .modi,.note{font-size:11px;color:#6b7280}
  .totals{margin-top:10px;border-top:1px dashed #cbd5e1;padding-top:8px;font-size:13px}
  .totals .row{display:flex;justify-content:space-between;padding:2px 0}
  .grand{font-size:18px;font-weight:700;border-top:2px solid #1c2128;padding-top:6px;margin-top:6px}
  @media print{body{margin:0}}
</style></head><body>
<h1>${storeName || "ร้านอาหาร"}</h1>
<div class="sub">${branchName || ""}</div>
<div class="meta">
  <div class="row"><span>${orderLabel}</span><span>${ticket.tableId}</span></div>
  <div class="row"><span>เปิดเมื่อ</span><span>${new Date(ticket.openedAt).toLocaleString("th-TH")}</span></div>
  <div class="row"><span>พนักงาน</span><span>${staffName || "-"}</span></div>
  ${customerLine}
</div>
<table>
  <thead><tr><th>รายการ</th><th class="r">จำนวน</th><th class="r">ยอด</th></tr></thead>
  <tbody>${itemRows || `<tr><td colspan="3" style="text-align:center;color:#6b7280;padding:12px">ยังไม่มีรายการ</td></tr>`}</tbody>
</table>
<div class="totals">
  <div class="row"><span>รวมก่อนภาษี</span><span>${totals.baseAfterDiscount.toFixed(2)}</span></div>
  ${discountLine}
  <div class="row"><span>VAT (${vatRate}%)</span><span>${totals.vat.toFixed(2)}</span></div>
  ${serviceLine}
  <div class="row grand"><span>รวมสุทธิ</span><span>${totals.totalWithService.toFixed(2)}</span></div>
</div>
<div style="text-align:center;font-size:11px;color:#6b7280;margin-top:14px">ขอบคุณที่ใช้บริการ</div>
<script>window.onload=function(){setTimeout(function(){window.print();},250);};</script>
</body></html>`;
}

function calcTotalsExternal(ticket: Ticket | undefined, vatRate: number, serviceChargeRate: number) {
  const items = ticket?.items ?? [];
  const totalInclVat = items.reduce((sum, it) => sum + it.priceInclVat * it.qty, 0);
  const factor = 1 + vatRate / 100;
  const baseBeforeDiscount = +(totalInclVat / factor).toFixed(2);
  const discountAmount = +calcDiscountAmount(ticket?.discount, baseBeforeDiscount).toFixed(2);
  const baseAfterDiscount = +Math.max(0, baseBeforeDiscount - discountAmount).toFixed(2);
  const vat = +(baseAfterDiscount * (vatRate / 100)).toFixed(2);
  const serviceCharge = +(baseAfterDiscount * (serviceChargeRate / 100)).toFixed(2);
  const totalWithService = +(baseAfterDiscount + vat + serviceCharge).toFixed(2);
  return { totalInclVat, baseBeforeDiscount, baseAfterDiscount, discountAmount, vat, serviceCharge, totalWithService };
}

export default function TablePage() {
  const { state, actions } = useApp();
  const menuItems = state.menuItems;
  const categories = state.menuCategories;
  const menuLoading = state.menuLoading;
  const menuError = state.menuError;
  const tableId = state.activeTable;
  const ticket = tableId ? state.tickets[tableId] : undefined;
  const isTakeaway = state.orderMode === "TAKEAWAY";
  const orderLabel = isTakeaway ? "ออเดอร์ห่อ" : "โต๊ะ";
  const mapLabel = isTakeaway ? "ผังห่อ" : "ผังโต๊ะ";
  const statusLabel = isTakeaway ? "คิว" : "โต๊ะ";
  const isViewOnly = state.viewOnly;
  const viewOnlyPlaceholder = Boolean(isViewOnly && tableId && !ticket);
  const placeholderTicket = useMemo<Ticket | undefined>(() => {
    if (!viewOnlyPlaceholder || !tableId) return undefined;
    return {
      tableId,
      zone: isTakeaway ? "OUT" : state.zone,
      openedAt: Date.now(),
      items: [],
      kotSeq: 0
    };
  }, [isTakeaway, state.zone, tableId, viewOnlyPlaceholder]);
  const effectiveTicket = ticket ?? placeholderTicket;
  const vatRate = state.settings.vatRate;
  const serviceChargeRate = state.settings.serviceChargeRate;

  const { has } = usePermissions(state.staffId, state.role as StaffRoleId | null);
  const canDiscount = has("discount_apply");

  const [cat, setCat] = useState<string>("");
  const [q, setQ] = useState("");
  const qTrimmed = q.trim();

  const [open, setOpen] = useState(false);
  const [item, setItem] = useState<MenuItem | null>(null);
  const [qty, setQty] = useState(1);
  const [mods, setMods] = useState<string[]>([]);
  const [note, setNote] = useState("");

  const [moveOpen, setMoveOpen] = useState(false);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [targetTable, setTargetTable] = useState("");
  const [discountVal, setDiscountVal] = useState("");
  const [moveError, setMoveError] = useState("");
  const [discountError, setDiscountError] = useState("");
  const [moveSaving, setMoveSaving] = useState(false);

  const [confirmAction, setConfirmAction] = useState<null | {
    title: string;
    message: string;
    tone: "danger" | "warning" | "primary";
    confirmLabel: string;
    onConfirm: () => void;
  }>(null);

  const [customerOpen, setCustomerOpen] = useState(false);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [scanToast, setScanToast] = useState<null | { tone: "ok" | "error"; message: string }>(null);

  const [, forceTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => forceTick((n) => (n + 1) % 1000), 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setCustomers(readJsonStorage<CustomerRecord[]>(CUSTOMER_STORAGE_KEY, []));
  }, [customerOpen]);

  useEffect(() => {
    if (!scanToast) return;
    const id = window.setTimeout(() => setScanToast(null), 2800);
    return () => window.clearTimeout(id);
  }, [scanToast]);

  useEffect(() => {
    if (state.printNotices.length === 0) return;
    const oldest = state.printNotices[0];
    const age = Date.now() - oldest.createdAt;
    const id = window.setTimeout(() => actions.dismissPrintNotice(oldest.id), Math.max(0, 4500 - age));
    return () => window.clearTimeout(id);
  }, [state.printNotices, actions]);

  function lookupAndLinkByCode(rawCode: string): boolean {
    if (!tableId) return false;
    const code = rawCode.trim();
    if (!code) return false;
    const list = readJsonStorage<CustomerRecord[]>(CUSTOMER_STORAGE_KEY, []);
    const match = list.find((c) => c.code === code || c.code?.replace(/^0+/, "") === code.replace(/^0+/, ""));
    if (!match) {
      setScanToast({ tone: "error", message: `ไม่พบบัตรสมาชิกรหัส ${code}` });
      return false;
    }
    actions.setTicketCustomer(tableId, { id: match.id, name: match.name, phone: match.phone });
    setScanToast({ tone: "ok", message: `✓ ลูกค้า ${match.name} (${match.tier})` });
    return true;
  }

  useBarcodeScanner((code) => {
    lookupAndLinkByCode(code);
  });

  useEffect(() => {
    if (!categories.length) {
      if (cat) setCat("");
      return;
    }
    if (!cat || !categories.includes(cat)) {
      setCat(categories[0]);
    }
  }, [cat, categories]);

  useEffect(() => {
    if (!moveOpen) return;
    setMoveError("");
    setTargetTable("");
  }, [moveOpen]);

  useEffect(() => {
    if (!discountOpen) return;
    setDiscountError("");
    setDiscountVal(formatDiscountInput(effectiveTicket?.discount));
  }, [discountOpen, effectiveTicket?.discount]);

  const visible = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return menuItems.filter((m) => (!cat || m.category === cat) && (!qq || m.name.toLowerCase().includes(qq)));
  }, [cat, menuItems, q]);

  const totals = useMemo(
    () => calcTotalsExternal(effectiveTicket, vatRate, serviceChargeRate),
    [effectiveTicket, vatRate, serviceChargeRate]
  );

  const items = effectiveTicket?.items ?? [];
  const draftCount = items.filter((x) => x.status === STATUS.DRAFT).length;
  const sentCount = items.filter((x) => x.status === STATUS.SENT).length;
  const servedCount = items.filter((x) => x.status === STATUS.SENT && x.served).length;
  const itemCount = items.reduce((sum, it) => sum + it.qty, 0);
  const discountLabel = formatDiscountLabel(effectiveTicket?.discount);
  const hasDiscount = Boolean(effectiveTicket?.discount);

  const filteredCustomers = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    if (!q) return customers.slice(0, 20);
    return customers
      .filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.code.includes(q))
      .slice(0, 20);
  }, [customers, customerQuery]);

  if (!tableId || !effectiveTicket) {
    return (
      <div className="app-shell">
        <Topbar title={orderLabel} right={<button className="btn btn-ghost" onClick={actions.goOrderMap}>กลับ{mapLabel}</button>} />
        <div className="workspace">
          <div className="card">
            <div className="section-title">กรุณาเลือก{orderLabel}ก่อน</div>
            <button className="btn btn-primary" onClick={actions.goOrderMap}>ไปที่{mapLabel}</button>
          </div>
        </div>
      </div>
    );
  }

  function openSheet(m: MenuItem) {
    setItem(m);
    setQty(1);
    setMods([]);
    setNote("");
    setOpen(true);
  }

  function toggle(mod: string) {
    setMods((prev) => (prev.includes(mod) ? prev.filter((x) => x !== mod) : [...prev, mod]));
  }

  function add() {
    if (!item) return;
    actions.addOrderItem({
      menuId: item.id,
      name: item.name,
      qty,
      priceInclVat: item.priceInclVat,
      printerIds: item.printerIds,
      modifiers: mods,
      note
    });
    setOpen(false);
  }

  async function confirmMove() {
    if (moveSaving) return;
    setMoveError("");
    const target = targetTable.trim();
    if (!target) {
      setMoveError(`กรุณาระบุหมายเลข${statusLabel}ปลายทาง`);
      return;
    }
    setMoveSaving(true);
    try {
      const result = await actions.moveTable(target);
      if (!result.ok) {
        setMoveError(result.error);
        return;
      }
      setMoveOpen(false);
    } catch {
      setMoveError("ย้ายโต๊ะไม่สำเร็จ");
    } finally {
      setMoveSaving(false);
    }
  }

  function applyDiscount() {
    if (!tableId) return;
    setDiscountError("");
    const parsed = parseDiscountInput(discountVal);
    if (parsed.error) {
      setDiscountError(parsed.error);
      return;
    }
    const ok = actions.setTicketDiscount(tableId, parsed.discount ?? null);
    if (!ok) {
      setDiscountError("บันทึกส่วนลดไม่สำเร็จ");
      return;
    }
    setDiscountOpen(false);
  }

  function clearDiscount() {
    if (!tableId) return;
    actions.setTicketDiscount(tableId, null);
    setDiscountOpen(false);
  }

  async function handlePrintInvoice() {
    if (!tableId) return;
    const cashierExists = state.printers.some((p) => p.type === "cashier");
    if (!cashierExists && state.printers.length === 0) {
      // No printers at all — fall back to browser print dialog
      if (!effectiveTicket) return;
      const html = buildInvoiceHtml({
        ticket: effectiveTicket,
        totals,
        storeName: state.settings.storeName,
        branchName: state.settings.branchName,
        vatRate,
        serviceChargeRate,
        orderLabel: statusLabel,
        staffName: state.staffName ?? state.staffNickname ?? state.role ?? "-"
      });
      const win = window.open("", "_blank", "width=420,height=720");
      if (!win) {
        alert("กรุณาอนุญาตให้เว็บไซต์เปิดหน้าต่างใหม่เพื่อพิมพ์");
        return;
      }
      win.document.open();
      win.document.write(html);
      win.document.close();
      return;
    }
    await actions.printInvoice(tableId);
  }

  function askConfirm(args: {
    title: string;
    message: string;
    tone: "danger" | "warning" | "primary";
    confirmLabel: string;
    onConfirm: () => void;
  }) {
    setConfirmAction(args);
  }

  function handleCheckBill() {
    if (!tableId) return;
    askConfirm({
      title: `ยืนยันเช็กบิล${statusLabel} ${tableId}`,
      message: `รวมสุทธิ ${totals.totalWithService.toFixed(2)} บาท — ทำรายการต่อ?`,
      tone: "primary",
      confirmLabel: "เช็กบิล",
      onConfirm: () => actions.setTableStatus(tableId, "BILLED")
    });
  }

  function handleClearTable() {
    if (!tableId) return;
    askConfirm({
      title: `เคลียร์${statusLabel} ${tableId}`,
      message: `ออเดอร์ทั้งหมดจะถูกย้ายไปประวัติและ${statusLabel}จะว่าง — ทำต่อ?`,
      tone: "danger",
      confirmLabel: `เคลียร์${statusLabel}`,
      onConfirm: () => actions.setTableStatus(tableId, "AVAILABLE")
    });
  }

  function handleRemoveItem(orderItemId: string, name: string) {
    askConfirm({
      title: `ลบรายการ ${name}`,
      message: "รายการที่ยังไม่ส่งครัวจะถูกลบ — ทำต่อ?",
      tone: "danger",
      confirmLabel: "ลบรายการ",
      onConfirm: () => actions.removeDraftItem(orderItemId)
    });
  }

  function pickCustomer(c: CustomerRecord) {
    if (!tableId) return;
    actions.setTicketCustomer(tableId, { id: c.id, name: c.name, phone: c.phone });
    setCustomerOpen(false);
  }

  function clearCustomer() {
    if (!tableId) return;
    actions.setTicketCustomer(tableId, null);
    setCustomerOpen(false);
  }

  const modifierGroups: MenuModifier[] = item?.modifiers ?? [];
  const fallbackPresets = !modifierGroups.length
    ? (item?.category.toLowerCase().includes("drink") || item?.category.toLowerCase().includes("เครื่องดื่ม")
      ? DRINK_PRESETS
      : FOOD_PRESETS)
    : [];

  return (
    <div className="app-shell has-bottom-bar tp-shell">
      <Topbar
        title={
          <span className="tp-title">
            <span className="tp-title-main">{orderLabel} {tableId}</span>
            <span className="tp-title-meta">
              <span className="tp-pill tp-pill-elapsed">⏱ {elapsedLabel(effectiveTicket.openedAt)}</span>
              {effectiveTicket.customerName ? (
                <span className="tp-pill tp-pill-customer">👤 {effectiveTicket.customerName}</span>
              ) : null}
            </span>
          </span>
        }
        right={
          <div className="appbar-group">
            <div className="appbar-meta">
              <span className="badge">{state.role}</span>
              {isViewOnly ? <span className="status-pill status-locked">ดูอย่างเดียว</span> : null}
            </div>
            <div className="appbar-buttons">
              <button className="btn btn-ghost" onClick={actions.goOrderMap}>กลับ{mapLabel}</button>
              <button className="btn btn-ghost" onClick={actions.logout}>ออกจากระบบ</button>
            </div>
          </div>
        }
      />

      <div className="tp-workspace">
        {/* Left — Menu picker */}
        <aside className="tp-menu-pane">
          <div className="tp-search">
            <span className="tp-search-icon">🔍</span>
            <input
              className="tp-search-input"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ค้นหาเมนู..."
            />
            {qTrimmed ? (
              <button className="tp-search-clear" onClick={() => setQ("")} aria-label="ล้าง">×</button>
            ) : null}
          </div>

          <div className="tp-cats">
            {categories.length === 0 ? (
              <div className="tp-empty-mini">ยังไม่มีหมวดหมู่</div>
            ) : (
              categories.map((category) => (
                <button
                  key={category}
                  className={"tp-cat " + (cat === category ? "active" : "")}
                  onClick={() => setCat(category)}
                >
                  {category}
                </button>
              ))
            )}
          </div>

          <div className="tp-menu-meta">
            {!menuLoading && !menuError ? `${visible.length} เมนู` : null}
          </div>

          <div className="tp-menu-grid">
            {menuLoading ? (
              <div className="tp-empty">⏳ กำลังโหลดเมนู...</div>
            ) : menuError ? (
              <div className="tp-empty tp-empty-error">{menuError || "โหลดเมนูไม่สำเร็จ"}</div>
            ) : visible.length === 0 ? (
              <div className="tp-empty">
                <div className="tp-empty-icon">🔎</div>
                <div className="tp-empty-text">
                  {menuItems.length === 0
                    ? "ยังไม่มีเมนูในระบบ"
                    : qTrimmed
                      ? "ไม่พบเมนูที่ค้นหา"
                      : cat
                        ? `ยังไม่มีเมนูในหมวด ${cat}`
                        : "ยังไม่มีเมนู"}
                </div>
              </div>
            ) : (
              visible.map((m) => {
                const soldOut = m.soldOut || (m.stockTracking && (m.stock ?? 0) <= 0);
                const lowStock = !soldOut && m.stockTracking && m.lowStock && (m.stock ?? 0) <= m.lowStock;
                return (
                  <button
                    key={m.id}
                    className={"tp-menu-card" + (soldOut ? " soldout" : "")}
                    onClick={() => openSheet(m)}
                    disabled={isViewOnly || soldOut}
                  >
                    <div className="tp-menu-card-top">
                      <div className="tp-menu-img">{m.image || "🍽️"}</div>
                      {soldOut ? <span className="tp-pill tp-pill-out">หมด</span> : lowStock ? <span className="tp-pill tp-pill-low">เหลือน้อย</span> : null}
                    </div>
                    <div className="tp-menu-name">{m.name}</div>
                    <div className="tp-menu-card-foot">
                      <span className="tp-menu-cat">{m.category}</span>
                      <span className="tp-menu-price">฿{m.priceInclVat.toFixed(0)}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Center — Order list */}
        <section className="tp-order-pane">
          {viewOnlyPlaceholder ? (
            <div className="tp-banner tp-banner-warn">
              <div className="tp-banner-icon">👁</div>
              <div>
                <div className="tp-banner-title">โหมดดูอย่างเดียว</div>
                <div className="tp-banner-sub">เครื่องนี้ยังไม่มีข้อมูลออเดอร์ของ{statusLabel}นี้ ลองเปิดจากเครื่องหลัก</div>
              </div>
            </div>
          ) : null}

          <div className="tp-order-head">
            <div>
              <div className="tp-order-title">รายการอาหาร</div>
              <div className="tp-order-sub">
                <span>รวม {itemCount} ชิ้น</span>
                {draftCount > 0 ? <span className="tp-dot-orange">• ยังไม่ส่ง {draftCount}</span> : null}
                {sentCount > 0 ? <span className="tp-dot-blue">• ส่งครัวแล้ว {sentCount}</span> : null}
                {servedCount > 0 ? <span className="tp-dot-green">• เสิร์ฟ {servedCount}</span> : null}
              </div>
            </div>
            <div className="tp-order-actions-top">
              <button className="tp-chip-btn" onClick={() => setCustomerOpen(true)} disabled={isViewOnly}>
                {effectiveTicket.customerName ? `👤 ${effectiveTicket.customerName}` : "+ เลือกลูกค้า"}
              </button>
            </div>
          </div>

          <div className="tp-order-list">
            {items.length === 0 ? (
              <div className="tp-order-empty">
                <div className="tp-order-empty-icon">🍜</div>
                <div className="tp-order-empty-title">ยังไม่มีรายการ</div>
                <div className="tp-order-empty-sub">เลือกเมนูด้านซ้ายเพื่อเริ่มเปิดออเดอร์</div>
              </div>
            ) : (
              items.map((it) => {
                const isDraft = it.status === STATUS.DRAFT;
                const lineTotal = it.priceInclVat * it.qty;
                return (
                  <div key={it.id} className={"tp-order-row " + (isDraft ? "draft" : "sent")}>
                    <div className="tp-order-row-mark" />
                    <div className="tp-order-row-main">
                      <div className="tp-order-row-name">
                        <span>{it.name}</span>
                        {isDraft ? (
                          <span className="tp-pill tp-pill-draft">ยังไม่ส่ง</span>
                        ) : it.served ? (
                          <span className="tp-pill tp-pill-served">เสิร์ฟแล้ว</span>
                        ) : (
                          <span className="tp-pill tp-pill-sent">ส่งครัวแล้ว</span>
                        )}
                      </div>
                      {it.modifiers.length || it.note ? (
                        <div className="tp-order-row-sub">
                          {it.modifiers.length ? <span>🌶 {it.modifiers.join(", ")}</span> : null}
                          {it.note ? <span>📝 {it.note}</span> : null}
                        </div>
                      ) : null}
                      <div className="tp-order-row-price">
                        <span>฿{it.priceInclVat.toFixed(2)} × {it.qty}</span>
                        <span className="tp-line-total">฿{lineTotal.toFixed(2)}</span>
                      </div>
                    </div>
                    <div className="tp-order-row-ctrl">
                      {isDraft ? (
                        <>
                          <div className="tp-qty">
                            <button
                              className="tp-qty-btn"
                              onClick={() => actions.changeQtyDraft(it.id, -1)}
                              disabled={isViewOnly || it.qty === 1}
                            >−</button>
                            <div className="tp-qty-val">{it.qty}</div>
                            <button
                              className="tp-qty-btn"
                              onClick={() => actions.changeQtyDraft(it.id, +1)}
                              disabled={isViewOnly}
                            >+</button>
                          </div>
                          <button
                            className="tp-remove-btn"
                            onClick={() => handleRemoveItem(it.id, it.name)}
                            disabled={isViewOnly}
                            aria-label="ลบรายการ"
                          >🗑</button>
                        </>
                      ) : (
                        <button
                          className={"tp-served-btn " + (it.served ? "on" : "")}
                          onClick={() => actions.toggleServed(it.id)}
                          disabled={isViewOnly}
                        >
                          {it.served ? "✓ เสิร์ฟแล้ว" : "เสิร์ฟ"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right — Summary */}
        <aside className="tp-summary-pane">
          <div className="tp-summary-card">
            <div className="tp-summary-head">
              <div className="tp-summary-title">สรุปบิล</div>
              <div className="tp-summary-time">เปิด {formatTime(effectiveTicket.openedAt)}</div>
            </div>

            <div className="tp-summary-rows">
              <div className="tp-summary-row">
                <span>ยอดก่อน VAT</span>
                <span>฿{totals.baseBeforeDiscount.toFixed(2)}</span>
              </div>
              {hasDiscount ? (
                <div className="tp-summary-row tp-discount">
                  <span>ส่วนลด {discountLabel ? `(${discountLabel})` : ""}</span>
                  <span>−฿{totals.discountAmount.toFixed(2)}</span>
                </div>
              ) : null}
              <div className="tp-summary-row">
                <span>VAT ({vatRate}%)</span>
                <span>฿{totals.vat.toFixed(2)}</span>
              </div>
              {serviceChargeRate > 0 ? (
                <div className="tp-summary-row">
                  <span>Service ({serviceChargeRate}%)</span>
                  <span>฿{totals.serviceCharge.toFixed(2)}</span>
                </div>
              ) : null}
            </div>

            <div className="tp-summary-total">
              <div className="tp-summary-total-label">รวมสุทธิ</div>
              <div className="tp-summary-total-value">฿{totals.totalWithService.toFixed(2)}</div>
            </div>
          </div>

          <div className="tp-summary-actions">
            <button className="tp-action" onClick={() => setMoveOpen(true)} disabled={isViewOnly}>
              <span className="tp-action-icon">↔</span>
              <span>ย้าย{statusLabel}</span>
            </button>
            <button
              className="tp-action"
              onClick={() => setDiscountOpen(true)}
              disabled={isViewOnly || !canDiscount}
              title={!canDiscount ? "ไม่มีสิทธิ์ใช้ส่วนลด" : undefined}
            >
              <span className="tp-action-icon">%</span>
              <span>ส่วนลด{hasDiscount ? ` (${discountLabel})` : ""}</span>
              {!canDiscount ? <span className="tp-lock">🔒</span> : null}
            </button>
            <button className="tp-action" onClick={handlePrintInvoice} disabled={isViewOnly}>
              <span className="tp-action-icon">🖨</span>
              <span>พิมพ์ใบแจ้งหนี้</span>
            </button>
          </div>

          <div className="tp-status-actions">
            <div className="tp-status-title">สถานะ{statusLabel}</div>
            <div className="tp-status-grid">
              <button
                className="tp-status-btn tp-status-reserved"
                onClick={() => actions.setTableStatus(tableId, "RESERVED")}
                disabled={isViewOnly}
              >จอง</button>
              <button
                className="tp-status-btn tp-status-billed"
                onClick={handleCheckBill}
                disabled={isViewOnly || items.length === 0}
              >รอเช็กบิล</button>
              <button
                className="tp-status-btn tp-status-clear"
                onClick={handleClearTable}
                disabled={isViewOnly}
              >เคลียร์</button>
            </div>
          </div>
        </aside>
      </div>

      {/* Bottom action bar */}
      <div className="tp-bottom-bar">
        <div className="tp-bottom-total">
          <div className="tp-bottom-total-label">รวมสุทธิ</div>
          <div className="tp-bottom-total-value">฿{totals.totalWithService.toFixed(2)}</div>
        </div>
        <button
          className="tp-bottom-btn tp-bottom-follow"
          onClick={actions.goFollowUp}
          disabled={isViewOnly || sentCount === 0}
        >
          🔔 ตามอาหาร
        </button>
        <button
          className="tp-bottom-btn tp-bottom-fire"
          onClick={actions.fireDraftItems}
          disabled={draftCount === 0 || isViewOnly}
        >
          ⚡ ส่งครัว {draftCount > 0 ? `(${draftCount})` : ""}
        </button>
        <button
          className="tp-bottom-btn tp-bottom-bill"
          onClick={handleCheckBill}
          disabled={isViewOnly || items.length === 0}
        >
          💰 เช็กบิล
        </button>
      </div>

      {/* Add-item sheet */}
      {open && item && (
        <div className="sheet-backdrop" onClick={() => setOpen(false)}>
          <div className="sheet tp-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-header">
              <div>
                <div className="sheet-title">{item.name}</div>
                <div className="muted">ราคา ฿{item.priceInclVat.toFixed(2)}{item.category ? ` • ${item.category}` : ""}</div>
              </div>
              <button className="btn btn-ghost" onClick={() => setOpen(false)}>ปิด</button>
            </div>

            <div className="sheet-body">
              <div className="tp-sheet-qty">
                <button className="tp-qty-btn lg" onClick={() => setQty((x) => Math.max(1, x - 1))} disabled={qty === 1}>−</button>
                <div className="tp-sheet-qty-val">{qty}</div>
                <button className="tp-qty-btn lg" onClick={() => setQty((x) => x + 1)}>+</button>
                <div className="tp-sheet-qty-total">฿{(item.priceInclVat * qty).toFixed(2)}</div>
              </div>

              {modifierGroups.length > 0 ? (
                modifierGroups.map((group) => (
                  <div key={group.id} className="tp-sheet-section">
                    <div className="tp-sheet-section-title">{group.name}</div>
                    <div className="tp-sheet-chips">
                      {group.options.map((opt) => {
                        const label = opt.price ? `${opt.label} (+${opt.price})` : opt.label;
                        return (
                          <button
                            key={`${group.id}:${opt.label}`}
                            className={"tp-chip " + (mods.includes(opt.label) ? "on" : "")}
                            onClick={() => toggle(opt.label)}
                          >{label}</button>
                        );
                      })}
                    </div>
                  </div>
                ))
              ) : (
                <div className="tp-sheet-section">
                  <div className="tp-sheet-section-title">Note ที่ใช้บ่อย</div>
                  <div className="tp-sheet-chips">
                    {fallbackPresets.map((p) => (
                      <button
                        key={p}
                        className={"tp-chip " + (mods.includes(p) ? "on" : "")}
                        onClick={() => toggle(p)}
                      >{p}</button>
                    ))}
                  </div>
                </div>
              )}

              <div className="tp-sheet-section">
                <div className="tp-sheet-section-title">Note เพิ่มเติม</div>
                <textarea
                  className="tp-sheet-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="พิมพ์เพิ่ม เช่น ไม่ใส่หอม, แยกน้ำซุป..."
                  rows={2}
                />
              </div>
            </div>

            <div className="sheet-actions">
              <button className="btn btn-ghost" onClick={() => setOpen(false)}>ยกเลิก</button>
              <button className="btn btn-primary" onClick={add} disabled={isViewOnly}>
                เพิ่มลงออเดอร์ • ฿{(item.priceInclVat * qty).toFixed(2)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move modal */}
      {moveOpen && (
        <div className="modal-backdrop" onClick={() => setMoveOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">ย้าย{statusLabel}</div>
              <button className="btn btn-ghost" onClick={() => setMoveOpen(false)}>ปิด</button>
            </div>
            <div className="modal-body">
              <label className="setting-field">
                <span className="setting-label">ไปที่{statusLabel}หมายเลข</span>
                <input
                  type="text"
                  value={targetTable}
                  onChange={(e) => {
                    setTargetTable(e.target.value);
                    if (moveError) setMoveError("");
                  }}
                  placeholder={`ระบุหมายเลข${statusLabel}`}
                />
              </label>
              <div className="muted">ระบบจะย้ายรายการทั้งหมดไปยัง{statusLabel}ใหม่ทันที</div>
              {moveError ? <div className="form-error">{moveError}</div> : null}
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setMoveOpen(false)}>ยกเลิก</button>
              <button className="btn btn-primary" onClick={confirmMove} disabled={moveSaving}>
                {moveSaving ? "กำลังย้าย..." : "ยืนยันการย้าย"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discount modal */}
      {discountOpen && (
        <div className="modal-backdrop" onClick={() => setDiscountOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">ส่วนลดท้ายบิล</div>
              <button className="btn btn-ghost" onClick={() => setDiscountOpen(false)}>ปิด</button>
            </div>
            <div className="modal-body">
              <label className="setting-field">
                <span className="setting-label">มูลค่าส่วนลด (บาท หรือ %)</span>
                <input
                  type="text"
                  value={discountVal}
                  onChange={(e) => {
                    setDiscountVal(e.target.value);
                    if (discountError) setDiscountError("");
                  }}
                  placeholder="เช่น 10% หรือ 100"
                />
              </label>
              <div className="muted">ยอดก่อนส่วนลด ฿{totals.baseBeforeDiscount.toFixed(2)}</div>
              <div className="muted">ส่วนลดจะถูกนำไปคำนวณท้ายบิลก่อนคิด VAT</div>
              {discountError ? <div className="form-error">{discountError}</div> : null}
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setDiscountOpen(false)}>ยกเลิก</button>
              {hasDiscount ? (
                <button className="btn btn-danger" onClick={clearDiscount}>ล้างส่วนลด</button>
              ) : null}
              <button className="btn btn-primary" onClick={applyDiscount}>บันทึก</button>
            </div>
          </div>
        </div>
      )}

      {/* Customer picker modal */}
      {customerOpen && (
        <div className="modal-backdrop" onClick={() => setCustomerOpen(false)}>
          <div className="modal tp-customer-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">เลือกลูกค้า (CRM)</div>
              <button className="btn btn-ghost" onClick={() => setCustomerOpen(false)}>ปิด</button>
            </div>
            <div className="modal-body">
              <div className="tp-scanner-hint">
                <span className="tp-scanner-pulse" />
                <span>💳 พร้อมรับการสแกนบัตรสมาชิก — หรือพิมพ์ค้นหา/ใส่รหัสบัตร แล้วกด Enter</span>
              </div>
              <input
                type="text"
                value={customerQuery}
                onChange={(e) => setCustomerQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const onlyDigits = customerQuery.trim();
                    if (/^\d{4,}$/.test(onlyDigits)) {
                      const ok = lookupAndLinkByCode(onlyDigits);
                      if (ok) {
                        setCustomerOpen(false);
                        setCustomerQuery("");
                      }
                    } else if (filteredCustomers.length === 1) {
                      pickCustomer(filteredCustomers[0]);
                    }
                  }
                }}
                placeholder="สแกนบัตร / ค้นหาชื่อ-เบอร์โทร / พิมพ์รหัสบัตร..."
                autoFocus
              />
              <div className="tp-customer-list">
                {filteredCustomers.length === 0 ? (
                  <div className="muted tp-customer-empty">ไม่พบลูกค้า — เพิ่มได้ที่ Backoffice → CRM</div>
                ) : (
                  filteredCustomers.map((c) => (
                    <button
                      key={c.id}
                      className={"tp-customer-row" + (effectiveTicket.customerId === c.id ? " active" : "")}
                      onClick={() => pickCustomer(c)}
                    >
                      <div className="tp-customer-row-main">
                        <div className="tp-customer-name">{c.name}</div>
                        <div className="tp-customer-meta">{c.phone} • {c.tier}</div>
                      </div>
                      <div className="tp-customer-code">#{c.code}</div>
                    </button>
                  ))
                )}
              </div>
            </div>
            <div className="modal-foot">
              {effectiveTicket.customerId ? (
                <button className="btn btn-danger" onClick={clearCustomer}>ลบลูกค้าออก</button>
              ) : null}
              <button className="btn btn-ghost" onClick={() => setCustomerOpen(false)}>ปิด</button>
            </div>
          </div>
        </div>
      )}

      {/* Scanner toast */}
      {scanToast ? (
        <div className={"tp-toast tp-toast-" + scanToast.tone} role="status">
          {scanToast.message}
        </div>
      ) : null}

      {/* Print notices stack */}
      {state.printNotices.length > 0 ? (
        <div className="tp-print-stack" role="status">
          {state.printNotices.map((n) => (
            <button
              key={n.id}
              className={"tp-print-pill tp-print-" + n.tone}
              onClick={() => actions.dismissPrintNotice(n.id)}
              title="แตะเพื่อปิด"
            >
              <span>{n.message}</span>
              <span className="tp-print-x">✕</span>
            </button>
          ))}
        </div>
      ) : null}

      {/* Generic confirm dialog */}
      {confirmAction ? (
        <div className="modal-backdrop" onClick={() => setConfirmAction(null)}>
          <div className="modal tp-confirm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">{confirmAction.title}</div>
              <button className="btn btn-ghost" onClick={() => setConfirmAction(null)}>ปิด</button>
            </div>
            <div className="modal-body">
              <div>{confirmAction.message}</div>
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setConfirmAction(null)}>ยกเลิก</button>
              <button
                className={"btn " + (confirmAction.tone === "danger" ? "btn-danger" : "btn-primary")}
                onClick={() => {
                  const fn = confirmAction.onConfirm;
                  setConfirmAction(null);
                  fn();
                }}
              >{confirmAction.confirmLabel}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
