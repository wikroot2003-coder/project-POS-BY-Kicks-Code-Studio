import type { AttendanceRecord, AttendanceStatus } from "@pos/shared";
import type {
  DaysOffMode,
  ShiftPlanSlots,
  ShiftSlot,
  ShiftSlotId,
  StaffMember,
  StaffRoleId,
  StaffStatus
} from "../../../state/staffTypes";
import {
  rolePermissions,
  staffPermissionMeta,
  staffRoleMeta,
  staffShiftDays,
  staffStatusMeta
} from "../constants";
import { formatLastSeen } from "../utils/format";

type WorkloadRow = {
  staffId: string;
  name: string;
  shifts: number;
  hours: number;
  daysWorked: number;
  daysOff: number;
};

type ScheduleIssues = {
  errors: string[];
  warnings: string[];
  workload: WorkloadRow[];
};

type WorkloadStats = { avgShifts: number; avgHours: number };

type AttendanceSummary = {
  on_time: number;
  late: number;
  absent: number;
  leave: number;
};

type StaffViewProps = {
  tab: "members" | "schedule";
  staffMembers: StaffMember[];
  activeStaffCount: number;
  checkedInCount: number;
  missingCheckInCount: number;
  attendanceSummary: AttendanceSummary;
  staffError: string;
  staffLoading: boolean;

  staffQuery: string;
  onStaffQueryChange: (value: string) => void;
  staffRoleFilter: StaffRoleId | "all";
  onStaffRoleFilterChange: (value: StaffRoleId | "all") => void;
  staffRoleOptions: StaffRoleId[];
  staffTeamFilter: string;
  onStaffTeamFilterChange: (value: string) => void;
  staffTeams: string[];
  staffStatusFilter: StaffStatus | "all";
  onStaffStatusFilterChange: (value: StaffStatus | "all") => void;
  filteredStaffMembers: StaffMember[];
  onOpenStaffModal: (member?: StaffMember) => void;
  onOpenPermissionModal: (member: StaffMember) => void;
  onDeleteStaff: (member: StaffMember) => void;

  attendanceLoading: boolean;
  attendanceShiftFilter: ShiftSlotId | "all";
  onAttendanceShiftFilterChange: (value: ShiftSlotId | "all") => void;
  attendanceStatusFilter: AttendanceStatus | "all";
  onAttendanceStatusFilterChange: (value: AttendanceStatus | "all") => void;
  filteredAttendanceRecords: AttendanceRecord[];
  shiftSlots: ShiftSlot[];
  shiftSlotById: Map<string, ShiftSlot>;
  staffById: Map<string, StaffMember>;
  onLoadAttendance: () => void;
  onOpenCheckInModal: () => void;
  onCheckOut: (staffId: string) => void;
  onStartBreak: (staffId: string) => void;
  onEndBreak: (staffId: string) => void;
  onOverrideAttendance: (record: AttendanceRecord) => void;

  scheduleSaving: boolean;
  scheduleIssues: ScheduleIssues;
  scheduleAlert: string;
  scheduleSaveNote: string;
  shiftMinimum: Record<ShiftSlotId, number>;
  onSetShiftMinimum: (updater: (prev: Record<ShiftSlotId, number>) => Record<ShiftSlotId, number>) => void;
  shiftMinimumSummary: string;
  shiftPlan: Record<string, ShiftPlanSlots>;
  workloadByStaff: Map<string, WorkloadRow>;
  workloadStats: WorkloadStats;
  canAssignStaffToSlot: (day: string, slotId: ShiftSlotId, staffId: string) => boolean;
  onAutoFillSchedule: () => void;
  onSaveSchedule: () => void;
  onUpdateShiftSlot: (slotId: ShiftSlotId, patch: Partial<ShiftSlot>) => void;
  onAddShiftSlot: () => void;
  onRemoveShiftSlot: (slotId: ShiftSlotId) => void;
  onAddStaffToPlan: (day: string, slotId: ShiftSlotId, staffId: string) => void;
  onRemoveStaffFromPlan: (day: string, slotId: ShiftSlotId, staffId: string) => void;

  daysOffMode: DaysOffMode;
  onDaysOffModeChange: (mode: DaysOffMode) => void;
  daysOffMin: number;
  onDaysOffMinChange: (value: number) => void;
  daysOffMax: number;
  onDaysOffMaxChange: (value: number) => void;
  allowDoubleShift: boolean;
  onAllowDoubleShiftChange: (value: boolean) => void;
  daysOffAuto: Record<string, number>;
  manualDaysOff: Record<string, number>;
  onSetManualDaysOff: (updater: (prev: Record<string, number>) => Record<string, number>) => void;
};

