import type {
  StaffMember,
  StaffRoleId,
  ShiftSlot,
  ShiftSlotId,
  ShiftPlanSlots,
  DaysOffMode,
  AttendanceRecord,
  AttendanceSummary,
  PermissionId,
  StaffPermissions,
  AuditLog,
  LeaveRequest,
  LeaveType,
  LeaveRequestStatus
} from "@pos/shared";

export type StaffStore = {
  members: StaffMember[];
};

export type ShiftStore = {
  slots: ShiftSlot[];
  minimum: Record<ShiftSlotId, number>;
};

export type ScheduleStore = {
  weekId?: string;
  plan: Record<string, ShiftPlanSlots>;
};

export type DaysOffStore = {
  mode: DaysOffMode;
  manual: Record<string, number>;
  minPerWeek: number;
  maxPerWeek: number;
  allowDoubleShift: boolean;
};

export type AttendanceStore = {
  records: AttendanceRecord[];
};

export type PermissionsStore = {
  custom: StaffPermissions[];
};

export type AuditStore = {
  logs: AuditLog[];
};

type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

const API_BASE = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env
  .VITE_API_BASE ?? "http://localhost:4001";

async function requestJson<T>(path: string, options?: RequestInit): Promise<ApiResponse<T>> {
  try {
    const res = await fetch(`${API_BASE}${path}`, options);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "request_failed" };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: "network_error" };
  }
}

export async function getStaffStore(): Promise<ApiResponse<{ staff: StaffStore }>> {
  return requestJson<{ staff: StaffStore }>("/staff", { method: "GET" });
}

export async function saveStaffStore(staff: StaffStore): Promise<ApiResponse<{ staff: StaffStore }>> {
  return requestJson<{ staff: StaffStore }>("/staff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ staff })
  });
}

export async function getShiftStore(): Promise<ApiResponse<{ shifts: ShiftStore }>> {
  return requestJson<{ shifts: ShiftStore }>("/shifts", { method: "GET" });
}

export async function saveShiftStore(shifts: ShiftStore): Promise<ApiResponse<{ shifts: ShiftStore }>> {
  return requestJson<{ shifts: ShiftStore }>("/shifts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ shifts })
  });
}

export async function getScheduleStore(): Promise<ApiResponse<{ schedule: ScheduleStore }>> {
  return requestJson<{ schedule: ScheduleStore }>("/schedule/weekly", { method: "GET" });
}

export async function saveScheduleStore(schedule: ScheduleStore): Promise<ApiResponse<{ schedule: ScheduleStore }>> {
  return requestJson<{ schedule: ScheduleStore }>("/schedule/weekly", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ schedule })
  });
}

export async function getDaysOffStore(): Promise<ApiResponse<{ daysOff: DaysOffStore }>> {
  return requestJson<{ daysOff: DaysOffStore }>("/days-off", { method: "GET" });
}

export async function saveDaysOffStore(daysOff: DaysOffStore): Promise<ApiResponse<{ daysOff: DaysOffStore }>> {
  return requestJson<{ daysOff: DaysOffStore }>("/days-off", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ daysOff })
  });
}

export async function getAttendance(date?: string, staffId?: string): Promise<ApiResponse<{
  records: AttendanceRecord[];
  summary: AttendanceSummary;
}>> {
  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (staffId) params.set("staffId", staffId);
  const query = params.toString() ? `?${params.toString()}` : "";
  return requestJson(`/attendance${query}`, { method: "GET" });
}

export async function getAttendanceRange(from: string, to: string, staffId?: string): Promise<ApiResponse<{
  records: AttendanceRecord[];
  summary: AttendanceSummary;
}>> {
  const params = new URLSearchParams();
  params.set("from", from);
  params.set("to", to);
  if (staffId) params.set("staffId", staffId);
  return requestJson(`/attendance?${params.toString()}`, { method: "GET" });
}

export async function checkIn(staffId: string, shiftId: string, performedBy?: string): Promise<ApiResponse<{
  record: AttendanceRecord;
}>> {
  return requestJson("/attendance/checkin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ staffId, shiftId, performedBy })
  });
}

export async function checkOut(staffId: string, performedBy?: string): Promise<ApiResponse<{
  record: AttendanceRecord;
}>> {
  return requestJson("/attendance/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ staffId, performedBy })
  });
}

