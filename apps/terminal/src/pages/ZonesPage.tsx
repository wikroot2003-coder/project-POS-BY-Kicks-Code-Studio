import { useEffect, useMemo, useState } from "react";
import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import type { TableStatus } from "../state/types";
import { getTableStatus } from "../utils/tableStatus";
import { useLocks } from "../utils/useLocks";
import { getTables, getZones } from "../utils/floorApi";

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

export default function ZonesPage() {
  const { state, actions } = useApp();
  const [tick, setTick] = useState(Date.now());
  const [zones, setZones] = useState<{ id: string; label: string; type: "DINE_IN" | "TAKEAWAY" }[]>([]);
  const [tables, setTables] = useState<{ id: string; label: string; zoneId: string; seats: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const locks = useLocks();
  const [pendingLock, setPendingLock] = useState<{ tableId: string; holder?: string | null } | null>(null);

  const dineZones = zones.filter((zone) => zone.type === "DINE_IN");
  const zoneTables = tables.filter((table) => table.zoneId === state.zone);
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const table of tables) {
      m[table.zoneId] = (m[table.zoneId] ?? 0) + 1;
    }
    return m;
  }, [tables]);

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

  return (
    <div className="app-shell">
      <Topbar
        title="เลือกโซน"
        right={
          <>
            <span className="badge">{state.role}</span>
            <button className="btn btn-ghost" onClick={actions.goModeSelect}>กลับหน้าเลือกประเภท</button>
            <button className="btn btn-ghost" onClick={actions.logout}>ออกจากระบบ</button>
          </>
        }
      />

      <div className="workspace two-col">
        <aside className="sidebar">
          <div className="card">
            <div className="section-title">โซนทั้งหมด</div>
            <div className="stack">
              {dineZones.map((zone) => (
                <div key={zone.id} className="tile-wrap">
                  <button
                    className={"tile " + (state.zone === zone.id ? "active" : "")}
                    onClick={() => actions.openZone(zone.id)}
                  >
                    <div>
                      <div className="tile-title">{zone.label}</div>
                      <div className="tile-sub">{counts[zone.id] ?? 0} โต๊ะ</div>
                    </div>
                    <div className="status-pill status-available">พร้อมใช้งาน</div>
                  </button>
                </div>
              ))}
            </div>
            {loading ? <div className="muted">กำลังโหลดข้อมูล...</div> : null}
            {loadError ? <div className="muted">{loadError}</div> : null}
          </div>
        </aside>

        <section className="content">
          <div className="card">
            <div className="section-title">ผังโต๊ะ</div>
            <div className="table-grid">
              {zoneTables.map((table) => {
                const status = getTableStatus(table.id, state.tickets);
                const ticket = state.tickets[table.id];
                const showTimer = status === "OCCUPIED" && ticket?.openedAt;
                const lock = locks[table.id];
                const lockedByOther = Boolean(lock && lock.sessionId !== state.sessionId);
                return (
                  <button
                    key={table.id}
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
                );
              })}
            </div>
          </div>
        </section>
      </div>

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
