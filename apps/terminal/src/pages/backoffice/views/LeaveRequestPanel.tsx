import type { LeaveRequest, LeaveRequestStatus, LeaveType, StaffMember } from "@pos/shared";

const leaveTypeLabel: Record<LeaveType, string> = {
  sick: "ลาป่วย",
  personal: "ลากิจ",
  vacation: "ลาพักร้อน"
};

const statusMeta: Record<LeaveRequestStatus, { label: string; tone: string }> = {
  pending: { label: "รออนุมัติ", tone: "warning" },
  approved: { label: "อนุมัติ", tone: "success" },
  rejected: { label: "ปฏิเสธ", tone: "danger" },
  cancelled: { label: "ยกเลิก", tone: "neutral" }
};

function formatDate(value: string) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("th-TH", { day: "2-digit", month: "short", year: "numeric" });
}

type LeaveRequestPanelProps = {
  requests: LeaveRequest[];
  staffById: Map<string, StaffMember>;
  loading: boolean;
  error: string;
  filter: LeaveRequestStatus | "all";
  onFilterChange: (filter: LeaveRequestStatus | "all") => void;
  onReload: () => void;
  onOpenNewRequest: () => void;
  onApprove: (request: LeaveRequest) => void;
  onReject: (request: LeaveRequest) => void;
  canManageLeave: boolean;
};

export default function LeaveRequestPanel({
  requests,
  staffById,
  loading,
  error,
  filter,
  onFilterChange,
  onReload,
  onOpenNewRequest,
  onApprove,
  onReject,
  canManageLeave
}: LeaveRequestPanelProps) {
  const filtered = filter === "all" ? requests : requests.filter((r) => r.status === filter);
  return (
    <section className="bo-panel">
      <div className="bo-panel-header">
        <div>
          <div className="bo-panel-title">คำขอลา (Leave Requests)</div>
          <div className="bo-panel-sub">บันทึก ตรวจสอบ และอนุมัติคำขอลาของพนักงาน</div>
        </div>
        <div className="bo-panel-actions">
          <button type="button" className="bo-btn ghost" onClick={onReload}>รีเฟรช</button>
          <button type="button" className="bo-btn" onClick={onOpenNewRequest}>+ บันทึกคำขอลา</button>
        </div>
      </div>

      <div className="bo-staff-toolbar">
        <div className="bo-traffic-filters">
          {(["all", "pending", "approved", "rejected", "cancelled"] as const).map((key) => (
            <button
              key={key}
              type="button"
              className={`bo-filter-pill${filter === key ? " active" : ""}`}
              onClick={() => onFilterChange(key)}
            >
              {key === "all" ? "ทั้งหมด" : statusMeta[key].label}
            </button>
          ))}
        </div>
      </div>

      {error ? <div className="bo-error">{error}</div> : null}

      <div className="bo-table-wrap">
        <table className="bo-table">
          <thead>
            <tr>
              <th>พนักงาน</th>
              <th>ประเภท</th>
              <th>ช่วงวันที่</th>
              <th className="bo-center">จำนวนวัน</th>
              <th>เหตุผล</th>
              <th className="bo-center">สถานะ</th>
              <th className="bo-center">การกระทำ</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="bo-empty">
                  {loading ? "กำลังโหลด..." : "ยังไม่มีคำขอลา"}
                </td>
              </tr>
            ) : (
              filtered.map((req) => {
                const staff = staffById.get(req.staffId);
                const meta = statusMeta[req.status];
                return (
                  <tr key={req.id}>
                    <td>
                      <div className="bo-staff-name">{staff?.name ?? req.staffId}</div>
                      <div className="bo-staff-meta">{staff?.team ?? "-"}</div>
                    </td>
                    <td>{leaveTypeLabel[req.type]}</td>
                    <td>
                      <div>{formatDate(req.startDate)}</div>
                      <div className="bo-staff-meta">ถึง {formatDate(req.endDate)}</div>
                    </td>
                    <td className="bo-center">{req.days}</td>
                    <td>{req.reason || "-"}</td>
                    <td className="bo-center">
                      <span className={`bo-status-pill ${meta.tone}`}>{meta.label}</span>
                      {req.reviewedBy ? (
                        <div className="bo-staff-meta">โดย {req.reviewedBy}</div>
                      ) : null}
                    </td>
                    <td className="bo-center">
                      {req.status === "pending" && canManageLeave ? (
                        <div className="bo-order-actions">
                          <button type="button" className="bo-action-btn" onClick={() => onApprove(req)}>อนุมัติ</button>
                          <button type="button" className="bo-action-btn danger" onClick={() => onReject(req)}>ปฏิเสธ</button>
                        </div>
                      ) : req.reviewNote ? (
                        <div className="bo-staff-meta">หมายเหตุ: {req.reviewNote}</div>
                      ) : "-"}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
