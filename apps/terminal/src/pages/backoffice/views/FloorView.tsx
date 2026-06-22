import type { TableRecord, ZoneRecord } from "../../../utils/floorApi";

type FloorType = "DINE_IN" | "TAKEAWAY";

type FloorZoneDraft = { id: string; label: string; count: number; seats: number };
type FloorBulkDraft = { count: number; seats: number };
type FloorTableDraft = { id: string; label: string; seats: number };

type FloorViewProps = {
  canManageFloor: boolean;
  floorLoading: boolean;
  floorError: string;
  floorType: FloorType;
  onFloorTypeChange: (type: FloorType) => void;
  floorZoneId: string;
  onFloorZoneIdChange: (id: string) => void;
  activeFloorZones: ZoneRecord[];
  activeFloorTables: TableRecord[];
  activeFloorZone: ZoneRecord | null;
  floorZoneCounts: Record<string, number>;
  floorZoneLabel: string;
  floorTableLabel: string;
  floorSeatDefault: number;
  onFloorReload: () => void;
  onFloorDeleteZone: (zoneId: string) => void;
  onFloorDeleteTable: (tableId: string) => void;
  onOpenZoneModal: (draft: FloorZoneDraft) => void;
  onOpenBulkModal: (draft: FloorBulkDraft) => void;
  onOpenTableModal: (draft: FloorTableDraft) => void;
};

export default function FloorView({
  canManageFloor,
  floorLoading,
  floorError,
  floorType,
  onFloorTypeChange,
  floorZoneId,
  onFloorZoneIdChange,
  activeFloorZones,
  activeFloorTables,
  activeFloorZone,
  floorZoneCounts,
  floorZoneLabel,
  floorTableLabel,
  floorSeatDefault,
  onFloorReload,
  onFloorDeleteZone,
  onFloorDeleteTable,
  onOpenZoneModal,
  onOpenBulkModal,
  onOpenTableModal
}: FloorViewProps) {
  return (
    <>
      <section className="bo-panel bo-floor-panel">
        <div className="bo-panel-header">
          <div>
            <div className="bo-panel-title">ผังร้าน (Floor Plan)</div>
            <div className="bo-panel-sub">จัดการโซนและโต๊ะ พร้อมผังห่อกลับบ้าน</div>
          </div>
          {canManageFloor ? (
            <div className="bo-panel-actions">
              <button
                type="button"
                className="bo-btn ghost"
                onClick={() => onOpenZoneModal({ id: "", label: "", count: 0, seats: floorSeatDefault })}
              >
                + เพิ่ม{floorZoneLabel}
              </button>
              <button
                type="button"
                className="bo-btn ghost"
                disabled={!floorZoneId}
                onClick={() => onOpenBulkModal({ count: 10, seats: floorSeatDefault })}
              >
                + เพิ่ม{floorTableLabel}หลายตัว
              </button>
              <button
                type="button"
                className="bo-btn ghost"
                disabled={!floorZoneId}
                onClick={() => onOpenTableModal({ id: "", label: "", seats: floorSeatDefault })}
              >
                + เพิ่ม{floorTableLabel}
              </button>
            </div>
          ) : null}
        </div>

        <div className="bo-floor-toolbar">
          <div className="bo-traffic-filters">
            <button
              type="button"
              className={`bo-filter-pill${floorType === "DINE_IN" ? " active" : ""}`}
              onClick={() => onFloorTypeChange("DINE_IN")}
            >
              หน้าร้าน
            </button>
            <button
              type="button"
              className={`bo-filter-pill${floorType === "TAKEAWAY" ? " active" : ""}`}
              onClick={() => onFloorTypeChange("TAKEAWAY")}
            >
              ห่อกลับบ้าน
            </button>
          </div>
          <button type="button" className="bo-btn ghost" onClick={onFloorReload}>
            รีเฟรช
          </button>
        </div>

        {floorLoading ? <div className="bo-empty">กำลังโหลดข้อมูล...</div> : null}
        {floorError ? <div className="bo-error">{floorError}</div> : null}

        <div className="bo-floor-grid">
          <div className="bo-floor-side">
            <div className="bo-panel-title">
              {floorType === "DINE_IN" ? "โซนหน้าร้าน" : "ช่องทางรับออเดอร์"}
            </div>
            <div className="bo-floor-list">
              {activeFloorZones.length === 0 ? (
                <div className="bo-empty">ยังไม่มี{floorZoneLabel}</div>
              ) : (
                activeFloorZones.map((zone) => (
                  <div key={zone.id} className="tile-wrap">
                    <button
                      type="button"
                      className={"tile " + (floorZoneId === zone.id ? "active" : "")}
                      onClick={() => onFloorZoneIdChange(zone.id)}
                    >
                      <div>
                        <div className="tile-title">{zone.label}</div>
                        <div className="tile-sub">{floorZoneCounts[zone.id] ?? 0} {floorTableLabel}</div>
                      </div>
                      <div className="status-pill info">{floorZoneCounts[zone.id] ?? 0} {floorTableLabel}</div>
                    </button>
                    {canManageFloor ? (
                      <button
                        type="button"
                        className="bo-action-btn danger bo-floor-delete"
                        onClick={() => onFloorDeleteZone(zone.id)}
                      >
                        ลบ{floorZoneLabel}
                      </button>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bo-floor-main">
            <div className="bo-panel-title">
              {floorTableLabel}{activeFloorZone ? ` • ${activeFloorZone.label}` : ""}
            </div>
            {floorZoneId ? (
              activeFloorTables.length === 0 ? (
                <div className="bo-empty">ยังไม่มี{floorTableLabel}ใน{floorZoneLabel}นี้</div>
              ) : (
                <div className="table-grid">
                  {activeFloorTables.map((table) => (
                    <div key={table.id} className="table-card-wrap">
                      <div className="table-card">
                        <div className="table-id">{table.label}</div>
                        <div className="table-meta">
                          {floorType === "DINE_IN" ? (
                            <span className="status-pill">ที่นั่ง {table.seats}</span>
                          ) : (
                            <span className="status-pill info">คิว</span>
                          )}
                        </div>
                      </div>
                      {canManageFloor ? (
                        <div className="table-card-actions">
                          <button
                            type="button"
                            className="bo-action-btn"
                            onClick={() => onOpenTableModal({
                              id: table.id,
                              label: table.label,
                              seats: table.seats
                            })}
                          >
                            แก้ไข
                          </button>
                          <button
                            type="button"
                            className="bo-action-btn danger"
                            onClick={() => onFloorDeleteTable(table.id)}
                          >
                            ลบ
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="bo-empty">ยังไม่มี{floorZoneLabel}ให้เลือก</div>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
