import type { Ticket } from "@pos/shared";
import type { TableStatus } from "../state/types";
import { STATUS } from "../state/types";

export function getTableStatus(tableId: string, tickets: Record<string, Ticket>): TableStatus {
  const ticket = tickets[tableId];
  if (!ticket) return "AVAILABLE";
  if (ticket.isReserved) return "RESERVED";
  if (ticket.isBilled) return "BILLED";

  const hasItems = ticket.items.some((it) => it.status === STATUS.DRAFT || it.status === STATUS.SENT);
  return hasItems ? "OCCUPIED" : "AVAILABLE";
}
