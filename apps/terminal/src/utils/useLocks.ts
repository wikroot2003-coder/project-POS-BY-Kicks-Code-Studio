import { useEffect, useState } from "react";
import { getLocks, LOCK_POLL_MS, type LockInfo } from "./lockApi";

type LockMap = Record<string, LockInfo>;

export function useLocks(enabled = true) {
  const [locks, setLocks] = useState<LockMap>({});

  useEffect(() => {
    if (!enabled) {
      setLocks({});
      return;
    }

    let alive = true;

    const tick = async () => {
      const res = await getLocks();
      if (!alive || !res.ok) return;
      const next: LockMap = {};
      for (const lock of res.locks) {
        next[lock.tableId] = lock;
      }
      setLocks(next);
    };

    void tick();
    const id = setInterval(tick, LOCK_POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [enabled]);

  return locks;
}
