import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  StockMovement,
  StockMovementType,
  StockSnapshotItem
} from "@pos/shared";
import { STOCK_WASTE_REASONS } from "@pos/shared";
import {
  getStockMovements,
  getStockSnapshot,
  recordStockMovement
} from "../../../utils/stockApi";
import type { StockSnapshotKpi } from "../../../utils/stockApi";
import { downloadCsv, movementsToCsvRows, printMovements, printSnapshot, snapshotToCsvRows } from "../utils/stockExport";
import type { StockTab } from "../types";

const TAB_LABEL: Record<StockTab, string> = {
  overview: "ภาพรวม",
  receive: "รับเข้า",
  waste: "ของเสีย",
  count: "นับสต็อก",
  reports: "รายงาน"
};

const TYPE_LABEL: Record<StockMovementType, string> = {
  receive: "รับเข้า",
  waste: "ของเสีย",
  count: "นับสต็อก",
  adjust: "ปรับปรุง",
  sale: "ขาย",
  transfer: "โอน"
};

const TYPE_TONE: Record<StockMovementType, string> = {
  receive: "bo-sv-tag-ok",
  waste: "bo-sv-tag-bad",
  count: "bo-sv-tag-info",
  adjust: "bo-sv-tag-warn",
  sale: "bo-sv-tag-muted",
  transfer: "bo-sv-tag-muted"
};

const STATUS_LABEL: Record<StockSnapshotItem["status"], { label: string; tone: string }> = {
  in_stock: { label: "พร้อมขาย", tone: "ok" },
  low_stock: { label: "ใกล้หมด", tone: "warn" },
  sold_out: { label: "หมด", tone: "bad" },
  not_tracking: { label: "ไม่ตัด", tone: "muted" }
};

