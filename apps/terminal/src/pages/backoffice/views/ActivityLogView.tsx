import type { ActivityLogEntry } from "../../../state/types";

type ActivityLogViewProps = {
  activityLog: ActivityLogEntry[];
  filter: string;
  onFilterChange: (filter: string) => void;
  search: string;
  onSearchChange: (search: string) => void;
};

export default function ActivityLogView({
  activityLog,
  filter,
  onFilterChange,
  search,
  onSearchChange
}: ActivityLogViewProps) {
  return (
    <>
      <section className="bo-panel bo-audit-panel">
        <div className="bo-panel-header">
          <div>
            <div className="bo-panel-title">ประวัติการกระทำ (Activity Log)</div>
            <div className="bo-panel-sub">ดูประวัติความเคลื่อนไหวทั้งหมดในระบบ</div>
          </div>
          <div className="bo-panel-actions">
            <input
              type="text"
              className="bo-input"
              placeholder="ค้นหา..."
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
        </div>
        <div className="bo-audit-filters">
          <button type="button" className={`bo-filter-pill${filter === "all" ? " active" : ""}`} onClick={() => onFilterChange("all")}>ทั้งหมด</button>
          <button type="button" className={`bo-filter-pill${filter === "order" ? " active" : ""}`} onClick={() => onFilterChange("order")}>ออเดอร์</button>
          <button type="button" className={`bo-filter-pill${filter === "menu" ? " active" : ""}`} onClick={() => onFilterChange("menu")}>เมนู</button>
          <button type="button" className={`bo-filter-pill${filter === "staff" ? " active" : ""}`} onClick={() => onFilterChange("staff")}>พนักงาน</button>
          <button type="button" className={`bo-filter-pill${filter === "customer" ? " active" : ""}`} onClick={() => onFilterChange("customer")}>ลูกค้า</button>
          <button type="button" className={`bo-filter-pill${filter === "floor" ? " active" : ""}`} onClick={() => onFilterChange("floor")}>ผังร้าน</button>
        </div>
        <div className="bo-audit-timeline">
          {activityLog
            .filter(log => {
              if (filter !== "all" && !log.type.startsWith(filter)) return false;
              if (search && !log.message.toLowerCase().includes(search.toLowerCase()) && !log.actorName?.toLowerCase().includes(search.toLowerCase())) return false;
              return true;
            })
            .slice(0, 500)
            .map(log => {
              const date = new Date(log.createdAt);
              const isAdd = log.type.endsWith("_add") || log.type === "login";
              const isEdit = log.type.endsWith("_edit") || log.type.endsWith("_stock") || log.type.endsWith("_soldout");
              const isDelete = log.type.endsWith("_delete") || log.type === "logout" || log.type === "void";
              const iconClass = isAdd ? "add" : isEdit ? "edit" : isDelete ? "delete" : "info";

              return (
                <div key={log.id} className="bo-audit-item">
                  <div className={`bo-audit-icon ${iconClass}`} />
                  <div className="bo-audit-content">
                    <div className="bo-audit-message">
                      {log.message}
                      {log.tableId ? <span className="status-pill" style={{ marginLeft: "8px" }}>{log.tableId}</span> : null}
                    </div>
                    <div className="bo-audit-meta">
                      <span className="bo-audit-actor">{log.actorName || "ระบบ"}</span>
                      <span>•</span>
                      <span>{date.toLocaleDateString("th-TH")} {date.toLocaleTimeString("th-TH")}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          {activityLog.length === 0 && (
            <div className="bo-audit-empty">ยังไม่มีประวัติการกระทำ</div>
          )}
        </div>
      </section>
    </>
  );
}