export async function overrideAttendance(
  recordId: string,
  status: string,
  notes: string,
  approvedBy: string
): Promise<ApiResponse<{ record: AttendanceRecord }>> {
  return requestJson("/attendance/override", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recordId, status, notes, approvedBy })
  });
}

export async function recordLeave(
  staffId: string,
  shiftId: string,
  approvedBy: string,
  date?: string,
  notes?: string
): Promise<ApiResponse<{ attendance: AttendanceStore }>> {
  return requestJson("/attendance/leave", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ staffId, shiftId, approvedBy, date, notes })
  });
}

export async function getPermissions(staffId?: string): Promise<ApiResponse<{
  permissions: StaffPermissions | PermissionsStore | null;
}>> {
  const query = staffId ? `?staffId=${encodeURIComponent(staffId)}` : "";
  return requestJson(`/permissions${query}`, { method: "GET" });
}

export async function savePermissions(
  staffId: string,
  permissions: PermissionId[],
  updatedBy: string
): Promise<ApiResponse<{ permissions: StaffPermissions }>> {
  return requestJson("/permissions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ staffId, permissions, updatedBy })
  });
}

export async function deletePermissions(staffId: string): Promise<ApiResponse<Record<string, never>>> {
  return requestJson(`/permissions/${encodeURIComponent(staffId)}`, { method: "DELETE" });
}

export async function getAuditLogs(options?: {
  action?: string;
  targetId?: string;
  targetType?: string;
  limit?: number;
}): Promise<ApiResponse<{ logs: AuditLog[] }>> {
  const params = new URLSearchParams();
  if (options?.action) params.set("action", options.action);
  if (options?.targetId) params.set("targetId", options.targetId);
  if (options?.targetType) params.set("targetType", options.targetType);
  if (options?.limit) params.set("limit", String(options.limit));
  const query = params.toString() ? `?${params.toString()}` : "";
  return requestJson(`/audit${query}`, { method: "GET" });
}

export async function verifyPin(pin: string): Promise<ApiResponse<{
  staff: { id: string; name: string; nickname: string; role: StaffRoleId };
}>> {
  return requestJson("/staff/verify-pin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin })
  });
}

export async function createOrUpdateStaffMember(
  member: Partial<StaffMember> & { name: string; pin: string; id?: string },
  performedBy?: string
): Promise<ApiResponse<{ member: StaffMember }>> {
  return requestJson("/staff/member", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ member, performedBy })
  });
}

export async function deleteStaffMember(
  staffId: string,
  performedBy?: string
): Promise<ApiResponse<Record<string, never>>> {
  const query = performedBy ? `?performedBy=${encodeURIComponent(performedBy)}` : "";
  return requestJson(`/staff/member/${encodeURIComponent(staffId)}${query}`, { method: "DELETE" });
}

export async function getLeaveRequests(filters?: {
  staffId?: string;
  status?: LeaveRequestStatus;
}): Promise<ApiResponse<{ requests: LeaveRequest[] }>> {
  const params = new URLSearchParams();
  if (filters?.staffId) params.set("staffId", filters.staffId);
  if (filters?.status) params.set("status", filters.status);
  const query = params.toString() ? `?${params.toString()}` : "";
  return requestJson(`/leave-requests${query}`, { method: "GET" });
}

export async function createLeaveRequest(payload: {
  staffId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  reason: string;
  performedBy?: string;
}): Promise<ApiResponse<{ request: LeaveRequest }>> {
  return requestJson("/leave-requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function reviewLeaveRequest(
  requestId: string,
  action: "approve" | "reject" | "cancel",
  reviewedBy: string,
  reviewNote?: string
): Promise<ApiResponse<{ request: LeaveRequest }>> {
  return requestJson(`/leave-requests/${encodeURIComponent(requestId)}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reviewedBy, reviewNote })
  });
}

export async function startBreak(
  staffId: string,
  performedBy?: string
): Promise<ApiResponse<{ record: AttendanceRecord }>> {
  return requestJson("/attendance/break-start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ staffId, performedBy })
  });
}

export async function endBreak(
  staffId: string,
  performedBy?: string
): Promise<ApiResponse<{ record: AttendanceRecord }>> {
  return requestJson("/attendance/break-end", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ staffId, performedBy })
  });
}
