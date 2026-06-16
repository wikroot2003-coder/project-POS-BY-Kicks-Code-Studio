import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import { KOT_TYPE } from "../state/types";
import { formatTime } from "../utils/helpers";



export default function KotPreviewPage() {
  const { state, actions } = useApp();
  const kots = state.kotHistory.filter((k) => state.previewKotIds.includes(k.id));
  const orderLabel = state.orderMode === "TAKEAWAY" ? "ออเดอร์ห่อ" : "โต๊ะ";

  return (
    <div className="app-shell">
      <Topbar title="KOT Preview" right={<button className="btn btn-ghost" onClick={actions.goTable}>กลับ{orderLabel}</button>} />

      <div className="workspace two-col">
        <section className="content">
          {kots.length === 0 ? (
            <div className="card muted">ไม่มีใบพิมพ์</div>
          ) : (
            <div className="receipt-grid">
              {kots.map((k) => (
                <div key={k.id} className="receipt">
                  <div className="receipt-head">
                    <div className="receipt-station">{k.printerId}</div>
                    <div className="muted">{k.type === KOT_TYPE.FOLLOW_UP ? "FOLLOW UP / ตามอาหาร" : "KOT / ออเดอร์ใหม่"}</div>
                    <div className="muted">{orderLabel} {k.tableId} (Zone {k.zone}) • {formatTime(k.createdAt)} • Seq #{k.seq}</div>
                  </div>

                  <div className="receipt-lines">
                    {k.lines.map((ln, idx) => (
                      <div key={idx} className="receipt-line">
                        <div><b>{ln.qty}×</b> {ln.name}</div>
                        <div className="muted">{ln.modifiers.length ? ln.modifiers.join(", ") : "—"} {ln.note ? ` • ${ln.note}` : ""}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <aside className="sidebar">
          <div className="card">
            <div className="section-title">สรุปใบพิมพ์</div>
            <div className="summary-grid">
              <div>
                <div className="muted">จำนวนใบ</div>
                <div className="summary-value">{kots.length}</div>
              </div>
              <div>
                <div className="muted">ล่าสุด</div>
                <div className="summary-value">{kots[0] ? formatTime(kots[0].createdAt) : "-"}</div>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
