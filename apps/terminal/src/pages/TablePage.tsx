import { useEffect, useMemo, useState } from "react";
import type { Discount, MenuItem, Ticket } from "@pos/shared";
import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import { STATUS } from "../state/types";
import { formatTime, vatAmount, vatBase } from "../utils/helpers";
import { FOOD_PRESETS, DRINK_PRESETS } from "../data/menu";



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

  const menuCountLabel = !menuLoading && !menuError ? `พบ ${visible.length} รายการ` : "";
  const menuEmptyLabel = menuItems.length === 0
    ? "ยังไม่มีเมนูในระบบ"
    : qTrimmed
      ? "ไม่พบเมนูที่ค้นหา"
      : cat
        ? `ยังไม่มีเมนูในหมวด ${cat}`
        : "ยังไม่มีเมนู";

  const totals = useMemo(() => {
    const items = effectiveTicket?.items ?? [];
    const totalInclVat = items.reduce((sum, it) => sum + it.priceInclVat * it.qty, 0);
    const factor = 1 + vatRate / 100;
    const baseBeforeDiscount = +(totalInclVat / factor).toFixed(2);
    const discountAmount = +calcDiscountAmount(effectiveTicket?.discount, baseBeforeDiscount).toFixed(2);
    const baseAfterDiscount = +Math.max(0, baseBeforeDiscount - discountAmount).toFixed(2);
    const vat = +(baseAfterDiscount * (vatRate / 100)).toFixed(2);
    const serviceCharge = +(baseAfterDiscount * (serviceChargeRate / 100)).toFixed(2);
    const totalWithService = +(baseAfterDiscount + vat + serviceCharge).toFixed(2);
    return { totalInclVat, baseBeforeDiscount, baseAfterDiscount, discountAmount, vat, serviceCharge, totalWithService };
  }, [effectiveTicket, vatRate, serviceChargeRate]);

  const items = effectiveTicket?.items ?? [];
  const draftCount = items.filter((x) => x.status === STATUS.DRAFT).length;
  const sentCount = items.filter((x) => x.status === STATUS.SENT).length;
  const itemCount = items.reduce((sum, it) => sum + it.qty, 0);
  const discountLabel = formatDiscountLabel(effectiveTicket?.discount);
  const hasDiscount = Boolean(effectiveTicket?.discount);
  const discountDisplay = totals.discountAmount > 0 ? `-${totals.discountAmount.toFixed(2)}` : "0.00";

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

  return (
    <div className="app-shell has-bottom-bar">
      <Topbar
        title={`${orderLabel} ${tableId}`}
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

      <div className="workspace three-col table-layout">
        <aside className="sidebar menu-pane">
          <div className="card">
            <div className="section-head">
              <div className="section-title">สั่งเมนู</div>
              {menuCountLabel ? <div className="section-meta">{menuCountLabel}</div> : null}
            </div>
            <div className="stack">
              <div className="menu-top-actions">
                <input
                  className="search-input"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="ค้นหาเมนู..."
                />
                {qTrimmed ? (
                  <button className="btn btn-ghost" onClick={() => setQ("")}>ล้าง</button>
                ) : null}
              </div>
              <div className="chip-row">
                {categories.length === 0 ? (
                  <div className="muted">ยังไม่มีหมวดหมู่</div>
                ) : (
                  categories.map((category) => (
                    <button
                      key={category}
                      className={"chip " + (cat === category ? "active" : "")}
                      onClick={() => setCat(category)}
                    >
                      {category}
                    </button>
                  ))
                )}
              </div>
            </div>

            <div className="menu-grid">
              {menuLoading ? (
                <div className="muted">กำลังโหลดเมนู...</div>
              ) : menuError ? (
                <div className="muted">{menuError || "โหลดเมนูไม่สำเร็จ"}</div>
              ) : visible.length === 0 ? (
                <div className="muted">{menuEmptyLabel}</div>
              ) : (
                visible.map((m) => {
                  const soldOut = m.soldOut || (m.stockTracking && (m.stock ?? 0) <= 0);
                  return (
                    <button
                      key={m.id}
                      className="menu-item"
                      onClick={() => openSheet(m)}
                      disabled={isViewOnly || soldOut}
                    >
                      <div className="menu-name">{m.name}</div>
                      <div className="menu-meta">
                        <div className="menu-meta-left">
                          <span className="status-pill">{m.category}</span>
                          {soldOut ? <span className="status-pill status-reserved">หมด</span> : null}
                        </div>
                        <span className="menu-price">{m.priceInclVat.toFixed(0)}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        <section className="content order-pane">
          {viewOnlyPlaceholder ? (
            <div className="card">
              <div className="section-title">โหมดดูอย่างเดียว</div>
              <div className="muted">เครื่องนี้ยังไม่มีข้อมูลออเดอร์ของ{statusLabel}นี้ ลองเปิดจากเครื่องหลัก</div>
            </div>
          ) : null}
          <div className="card">
            <div className="section-head">
              <div className="section-title">รายการอาหาร</div>
              <div className="section-meta">รวม {itemCount} รายการ</div>
            </div>
            {items.length === 0 ? (
              <div className="muted">ยังไม่มีรายการ เลือกเมนูด้านซ้ายเพื่อเริ่ม</div>
            ) : (
              <div className="stack">
                {items.map((it) => (
                  <div key={it.id} className="order-row">
                    <div className="order-main">
                      <div className="order-title">
                        <span>{it.name}</span>
                        <span className="qty-pill">x{it.qty}</span>
                        <span className="status-pill">{it.modifiers.length ? it.modifiers.join(", ") : it.name}</span>
                        {it.status === STATUS.DRAFT ? (
                          <span className="status-pill draft">ยังไม่ส่ง</span>
                        ) : (
                          <span className="status-pill sent">ส่งแล้ว</span>
                        )}
                      </div>
                      <div className="order-sub">
                        {[it.modifiers.length ? it.modifiers.join(", ") : "", it.note].filter(Boolean).join(" • ") || "—"}
                      </div>
                      <div className="order-sub muted">
                        ราคา {it.priceInclVat.toFixed(2)} (ฐาน {vatBase(it.priceInclVat, vatRate).toFixed(2)} / VAT {vatAmount(it.priceInclVat, vatRate).toFixed(2)})
                      </div>
                    </div>

                    <div className="order-actions">
                      {it.status === STATUS.DRAFT ? (
                        <div className="qty-stepper">
                          <button
                            className="btn btn-ghost"
                            onClick={() => actions.changeQtyDraft(it.id, -1)}
                            disabled={isViewOnly || it.qty === 1}
                          >
                            -
                          </button>
                          <div className="qty-value">{it.qty}</div>
                          <button className="btn btn-ghost" onClick={() => actions.changeQtyDraft(it.id, +1)} disabled={isViewOnly}>+</button>
                        </div>
                      ) : (
                        <button
                          className={"toggle-btn " + (it.served ? "on" : "")}
                          onClick={() => actions.toggleServed(it.id)}
                          disabled={isViewOnly}
                        >
                          {it.served ? "เสิร์ฟแล้ว" : "ยังไม่เสิร์ฟ"}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <aside className="cart summary-pane">
          <div className="card">
            <div className="section-head">
              <div className="section-title">สรุปบิล</div>
              <div className="section-meta">{itemCount} รายการ</div>
            </div>
            <div className="summary-grid">
              <div>
                <div className="muted">เปิดเมื่อ</div>
                <div className="summary-value">{formatTime(effectiveTicket.openedAt)}</div>
              </div>
              {hasDiscount ? (
                <div>
                  <div className="muted">ยอดก่อนส่วนลด</div>
                  <div className="summary-value">{totals.baseBeforeDiscount.toFixed(2)}</div>
                </div>
              ) : null}
              {hasDiscount ? (
                <div>
                  <div className="muted">ส่วนลด{discountLabel ? ` (${discountLabel})` : ""}</div>
                  <div className="summary-value">{discountDisplay}</div>
                </div>
              ) : null}
              <div>
                <div className="muted">{hasDiscount ? "ยอดหลังส่วนลด" : "ฐานคิด VAT"}</div>
                <div className="summary-value">{totals.baseAfterDiscount.toFixed(2)}</div>
              </div>
              <div>
                <div className="muted">VAT ({vatRate}%)</div>
                <div className="summary-value">{totals.vat.toFixed(2)}</div>
              </div>
              {serviceChargeRate > 0 ? (
                <div>
                  <div className="muted">Service ({serviceChargeRate}%)</div>
                  <div className="summary-value">{totals.serviceCharge.toFixed(2)}</div>
                </div>
              ) : null}
              <div>
                <div className="muted">ยังไม่ส่ง</div>
                <div className="summary-value">{draftCount}</div>
              </div>
              <div>
                <div className="muted">ส่งแล้ว</div>
                <div className="summary-value">{sentCount}</div>
              </div>
            </div>
            <div className="summary-total">
              <div className="summary-total-label">รวมสุทธิ</div>
              <div className="summary-total-value">{totals.totalWithService.toFixed(2)}</div>
            </div>
          </div>

          <div className="card">
            <div className="section-title">จัดการออเดอร์</div>
            <div className="stack">
              <button className="btn btn-ghost" onClick={() => setMoveOpen(true)} disabled={isViewOnly}>ย้าย{statusLabel}</button>
              <button className="btn btn-ghost" onClick={() => setDiscountOpen(true)} disabled={isViewOnly}>
                ส่วนลด{hasDiscount ? ` (${discountLabel})` : ""}
              </button>
              <button className="btn btn-ghost" onClick={() => alert("พิมพ์ใบแจ้งหนี้แล้ว")} disabled={isViewOnly}>พิมพ์ใบแจ้งหนี้</button>
            </div>
          </div>

          <div className="card">
            <div className="section-title">ตั้งสถานะ{statusLabel}</div>
            <div className="stack">
              <button className="btn btn-ghost" onClick={() => actions.setTableStatus(tableId, "RESERVED")} disabled={isViewOnly}>จอง{statusLabel}</button>
              <button className="btn btn-ghost" onClick={() => actions.setTableStatus(tableId, "BILLED")} disabled={isViewOnly}>รอเช็กบิล</button>
              <button className="btn btn-ghost" onClick={() => actions.setTableStatus(tableId, "AVAILABLE")} disabled={isViewOnly}>เคลียร์{statusLabel}</button>
            </div>
          </div>
        </aside>
      </div>

      <div className="bottom-bar">
        <button className="btn btn-primary" onClick={actions.fireDraftItems} disabled={draftCount === 0 || isViewOnly}>
          ส่งครัว ({draftCount})
        </button>
        <button className="btn btn-ghost" onClick={actions.goFollowUp} disabled={isViewOnly}>ตามอาหาร</button>
        <button className="btn btn-danger" onClick={() => actions.setTableStatus(tableId, "BILLED")} disabled={isViewOnly}>เช็กบิล</button>
      </div>

      {open && item && (
        <div className="sheet-backdrop" onClick={() => setOpen(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-header">
              <div>
                <div className="sheet-title">{item.name}</div>
                <div className="muted">ราคา: {item.priceInclVat.toFixed(2)}</div>
              </div>
              <button className="btn btn-ghost" onClick={() => setOpen(false)}>ปิด</button>
            </div>

            <div className="sheet-body">
              <div className="qty-stepper">
                <button className="btn btn-ghost" onClick={() => setQty((x) => Math.max(1, x - 1))} disabled={qty === 1}>-</button>
                <div className="qty-value">{qty}</div>
                <button className="btn btn-ghost" onClick={() => setQty((x) => x + 1)}>+</button>
                <div className="muted">ราคา {(item.priceInclVat * qty).toFixed(2)} (รวม VAT)</div>
              </div>

              <div className="mods">
                <div className="section-title">Preset Notes</div>
                <div className="chips">
                  {(item.category.toLowerCase().includes("drink") || item.category.toLowerCase().includes("เครื่องดื่ม") ? DRINK_PRESETS : FOOD_PRESETS).map((p) => (
                    <button key={p} className={"chip-btn " + (mods.includes(p) ? "on" : "")} onClick={() => toggle(p)}>
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="note">
                <div className="section-title">Note เพิ่มเติม</div>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="พิมพ์เพิ่ม เช่น ไม่ใส่หอม, แยกน้ำซุป..." />
              </div>
            </div>

            <div className="sheet-actions">
              <button className="btn btn-primary" onClick={add} disabled={isViewOnly}>เพิ่มลงออเดอร์</button>
            </div>
          </div>
        </div>
      )}

      {moveOpen && (
        <div className="modal-backdrop" onClick={() => setMoveOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">ย้าย{statusLabel}</div>
              <button className="btn btn-ghost" onClick={() => setMoveOpen(false)}>ปิด</button>
            </div>
            <div className="modal-body">
              <div className="stack">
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

      {discountOpen && (
        <div className="modal-backdrop" onClick={() => setDiscountOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">ส่วนลดท้ายบิล</div>
              <button className="btn btn-ghost" onClick={() => setDiscountOpen(false)}>ปิด</button>
            </div>
            <div className="modal-body">
              <div className="stack">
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
                <div className="muted">ยอดก่อนส่วนลด {totals.baseBeforeDiscount.toFixed(2)} บาท</div>
                <div className="muted">
                  ส่วนลดจะถูกนำไปคำนวณท้ายบิลก่อนคิด VAT
                </div>
                {discountError ? <div className="form-error">{discountError}</div> : null}
              </div>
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
    </div>
  );
}
