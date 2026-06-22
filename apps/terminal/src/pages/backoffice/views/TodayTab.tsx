import type { AttendanceRecord, LeaveRequest, ShiftSlot, StaffMember, StaffRoleId } from "@pos/shared";
import { attendanceStatusMeta, staffRoleMeta } from "../constants";

type RoleTone = "supervisor" | "cashier" | "service" | "owner" | "order" | "takeaway";
const roleAvatarTone: Record<StaffRoleId, RoleTone> = {
  OWNER: "owner",
  SUPERVISOR: "supervisor",
  CASHIER: "cashier",
  ORDER: "order",
  SERVICE: "service",
  TAKEAWAY: "takeaway"
};

function initials(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2);
  return (parts[0][0] ?? "") + (parts[1][0] ?? "");
}

function minutesAgo(ts: number) {
  return Math.floor((Date.now() - ts) / 60000);
}

function formatHm(ts: number) {
  return new Date(ts).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
}

type LiveStatus =
  | { kind: "working"; checkInTs: number; lateMinutes?: number }
  | { kind: "break"; minutes: number }
  | { kind: "late"; lateMinutes: number; checkInTs: number }
  | { kind: "out"; checkOutTs: number }
  | { kind: "absent" };

function getLiveStatus(record: AttendanceRecord): LiveStatus {
  if (record.status === "absent") return { kind: "absent" };
  if (record.checkOut) return { kind: "out", checkOutTs: record.checkOut };
  if (!record.checkIn) return { kind: "absent" };
  const openBreak = record.breaks?.find((b) => !b.end);
  if (openBreak) {
    return { kind: "break", minutes: minutesAgo(openBreak.start) };
  }
  if (record.status === "late" || (record.lateMinutes ?? 0) > 0) {
    return { kind: "late", lateMinutes: record.lateMinutes ?? 0, checkInTs: record.checkIn };
  }
  return { kind: "working", checkInTs: record.checkIn };
}

type TodayTabProps = {
  staffMembers: StaffMember[];
  attendanceRecords: AttendanceRecord[];
  shiftSlots: ShiftSlot[];
  attendanceLoading: boolean;
  pendingLeaves: LeaveRequest[];
  onCheckOut: (staffId: string) => void;
  onStartBreak: (staffId: string) => void;
  onEndBreak: (staffId: string) => void;
  onOverrideAttendance: (record: AttendanceRecord) => void;
  onOpenCheckInModal: () => void;
  onGoToLeave: () => void;
  onReload: () => void;
};

