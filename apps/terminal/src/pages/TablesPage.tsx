import { useEffect, useMemo, useState } from "react";
import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import type { TableStatus } from "../state/types";
import { getTableStatus } from "../utils/tableStatus";
import { useLocks } from "../utils/useLocks";
import { bulkCreateTables, getTables, getZones, upsertTable } from "../utils/floorApi";

const STATUS_LABEL: Record<TableStatus, string> = {
  AVAILABLE: "ว่าง",
  OCCUPIED: "มีแขก",
  BILLED: "เช็กบิล",
  RESERVED: "จอง",
};

function statusClass(s: TableStatus) {
  switch (s) {
    case "AVAILABLE": return "status-available";
    case "OCCUPIED": return "status-occupied";
    case "BILLED": return "status-billed";
    case "RESERVED": return "status-reserved";
  }
}

function formatMinutes(ts: number, nowTs: number) {
  const diff = Math.max(0, Math.floor((nowTs - ts) / 60000));
  return `${diff} นาที`;
}

export default function TablesPage() {
  const { state, actions } = useApp();
  const [zones, setZones] = useState<{ id: string; label: string; type: "DINE_IN" | "TAKEAWAY" }[]>([]);
  const [tables, setTables] = useState<{ id: string; label: string; zoneId: string; seats: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkDraft, setBulkDraft] = useState({ count: 10, seats: 4 });
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [tableDraft, setTableDraft] = useState({ id: "", label: "", seats: 4 });
  const [tableError, setTableError] = useState("");
  const [tick, setTick] = useState(Date.now());
  const locks = useLocks();
  const [pendingLock, setPendingLock] = useState<{ tableId: string; holder?: string | null } | null>(null);
  const canManage = state.role === "OWNER" || state.role === "SUPERVISOR";
  const dineZones = zones.filter((zone) => zone.type === "DINE_IN");
  const zoneTables = useMemo(
    () => tables.filter((table) => table.zoneId === state.zone),
    [tables, state.zone]
  );

  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setLoading(true);
      setLoadError("");
      const [zonesRes, tablesRes] = await Promise.all([getZones(), getTables()]);
      if (!alive) return;
      if (!zonesRes.ok || !tablesRes.ok) {
        setLoadError("โหลดข้อมูลโซน/โต๊ะไม่สำเร็จ");
        setLoading(false);
        return;
      }
      setZones(zonesRes.zones);
      setTables(tablesRes.tables);
      setLoading(false);
    };
    load();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (dineZones.length === 0) return;
    const hasZone = dineZones.some((zone) => zone.id === state.zone);
    if (!hasZone) {
      actions.openZone(dineZones[0].id);
    }
  }, [dineZones, state.zone, actions]);

  const handleReload = async () => {
    const [zonesRes, tablesRes] = await Promise.all([getZones(), getTables()]);
    if (!zonesRes.ok || !tablesRes.ok) {
      setLoadError("โหลดข้อมูลโซน/โต๊ะไม่สำเร็จ");
      return;
    }
    setZones(zonesRes.zones);
    setTables(tablesRes.tables);
  };

  const handleBulkCreate = async () => {
    const count = Number(bulkDraft.count || 0);
    const seats = Number(bulkDraft.seats || 0);
    if (!state.zone || count <= 0) {
      setLoadError("กรุณาระบุจำนวนโต๊ะให้ถูกต้อง");
      return;
    }
    await bulkCreateTables({ zoneId: state.zone, count, seats });
    setBulkModalOpen(false);
    await handleReload();
  };

  const handleSaveTable = async () => {
    const id = tableDraft.id.trim();
    const label = tableDraft.label.trim() || id;
    if (!id) {
      setTableError("กรุณากรอกรหัสโต๊ะ");
      return;
    }
    const res = await upsertTable({
      id,
      label,
      zoneId: state.zone,
      seats: Number(tableDraft.seats || 0)
    });
    if (!res.ok) {
      setTableError("บันทึกโต๊ะไม่สำเร็จ");
      return;
    }
    setTableModalOpen(false);
    setTableDraft({ id: "", label: "", seats: 4 });
    setTableError("");
    await handleReload();
  };

  return (
    <div className="app-shell">
      <Topbar
        title={`Table Map - ${state.zone}`}
        right={
          <>
            <span className="badge">{state.role}</span>
            {canManage ? (
              <>
                <button className="btn btn-ghost" onClick={() => setBulkModalOpen(true)}>+ เพิ่มโต๊ะหลายตัว</button>
                <button className="btn btn-ghost" onClick={() => setTableModalOpen(true)}>+ เพิ่มโต๊ะ</button>
              </>
            ) : null}
            <button className="btn btn-ghost" onClick={actions.goZones}>กลับเลือกโซน</button>
            <button className="btn btn-ghost" onClick={actions.logout}>ออกจากระบบ</button>
          </>
        }
      />

      <div className="workspace">
        <div className="card">
          <div className="section-title">โซน</div>
          <div className="chip-row">
            {dineZones.map((zone) => (
              <button
                key={zone.id}
                className={"chip " + (state.zone === zone.id ? "active" : "")}
                onClick={() => actions.openZone(zone.id)}
              >
                {zone.label}
              </button>
            ))}
          </div>
          {loading ? <div className="muted">กำลังโหลดข้อมูล...</div> : null}
          {loadError ? <div className="muted">{loadError}</div> : null}
        </div>

        <div className="table-grid">
          {zoneTables.map((table) => {
            const status = getTableStatus(table.id, state.tickets);
            const ticket = state.tickets[table.id];
            const showTimer = status === "OCCUPIED" && ticket?.openedAt;
            const lock = locks[table.id];
            const lockedByOther = Boolean(lock && lock.sessionId !== state.sessionId);
            return (
              <div key={table.id} className="table-card-wrap">
                <button
                  className={"table-card " + statusClass(status) + (lockedByOther ? " is-locked" : "")}
                  onClick={() => {
                    if (lockedByOther) {
                      setPendingLock({ tableId: table.id, holder: lock?.holder ?? null });
                      return;
                    }
                    actions.openTable(table.id);
                  }}
                >
                  <div className="table-id">{table.label}</div>
                  <div className="table-meta">
                    {lockedByOther ? <span className="status-pill status-locked">ใช้งานอยู่</span> : null}
                    <span className={"status-pill " + statusClass(status)}>{STATUS_LABEL[status]}</span>
                    {showTimer ? <span className="table-timer">? {formatMinutes(ticket.openedAt, tick)}</span> : null}
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {bulkModalOpen ? (
        <div className="modal-backdrop" onClick={() => setBulkModalOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">เพิ่มโต๊ะหลายตัว</div>
              <button className="btn btn-ghost" onClick={() => setBulkModalOpen(false)}>ปิด</button>
            </div>
            <div className="modal-body">
              <div className="stack">
                <label className="setting-field">
                  <span className="setting-label">จำนวนโต๊ะ</span>
                  <input
                    type="number"
                    min="1"
                    value={bulkDraft.count}
                    onChange={(event) => setBulkDraft((prev) => ({ ...prev, count: Number(event.target.value) }))}
                  />
                </label>
                <label className="setting-field">
                  <span className="setting-label">จำนวนที่นั่งต่อโต๊ะ</span>
                  <input
                    type="number"
                    min="0"
                    value={bulkDraft.seats}
                    onChange={(event) => setBulkDraft((prev) => ({ ...prev, seats: Number(event.target.value) }))}
                  />
                </label>
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setBulkModalOpen(false)}>ยกเลิก</button>
              <button className="btn btn-primary" onClick={handleBulkCreate}>บันทึก</button>
            </div>
          </div>
        </div>
      ) : null}

      {tableModalOpen ? (
        <div className="modal-backdrop" onClick={() => setTableModalOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">เพิ่ม/แก้ไขโต๊ะ</div>
              <button className="btn btn-ghost" onClick={() => setTableModalOpen(false)}>ปิด</button>
            </div>
            <div className="modal-body">
              <div className="stack">
                <label className="setting-field">
                  <span className="setting-label">รหัสโต๊ะ</span>
                  <input
                    type="text"
                    value={tableDraft.id}
                    onChange={(event) => {
                      setTableDraft((prev) => ({ ...prev, id: event.target.value }));
                      if (tableError) setTableError("");
                    }}
                    placeholder={`${state.zone}-001`}
                  />
                </label>
                <label className="setting-field">
                  <span className="setting-label">ป้ายแสดงผล</span>
                  <input
                    type="text"
                    value={tableDraft.label}
                    onChange={(event) => setTableDraft((prev) => ({ ...prev, label: event.target.value }))}
                  />
                </label>
                <label className="setting-field">
                  <span className="setting-label">จำนวนที่นั่ง</span>
                  <input
                    type="number"
                    min="0"
                    value={tableDraft.seats}
                    onChange={(event) => setTableDraft((prev) => ({ ...prev, seats: Number(event.target.value) }))}
                  />
                </label>
                {tableError ? <div className="muted">{tableError}</div> : null}
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setTableModalOpen(false)}>ยกเลิก</button>
              <button className="btn btn-primary" onClick={handleSaveTable}>บันทึกโต๊ะ</button>
            </div>
          </div>
        </div>
      ) : null}

      {pendingLock ? (
        <div className="modal-backdrop" onClick={() => setPendingLock(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">โต๊ะ {pendingLock.tableId} ถูกใช้งานอยู่</div>
              <button className="btn btn-ghost" onClick={() => setPendingLock(null)}>ปิด</button>
            </div>
            <div className="modal-body">
              <div className="muted">
                มีพนักงานอีกคนกำลังใช้งานอยู่{pendingLock.holder ? ` (${pendingLock.holder})` : ""}
              </div>
              <div className="status-pill status-locked">เข้าแบบดูอย่างเดียว</div>
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setPendingLock(null)}>ยกเลิก</button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  actions.openTable(pendingLock.tableId, { viewOnly: true });
                  setPendingLock(null);
                }}
              >
                ยืนยันเข้า
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
