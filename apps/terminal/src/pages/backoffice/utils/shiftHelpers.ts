import type { ShiftPlanSlots, ShiftSlot } from "../../../state/staffTypes";
import { staffShiftDays } from "../constants";

export function parseTimeToMinutes(value: string) {
  if (!value) return null;
  const parts = value.split(":");
  if (parts.length !== 2) return null;
  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function buildShiftRange(slot: ShiftSlot) {
  const start = parseTimeToMinutes(slot.start);
  const end = parseTimeToMinutes(slot.end);
  if (start === null || end === null) return null;
  const adjustedEnd = end <= start ? end + 24 * 60 : end;
  return { start, end: adjustedEnd };
}

export function rangesOverlap(a: { start: number; end: number }, b: { start: number; end: number }) {
  return a.start < b.end && b.start < a.end;
}

export function normalizeShiftPlan(plan: Record<string, ShiftPlanSlots>, slots: ShiftSlot[]) {
  const slotIds = slots.map((slot) => slot.id);
  const slotIdSet = new Set(slotIds);
  let changed = false;
  const next: Record<string, ShiftPlanSlots> = {};

  for (const day of staffShiftDays) {
    const dayPlan = plan[day] ?? {};
    if (!plan[day]) changed = true;
    const normalized: ShiftPlanSlots = {};
    for (const slotId of slotIds) {
      const list = Array.isArray(dayPlan[slotId]) ? dayPlan[slotId] : [];
      if (!Array.isArray(dayPlan[slotId])) changed = true;
      normalized[slotId] = list;
    }
    for (const slotId of Object.keys(dayPlan)) {
      if (!slotIdSet.has(slotId)) changed = true;
    }
    next[day] = normalized;
  }

  for (const day of Object.keys(plan)) {
    if (!staffShiftDays.includes(day)) changed = true;
  }

  return changed ? next : plan;
}
