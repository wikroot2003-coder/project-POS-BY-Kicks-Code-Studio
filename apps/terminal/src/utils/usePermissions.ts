import { useEffect, useMemo, useState } from "react";
import type { PermissionId, StaffRoleId } from "@pos/shared";
import { DEFAULT_ROLE_PERMISSIONS } from "@pos/shared";
import { getPermissions } from "./staffApi";

type CustomPermissionPayload = {
  staffId: string;
  permissions: PermissionId[];
};

function isStaffPermissions(
  payload: unknown
): payload is CustomPermissionPayload {
  if (!payload || typeof payload !== "object") return false;
  const value = payload as Record<string, unknown>;
  return typeof value.staffId === "string" && Array.isArray(value.permissions);
}

export function usePermissions(staffId: string | null, role: StaffRoleId | null) {
  const [custom, setCustom] = useState<PermissionId[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!staffId) {
      setCustom(null);
      return;
    }
    void getPermissions(staffId).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setCustom(null);
        return;
      }
      const payload = res.data?.permissions;
      if (isStaffPermissions(payload)) {
        setCustom(payload.permissions);
      } else {
        setCustom(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [staffId]);

  const permissions = useMemo<PermissionId[]>(() => {
    if (custom && custom.length > 0) return custom;
    if (!role) return [];
    return DEFAULT_ROLE_PERMISSIONS[role] ?? [];
  }, [custom, role]);

  const has = useMemo(() => {
    const set = new Set(permissions);
    return (perm: PermissionId) => set.has(perm);
  }, [permissions]);

  return { permissions, has };
}