export default function TodayTab({
  staffMembers,
  attendanceRecords,
  shiftSlots,
  attendanceLoading,
  pendingLeaves,
  onCheckOut,
  onStartBreak,
  onEndBreak,
  onOverrideAttendance,
  onOpenCheckInModal,
  onGoToLeave,
  onReload
}: TodayTabProps) {
  const staffById = new Map(staffMembers.map((m) => [m.id, m]));
  const shiftSlotById = new Map(shiftSlots.map((s) => [s.id, s]));

  const liveStatuses = attendanceRecords.map((record) => ({
    record,
    status: getLiveStatus(record)
  }));

  const counts = {
    working: liveStatuses.filter((s) => s.status.kind === "working").length,
    onBreak: liveStatuses.filter((s) => s.status.kind === "break").length,
    late: liveStatuses.filter((s) => s.status.kind === "late").length,
    absent: liveStatuses.filter((s) => s.status.kind === "absent").length,
    total: liveStatuses.length
  };

  const activeStaff = liveStatuses.filter((s) =>
    s.status.kind === "working" || s.status.kind === "break" || s.status.kind === "late"
  );

  return (
    <>
      <section className="bo-grid bo-staff-metrics">
        <div className="bo-staff-metric-card">
          <div className="bo-staff-metric-card-label">กำลังทำงาน</div>
          <div className="bo-staff-metric-card-value">
            {counts.working}
            <span className="bo-staff-metric-card-total">/ {counts.total}</span>
          </div>
        </div>
        <div className="bo-staff-metric-card">
          <div className="bo-staff-metric-card-label">กำลังพัก</div>
          <div className="bo-staff-metric-card-value warning">{counts.onBreak}</div>
        </div>
        <div className="bo-staff-metric-card">
          <div className="bo-staff-metric-card-label">มาสาย</div>
          <div className="bo-staff-metric-card-value warning">{counts.late}</div>
        </div>
        <div className="bo-staff-metric-card">
          <div className="bo-staff-metric-card-label">ขาด/ลา</div>
          <div className="bo-staff-metric-card-value danger">{counts.absent}</div>
        </div>
      </section>

      {pendingLeaves.length > 0 ? (
        <section className="bo-leave-alert">
          <div className="bo-leave-alert-icon" aria-hidden="true" />
          <div className="bo-leave-alert-body">
            <div className="bo-leave-alert-title">
              มีคำขอลารออนุมัติ {pendingLeaves.length} รายการ
            </div>
            <div className="bo-leave-alert-sub">
              ล่าสุด: {staffById.get(pendingLeaves[0].staffId)?.name ?? pendingLeaves[0].staffId} ขอลา {pendingLeaves[0].days} วัน
            </div>
          </div>
          <button type="button" className="bo-btn ghost" onClick={onGoToLeave}>
            ดูทั้งหมด
          </button>
        </section>
      ) : null}

      <section className="bo-panel">
        <div className="bo-panel-header">
          <div>
            <div className="bo-panel-title">ตอนนี้กำลังทำงาน</div>
            <div className="bo-panel-sub">พนักงานที่เช็คอินอยู่ในร้านตอนนี้</div>
          </div>
          <div className="bo-panel-actions">
            <button type="button" className="bo-btn ghost" onClick={onReload}>รีเฟรช</button>
            <button type="button" className="bo-btn" onClick={onOpenCheckInModal}>เช็คอินด่วน</button>
          </div>
        </div>

        {attendanceLoading ? (
          <div className="bo-empty">กำลังโหลด...</div>
        ) : activeStaff.length === 0 ? (
          <div className="bo-empty">ยังไม่มีพนักงานเช็คอินวันนี้</div>
        ) : (
          <div className="bo-active-staff-grid">
            {activeStaff.map(({ record, status }) => {
              const staff = staffById.get(record.staffId);
              const shift = shiftSlotById.get(record.shiftId);
              if (!staff) return null;
              const tone = roleAvatarTone[staff.role];
              const roleLabel = staffRoleMeta[staff.role]?.label ?? staff.role;
              return (
                <div key={record.id} className="bo-active-staff-card">
                  <div className="bo-active-staff-head">
                    <div className={`bo-avatar bo-avatar-${tone}`} aria-hidden="true">
                      {staff.avatar ? (
                        <img src={staff.avatar} alt="" />
                      ) : (
                        <span>{initials(staff.nickname || staff.name)}</span>
                      )}
                    </div>
                    <div className="bo-active-staff-meta">
                      <div className="bo-active-staff-name">
                        {staff.nickname || staff.name}
                      </div>
                      <div className="bo-active-staff-role">{roleLabel}</div>
                    </div>
                  </div>
                  <div className="bo-active-staff-row">
                    {status.kind === "working" && (
                      <span className="bo-active-pill working">
                        <span className="bo-active-dot" aria-hidden="true" />
                        กำลังทำงาน
                      </span>
                    )}
                    {status.kind === "break" && (
                      <span className="bo-active-pill break">
                        พักอยู่ {status.minutes} น.
                      </span>
                    )}
                    {status.kind === "late" && (
                      <span className="bo-active-pill late">
                        สาย {status.lateMinutes} น.
                      </span>
                    )}
                    <span className="bo-active-staff-shift">
                      {shift ? `${shift.start}-${shift.end}` : ""}
                    </span>
                  </div>
                  <div className="bo-active-staff-actions">
                    {status.kind === "break" ? (
                      <button type="button" className="bo-btn" onClick={() => onEndBreak(record.staffId)}>กลับ</button>
                    ) : (
                      <>
                        <button type="button" className="bo-btn ghost" onClick={() => onStartBreak(record.staffId)}>พัก</button>
                        <button type="button" className="bo-btn ghost" onClick={() => onCheckOut(record.staffId)}>เช็คเอาท์</button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="bo-panel">
        <div className="bo-panel-header">
          <div>
            <div className="bo-panel-title">การเข้างานวันนี้ทั้งหมด</div>
            <div className="bo-panel-sub">รวมพนักงานที่มีตารางวันนี้</div>
          </div>
        </div>
        <div className="bo-table-wrap">
          <table className="bo-table">
            <thead>
              <tr>
                <th>พนักงาน</th>
                <th>กะ</th>
                <th className="bo-center">เข้างาน</th>
                <th className="bo-center">ออก</th>
                <th className="bo-center">สถานะ</th>
                <th className="bo-center">การกระทำ</th>
              </tr>
            </thead>
            <tbody>
              {liveStatuses.length === 0 ? (
                <tr><td colSpan={6} className="bo-empty">ยังไม่มีข้อมูล</td></tr>
              ) : liveStatuses.map(({ record }) => {
                const staff = staffById.get(record.staffId);
                const shift = shiftSlotById.get(record.shiftId);
                const meta = attendanceStatusMeta[record.status];
                return (
                  <tr key={record.id}>
                    <td>
                      <div className="bo-staff-name">{staff?.name ?? "-"}</div>
                      <div className="bo-staff-meta">{staff?.team ?? "-"}</div>
                    </td>
                    <td>
                      <div className="bo-shift-title">{shift?.label ?? "-"}</div>
                      <div className="bo-staff-meta">{shift ? `${shift.start} - ${shift.end}` : ""}</div>
                    </td>
                    <td className="bo-center">{record.checkIn ? formatHm(record.checkIn) : "-"}</td>
                    <td className="bo-center">{record.checkOut ? formatHm(record.checkOut) : "-"}</td>
                    <td className="bo-center">
                      <span className={`bo-attendance-pill ${meta.tone}`}>{meta.label}</span>
                    </td>
                    <td className="bo-center">
                      <button
                        type="button"
                        className="bo-action-btn ghost"
                        onClick={() => onOverrideAttendance(record)}
                      >
                        แก้สถานะ
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