export default function StaffView(props: StaffViewProps) {
  const {
    tab,
    staffMembers,
    activeStaffCount,
    checkedInCount,
    missingCheckInCount,
    attendanceSummary,
    staffError,
    staffLoading,
    staffQuery,
    onStaffQueryChange,
    staffRoleFilter,
    onStaffRoleFilterChange,
    staffRoleOptions,
    staffTeamFilter,
    onStaffTeamFilterChange,
    staffTeams,
    staffStatusFilter,
    onStaffStatusFilterChange,
    filteredStaffMembers,
    onOpenStaffModal,
    onOpenPermissionModal,
    onDeleteStaff,
    shiftSlots,
    staffById,
    scheduleSaving,
    scheduleIssues,
    scheduleAlert,
    scheduleSaveNote,
    shiftMinimum,
    onSetShiftMinimum,
    shiftMinimumSummary,
    shiftPlan,
    workloadByStaff,
    workloadStats,
    canAssignStaffToSlot,
    onAutoFillSchedule,
    onSaveSchedule,
    onUpdateShiftSlot,
    onAddShiftSlot,
    onRemoveShiftSlot,
    onAddStaffToPlan,
    onRemoveStaffFromPlan,
    daysOffMode,
    onDaysOffModeChange,
    daysOffMin,
    onDaysOffMinChange,
    daysOffMax,
    onDaysOffMaxChange,
    allowDoubleShift,
    onAllowDoubleShiftChange,
    daysOffAuto,
    manualDaysOff,
    onSetManualDaysOff
  } = props;

  return (
    <>
      {tab === "members" && (
      <>
      <section className="bo-panel bo-staff-panel">
        <div className="bo-staff-header">
          <div>
            <div className="bo-panel-title">รายชื่อพนักงานทั้งหมด</div>
            <div className="bo-panel-sub">จัดการข้อมูลพนักงาน บทบาท และสิทธิ์</div>
          </div>
          <div className="bo-panel-actions">
            <button type="button" className="bo-btn ghost">ส่งออก</button>
            <button type="button" className="bo-btn" onClick={() => onOpenStaffModal()}>+ เพิ่มพนักงาน</button>
          </div>
        </div>
        <div className="bo-staff-metrics">
          <div className="bo-staff-metric">
            <div>
              <div className="bo-staff-metric-label">พนักงานทั้งหมด</div>
              <div className="bo-staff-metric-value">{staffMembers.length}</div>
            </div>
            <div className="bo-staff-metric-sub">Active {activeStaffCount}</div>
          </div>
          <div className="bo-staff-metric">
            <div>
              <div className="bo-staff-metric-label">เช็คอินแล้ว</div>
              <div className="bo-staff-metric-value">{checkedInCount}</div>
            </div>
            <div className="bo-staff-metric-sub">รอเช็คอิน {missingCheckInCount}</div>
          </div>
          <div className="bo-staff-metric">
            <div>
              <div className="bo-staff-metric-label">ตรงเวลา</div>
              <div className="bo-staff-metric-value">{attendanceSummary.on_time}</div>
            </div>
            <div className="bo-staff-metric-sub">สาย {attendanceSummary.late}</div>
          </div>
          <div className="bo-staff-metric">
            <div>
              <div className="bo-staff-metric-label">ขาด/ลา</div>
              <div className="bo-staff-metric-value">
                {attendanceSummary.absent + attendanceSummary.leave}
              </div>
            </div>
            <div className="bo-staff-metric-sub">ขาด {attendanceSummary.absent} • ลา {attendanceSummary.leave}</div>
          </div>
        </div>
        {staffError ? <div className="bo-error">{staffError}</div> : null}
        {staffLoading ? <div className="bo-empty">กำลังโหลดข้อมูลพนักงาน...</div> : null}
      </section>

      <div className="bo-grid bo-grid-3">
        <section className="bo-panel bo-span-2 bo-staff-table-panel">
          <div className="bo-panel-header">
            <div>
              <div className="bo-panel-title">รายชื่อพนักงาน</div>
              <div className="bo-panel-sub">ค้นหาและจัดการสิทธิ์รายบุคคล</div>
            </div>
          </div>
          <div className="bo-staff-toolbar">
            <div className="bo-staff-search">
              <svg viewBox="0 0 24 24" className="bo-search-icon" aria-hidden="true">
                <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" />
                <line x1="16.5" y1="16.5" x2="21" y2="21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <input
                type="text"
                placeholder="ค้นหาชื่อ, เบอร์โทร, ชื่อเล่น"
                value={staffQuery}
                onChange={(event) => onStaffQueryChange(event.target.value)}
              />
            </div>
            <div className="bo-filter-group">
              <span className="bo-filter-label">บทบาท</span>
              <select
                className="bo-filter-select"
                value={staffRoleFilter}
                onChange={(event) => onStaffRoleFilterChange(event.target.value as StaffRoleId | "all")}
              >
                <option value="all">ทั้งหมด</option>
                {staffRoleOptions.map((role) => (
                  <option key={role} value={role}>{staffRoleMeta[role].label}</option>
                ))}
              </select>
            </div>
            <div className="bo-filter-group">
              <span className="bo-filter-label">ทีม</span>
              <select
                className="bo-filter-select"
                value={staffTeamFilter}
                onChange={(event) => onStaffTeamFilterChange(event.target.value)}
              >
                <option value="all">ทั้งหมด</option>
                {staffTeams.map((team) => (
                  <option key={team} value={team}>{team}</option>
                ))}
              </select>
            </div>
            <div className="bo-filter-group">
              <span className="bo-filter-label">สถานะ</span>
              <select
                className="bo-filter-select"
                value={staffStatusFilter}
                onChange={(event) => onStaffStatusFilterChange(event.target.value as StaffStatus | "all")}
              >
                <option value="all">ทั้งหมด</option>
                {Object.keys(staffStatusMeta).map((status) => (
                  <option key={status} value={status}>{staffStatusMeta[status as StaffStatus].label}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="bo-table-wrap">
            <table className="bo-table bo-staff-table">
              <thead>
                <tr>
                  <th>พนักงาน</th>
                  <th>บทบาท</th>
                  <th>ทีม</th>
                  <th className="bo-center">สถานะ</th>
                  <th className="bo-center">ล่าสุดออนไลน์</th>
                  <th className="bo-center">การกระทำ</th>
                </tr>
              </thead>
              <tbody>
                {filteredStaffMembers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="bo-empty">ไม่พบพนักงานที่ตรงกับตัวกรอง</td>
                  </tr>
                ) : (
                  filteredStaffMembers.map((member) => {
                    const roleMeta = staffRoleMeta[member.role];
                    const statusMeta = staffStatusMeta[member.status];
                    return (
                      <tr key={member.id}>
                        <td>
                          <div className="bo-staff-name">{member.name}</div>
                          <div className="bo-staff-meta">
                            {member.nickname ? `(${member.nickname}) • ` : ""}{member.phone}
                          </div>
                        </td>
                        <td>
                          <span className={`bo-role-pill ${roleMeta.tone}`}>{roleMeta.label}</span>
                        </td>
                        <td>{member.team}</td>
                        <td className="bo-center">
                          <span className={`bo-staff-pill ${statusMeta.tone}`}>{statusMeta.label}</span>
                        </td>
                        <td className="bo-center">{formatLastSeen(member.lastSeenMinutes)}</td>
                        <td className="bo-center">
                          <div className="bo-order-actions">
                            <button type="button" className="bo-action-btn" onClick={() => onOpenStaffModal(member)}>แก้ไข</button>
                            <button type="button" className="bo-action-btn ghost" onClick={() => onOpenPermissionModal(member)}>ปรับสิทธิ์</button>
                            <button type="button" className="bo-action-btn danger" onClick={() => onDeleteStaff(member)}>ลบ</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bo-panel bo-staff-permission-panel">
          <div>
            <div className="bo-panel-title">สิทธิ์การเข้าถึง</div>
            <div className="bo-panel-sub">กำหนดสิทธิ์ตามบทบาทและปรับเฉพาะราย</div>
          </div>
          <div className="bo-table-wrap">
            <table className="bo-table bo-permission-table">
              <thead>
                <tr>
                  <th>สิทธิ์</th>
                  {staffRoleOptions.map((role) => (
                    <th key={role} className="bo-center">{staffRoleMeta[role].label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {staffPermissionMeta.map((permission) => (
                  <tr key={permission.id}>
                    <td>{permission.label}</td>
                    {staffRoleOptions.map((role) => {
                      const allowed = rolePermissions[role].includes(permission.id);
                      return (
                        <td key={`${permission.id}-${role}`} className="bo-center">
                          <span className={`bo-permission-flag ${allowed ? "allowed" : "denied"}`}>
                            {allowed ? "✓" : "–"}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="bo-staff-note">
            * ปรับสิทธิ์รายคนได้จากปุ่ม "ปรับสิทธิ์" ในตารางพนักงาน
          </div>
        </section>
      </div>
      </>
      )}


      {tab === "schedule" && (
      <section className="bo-panel bo-staff-schedule">
        <div className="bo-panel-header">
          <div>
            <div className="bo-panel-title">วางแผนการทำงานรายสัปดาห์</div>
            <div className="bo-panel-sub">กำหนดคนต่อกะและติดตามช่องว่างของทีม</div>
          </div>
          <div className="bo-panel-actions">
            <button type="button" className="bo-btn ghost">คัดลอกสัปดาห์ก่อน</button>
            <button type="button" className="bo-btn ghost" onClick={onAutoFillSchedule}>เติมอัตโนมัติ</button>
            <button
              type="button"
              className="bo-btn"
              onClick={onSaveSchedule}
              disabled={scheduleSaving || scheduleIssues.errors.length > 0}
            >
              {scheduleSaving ? "กำลังบันทึก..." : "บันทึกแผนกะ"}
            </button>
          </div>
        </div>
        <div className="bo-shift-editor">
          <div>
            <div className="bo-panel-title">ตั้งค่ากะ</div>
            <div className="bo-panel-sub">แก้ไขชื่อ เวลา และจำนวนขั้นต่ำต่อกะ</div>
          </div>
          <div className="bo-shift-editor-grid">
            {shiftSlots.map((slot) => {
              const minRequired = shiftMinimum[slot.id] ?? 0;
              return (
                <div key={slot.id} className="bo-shift-edit-row">
                  <input
                    type="text"
                    className="bo-shift-input"
                    value={slot.label}
                    onChange={(event) => onUpdateShiftSlot(slot.id, { label: event.target.value })}
                    placeholder="ชื่อกะ"
                  />
                  <input
                    type="time"
                    className="bo-shift-time"
                    value={slot.start}
                    onChange={(event) => onUpdateShiftSlot(slot.id, { start: event.target.value })}
                  />
                  <span className="bo-shift-sep">-</span>
                  <input
                    type="time"
                    className="bo-shift-time"
                    value={slot.end}
                    onChange={(event) => onUpdateShiftSlot(slot.id, { end: event.target.value })}
                  />
                  <div className="bo-shift-min">
                    <span className="bo-staff-meta">ขั้นต่ำ</span>
                    <input
                      type="number"
                      min="0"
                      value={minRequired}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        onSetShiftMinimum((prev) => ({ ...prev, [slot.id]: Number.isFinite(value) ? value : 0 }));
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="bo-action-btn danger"
                    onClick={() => onRemoveShiftSlot(slot.id)}
                    disabled={shiftSlots.length <= 1}
                  >
                    ลบกะ
                  </button>
                </div>
              );
            })}
            <button type="button" className="bo-btn ghost" onClick={onAddShiftSlot}>
              + เพิ่มกะ
            </button>
          </div>
        </div>
        <div className="bo-shift-note">
          ตั้งค่าเป้าหมายขั้นต่ำต่อกะ: {shiftMinimumSummary || "-"}
        </div>
        <div className="bo-shift-alerts">
          {scheduleAlert ? (
            <div className="bo-shift-alert error">{scheduleAlert}</div>
          ) : null}
          {scheduleIssues.errors.length > 0 ? (
            <div className="bo-shift-alert error">
              <div className="bo-shift-alert-title">ข้อผิดพลาด {scheduleIssues.errors.length} รายการ</div>
              <ul>
                {scheduleIssues.errors.slice(0, 5).map((item, index) => (
                  <li key={`schedule-error-${index}`}>{item}</li>
                ))}
              </ul>
              {scheduleIssues.errors.length > 5 ? (
                <div className="bo-shift-alert-more">และอีก {scheduleIssues.errors.length - 5} รายการ</div>
              ) : null}
            </div>
          ) : null}
          {scheduleIssues.warnings.length > 0 ? (
            <div className="bo-shift-alert warning">
              <div className="bo-shift-alert-title">คำเตือน {scheduleIssues.warnings.length} รายการ</div>
              <ul>
                {scheduleIssues.warnings.slice(0, 5).map((item, index) => (
                  <li key={`schedule-warning-${index}`}>{item}</li>
                ))}
              </ul>
              {scheduleIssues.warnings.length > 5 ? (
                <div className="bo-shift-alert-more">และอีก {scheduleIssues.warnings.length - 5} รายการ</div>
              ) : null}
            </div>
          ) : null}
          {scheduleSaveNote ? (
            <div className="bo-shift-alert success">{scheduleSaveNote}</div>
          ) : null}
        </div>
        <div className="bo-shift-wrap">
          <div className="bo-shift-grid">
            <div className="bo-shift-head">กะ/วัน</div>
            {staffShiftDays.map((day) => (
              <div key={day} className="bo-shift-head">{day}</div>
            ))}
            {shiftSlots.map((slot) => (
              <div key={slot.id} className="bo-shift-row">
                <div className="bo-shift-slot">
                  <div className="bo-shift-title">{slot.label}</div>
                  <div className="bo-staff-meta">{slot.start} - {slot.end}</div>
                </div>
                {staffShiftDays.map((day) => {
                  const plan = shiftPlan[day]?.[slot.id] ?? [];
                  const required = shiftMinimum[slot.id] ?? 0;
                  const gap = Math.max(0, required - plan.length);
                  const availableStaff = staffMembers
                    .filter((member) => !plan.includes(member.id) && canAssignStaffToSlot(day, slot.id, member.id))
                    .sort((a, b) => {
                      const aWork = workloadByStaff.get(a.id);
                      const bWork = workloadByStaff.get(b.id);
                      const shiftDiff = (aWork?.shifts ?? 0) - (bWork?.shifts ?? 0);
                      if (shiftDiff !== 0) return shiftDiff;
                      const hourDiff = (aWork?.hours ?? 0) - (bWork?.hours ?? 0);
                      if (hourDiff !== 0) return hourDiff;
                      return a.name.localeCompare(b.name);
                    });
                  return (
                    <div
                      key={`${slot.id}-${day}`}
                      className={`bo-shift-cell${gap >= 2 ? " is-critical" : gap === 1 ? " is-gap" : ""}`}
                    >
                      <div className="bo-shift-names">
                        {plan.length === 0 ? (
                          <span className="bo-shift-empty">ยังว่าง</span>
                        ) : (
                          plan.map((staffId) => {
                            const staff = staffById.get(staffId);
                            return (
                              <span key={`${slot.id}-${day}-${staffId}`} className="bo-shift-name">
                                {staff?.name ?? staffId}
                                <button
                                  type="button"
                                  className="bo-shift-remove"
                                  onClick={() => onRemoveStaffFromPlan(day, slot.id, staffId)}
                                  aria-label="ลบพนักงาน"
                                >
                                  ×
                                </button>
                              </span>
                            );
                          })
                        )}
                      </div>
                      <div className="bo-shift-add">
                        <select
                          className="bo-shift-select"
                          defaultValue=""
                          disabled={availableStaff.length === 0}
                          onChange={(event) => {
                            const staffId = event.target.value;
                            if (!staffId) return;
                            onAddStaffToPlan(day, slot.id, staffId);
                            event.currentTarget.value = "";
                          }}
                        >
                          <option value="">
                            {availableStaff.length === 0 ? "เต็มแล้ว" : "+ เพิ่มพนักงาน"}
                          </option>
                          {availableStaff.map((member) => (
                            <option key={`${slot.id}-${day}-${member.id}`} value={member.id}>
                              {member.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      {gap > 0 ? (
                        <span className="bo-shift-gap">ขาดอีก {gap}</span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <div className="bo-days-off">
          <div className="bo-days-off-header">
            <div>
              <div className="bo-panel-title">สรุปวันหยุด</div>
              <div className="bo-panel-sub">คำนวณอัตโนมัติหรือกำหนดเอง</div>
            </div>
            <div className="bo-days-off-toggle">
              <button
                type="button"
                className={`bo-filter-pill${daysOffMode === "auto" ? " active" : ""}`}
                onClick={() => onDaysOffModeChange("auto")}
              >
                อัตโนมัติ
              </button>
              <button
                type="button"
                className={`bo-filter-pill${daysOffMode === "manual" ? " active" : ""}`}
                onClick={() => onDaysOffModeChange("manual")}
              >
                กำหนดเอง
              </button>
            </div>
          </div>
          <div className="bo-days-off-controls">
            <label className="bo-days-off-rule">
              <span>ขั้นต่ำ/สัปดาห์</span>
              <input
                type="number"
                min="0"
                max={staffShiftDays.length}
                value={daysOffMin}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  onDaysOffMinChange(Number.isFinite(value) ? value : 0);
                }}
              />
            </label>
            <label className="bo-days-off-rule">
              <span>สูงสุด/สัปดาห์</span>
              <input
                type="number"
                min="0"
                max={staffShiftDays.length}
                value={daysOffMax}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  onDaysOffMaxChange(Number.isFinite(value) ? value : 0);
                }}
              />
            </label>
            <label className="bo-days-off-rule toggle">
              <input
                type="checkbox"
                checked={allowDoubleShift}
                onChange={(event) => onAllowDoubleShiftChange(event.target.checked)}
              />
              <span>อนุญาตควงกะ (Double Shift)</span>
            </label>
          </div>
          <div className="bo-days-off-grid">
            {staffMembers.map((member) => {
              const autoDaysOff = daysOffAuto[member.id] ?? 0;
              const manualValue = manualDaysOff[member.id] ?? autoDaysOff;
              return (
                <div key={member.id} className="bo-days-off-card">
                  <div>
                    <div className="bo-days-off-name">{member.name}</div>
                    <div className="bo-staff-meta">{member.team}</div>
                  </div>
                  {daysOffMode === "auto" ? (
                    <div className="bo-days-off-value">{autoDaysOff} วัน</div>
                  ) : (
                    <input
                      type="number"
                      min="0"
                      max={staffShiftDays.length}
                      className="bo-days-off-input"
                      value={manualValue}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        onSetManualDaysOff((prev) => ({
                          ...prev,
                          [member.id]: Number.isFinite(value) ? value : 0
                        }));
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className="bo-workload">
          <div>
            <div className="bo-panel-title">สรุปภาระงานรายคน</div>
            <div className="bo-panel-sub">จำนวนกะและชั่วโมงรวมต่อสัปดาห์</div>
          </div>
          <div className="bo-table-wrap">
            <table className="bo-table bo-workload-table">
              <thead>
                <tr>
                  <th>พนักงาน</th>
                  <th className="bo-center">จำนวนกะ</th>
                  <th className="bo-center">ชั่วโมงรวม</th>
                  <th className="bo-center">วันทำงาน</th>
                  <th className="bo-center">วันหยุด</th>
                </tr>
              </thead>
              <tbody>
                {scheduleIssues.workload.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="bo-empty">ยังไม่มีข้อมูลภาระงาน</td>
                  </tr>
                ) : (
                  scheduleIssues.workload.map((row) => {
                    const isOverload = row.shifts > workloadStats.avgShifts + 1
                      || row.hours > workloadStats.avgHours + 4;
                    const isHeavy = !isOverload && (
                      row.shifts > workloadStats.avgShifts
                      || row.hours > workloadStats.avgHours + 2
                    );
                    return (
                      <tr
                        key={row.staffId}
                        className={isOverload ? "is-overload" : isHeavy ? "is-heavy" : undefined}
                      >
                        <td>{row.name}</td>
                        <td className="bo-center">{row.shifts}</td>
                        <td className="bo-center">{row.hours}</td>
                        <td className="bo-center">{row.daysWorked}</td>
                        <td className="bo-center">{row.daysOff}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
      )}
    </>
  );
}
