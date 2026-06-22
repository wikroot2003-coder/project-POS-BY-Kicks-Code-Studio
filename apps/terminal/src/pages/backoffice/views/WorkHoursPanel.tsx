import type { AttendanceRecord, StaffMember } from "@pos/shared";

type Row = {
  staffId: string;
  name: string;
  team: string;
  daysWorked: number;
  totalMinutes: number;
  netMinutes: number;
  overtimeMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  breakMinutes: number;
  estimatedPay: number;
  payNote: string;
};

function minutesToHrm(m: number) {
  if (!Number.isFinite(m) || m <= 0) return "-";
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h} ชม. ${mm} น.`;
}

function aggregate(records: AttendanceRecord[], staff: StaffMember[]): Row[] {
  const staffById = new Map(staff.map((m) => [m.id, m]));
  const map = new Map<string, Row>();

  for (const r of records) {
    if (!r.checkIn || !r.checkOut) continue;
    const member = staffById.get(r.staffId);
    if (!member) continue;
    const row = map.get(r.staffId) ?? {
      staffId: r.staffId,
      name: member.name,
      team: member.team,
      daysWorked: 0,
      totalMinutes: 0,
      netMinutes: 0,
      overtimeMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      breakMinutes: 0,
      estimatedPay: 0,
      payNote: ""
    };
    row.daysWorked += 1;
    const totalMs = r.checkOut - r.checkIn;
    const total = Math.max(0, Math.round(totalMs / 60000));
    row.totalMinutes += total;
    row.breakMinutes += r.breakMinutes ?? 0;
    row.netMinutes += r.netWorkMinutes ?? Math.max(0, total - (r.breakMinutes ?? 0));
    row.overtimeMinutes += r.overtimeMinutes ?? 0;
    row.lateMinutes += r.lateMinutes ?? 0;
    row.earlyLeaveMinutes += r.earlyLeaveMinutes ?? 0;
    map.set(r.staffId, row);
  }

  // Compute estimated pay
  for (const row of map.values()) {
    const m = staffById.get(row.staffId);
    if (!m?.salaryType) {
      row.payNote = "ไม่ระบุประเภทค่าจ้าง";
      continue;
    }
    if (m.salaryType === "hourly") {
      const rate = m.hourlyWage ?? 0;
      row.estimatedPay = (row.netMinutes / 60) * rate;
      row.payNote = `${rate.toLocaleString()} ฿/ชม.`;
    } else if (m.salaryType === "daily") {
      const rate = m.dailyWage ?? 0;
      row.estimatedPay = row.daysWorked * rate;
      row.payNote = `${rate.toLocaleString()} ฿/วัน × ${row.daysWorked} วัน`;
    } else if (m.salaryType === "monthly") {
      row.estimatedPay = m.monthlySalary ?? 0;
      row.payNote = "ตามเงินเดือนรายเดือน";
    }
  }

  return Array.from(map.values()).sort((a, b) => b.netMinutes - a.netMinutes);
}

type WorkHoursPanelProps = {
  records: AttendanceRecord[];
  staffMembers: StaffMember[];
  rangeStart: string;
  rangeEnd: string;
  onRangeStartChange: (date: string) => void;
  onRangeEndChange: (date: string) => void;
  loading: boolean;
  error: string;
  onReload: () => void;
  preset: "week" | "month" | "custom";
  onPresetChange: (p: "week" | "month" | "custom") => void;
};

export default function WorkHoursPanel({
  records,
  staffMembers,
  rangeStart,
  rangeEnd,
  onRangeStartChange,
  onRangeEndChange,
  loading,
  error,
  onReload,
  preset,
  onPresetChange
}: WorkHoursPanelProps) {
  const rows = aggregate(records, staffMembers);
  const total = rows.reduce((sum, r) => ({
    daysWorked: sum.daysWorked + r.daysWorked,
    netMinutes: sum.netMinutes + r.netMinutes,
    overtimeMinutes: sum.overtimeMinutes + r.overtimeMinutes,
    lateMinutes: sum.lateMinutes + r.lateMinutes,
    estimatedPay: sum.estimatedPay + r.estimatedPay
  }), { daysWorked: 0, netMinutes: 0, overtimeMinutes: 0, lateMinutes: 0, estimatedPay: 0 });

  return (
    <section className="bo-panel">
      <div className="bo-panel-header">
        <div>
          <div className="bo-panel-title">สรุปชั่วโมงทำงาน & ประมาณค่าจ้าง</div>
          <div className="bo-panel-sub">รวมชั่วโมงสุทธิ (หักเวลาพัก), OT, สาย และประมาณการจ่ายตามประเภทค่าจ้าง</div>
        </div>
        <div className="bo-panel-actions">
          <button type="button" className="bo-btn ghost" onClick={onReload}>รีเฟรช</button>
        </div>
      </div>

      <div className="bo-staff-toolbar">
        <div className="bo-traffic-filters">
          <button type="button" className={`bo-filter-pill${preset === "week" ? " active" : ""}`} onClick={() => onPresetChange("week")}>สัปดาห์นี้</button>
          <button type="button" className={`bo-filter-pill${preset === "month" ? " active" : ""}`} onClick={() => onPresetChange("month")}>เดือนนี้</button>
          <button type="button" className={`bo-filter-pill${preset === "custom" ? " active" : ""}`} onClick={() => onPresetChange("custom")}>กำหนดเอง</button>
        </div>
        <div className="bo-filter-group">
          <span className="bo-filter-label">ตั้งแต่</span>
          <input
            type="date"
            className="bo-history-input"
            value={rangeStart}
            onChange={(e) => onRangeStartChange(e.target.value)}
            disabled={preset !== "custom"}
          />
        </div>
        <div className="bo-filter-group">
          <span className="bo-filter-label">ถึง</span>
          <input
            type="date"
            className="bo-history-input"
            value={rangeEnd}
            onChange={(e) => onRangeEndChange(e.target.value)}
            disabled={preset !== "custom"}
          />
        </div>
      </div>

      {error ? <div className="bo-error">{error}</div> : null}

      <div className="bo-table-wrap">
        <table className="bo-table">
          <thead>
            <tr>
              <th>พนักงาน</th>
              <th className="bo-center">วันทำงาน</th>
              <th className="bo-center">ชั่วโมงสุทธิ</th>
              <th className="bo-center">OT</th>
              <th className="bo-center">สาย</th>
              <th className="bo-center">พัก</th>
              <th className="bo-right">ประมาณค่าจ้าง</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="bo-empty">กำลังโหลด...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={7} className="bo-empty">ไม่พบข้อมูลในช่วงที่เลือก</td></tr>
            ) : rows.map((row) => (
              <tr key={row.staffId}>
                <td>
                  <div className="bo-staff-name">{row.name}</div>
                  <div className="bo-staff-meta">{row.team || "-"}</div>
                </td>
                <td className="bo-center">{row.daysWorked}</td>
                <td className="bo-center">{minutesToHrm(row.netMinutes)}</td>
                <td className="bo-center">{minutesToHrm(row.overtimeMinutes)}</td>
                <td className="bo-center">{row.lateMinutes > 0 ? `${row.lateMinutes} น.` : "-"}</td>
                <td className="bo-center">{row.breakMinutes > 0 ? `${row.breakMinutes} น.` : "-"}</td>
                <td className="bo-right">
                  <div>฿{row.estimatedPay.toLocaleString(undefined, { maximumFractionDigits: 0 })}</div>
                  <div className="bo-staff-meta">{row.payNote}</div>
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 ? (
            <tfoot>
              <tr className="bo-summary-row">
                <td className="bo-summary-label">รวม {rows.length} คน</td>
                <td className="bo-center bo-summary-value">{total.daysWorked} วัน</td>
                <td className="bo-center bo-summary-value">{minutesToHrm(total.netMinutes)}</td>
                <td className="bo-center bo-summary-value">{minutesToHrm(total.overtimeMinutes)}</td>
                <td className="bo-center bo-summary-value">{total.lateMinutes > 0 ? `${total.lateMinutes} น.` : "-"}</td>
                <td className="bo-center"></td>
                <td className="bo-right bo-summary-value"><strong>฿{total.estimatedPay.toLocaleString(undefined, { maximumFractionDigits: 0 })}</strong></td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </section>
  );
}
