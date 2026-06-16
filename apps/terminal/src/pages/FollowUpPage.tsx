import { useMemo, useState } from "react";
import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import { STATUS } from "../state/types";

export default function FollowUpPage() {
  const { state, actions } = useApp();
  const tableId = state.activeTable;
  const ticket = tableId ? state.tickets[tableId] : undefined;
  const orderLabel = state.orderMode === "TAKEAWAY" ? "ออเดอร์ห่อ" : "โต๊ะ";

  const pending = useMemo(() => {
    if (!ticket) return [];
    return ticket.items.filter((it) => it.status === STATUS.SENT && !it.served);
  }, [ticket]);

  const [sel, setSel] = useState<Record<string, boolean>>(() => {
    const m: Record<string, boolean> = {};
    for (const it of pending) m[it.id] = true;
    return m;
  });

  if (pending.length && Object.keys(sel).length === 0) {
    const m: Record<string, boolean> = {};
    for (const it of pending) m[it.id] = true;
    setSel(m);
  }

  return (
    <div className="app-shell">
      <Topbar
        title="ตามอาหาร (Fire/Remind)"
        right={<button className="btn btn-ghost" onClick={actions.goTable}>กลับ{orderLabel}</button>}
      />

      <div className="workspace two-col">
        <aside className="sidebar">
          <div className="card">
            <div className="section-title">สรุปรายการ</div>
            <div className="summary-grid">
              <div>
                <div className="muted">{orderLabel}</div>
                <div className="summary-value">{tableId ?? "-"}</div>
              </div>
              <div>
                <div className="muted">รายการค้าง</div>
                <div className="summary-value">{pending.length}</div>
              </div>
            </div>

            <div className="stack">
              <button className="btn btn-ghost" onClick={() => {
                const m: Record<string, boolean> = {};
                for (const it of pending) m[it.id] = true;
                setSel(m);
              }}>เลือกทั้งหมด</button>

              <button className="btn btn-ghost" onClick={() => {
                const m: Record<string, boolean> = {};
                for (const it of pending) m[it.id] = false;
                setSel(m);
              }}>ไม่เลือกเลย</button>

              <button className="btn btn-primary" onClick={() => {
                const ids = pending.filter((it) => sel[it.id]).map((it) => it.id);
                actions.createFollowUpKots(ids);
              }}>พิมพ์ใบตาม</button>
            </div>
          </div>
        </aside>

        <section className="content">
          <div className="card">
            <div className="section-title">เลือกรายการที่จะตาม</div>
            {pending.length === 0 ? (
              <div className="muted">ไม่มีรายการค้าง</div>
            ) : (
              <div className="checklist">
                {pending.map((it) => (
                  <label key={it.id} className="check-row">
                    <input
                      type="checkbox"
                      checked={!!sel[it.id]}
                      onChange={(e) => setSel((p) => ({ ...p, [it.id]: e.target.checked }))}
                    />
                    <div>
                      <div className="check-title">{it.name} × {it.qty}</div>
                      <div className="check-sub">{it.modifiers.length ? it.modifiers.join(", ") : "—"} {it.note ? ` • ${it.note}` : ""}</div>
                    </div>
                  </label>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
