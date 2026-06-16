import { useEffect, useMemo, useState } from "react";
import type { MenuItem } from "@pos/shared";
import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import { FOOD_PRESETS, DRINK_PRESETS } from "../data/menu";
import { STATUS } from "../state/types";



export default function MenuPage() {
  const { state, actions } = useApp();
  const menuItems = state.menuItems;
  const categories = state.menuCategories;
  const menuLoading = state.menuLoading;
  const menuError = state.menuError;
  const [cat, setCat] = useState<string>("");
  const [q, setQ] = useState("");
  const isViewOnly = state.viewOnly;

  const tableId = state.activeTable;
  const ticket = tableId ? state.tickets[tableId] : undefined;
  const isTakeaway = state.orderMode === "TAKEAWAY";
  const orderLabel = isTakeaway ? "ออเดอร์ห่อ" : "โต๊ะ";
  const orderTitle = isTakeaway ? "ออเดอร์ห่อ" : "ออเดอร์โต๊ะ";
  const mapLabel = isTakeaway ? "ผังห่อ" : "ผังโต๊ะ";

  // modal state local
  const [open, setOpen] = useState(false);
  const [item, setItem] = useState<MenuItem | null>(null);
  const [qty, setQty] = useState(1);
  const [mods, setMods] = useState<string[]>([]);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!categories.length) {
      if (cat) setCat("");
      return;
    }
    if (!cat || !categories.includes(cat)) {
      setCat(categories[0]);
    }
  }, [cat, categories]);

  const visible = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return menuItems.filter((m) => (!cat || m.category === cat) && (!qq || m.name.toLowerCase().includes(qq)));
  }, [cat, menuItems, q]);

  const cartItems = ticket?.items ?? [];
  const draftItems = cartItems.filter((it) => it.status === STATUS.DRAFT);
  const total = cartItems.reduce((sum, it) => sum + it.priceInclVat * it.qty, 0);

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

  if (!tableId || !ticket) {
    return (
      <div className="app-shell">
        <Topbar title="รับออเดอร์" right={<button className="btn btn-ghost" onClick={actions.goOrderMap}>ไปที่{mapLabel}</button>} />
        <div className="workspace">
          <div className="card">
            <div className="section-title">ต้องเลือก{orderLabel}ก่อนรับออเดอร์</div>
            <button className="btn btn-primary" onClick={actions.goOrderMap}>กลับไป{mapLabel}</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <Topbar
        title="รับออเดอร์"
        right={
          <div className="menu-top-actions">
            <button className="btn btn-ghost" onClick={actions.goOrderMap}>{orderLabel} {tableId}</button>
            <input
              className="search-input"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ค้นหาเมนู..."
            />
          </div>
        }
      />

      <div className="workspace three-col">
        <aside className="sidebar">
          <div className="card">
            <div className="section-title">หมวดอาหาร</div>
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
        </aside>

        <section className="content">
          <div className="menu-grid">
            {menuLoading ? (
              <div className="muted">กำลังโหลดเมนู...</div>
            ) : menuError ? (
              <div className="muted">{menuError}</div>
            ) : visible.length === 0 ? (
              <div className="muted">ยังไม่มีเมนู</div>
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
                      <span className="status-pill">{m.category}</span>
                      <span className="menu-price">{m.priceInclVat.toFixed(0)}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <aside className="cart">
          <div className="card">
            <div className="section-title">{orderTitle} {tableId}</div>

            {cartItems.length === 0 ? (
              <div className="muted">ยังไม่มีรายการ</div>
            ) : (
              <div className="cart-list">
                {cartItems.map((it) => (
                  <div key={it.id} className="cart-line">
                    <div>
                      <div className="cart-title">{it.name}</div>
                      <div className="cart-sub">{it.modifiers.length ? it.modifiers.join(", ") : "—"} • {it.status === STATUS.DRAFT ? "Draft" : "Sent"}</div>
                    </div>
                    <div className="cart-controls">
                      <button
                        className="qty-btn"
                        onClick={() => actions.changeQtyDraft(it.id, -1)}
                        disabled={it.status !== STATUS.DRAFT || isViewOnly}
                      >
                        −
                      </button>
                      <div className="qty-value">{it.qty}</div>
                      <button
                        className="qty-btn"
                        onClick={() => actions.changeQtyDraft(it.id, +1)}
                        disabled={it.status !== STATUS.DRAFT || isViewOnly}
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="cart-total">
              <span>รวม</span>
              <span>{total.toFixed(2)}</span>
            </div>

            <div className="stack">
              <button className="btn btn-primary" onClick={actions.fireDraftItems} disabled={draftItems.length === 0 || isViewOnly}>
                FIRE ส่งครัว ({draftItems.length})
              </button>
              <button className="btn btn-ghost" onClick={actions.goTable}>กลับ{orderLabel}</button>
            </div>
          </div>
        </aside>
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
                <button className="btn btn-ghost" onClick={() => setQty((x) => Math.max(1, x - 1))}>−</button>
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
    </div>
  );
}

