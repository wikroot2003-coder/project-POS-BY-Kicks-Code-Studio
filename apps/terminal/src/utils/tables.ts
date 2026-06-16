import type { Zone } from "@pos/shared";
import { pad } from "./helpers";

export function buildTablesForZone(zone: Zone): string[] {
  if (zone === "OUT") return Array.from({ length: 100 }, (_, i) => `OUT-${pad(i + 1, 3)}`);
  if (zone === "AIR_A") return Array.from({ length: 25 }, (_, i) => `A-${pad(i + 1, 2)}`);
  if (zone === "AIR_B") return Array.from({ length: 8 }, (_, i) => `B-${pad(i + 1, 2)}`);
  if (zone === "AIR_C") return Array.from({ length: 16 }, (_, i) => `C-${pad(i + 1, 2)}`);
  if (zone === "AIR_D") return Array.from({ length: 28 }, (_, i) => `D-${pad(i + 1, 2)}`);
  if (zone.startsWith("VIP")) return [`${zone}-01`];
  return [];
}
