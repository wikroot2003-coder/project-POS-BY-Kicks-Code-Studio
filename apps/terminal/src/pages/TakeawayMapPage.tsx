import { useEffect, useMemo, useState } from "react";
import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import type { TableStatus } from "../state/types";
import { getTableStatus } from "../utils/tableStatus";
import { useLocks } from "../utils/useLocks";
import { getTables, getZones, type TableRecord, type ZoneRecord } from "../utils/floorApi";

const STATUS_LABEL: Record<TableStatus, string> = {
  AVAILABLE: "ว่าง",
  OCCUPIED: "มีออเดอร์",
  BILLED: "ชำระแล้ว",
  RESERVED: "จอง"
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

export default function TakeawayMapPage() {
  const { state, actions } = useApp();
  const [tick, setTick] = useState(Date.now());
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [tables, setTables] = useState<TableRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [activeGroupId, setActiveGroupId] = useState("");
  const locks = useLocks();
  const [pendingLock, setPendingLock] = useState<{ tableId: string; holder?: string | null } | null>(null);
  const takeawayZones = zones.filter((zone) => zone.type === "TAKEAWAY");
  const activeGroup = takeawayZones.find((zone) => zone.id === activeGroupId) ?? takeawayZones[0] ?? null;
  const activeZoneId = activeGroup?.id ?? "";
  const groupTables = useMemo(
    () => tables.filter((table) => table.zoneId === activeZoneId),
    [tables, activeZoneId]
  );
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
      const [zonesRes, tablesRes] = await Promise.all([
        getZones("TAKEAWAY"),
        getTables({ type: "TAKEAWAY" })
      ]);
      if (!alive) return;
      if (!zonesRes.ok || !tablesRes.ok) {
        setLoadError("โหลดข้อมูลช่องทางไม่สำเร็จ");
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
    if (takeawayZones.length === 0) return;
    if (!activeZoneId || !takeawayZones.some((zone) => zone.id === activeZoneId)) {
      setActiveGroupId(takeawayZones[0].id);
    }
  }, [takeawayZones, activeZoneId]);

  return (
    <div className="app-shell">
      <Topbar
        title="ผังห่อกลับบ้าน"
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
            <div className="section-title">ช่องทางทั้งหมด</div>
            <div className="stack">
              {takeawayZones.length === 0 ? (
                <div className="muted">ยังไม่มีช่องทางรับออเดอร์</div>
              ) : (
                takeawayZones.map((group) => (
                  <div key={group.id} className="tile-wrap">
                    <button
                      className={"tile " + (activeZoneId === group.id ? "active" : "")}
                      onClick={() => setActiveGroupId(group.id)}
                    >
                      <div>
                        <div className="tile-title">{group.label}</div>
                        <div className="tile-sub">{counts[group.id] ?? 0} คิว</div>
                      </div>
                      <div className="status-pill info">{counts[group.id] ?? 0} คิว</div>
                    </button>
                  </div>
                ))
              )}
            </div>
            {loading ? <div className="muted">กำลังโหลดข้อมูล...</div> : null}
            {loadError ? <div className="muted">{loadError}</div> : null}
          </div>
        </aside>

        <section className="content">
          <div className="card">
            <div className="section-title">คิวออเดอร์ห่อ{activeGroup ? ` - ${activeGroup.label}` : ""}</div>
            {activeGroup ? (
              groupTables.length === 0 ? (
                <div className="muted">ยังไม่มีคิวในช่องทางนี้</div>
              ) : (
                <div className="table-grid">
                  {groupTables.map((table) => {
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
              )
            ) : (
              <div className="muted">ยังไม่มีช่องทางรับออเดอร์</div>
            )}
          </div>
        </section>
      </div>

      {pendingLock ? (
        <div className="modal-backdrop" onClick={() => setPendingLock(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">คิว {pendingLock.tableId} ถูกใช้งานอยู่</div>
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