function todayDateStr(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatDateTime(ts: number) {
  return new Date(ts).toLocaleString("th-TH", { hour12: false });
}

type StockViewProps = {
  performedBy: string;
  canAdjust: boolean;
};

export default function StockView({ performedBy, canAdjust }: StockViewProps) {
  const [tab, setTab] = useState<StockTab>("overview");
  const [items, setItems] = useState<StockSnapshotItem[]>([]);
  const [kpi, setKpi] = useState<StockSnapshotKpi | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [searchOverview, setSearchOverview] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | StockSnapshotItem["status"]>("all");

  const [reportFrom, setReportFrom] = useState(todayDateStr(-6));
  const [reportTo, setReportTo] = useState(todayDateStr(0));
  const [reportType, setReportType] = useState<"all" | StockMovementType>("all");
  const [reportMenuId, setReportMenuId] = useState<string>("");

  const [countDraft, setCountDraft] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    const [snap, mov] = await Promise.all([
      getStockSnapshot(),
      getStockMovements({ limit: 1000 })
    ]);
    if (snap.ok) {
      setItems(snap.data.items);
      setKpi(snap.data.kpi);
    } else {
      setError(snap.error);
    }
    if (mov.ok) {
      setMovements(mov.data.movements);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const trackedItems = useMemo(() => items.filter((i) => i.stockTracking), [items]);

  const filteredOverview = useMemo(() => {
    const q = searchOverview.trim().toLowerCase();
    return trackedItems.filter((i) => {
      if (statusFilter !== "all" && i.status !== statusFilter) return false;
      if (q && !i.menuName.toLowerCase().includes(q) && !i.category.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [trackedItems, searchOverview, statusFilter]);

  const filteredMovements = useMemo(() => {
    const fromTs = reportFrom ? new Date(reportFrom + "T00:00:00").getTime() : 0;
    const toTs = reportTo ? new Date(reportTo + "T23:59:59").getTime() : Number.MAX_SAFE_INTEGER;
    return movements.filter((m) => {
      if (m.performedAt < fromTs || m.performedAt > toTs) return false;
      if (reportType !== "all" && m.type !== reportType) return false;
      if (reportMenuId && m.menuId !== reportMenuId) return false;
      return true;
    });
  }, [movements, reportFrom, reportTo, reportType, reportMenuId]);

  const todayWaste = useMemo(() => {
    const t0 = new Date();
    t0.setHours(0, 0, 0, 0);
    return movements.filter((m) => m.type === "waste" && m.performedAt >= t0.getTime());
  }, [movements]);

  const todayReceive = useMemo(() => {
    const t0 = new Date();
    t0.setHours(0, 0, 0, 0);
    return movements.filter((m) => m.type === "receive" && m.performedAt >= t0.getTime());
  }, [movements]);

  async function submitMovement(payload: Parameters<typeof recordStockMovement>[0]) {
    if (!canAdjust) {
      alert("คุณไม่มีสิทธิ์ปรับสต็อก (ต้องการ permission: stock_adjust)");
      return false;
    }
    const res = await recordStockMovement({ ...payload, performedBy });
    if (!res.ok) {
      alert(`บันทึกไม่สำเร็จ: ${res.error}`);
      return false;
    }
    await refresh();
    return true;
  }

  return (
    <section className="bo-panel bo-stock-panel">
      <div className="bo-panel-header">
        <div>
          <div className="bo-panel-title">สต็อก (Stock Management)</div>
          <div className="bo-panel-sub">นับสต็อก รับเข้า บันทึกของเสีย และพิมพ์รายงาน</div>
        </div>
        <div className="bo-panel-actions">
          <button type="button" className="bo-btn ghost" onClick={() => void refresh()} disabled={loading}>
            🔄 รีเฟรช
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="bo-stock-kpis">
        <div className="bo-stock-kpi"><div className="bo-stock-kpi-label">มูลค่าสต็อก</div><div className="bo-stock-kpi-value">฿{(kpi?.inventoryValue ?? 0).toLocaleString("th-TH", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</div></div>
        <div className="bo-stock-kpi warn"><div className="bo-stock-kpi-label">ต้องสั่งซื้อ</div><div className="bo-stock-kpi-value">{kpi?.reorderCount ?? "-"}</div></div>
        <div className="bo-stock-kpi bad"><div className="bo-stock-kpi-label">หมด</div><div className="bo-stock-kpi-value">{kpi?.soldOut ?? "-"}</div></div>
        <div className="bo-stock-kpi"><div className="bo-stock-kpi-label">ขายวันนี้</div><div className="bo-stock-kpi-value">{kpi?.soldToday ?? 0}</div></div>
        <div className="bo-stock-kpi"><div className="bo-stock-kpi-label">รับวันนี้</div><div className="bo-stock-kpi-value">+{kpi?.receivedToday ?? 0}</div></div>
        <div className="bo-stock-kpi bad"><div className="bo-stock-kpi-label">ของเสีย (มูลค่า)</div><div className="bo-stock-kpi-value">฿{(kpi?.wasteValueToday ?? 0).toLocaleString("th-TH", { maximumFractionDigits: 0 })}</div></div>
      </div>

      {error ? <div className="bo-form-error">{error}</div> : null}

      <div className="bo-stock-tabs">
        {(Object.keys(TAB_LABEL) as StockTab[]).map((t) => (
          <button
            key={t}
            type="button"
            className={"bo-stock-tab " + (tab === t ? "active" : "")}
            onClick={() => setTab(t)}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>

      {tab === "overview" ? (
        <OverviewTab
          items={filteredOverview}
          reorderItems={trackedItems.filter((i) => i.needsReorder)}
          search={searchOverview}
          onSearchChange={setSearchOverview}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          onExportCsv={() => downloadCsv(`stock-snapshot-${todayDateStr()}.csv`, snapshotToCsvRows(trackedItems))}
          onPrint={() => printSnapshot(trackedItems)}
        />
      ) : tab === "receive" ? (
        <ReceiveTab
          items={trackedItems}
          todayReceive={todayReceive}
          onSubmit={submitMovement}
        />
      ) : tab === "waste" ? (
        <WasteTab
          items={trackedItems}
          todayWaste={todayWaste}
          onSubmit={submitMovement}
        />
      ) : tab === "count" ? (
        <CountTab
          items={trackedItems}
          draft={countDraft}
          onDraftChange={setCountDraft}
          onSubmit={async (menuId, counted) => {
            const ok = await submitMovement({ menuId, type: "count", qty: counted });
            if (ok) {
              setCountDraft((d) => {
                const next = { ...d };
                delete next[menuId];
                return next;
              });
            }
            return ok;
          }}
          onPrint={() => printSnapshot(trackedItems)}
        />
      ) : tab === "reports" ? (
        <ReportsTab
          allItems={trackedItems}
          movements={filteredMovements}
          totalMovements={movements.length}
          from={reportFrom}
          to={reportTo}
          type={reportType}
          menuId={reportMenuId}
          onFromChange={setReportFrom}
          onToChange={setReportTo}
          onTypeChange={setReportType}
          onMenuIdChange={setReportMenuId}
          onExportCsv={() =>
            downloadCsv(
              `stock-movements-${reportFrom}_${reportTo}.csv`,
              movementsToCsvRows(filteredMovements)
            )
          }
          onPrint={() => printMovements(filteredMovements)}
        />
      ) : null}
    </section>
  );
}

/* ---------------- Sub-tabs ---------------- */

function OverviewTab({
  items,
  reorderItems,
  search,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  onExportCsv,
  onPrint
}: {
  items: StockSnapshotItem[];
  reorderItems: StockSnapshotItem[];
  search: string;
  onSearchChange: (q: string) => void;
  statusFilter: "all" | StockSnapshotItem["status"];
  onStatusFilterChange: (s: "all" | StockSnapshotItem["status"]) => void;
  onExportCsv: () => void;
  onPrint: () => void;
}) {
  return (
    <div className="bo-stock-content">
      {reorderItems.length > 0 ? (
        <div className="bo-stock-reorder">
          <div className="bo-stock-reorder-head">
            <span className="bo-stock-reorder-icon">⚠</span>
            <span>ต้องสั่งซื้อเพิ่ม {reorderItems.length} รายการ (ต่ำกว่าจุดสั่งซื้อ)</span>
          </div>
          <div className="bo-stock-reorder-chips">
            {reorderItems.slice(0, 12).map((it) => (
              <span key={it.menuId} className="bo-stock-reorder-chip">
                {it.menuName} <b>{it.stock}</b>/{it.lowStock}
              </span>
            ))}
            {reorderItems.length > 12 ? <span className="bo-stock-reorder-chip">+{reorderItems.length - 12}</span> : null}
          </div>
        </div>
      ) : null}
      <div className="bo-stock-toolbar">
        <input
          type="text"
          className="bo-stock-search"
          placeholder="ค้นหาเมนู / หมวด..."
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
        <div className="bo-stock-filters">
          {(["all", "in_stock", "low_stock", "sold_out"] as const).map((s) => (
            <button
              key={s}
              type="button"
              className={"bo-stock-filter " + (statusFilter === s ? "active" : "")}
              onClick={() => onStatusFilterChange(s)}
            >
              {s === "all" ? "ทั้งหมด" : STATUS_LABEL[s]?.label}
            </button>
          ))}
        </div>
        <div className="bo-stock-toolbar-actions">
          <button type="button" className="bo-btn ghost" onClick={onExportCsv}>📥 CSV</button>
          <button type="button" className="bo-btn" onClick={onPrint}>🖨 พิมพ์ใบนับ</button>
        </div>
      </div>

      <div className="bo-table-wrap">
        <table className="bo-table">
          <thead>
            <tr>
              <th>เมนู</th>
              <th className="bo-right">คงเหลือ</th>
              <th className="bo-right">เตือนต่ำ</th>
              <th className="bo-right">ต้นทุน/หน่วย</th>
              <th className="bo-right">มูลค่า</th>
              <th className="bo-center">สถานะ</th>
              <th className="bo-center">ขายวันนี้</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr><td colSpan={7} className="bo-empty">ไม่พบรายการ</td></tr>
            ) : items.map((it) => {
              const meta = STATUS_LABEL[it.status];
              return (
                <tr key={it.menuId}>
                  <td><div className="bo-product-name">{it.menuName}</div><div className="bo-product-sub">{it.category}</div></td>
                  <td className="bo-right" style={{ fontWeight: 700 }}>{it.stock}</td>
                  <td className="bo-right">{it.lowStock || "-"}</td>
                  <td className="bo-right">{it.unitCost > 0 ? `฿${it.unitCost.toFixed(2)}` : "-"}</td>
                  <td className="bo-right">{it.stockValue > 0 ? `฿${it.stockValue.toLocaleString("th-TH", { maximumFractionDigits: 0 })}` : "-"}</td>
                  <td className="bo-center"><span className={`bo-sv-tag bo-sv-tag-${meta.tone}`}>{meta.label}</span></td>
                  <td className="bo-center">{it.soldTodayQty}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReceiveTab({
  items,
  todayReceive,
  onSubmit
}: {
  items: StockSnapshotItem[];
  todayReceive: StockMovement[];
  onSubmit: (p: { menuId: string; type: StockMovementType; qty: number; reason?: string; reference?: string; unitCost?: number }) => Promise<boolean>;
}) {
  const [menuId, setMenuId] = useState("");
  const [qty, setQty] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [reference, setReference] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit() {
    const qtyNum = Number(qty);
    if (!menuId || !Number.isFinite(qtyNum) || qtyNum <= 0) {
      alert("กรุณาเลือกเมนูและกรอกจำนวน");
      return;
    }
    setSubmitting(true);
    const ok = await onSubmit({
      menuId,
      type: "receive",
      qty: qtyNum,
      reference: reference.trim() || undefined,
      unitCost: unitCost ? Number(unitCost) : undefined
    });
    setSubmitting(false);
    if (ok) {
      setQty("");
      setUnitCost("");
      setReference("");
    }
  }

  return (
    <div className="bo-stock-content">
      <div className="bo-stock-form">
        <div className="bo-stock-form-title">📦 รับสินค้าเข้าสต็อก</div>
        <div className="bo-form-row">
          <div className="bo-form-group">
            <label>เมนู / สินค้า</label>
            <select value={menuId} onChange={(e) => setMenuId(e.target.value)}>
              <option value="">— เลือกเมนู —</option>
              {items.map((it) => (
                <option key={it.menuId} value={it.menuId}>
                  {it.menuName} (คงเหลือ {it.stock})
                </option>
              ))}
            </select>
          </div>
          <div className="bo-form-group">
            <label>จำนวนที่รับ</label>
            <input type="number" min="0" step="1" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0" />
          </div>
        </div>
        <div className="bo-form-row">
          <div className="bo-form-group">
            <label>ต้นทุน/หน่วย (บาท) — ไม่บังคับ</label>
            <input type="number" min="0" step="0.01" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} placeholder="0.00" />
          </div>
          <div className="bo-form-group">
            <label>เลขที่อ้างอิง (PO/Invoice) — ไม่บังคับ</label>
            <input type="text" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="เช่น PO-12345" />
          </div>
        </div>
        <div className="bo-stock-form-actions">
          <button type="button" className="bo-btn" onClick={handleSubmit} disabled={submitting}>
            {submitting ? "กำลังบันทึก..." : "✓ บันทึกการรับเข้า"}
          </button>
        </div>
      </div>

      <div className="bo-stock-form-title" style={{ marginTop: 16 }}>รับเข้าวันนี้ ({todayReceive.length} รายการ)</div>
      <div className="bo-table-wrap">
        <table className="bo-table">
          <thead>
            <tr>
              <th>เวลา</th>
              <th>เมนู</th>
              <th className="bo-right">จำนวน</th>
              <th>อ้างอิง</th>
              <th>พนักงาน</th>
            </tr>
          </thead>
          <tbody>
            {todayReceive.length === 0 ? (
              <tr><td colSpan={5} className="bo-empty">ยังไม่มีการรับเข้าวันนี้</td></tr>
            ) : todayReceive.map((m) => (
              <tr key={m.id}>
                <td>{formatDateTime(m.performedAt)}</td>
                <td>{m.menuName}</td>
                <td className="bo-right" style={{ color: "#059669", fontWeight: 700 }}>+{m.qty}</td>
                <td>{m.reference || "-"}</td>
                <td>{m.performedBy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function WasteTab({
  items,
  todayWaste,
  onSubmit
}: {
  items: StockSnapshotItem[];
  todayWaste: StockMovement[];
  onSubmit: (p: { menuId: string; type: StockMovementType; qty: number; reason?: string }) => Promise<boolean>;
}) {
  const [menuId, setMenuId] = useState("");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState<string>(STOCK_WASTE_REASONS[0]);
  const [customReason, setCustomReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit() {
    const qtyNum = Number(qty);
    if (!menuId || !Number.isFinite(qtyNum) || qtyNum <= 0) {
      alert("กรุณาเลือกเมนูและกรอกจำนวน");
      return;
    }
    const finalReason = reason === "อื่นๆ" ? customReason.trim() : reason;
    if (!finalReason) {
      alert("กรุณาระบุเหตุผล");
      return;
    }
    setSubmitting(true);
    const ok = await onSubmit({
      menuId,
      type: "waste",
      qty: qtyNum,
      reason: finalReason
    });
    setSubmitting(false);
    if (ok) {
      setQty("");
      setCustomReason("");
    }
  }

  return (
    <div className="bo-stock-content">
      <div className="bo-stock-form">
        <div className="bo-stock-form-title">🗑 บันทึกของเสีย / สูญหาย</div>
        <div className="bo-form-row">
          <div className="bo-form-group">
            <label>เมนู / สินค้า</label>
            <select value={menuId} onChange={(e) => setMenuId(e.target.value)}>
              <option value="">— เลือกเมนู —</option>
              {items.map((it) => (
                <option key={it.menuId} value={it.menuId}>
                  {it.menuName} (คงเหลือ {it.stock})
                </option>
              ))}
            </select>
          </div>
          <div className="bo-form-group">
            <label>จำนวนที่เสีย</label>
            <input type="number" min="0" step="1" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0" />
          </div>
        </div>
        <div className="bo-form-row">
          <div className="bo-form-group">
            <label>เหตุผล</label>
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              {STOCK_WASTE_REASONS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          {reason === "อื่นๆ" ? (
            <div className="bo-form-group">
              <label>ระบุเหตุผล</label>
              <input type="text" value={customReason} onChange={(e) => setCustomReason(e.target.value)} placeholder="เช่น แอร์ดับ ของในตู้เย็นเสีย" />
            </div>
          ) : null}
        </div>
        <div className="bo-stock-form-actions">
          <button type="button" className="bo-btn danger" onClick={handleSubmit} disabled={submitting}>
            {submitting ? "กำลังบันทึก..." : "🗑 บันทึกของเสีย"}
          </button>
        </div>
      </div>

      <div className="bo-stock-form-title" style={{ marginTop: 16 }}>ของเสียวันนี้ ({todayWaste.length} รายการ)</div>
      <div className="bo-table-wrap">
        <table className="bo-table">
          <thead>
            <tr>
              <th>เวลา</th>
              <th>เมนู</th>
              <th className="bo-right">จำนวน</th>
              <th>เหตุผล</th>
              <th>พนักงาน</th>
            </tr>
          </thead>
          <tbody>
            {todayWaste.length === 0 ? (
              <tr><td colSpan={5} className="bo-empty">ยังไม่มีของเสียวันนี้</td></tr>
            ) : todayWaste.map((m) => (
              <tr key={m.id}>
                <td>{formatDateTime(m.performedAt)}</td>
                <td>{m.menuName}</td>
                <td className="bo-right" style={{ color: "#dc2626", fontWeight: 700 }}>{m.qty}</td>
                <td>{m.reason || "-"}</td>
                <td>{m.performedBy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CountTab({
  items,
  draft,
  onDraftChange,
  onSubmit,
  onPrint
}: {
  items: StockSnapshotItem[];
  draft: Record<string, string>;
  onDraftChange: (d: Record<string, string>) => void;
  onSubmit: (menuId: string, counted: number) => Promise<boolean>;
  onPrint: () => void;
}) {
  const [search, setSearch] = useState("");
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => !q || i.menuName.toLowerCase().includes(q) || i.category.toLowerCase().includes(q));
  }, [items, search]);

  const pendingCount = Object.values(draft).filter((v) => v.trim() !== "").length;

  async function submitAll() {
    if (pendingCount === 0) {
      alert("ยังไม่มีรายการที่นับ");
      return;
    }
    if (!confirm(`ยืนยันบันทึกการนับ ${pendingCount} รายการ?`)) return;
    for (const [menuId, val] of Object.entries(draft)) {
      const n = Number(val);
      if (!Number.isFinite(n) || val.trim() === "") continue;
      await onSubmit(menuId, n);
    }
  }

  return (
    <div className="bo-stock-content">
      <div className="bo-stock-toolbar">
        <input
          type="text"
          className="bo-stock-search"
          placeholder="ค้นหาเมนู..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="bo-stock-toolbar-actions">
          <button type="button" className="bo-btn ghost" onClick={onPrint}>🖨 พิมพ์ใบนับ</button>
          <button type="button" className="bo-btn" onClick={submitAll} disabled={pendingCount === 0}>
            ✓ บันทึกที่นับ ({pendingCount})
          </button>
        </div>
      </div>

      <div className="bo-stock-hint">
        💡 พิมพ์จำนวนที่นับจริงในช่อง "นับจริง" — ระบบจะคำนวณส่วนต่างให้และบันทึกเป็นรายการ "นับสต็อก" เมื่อกดปุ่มบันทึก
      </div>

      <div className="bo-table-wrap">
        <table className="bo-table">
          <thead>
            <tr>
              <th>เมนู</th>
              <th className="bo-right">ระบบ</th>
              <th className="bo-right" style={{ width: 120 }}>นับจริง</th>
              <th className="bo-right">ส่วนต่าง</th>
              <th className="bo-center">บันทึก</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={5} className="bo-empty">ไม่พบเมนู</td></tr>
            ) : filtered.map((it) => {
              const val = draft[it.menuId] ?? "";
              const num = Number(val);
              const hasInput = val.trim() !== "" && Number.isFinite(num);
              const diff = hasInput ? num - it.stock : 0;
              return (
                <tr key={it.menuId}>
                  <td><div className="bo-product-name">{it.menuName}</div><div className="bo-product-sub">{it.category}</div></td>
                  <td className="bo-right">{it.stock}</td>
                  <td className="bo-right">
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={val}
                      onChange={(e) => onDraftChange({ ...draft, [it.menuId]: e.target.value })}
                      style={{ width: 100, textAlign: "right" }}
                      placeholder={String(it.stock)}
                    />
                  </td>
                  <td className="bo-right" style={{ fontWeight: 700, color: !hasInput ? "#6b7280" : diff > 0 ? "#059669" : diff < 0 ? "#dc2626" : "#6b7280" }}>
                    {hasInput ? (diff > 0 ? "+" : "") + diff : "-"}
                  </td>
                  <td className="bo-center">
                    <button
                      type="button"
                      className="bo-action-btn"
                      disabled={!hasInput}
                      onClick={() => onSubmit(it.menuId, num)}
                    >บันทึก</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReportsTab({
  allItems,
  movements,
  totalMovements,
  from,
  to,
  type,
  menuId,
  onFromChange,
  onToChange,
  onTypeChange,
  onMenuIdChange,
  onExportCsv,
  onPrint
}: {
  allItems: StockSnapshotItem[];
  movements: StockMovement[];
  totalMovements: number;
  from: string;
  to: string;
  type: "all" | StockMovementType;
  menuId: string;
  onFromChange: (v: string) => void;
  onToChange: (v: string) => void;
  onTypeChange: (v: "all" | StockMovementType) => void;
  onMenuIdChange: (v: string) => void;
  onExportCsv: () => void;
  onPrint: () => void;
}) {
  return (
    <div className="bo-stock-content">
      <div className="bo-stock-report-filters">
        <div className="bo-history-group">
          <span className="bo-history-label">ตั้งแต่</span>
          <input type="date" className="bo-history-input" value={from} onChange={(e) => onFromChange(e.target.value)} />
        </div>
        <div className="bo-history-group">
          <span className="bo-history-label">ถึง</span>
          <input type="date" className="bo-history-input" value={to} onChange={(e) => onToChange(e.target.value)} />
        </div>
        <div className="bo-history-group">
          <span className="bo-history-label">ประเภท</span>
          <select className="bo-select" value={type} onChange={(e) => onTypeChange(e.target.value as "all" | StockMovementType)}>
            <option value="all">ทั้งหมด</option>
            {(Object.keys(TYPE_LABEL) as StockMovementType[]).map((t) => (
              <option key={t} value={t}>{TYPE_LABEL[t]}</option>
            ))}
          </select>
        </div>
        <div className="bo-history-group">
          <span className="bo-history-label">เมนู</span>
          <select className="bo-select" value={menuId} onChange={(e) => onMenuIdChange(e.target.value)} style={{ minWidth: 180 }}>
            <option value="">ทุกเมนู</option>
            {allItems.map((it) => (
              <option key={it.menuId} value={it.menuId}>{it.menuName}</option>
            ))}
          </select>
        </div>
        <div className="bo-stock-toolbar-actions" style={{ marginLeft: "auto" }}>
          <button type="button" className="bo-btn ghost" onClick={onExportCsv}>📥 CSV</button>
          <button type="button" className="bo-btn" onClick={onPrint}>🖨 พิมพ์รายงาน</button>
        </div>
      </div>

      <div className="bo-stock-report-summary">
        <div className="bo-stock-sum">
          <span className="bo-stock-sum-label">รับเข้า</span>
          <span className="bo-stock-sum-value ok">+{movements.filter((m) => m.type === "receive").reduce((s, m) => s + Math.abs(m.qty), 0)}</span>
        </div>
        <div className="bo-stock-sum">
          <span className="bo-stock-sum-label">ขาย</span>
          <span className="bo-stock-sum-value">−{movements.filter((m) => m.type === "sale").reduce((s, m) => s + Math.abs(m.qty), 0)}</span>
        </div>
        <div className="bo-stock-sum">
          <span className="bo-stock-sum-label">ของเสีย</span>
          <span className="bo-stock-sum-value bad">−{movements.filter((m) => m.type === "waste").reduce((s, m) => s + Math.abs(m.qty), 0)}</span>
        </div>
        <div className="bo-stock-sum">
          <span className="bo-stock-sum-label">ปรับปรุง</span>
          <span className="bo-stock-sum-value">{movements.filter((m) => m.type === "adjust").reduce((s, m) => s + m.qty, 0)}</span>
        </div>
        <div className="bo-stock-sum">
          <span className="bo-stock-sum-label">นับสต็อก (ครั้ง)</span>
          <span className="bo-stock-sum-value">{movements.filter((m) => m.type === "count").length}</span>
        </div>
        <div className="bo-stock-sum">
          <span className="bo-stock-sum-label">แสดง</span>
          <span className="bo-stock-sum-value">{movements.length}/{totalMovements}</span>
        </div>
      </div>

      <div className="bo-table-wrap">
        <table className="bo-table">
          <thead>
            <tr>
              <th>เวลา</th>
              <th>เมนู</th>
              <th className="bo-center">ประเภท</th>
              <th className="bo-right">จำนวน</th>
              <th className="bo-right">ก่อน → หลัง</th>
              <th>เหตุผล / อ้างอิง</th>
              <th>พนักงาน</th>
            </tr>
          </thead>
          <tbody>
            {movements.length === 0 ? (
              <tr><td colSpan={7} className="bo-empty">ไม่พบรายการในช่วงนี้</td></tr>
            ) : movements.map((m) => (
              <tr key={m.id}>
                <td>{formatDateTime(m.performedAt)}</td>
                <td><div className="bo-product-name">{m.menuName}</div><div className="bo-product-sub">{m.category}</div></td>
                <td className="bo-center"><span className={`bo-sv-tag ${TYPE_TONE[m.type]}`}>{TYPE_LABEL[m.type]}</span></td>
                <td className="bo-right" style={{ fontWeight: 700, color: m.qty > 0 ? "#059669" : m.qty < 0 ? "#dc2626" : "#6b7280" }}>
                  {m.qty > 0 ? "+" : ""}{m.qty}
                </td>
                <td className="bo-right">{m.beforeStock} → {m.afterStock}</td>
                <td>{m.reason || m.reference || "-"}</td>
                <td>{m.performedBy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
