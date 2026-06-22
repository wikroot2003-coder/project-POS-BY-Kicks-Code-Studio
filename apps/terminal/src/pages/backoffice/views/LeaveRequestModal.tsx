import type { LeaveType, StaffMember } from "@pos/shared";

const leaveTypeLabel: Record<LeaveType, string> = {
  sick: "ลาป่วย",
  personal: "ลากิจ",
  vacation: "ลาพักร้อน"
};

type LeaveRequestDraft = {
  staffId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  reason: string;
};

type LeaveRequestModalProps = {
  open: boolean;
  draft: LeaveRequestDraft;
  staffMembers: StaffMember[];
  error: string;
  saving: boolean;
  onChange: (patch: Partial<LeaveRequestDraft>) => void;
  onClose: () => void;
  onSubmit: () => void;
};

export default function LeaveRequestModal({
  open,
  draft,
  staffMembers,
  error,
  saving,
  onChange,
  onClose,
  onSubmit
}: LeaveRequestModalProps) {
  if (!open) return null;
  return (
    <div
      className="bo-modal-overlay"
      role="button"
      tabIndex={0}
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="bo-modal" onClick={(e) => e.stopPropagation()}>
        <div className="bo-modal-header">
          <div className="bo-modal-title">บันทึกคำขอลา</div>
        </div>
        <div className="bo-modal-body">
          <div className="bo-form-group">
            <label>พนักงาน *</label>
            <select
              value={draft.staffId}
              onChange={(e) => onChange({ staffId: e.target.value })}
            >
              <option value="">เลือกพนักงาน</option>
              {staffMembers.map((m) => (
                <option key={m.id} value={m.id}>{m.name}{m.nickname ? ` (${m.nickname})` : ""}</option>
              ))}
            </select>
          </div>
          <div className="bo-form-group">
            <label>ประเภทการลา *</label>
            <select
              value={draft.type}
              onChange={(e) => onChange({ type: e.target.value as LeaveType })}
            >
              {(["sick", "personal", "vacation"] as LeaveType[]).map((t) => (
                <option key={t} value={t}>{leaveTypeLabel[t]}</option>
              ))}
            </select>
          </div>
          <div className="bo-form-row">
            <div className="bo-form-group">
              <label>วันที่เริ่ม *</label>
              <input
                type="date"
                value={draft.startDate}
                onChange={(e) => onChange({ startDate: e.target.value })}
              />
            </div>
            <div className="bo-form-group">
              <label>วันที่สิ้นสุด *</label>
              <input
                type="date"
                value={draft.endDate}
                onChange={(e) => onChange({ endDate: e.target.value })}
              />
            </div>
          </div>
          <div className="bo-form-group">
            <label>เหตุผล</label>
            <textarea
              rows={3}
              value={draft.reason}
              onChange={(e) => onChange({ reason: e.target.value })}
              placeholder="ระบุเหตุผลการลา (ไม่บังคับ)"
            />
          </div>
          {error && <div className="bo-form-error">{error}</div>}
        </div>
        <div className="bo-modal-footer">
          <button type="button" className="bo-btn ghost" onClick={onClose}>ยกเลิก</button>
          <button type="button" className="bo-btn" onClick={onSubmit} disabled={saving}>
            {saving ? "กำลังบันทึก..." : "บันทึก"}
          </button>
        </div>
      </div>
    </div>
  );
}
