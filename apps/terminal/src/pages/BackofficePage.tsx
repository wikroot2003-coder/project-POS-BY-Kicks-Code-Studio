import type { Printer, PrinterStatus, PermissionId, AttendanceRecord, AttendanceStatus, LeaveRequest, LeaveRequestStatus, LeaveType } from "@pos/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import { KOT_TYPE } from "../state/types";
import { formatTime, makeId, pad } from "../utils/helpers";
import { generateBarcodeSVG, generateCustomerCode } from "../utils/barcode";
import {
  bulkCreateTables,
  createZone,
  deleteTable,
  deleteZone,
  getTables,
  getZones,
  upsertTable,
  type TableRecord,
  type ZoneRecord
} from "../utils/floorApi";
import {
  getDaysOffStore,
  getScheduleStore,
  getShiftStore,
  getStaffStore,
  saveDaysOffStore,
  saveScheduleStore,
  saveShiftStore,
  getAttendance,
  checkIn,
  checkOut,
  savePermissions,
  createOrUpdateStaffMember,
  deleteStaffMember,
  verifyPin,
  getLeaveRequests,
  createLeaveRequest,
  reviewLeaveRequest,
  startBreak,
  endBreak,
  overrideAttendance,
  getAttendanceRange
} from "../utils/staffApi";
import {
  getPrinters,
  savePrinter as savePrinterApi,
  deletePrinter as deletePrinterApi,
  getPrinterStatuses
} from "../utils/printerApi";
import type {
  DaysOffMode,
  ShiftPlanSlots,
  ShiftSlot,
  ShiftSlotId,
  StaffMember,
  StaffRoleId,
  StaffStatus
} from "../state/staffTypes";

import SidebarItem from "./backoffice/components/SidebarItem";
import ActivityLogView from "./backoffice/views/ActivityLogView";
import CrmView from "./backoffice/views/CrmView";
import FloorView from "./backoffice/views/FloorView";
import MenuView from "./backoffice/views/MenuView";
import OrdersView from "./backoffice/views/OrdersView";
import StockView from "./backoffice/views/StockView";
import StaffView from "./backoffice/views/StaffView";
import DashboardView from "./backoffice/views/DashboardView";
import LeaveRequestPanel from "./backoffice/views/LeaveRequestPanel";
import LeaveRequestModal from "./backoffice/views/LeaveRequestModal";
import WorkHoursPanel from "./backoffice/views/WorkHoursPanel";
import TodayTab from "./backoffice/views/TodayTab";
import StaffTabsNav, { type StaffTabId } from "./backoffice/views/StaffTabsNav";
import {
  chartMeta,
  weekdayLabels,
  navMain,
  navAdmin,
  navMeta,
  menuStatusMeta,
  customerTierMeta,
  staffRoleMeta,
  staffStatusMeta,
  staffPermissionMeta,
  rolePermissions,
  staffShiftDays,
  inProgressStatuses,
  orderTypeLabel,
  ORDER_TYPE_KEYS,
  orderChannelColors,
  orderStatusMeta
} from "./backoffice/constants";
import {
  ORDER_BADGE_STORAGE_KEY,
  CUSTOMER_STORAGE_KEY,
  readNumberStorage,
  writeNumberStorage,
  readJsonStorage,
  writeJsonStorage
} from "./backoffice/utils/storage";
import {
  DAY_MS,
  HOUR_MS,
  toDateInput,
  formatDate,
  formatBirthday,
  isSameDay,
  formatCurrency,
  formatRelativeTime,
  buildBillNo,
  buildTableLabel,
  startOfDay
} from "./backoffice/utils/format";
import {
  toMenuItemRecord,
  sumPaidOrders,
  buildSalesSeries,
  buildTrafficDays,
  buildTrafficMonths,
  calcOrderTotal,
  inferOrderStatus,
  buildMenuDraft,
  getMenuStockStatus,
  buildCustomerDraft
} from "./backoffice/utils/orderHelpers";
import { buildChangeMeta, buildChartPaths, buildConicGradient } from "./backoffice/utils/chartHelpers";
import { buildOrdersCsvWithSummary } from "./backoffice/utils/csvExport";
import { buildShiftRange, rangesOverlap, normalizeShiftPlan } from "./backoffice/utils/shiftHelpers";
import type {
  ChartRange,
  TrafficRange,
  OrderTab,
  OrderRecord,
  OrderStatus,
  OrderType,
  OrderItem,
  MenuItemRecord,
  MenuDraft,
  MenuStockFilter,
  CustomerRecord,
  CustomerTier,
  CustomerDraft,
  ActivityFilter,
  TopProduct,
  DonutItem,
  NavId
} from "./backoffice/types";
export default function BackofficePage() {
  const { state, actions } = useApp();

  const currentUserPermissions = useMemo<PermissionId[]>(() => {
    const role = state.role as StaffRoleId | null;
    if (!role) return [];
    return rolePermissions[role] ?? [];
  }, [state.role]);

  const hasPermission = useCallback((permId: PermissionId) => {
    return currentUserPermissions.includes(permId);
  }, [currentUserPermissions]);

  const canManageStaff = hasPermission("staff_manage");
  const canManageMenu = hasPermission("menu_manage");
  const canAdjustStock = hasPermission("stock_adjust");
  const canManageFloor = hasPermission("floor_manage");
  const canViewReports = hasPermission("reports");
  const canVoidBill = hasPermission("void_bill");
  const canManageAttendance = hasPermission("attendance_manage");
  const canManageSettings = hasPermission("settings_manage");

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeNavId, setActiveNavId] = useState<NavId>("dashboard");
  const [lastSeenOrderTs, setLastSeenOrderTs] = useState(() => readNumberStorage(ORDER_BADGE_STORAGE_KEY, 0));
  const [searchQuery, setSearchQuery] = useState("");
  const [showNotifications, setShowNotifications] = useState(false);
  const [showActivityMenu, setShowActivityMenu] = useState(false);
  const [showAllProducts, setShowAllProducts] = useState(false);
  const [chartRange, setChartRange] = useState<ChartRange>("today");
  const [trafficRange, setTrafficRange] = useState<TrafficRange>("week");
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("all");
  const [orderTab, setOrderTab] = useState<OrderTab>("in_progress");
  const [refreshTick, setRefreshTick] = useState(0);
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [voidOrder, setVoidOrder] = useState<OrderRecord | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidError, setVoidError] = useState("");
  const [deleteOrder, setDeleteOrder] = useState<OrderRecord | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [historyStart, setHistoryStart] = useState(() => toDateInput(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)));
  const [historyEnd, setHistoryEnd] = useState(() => toDateInput(new Date()));
  const [historyStartTime, setHistoryStartTime] = useState("00:00");
  const [historyEndTime, setHistoryEndTime] = useState("23:59");
  const [orderStatusFilter, setOrderStatusFilter] = useState<OrderStatus | "all">("all");
  const [orderTypeFilter, setOrderTypeFilter] = useState<OrderType | "all">("all");
  const [orderSortBy, setOrderSortBy] = useState<"createdAt" | "total">("createdAt");
  const rawMenuItems = state.menuItems;
  const menuItems = useMemo(() => rawMenuItems.map(toMenuItemRecord), [rawMenuItems]);
  const menuCategories = state.menuCategories;
  const menuLoading = state.menuLoading;
  const menuError = state.menuError;
  const [menuCategoryFilter, setMenuCategoryFilter] = useState<string>("all");
  const [menuStockFilter, setMenuStockFilter] = useState<MenuStockFilter>("all");
  const [menuEditorOpen, setMenuEditorOpen] = useState(false);
  const [editingMenu, setEditingMenu] = useState<MenuItemRecord | null>(null);
  const [menuDraft, setMenuDraft] = useState<MenuDraft>(() => buildMenuDraft(menuCategories));
  const [menuFormError, setMenuFormError] = useState("");
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [categoryDraft, setCategoryDraft] = useState("");
  const [categoryError, setCategoryError] = useState("");
  const [customers, setCustomers] = useState<CustomerRecord[]>(() => (
    readJsonStorage<CustomerRecord[]>(CUSTOMER_STORAGE_KEY, [])
  ));
  const [crmQuery, setCrmQuery] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerRecord | null>(null);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerDraft, setCustomerDraft] = useState<CustomerDraft>(() => buildCustomerDraft());
  const [customerFormError, setCustomerFormError] = useState("");
  const [customerNoteDraft, setCustomerNoteDraft] = useState("");
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState("");
  const [staffQuery, setStaffQuery] = useState("");
  const [staffRoleFilter, setStaffRoleFilter] = useState<StaffRoleId | "all">("all");
  const [staffTeamFilter, setStaffTeamFilter] = useState<string>("all");
  const [staffStatusFilter, setStaffStatusFilter] = useState<StaffStatus | "all">("all");
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [staffDraft, setStaffDraft] = useState({
    name: "",
    nickname: "",
    role: "SERVICE" as StaffRoleId,
    team: "",
    phone: "",
    email: "",
    pin: "",
    status: "active" as StaffStatus,
    hireDate: "",
    avatar: "",
    emergencyName: "",
    emergencyPhone: "",
    emergencyRelation: "",
    salaryType: "monthly" as "hourly" | "daily" | "monthly",
    hourlyWage: "",
    dailyWage: "",
    monthlySalary: "",
    leaveQuotaSick: "30",
    leaveQuotaPersonal: "3",
    leaveQuotaVacation: "6"
  });
  const [staffFormError, setStaffFormError] = useState("");
  const [staffSaving, setStaffSaving] = useState(false);
  const [deleteStaffModal, setDeleteStaffModal] = useState<StaffMember | null>(null);
  const [permissionModalOpen, setPermissionModalOpen] = useState(false);
  const [permissionStaff, setPermissionStaff] = useState<StaffMember | null>(null);
  const [permissionDraft, setPermissionDraft] = useState<PermissionId[]>([]);
  const [permissionSaving, setPermissionSaving] = useState(false);
  const [attendanceShiftFilter, setAttendanceShiftFilter] = useState<ShiftSlotId | "all">("all");
  const [attendanceStatusFilter, setAttendanceStatusFilter] = useState<AttendanceStatus | "all">("all");
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [leaveLoading, setLeaveLoading] = useState(false);
  const [leaveError, setLeaveError] = useState("");
  const [leaveFilter, setLeaveFilter] = useState<LeaveRequestStatus | "all">("pending");
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [leaveSaving, setLeaveSaving] = useState(false);
  const [leaveDraft, setLeaveDraft] = useState({
    staffId: "",
    type: "personal" as LeaveType,
    startDate: "",
    endDate: "",
    reason: ""
  });
  const [leaveDraftError, setLeaveDraftError] = useState("");
  const [workHoursRecords, setWorkHoursRecords] = useState<AttendanceRecord[]>([]);
  const [workHoursLoading, setWorkHoursLoading] = useState(false);
  const [workHoursError, setWorkHoursError] = useState("");
  const [staffTab, setStaffTab] = useState<StaffTabId>("today");
  const [workHoursPreset, setWorkHoursPreset] = useState<"week" | "month" | "custom">("week");
  const [workHoursStart, setWorkHoursStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - d.getDay());
    return toDateInput(d);
  });
  const [workHoursEnd, setWorkHoursEnd] = useState(() => toDateInput(new Date()));
  const [checkInModalOpen, setCheckInModalOpen] = useState(false);
  const [checkInPin, setCheckInPin] = useState("");
  const [checkInError, setCheckInError] = useState("");
  const [checkInStaff, setCheckInStaff] = useState<{ id: string; name: string; role: StaffRoleId } | null>(null);
  const [checkInShift, setCheckInShift] = useState<ShiftSlotId>("");
  const [showStaffPin, setShowStaffPin] = useState(false);
  const [shiftSlots, setShiftSlots] = useState<ShiftSlot[]>([]);
  const [shiftPlan, setShiftPlan] = useState<Record<string, ShiftPlanSlots>>({});
  const [shiftMinimum, setShiftMinimum] = useState<Record<ShiftSlotId, number>>({});
  const [daysOffMode, setDaysOffMode] = useState<DaysOffMode>("auto");
  const [manualDaysOff, setManualDaysOff] = useState<Record<string, number>>({});
  const [daysOffMin, setDaysOffMin] = useState(1);
  const [daysOffMax, setDaysOffMax] = useState(3);
  const [allowDoubleShift, setAllowDoubleShift] = useState(false);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleSaveNote, setScheduleSaveNote] = useState("");
  const [scheduleAlert, setScheduleAlert] = useState("");
  const [floorZones, setFloorZones] = useState<ZoneRecord[]>([]);
  const [floorTables, setFloorTables] = useState<TableRecord[]>([]);
  const [floorLoading, setFloorLoading] = useState(false);
  const [floorError, setFloorError] = useState("");
  const [floorType, setFloorType] = useState<"DINE_IN" | "TAKEAWAY">("DINE_IN");
  const [floorZoneId, setFloorZoneId] = useState("");
  const [floorZoneModalOpen, setFloorZoneModalOpen] = useState(false);
  const [floorZoneDraft, setFloorZoneDraft] = useState({ id: "", label: "", count: 0, seats: 4 });
  const [floorZoneError, setFloorZoneError] = useState("");
  const [floorBulkModalOpen, setFloorBulkModalOpen] = useState(false);
  const [floorBulkDraft, setFloorBulkDraft] = useState({ count: 10, seats: 4 });
  const [floorTableModalOpen, setFloorTableModalOpen] = useState(false);
  const [floorTableDraft, setFloorTableDraft] = useState({ id: "", label: "", seats: 4 });
  const [floorTableError, setFloorTableError] = useState("");
  const [printers, setPrinters] = useState<Printer[]>([]);

  // Audit Log State
  const [auditLogFilter, setAuditLogFilter] = useState("all");
  const [auditLogSearch, setAuditLogSearch] = useState("");
  const [printerStatuses, setPrinterStatuses] = useState<Record<string, PrinterStatus>>({});
  const [printerMenuOpen, setPrinterMenuOpen] = useState(false);
  const prevNavRef = useRef<NavId | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setFloorLoading(true);
      setFloorError("");
      const [zonesRes, tablesRes] = await Promise.all([getZones(), getTables()]);
      if (!alive) return;
      if (!zonesRes.ok || !tablesRes.ok) {
        setFloorError("โหลดข้อมูลโซน/โต๊ะไม่สำเร็จ");
        setFloorLoading(false);
        return;
      }
      setFloorZones(zonesRes.zones);
      setFloorTables(tablesRes.tables);
      setFloorLoading(false);
    };
    load();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const loadPrinters = async () => {
      const res = await getPrinters();
      if (!alive || !res.ok) return;
      setPrinters(res.data.printers);
    };
    const pollStatuses = async () => {
      const res = await getPrinterStatuses();
      if (!alive || !res.ok) return;
      setPrinterStatuses(res.data.statuses);
    };
    loadPrinters();
    pollStatuses();
    const id = setInterval(pollStatuses, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const loadStaffPlanner = async () => {
      setStaffLoading(true);
      setStaffError("");
      const [staffRes, shiftRes, scheduleRes, daysOffRes] = await Promise.all([
        getStaffStore(),
        getShiftStore(),
        getScheduleStore(),
        getDaysOffStore()
      ]);
      if (!alive) return;
      const errors: string[] = [];

      let nextSlots: ShiftSlot[] = [];
      if (staffRes.ok) {
        setStaffMembers(staffRes.data?.staff?.members ?? []);
      } else {
        errors.push("โหลดข้อมูลพนักงานไม่สำเร็จ");
      }

      if (shiftRes.ok) {
        const shifts = shiftRes.data?.shifts;
        nextSlots = Array.isArray(shifts?.slots) ? shifts.slots : [];
        setShiftSlots(nextSlots);
        setShiftMinimum(shifts?.minimum ?? {});
      } else {
        errors.push("โหลดข้อมูลกะไม่สำเร็จ");
      }

      if (scheduleRes.ok) {
        const schedule = scheduleRes.data?.schedule;
        const plan = schedule?.plan ?? {};
        setShiftPlan(normalizeShiftPlan(plan, nextSlots));
      } else {
        errors.push("โหลดข้อมูลตารางกะไม่สำเร็จ");
      }

      if (daysOffRes.ok) {
        const daysOff = daysOffRes.data?.daysOff;
        if (daysOff) {
          setDaysOffMode(daysOff.mode ?? "auto");
          setManualDaysOff(daysOff.manual ?? {});
          setDaysOffMin(Number.isFinite(daysOff.minPerWeek) ? daysOff.minPerWeek : 1);
          setDaysOffMax(Number.isFinite(daysOff.maxPerWeek) ? daysOff.maxPerWeek : 3);
          setAllowDoubleShift(Boolean(daysOff.allowDoubleShift));
        }
      } else {
        errors.push("โหลดข้อมูลวันหยุดไม่สำเร็จ");
      }

      setStaffError(errors.join(" • "));
      setStaffLoading(false);
    };
    loadStaffPlanner();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    writeJsonStorage(CUSTOMER_STORAGE_KEY, customers);
  }, [customers]);

  useEffect(() => {
    setShiftPlan((prev) => normalizeShiftPlan(prev, shiftSlots));
  }, [shiftSlots]);

  useEffect(() => {
    setShiftMinimum((prev) => {
      let changed = false;
      const next: Record<ShiftSlotId, number> = { ...prev };
      for (const slot of shiftSlots) {
        if (!Number.isFinite(next[slot.id])) {
          next[slot.id] = 2;
          changed = true;
        }
      }
      for (const slotId of Object.keys(next)) {
        if (!shiftSlots.some((slot) => slot.id === slotId)) {
          delete next[slotId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [shiftSlots]);

  useEffect(() => {
    setManualDaysOff((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const member of staffMembers) {
        if (!Number.isFinite(next[member.id])) {
          next[member.id] = 2;
          changed = true;
        }
      }
      for (const staffId of Object.keys(next)) {
        if (!staffMembers.some((member) => member.id === staffId)) {
          delete next[staffId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [staffMembers]);

  useEffect(() => {
    if (scheduleSaveNote) setScheduleSaveNote("");
  }, [allowDoubleShift, daysOffMax, daysOffMin, daysOffMode, manualDaysOff, shiftPlan, shiftSlots]);

  const userLabel = state.staffNickname || state.staffName || state.role || "ผู้ใช้";
  const userInitial = userLabel ? userLabel[0] : "U";
  const performedBy = state.staffId ?? state.role ?? "system";
  const activeMeta = navMeta[activeNavId];
  const menuById = useMemo(() => (
    new Map(menuItems.map((item) => [item.id, item]))
  ), [menuItems]);
  const nowTs = useMemo(
    () => Date.now(),
    [refreshTick, state.activityLog, state.orderHistory, state.tickets]
  );
  const orderHistoryEntries = useMemo(
    () => state.orderHistory.filter((entry) => entry.closedAt || entry.status === "VOID"),
    [state.orderHistory]
  );
  const latestHistoryTs = useMemo(() => {
    let latest = 0;
    for (const entry of orderHistoryEntries) {
      const stamp = entry.closedAt ?? entry.billedAt ?? entry.openedAt ?? 0;
      if (stamp > latest) latest = stamp;
    }
    return latest;
  }, [orderHistoryEntries]);
  const unreadOrderCount = useMemo(() => {
    if (!orderHistoryEntries.length) return 0;
    return orderHistoryEntries.filter((entry) => {
      const stamp = entry.closedAt ?? entry.billedAt ?? entry.openedAt ?? 0;
      return stamp > lastSeenOrderTs;
    }).length;
  }, [orderHistoryEntries, lastSeenOrderTs]);
  const ordersBadge = unreadOrderCount > 0 ? String(unreadOrderCount) : undefined;
  const activeOrders = useMemo(() => {
    return Object.values(state.tickets)
      .filter((ticket) => ticket.items.length > 0 || ticket.isBilled)
      .map((ticket) => {
      const orderType: OrderType = ticket.orderType === "TAKEAWAY" ? "TAKEAWAY" : "DINE_IN";
      const items: OrderItem[] = ticket.items.map((item) => ({
        menuId: item.menuId,
        name: item.name,
        qty: item.qty,
        price: item.priceInclVat
      }));
      const status = inferOrderStatus(ticket.items, ticket.isBilled);
      return {
        id: ticket.orderId ?? `${ticket.tableId}-${ticket.openedAt}`,
        billNo: buildBillNo(orderType, ticket.openedAt),
        tableId: ticket.tableId,
        tableLabel: buildTableLabel(orderType, ticket.tableId),
        orderType,
        status,
        total: calcOrderTotal(items),
        createdAt: ticket.openedAt,
        paidAt: ticket.billedAt,
        staff: ticket.openedBy ?? "-",
        cashier: ticket.billedBy ?? "-",
        items,
        source: "active"
      } as OrderRecord;
    });
  }, [state.tickets]);
  const historyOrders = useMemo(() => {
    return orderHistoryEntries.map((entry) => {
      const items: OrderItem[] = entry.items.map((item) => ({
        menuId: item.menuId,
        name: item.name,
        qty: item.qty,
        price: item.priceInclVat
      }));
      return {
        id: entry.id,
        billNo: buildBillNo(entry.orderType, entry.openedAt),
        tableId: entry.tableId,
        tableLabel: buildTableLabel(entry.orderType, entry.tableId),
        orderType: entry.orderType,
        status: entry.status,
        total: calcOrderTotal(items),
        createdAt: entry.openedAt,
        paidAt: entry.closedAt ?? entry.billedAt,
        staff: entry.openedBy ?? "-",
        cashier: entry.billedBy ?? "-",
        items,
        voidReason: entry.voidReason,
        source: "history"
      } as OrderRecord;
    });
  }, [orderHistoryEntries]);
  const paidHistoryOrders = useMemo(
    () => historyOrders.filter((order): order is OrderRecord & { paidAt: number } => (
      order.status === "PAID" && typeof order.paidAt === "number"
    )),
    [historyOrders]
  );
  const allOrders = useMemo(() => {
    const map = new Map<string, OrderRecord>();
    for (const order of activeOrders) {
      map.set(order.id, order);
    }
    for (const order of historyOrders) {
      map.set(order.id, order);
    }
    return Array.from(map.values());
  }, [activeOrders, historyOrders]);
  const chartRanges = useMemo(() => ({
    today: {
      ...chartMeta.today,
      data: buildSalesSeries({
        orders: paidHistoryOrders,
        nowTs,
        bucketMs: HOUR_MS,
        count: 24,
        labelForIndex: (bucketStart) => `${pad(new Date(bucketStart).getHours(), 2)}:00`
      })
    },
    week: {
      ...chartMeta.week,
      data: buildSalesSeries({
        orders: paidHistoryOrders,
        nowTs,
        bucketMs: DAY_MS,
        count: 7,
        labelForIndex: (bucketStart) => weekdayLabels[new Date(bucketStart).getDay()]
      })
    },
    month: {
      ...chartMeta.month,
      data: buildSalesSeries({
        orders: paidHistoryOrders,
        nowTs,
        bucketMs: DAY_MS * 7,
        count: 4,
        labelForIndex: (_, index) => `สัปดาห์ ${index + 1}`
      })
    }
  }), [nowTs, paidHistoryOrders]);
  const rangeMeta = chartRanges[chartRange];
  const chart = buildChartPaths(rangeMeta.data);
  const chartTicks = rangeMeta.data.filter((_, index) => index % 2 === 0).map((point) => point.time);
  const trafficRanges = useMemo(() => ({
    week: { label: "รายสัปดาห์", data: buildTrafficDays(paidHistoryOrders, 7, nowTs) },
    "3m": { label: "3 เดือน", data: buildTrafficMonths(paidHistoryOrders, 3, nowTs) },
    "6m": { label: "6 เดือน", data: buildTrafficMonths(paidHistoryOrders, 6, nowTs) },
    "12m": { label: "12 เดือน", data: buildTrafficMonths(paidHistoryOrders, 12, nowTs) }
  }), [nowTs, paidHistoryOrders]);
  const trafficData = trafficRanges[trafficRange].data;
  const trafficMax = Math.max(
    ...trafficData.map((item) => item.direct + item.online),
    1
  );
  const dashboardStats = useMemo(() => {
    const todayStart = startOfDay(nowTs);
    const todayEnd = todayStart + DAY_MS;
    const yesterdayStart = todayStart - DAY_MS;
    const paidRevenueToday = sumPaidOrders(paidHistoryOrders, todayStart, todayEnd);
    const paidRevenueYesterday = sumPaidOrders(paidHistoryOrders, yesterdayStart, todayStart);
    const ordersTodayCount = allOrders.filter((order) => isSameDay(order.createdAt, todayStart)).length;
    const ordersYesterdayCount = allOrders.filter((order) => isSameDay(order.createdAt, yesterdayStart)).length;
    const voidOrdersToday = historyOrders.filter((order) => (
      order.status === "VOID" && isSameDay(order.paidAt ?? order.createdAt, todayStart)
    )).length;
    const voidOrdersYesterday = historyOrders.filter((order) => (
      order.status === "VOID" && isSameDay(order.paidAt ?? order.createdAt, yesterdayStart)
    )).length;
    const paidOrdersToday = paidHistoryOrders.filter((order) => (
      order.paidAt >= todayStart && order.paidAt < todayEnd
    ));
    const orderChannelCounts: Record<OrderType, number> = {
      DINE_IN: 0,
      TAKEAWAY: 0,
      DELIVERY: 0
    };
    for (const order of paidOrdersToday) {
      orderChannelCounts[order.orderType] += 1;
    }
    const orderChannelTotal = paidOrdersToday.length;
    const orderChannelItems: DonutItem[] = ORDER_TYPE_KEYS
      .map((type) => {
        const count = orderChannelCounts[type];
        const percent = orderChannelTotal > 0 ? Math.round((count / orderChannelTotal) * 100) : 0;
        return {
          name: orderTypeLabel[type],
          count,
          percent,
          color: orderChannelColors[type]
        };
      })
      .filter((item) => item.count > 0);
    return {
      paidRevenueToday,
      paidRevenueYesterday,
      ordersTodayCount,
      ordersYesterdayCount,
      voidOrdersToday,
      voidOrdersYesterday,
      orderChannelItems,
      orderChannelTotal
    };
  }, [allOrders, historyOrders, nowTs, paidHistoryOrders]);
  const orderChannelGradient = useMemo(
    () => buildConicGradient(dashboardStats.orderChannelItems),
    [dashboardStats.orderChannelItems]
  );
  const menuSales = useMemo(() => {
    const map = new Map<string, { qty: number; revenue: number }>();
    const menuIdByName = new Map(menuItems.map((item) => [item.name, item.id]));
    for (const kot of state.kotHistory) {
      if (kot.type !== KOT_TYPE.NEW) continue;
      if (!isSameDay(kot.createdAt, nowTs)) continue;
      for (const line of kot.lines) {
        const menuId = menuIdByName.get(line.name);
        if (!menuId) continue;
        const menuItem = menuById.get(menuId);
        const price = menuItem?.priceInclVat ?? 0;
        const prev = map.get(menuId) ?? { qty: 0, revenue: 0 };
        map.set(menuId, {
          qty: prev.qty + line.qty,
          revenue: prev.revenue + line.qty * price
        });
      }
    }
    return map;
  }, [menuById, menuItems, nowTs, state.kotHistory]);
  const topProducts = useMemo(() => {
    const items: TopProduct[] = [];
    for (const [menuId, data] of menuSales.entries()) {
      const menuItem = menuById.get(menuId);
      if (!menuItem) continue;
      const status = getMenuStockStatus(menuItem);
      const stockLabel = menuItem.stockTracking && status !== "sold_out"
        ? `เหลือ ${menuItem.stock}`
        : menuStatusMeta[status].label;
      items.push({
        id: menuId,
        name: menuItem.name,
        category: menuItem.category,
        sales: data.qty,
        revenue: data.revenue,
        stockStatus: status,
        stockLabel,
        image: menuItem.image
      });
    }
    return items.sort((a, b) => b.sales - a.sales);
  }, [menuById, menuSales]);
  const totalSoldQty = useMemo(() => {
    let total = 0;
    for (const entry of menuSales.values()) total += entry.qty;
    return total;
  }, [menuSales]);
  const lowStockCount = useMemo(() => (
    menuItems.filter((item) => item.stockTracking && item.stock <= item.lowStock).length
  ), [menuItems]);
  const query = searchQuery.trim().toLowerCase();
  const filteredProducts = query
    ? topProducts.filter((product) => (
      product.name.toLowerCase().includes(query)
      || product.category.toLowerCase().includes(query)
    ))
    : topProducts;
  const activityFeed = useMemo(() => (
    state.activityLog.map((activity) => ({
      ...activity,
      time: formatRelativeTime(activity.createdAt, nowTs)
    }))
  ), [nowTs, state.activityLog]);
  const filteredActivities = query
    ? activityFeed.filter((activity) => activity.message.toLowerCase().includes(query))
    : activityFeed;
  const activityItems = filteredActivities.filter((activity) => {
    if (activityFilter === "alerts") {
      return activity.status === "warning" || activity.status === "danger";
    }
    if (activityFilter === "payments") {
      return activity.type === "payment";
    }
    return true;
  });
  const displayedProducts = showAllProducts ? filteredProducts : filteredProducts.slice(0, 3);
  const canToggleProducts = filteredProducts.length > 3;
  const notificationItems = activityFeed.slice(0, 3);
  const canVoid = !state.viewOnly && canVoidBill;
  const staffTeams = useMemo(
    () => Array.from(new Set(staffMembers.map((member) => member.team))),
    [staffMembers]
  );
  const staffRoleOptions = Object.keys(staffRoleMeta) as StaffRoleId[];
  const shiftSlotById = useMemo(
    () => new Map(shiftSlots.map((slot) => [slot.id, slot])),
    [shiftSlots]
  );
  const staffById = useMemo(
    () => new Map(staffMembers.map((member) => [member.id, member])),
    [staffMembers]
  );
  const staffQueryValue = staffQuery.trim().toLowerCase();
  const filteredStaffMembers = staffMembers.filter((member) => {
    if (staffRoleFilter !== "all" && member.role !== staffRoleFilter) return false;
    if (staffTeamFilter !== "all" && member.team !== staffTeamFilter) return false;
    if (staffStatusFilter !== "all" && member.status !== staffStatusFilter) return false;
    if (!staffQueryValue) return true;
    const haystack = `${member.name} ${member.nickname ?? ""} ${member.phone}`.toLowerCase();
    return haystack.includes(staffQueryValue);
  });
  const attendanceSummary = useMemo(() => {
    const summary: Record<AttendanceStatus, number> = { on_time: 0, late: 0, absent: 0, leave: 0, early_leave: 0 };
    for (const record of attendanceRecords) {
      summary[record.status] += 1;
    }
    return summary;
  }, [attendanceRecords]);
  const filteredAttendanceRecords = attendanceRecords.filter((record) => {
    if (attendanceShiftFilter !== "all" && record.shiftId !== attendanceShiftFilter) return false;
    if (attendanceStatusFilter !== "all" && record.status !== attendanceStatusFilter) return false;
    return true;
  });
  const activeStaffCount = staffMembers.filter((member) => member.status === "active").length;
  const checkedInCount = attendanceRecords.filter((record) => Boolean(record.checkIn)).length;
  const missingCheckInCount = attendanceRecords.filter((record) => (
    !record.checkIn && record.status !== "leave"
  )).length;
  const shiftMinimumSummary = useMemo(
    () => shiftSlots
      .map((slot) => `${slot.label} ${shiftMinimum[slot.id] ?? 0} คน`)
      .join(" • "),
    [shiftSlots, shiftMinimum]
  );
  const daysOffAuto = useMemo(() => {
    const workedDays: Record<string, Set<string>> = {};
    for (const member of staffMembers) {
      workedDays[member.id] = new Set<string>();
    }
    for (const day of staffShiftDays) {
      const dayPlan = shiftPlan[day] ?? {};
      for (const slotId of Object.keys(dayPlan)) {
        for (const staffId of dayPlan[slotId] ?? []) {
          workedDays[staffId]?.add(day);
        }
      }
    }
    const result: Record<string, number> = {};
    for (const member of staffMembers) {
      const daysWorked = workedDays[member.id]?.size ?? 0;
      result[member.id] = Math.max(0, staffShiftDays.length - daysWorked);
    }
    return result;
  }, [shiftPlan, staffMembers]);
  const shiftRanges = useMemo(() => {
    const map = new Map<ShiftSlotId, { start: number; end: number }>();
    for (const slot of shiftSlots) {
      const range = buildShiftRange(slot);
      if (range) map.set(slot.id, range);
    }
    return map;
  }, [shiftSlots]);
  const scheduleIssues = useMemo(() => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const workload: {
      staffId: string;
      name: string;
      shifts: number;
      hours: number;
      daysWorked: number;
      daysOff: number;
    }[] = [];

    if (daysOffMin > daysOffMax) {
      errors.push("จำนวนวันหยุดขั้นต่ำมากกว่าสูงสุด");
    }

    for (const day of staffShiftDays) {
      const dayPlan = shiftPlan[day] ?? {};
      for (const slot of shiftSlots) {
        const assigned = dayPlan[slot.id] ?? [];
        const required = shiftMinimum[slot.id] ?? 0;
        if (required > 0 && assigned.length < required) {
          warnings.push(`วัน${day} ${slot.label} ขาดอีก ${required - assigned.length} คน`);
        }
      }
    }

    const staffDayAssignments: Record<string, Record<string, ShiftSlotId[]>> = {};
    for (const member of staffMembers) {
      staffDayAssignments[member.id] = {};
    }
    for (const day of staffShiftDays) {
      const dayPlan = shiftPlan[day] ?? {};
      for (const slotId of Object.keys(dayPlan)) {
        for (const staffId of dayPlan[slotId] ?? []) {
          const entry = staffDayAssignments[staffId] ?? {};
          const slots = entry[day] ?? [];
          if (!slots.includes(slotId)) slots.push(slotId);
          entry[day] = slots;
          staffDayAssignments[staffId] = entry;
        }
      }
    }

    for (const member of staffMembers) {
      const dayMap = staffDayAssignments[member.id] ?? {};
      let totalMinutes = 0;
      let totalShifts = 0;
      let daysWorked = 0;

      for (const day of staffShiftDays) {
        const slots = dayMap[day] ?? [];
        if (slots.length > 0) daysWorked += 1;
        totalShifts += slots.length;

        if (!allowDoubleShift && slots.length > 1) {
          errors.push(`พนักงาน ${member.name} มีมากกว่า 1 กะในวัน${day}`);
        }
        if (allowDoubleShift && slots.length > 2) {
          errors.push(`พนักงาน ${member.name} มีมากกว่า 2 กะในวัน${day}`);
        }

        const ranges = slots
          .map((slotId) => shiftRanges.get(slotId))
          .filter((range): range is { start: number; end: number } => Boolean(range))
          .sort((a, b) => a.start - b.start);
        for (let i = 1; i < ranges.length; i += 1) {
          if (rangesOverlap(ranges[i - 1], ranges[i])) {
            errors.push(`พนักงาน ${member.name} มีกะเวลาซ้อนกันในวัน${day}`);
            break;
          }
        }

        for (const slotId of slots) {
          const range = shiftRanges.get(slotId);
          if (range) totalMinutes += range.end - range.start;
        }
      }

      const daysOffValue = daysOffMode === "manual"
        ? (manualDaysOff[member.id] ?? 0)
        : (daysOffAuto[member.id] ?? 0);
      if (daysOffValue < daysOffMin) {
        errors.push(`วันหยุดของ ${member.name} ต่ำกว่า ${daysOffMin} วัน`);
      }
      if (daysOffValue > daysOffMax) {
        warnings.push(`วันหยุดของ ${member.name} มากกว่า ${daysOffMax} วัน`);
      }

      workload.push({
        staffId: member.id,
        name: member.name,
        shifts: totalShifts,
        hours: Number((totalMinutes / 60).toFixed(1)),
        daysWorked,
        daysOff: daysOffValue
      });
    }

    if (workload.length > 0) {
      const totalShifts = workload.reduce((sum, row) => sum + row.shifts, 0);
      const totalHours = workload.reduce((sum, row) => sum + row.hours, 0);
      const avgShifts = totalShifts / workload.length;
      const avgHours = totalHours / workload.length;
      for (const row of workload) {
        if (row.shifts > avgShifts + 1) {
          warnings.push(`ภาระงานของ ${row.name} สูงกว่าค่าเฉลี่ย (${row.shifts} กะ)`);
        }
        if (row.hours > avgHours + 4) {
          warnings.push(`ชั่วโมงของ ${row.name} สูงกว่าค่าเฉลี่ย (${row.hours} ชม.)`);
        }
      }
    }

    return { errors, warnings, workload };
  }, [
    allowDoubleShift,
    daysOffAuto,
    daysOffMax,
    daysOffMin,
    daysOffMode,
    manualDaysOff,
    shiftPlan,
    shiftSlots,
    shiftMinimum,
    shiftRanges,
    staffMembers
  ]);
  const workloadByStaff = useMemo(() => (
    new Map(scheduleIssues.workload.map((row) => [row.staffId, row]))
  ), [scheduleIssues.workload]);
  const workloadStats = useMemo(() => {
    if (scheduleIssues.workload.length === 0) {
      return { avgShifts: 0, avgHours: 0 };
    }
    const totalShifts = scheduleIssues.workload.reduce((sum, row) => sum + row.shifts, 0);
    const totalHours = scheduleIssues.workload.reduce((sum, row) => sum + row.hours, 0);
    return {
      avgShifts: totalShifts / scheduleIssues.workload.length,
      avgHours: totalHours / scheduleIssues.workload.length
    };
  }, [scheduleIssues.workload]);
  const canAssignStaffToSlot = useCallback((day: string, slotId: ShiftSlotId, staffId: string) => {
    const dayPlan = shiftPlan[day] ?? {};
    const assignedSlots = Object.keys(dayPlan).filter((id) => (dayPlan[id] ?? []).includes(staffId));
    if (!allowDoubleShift && assignedSlots.length >= 1) return false;
    if (allowDoubleShift && assignedSlots.length >= 2) return false;
    const newRange = shiftRanges.get(slotId);
    if (!newRange) return true;
    for (const existingSlotId of assignedSlots) {
      const existingRange = shiftRanges.get(existingSlotId);
      if (existingRange && rangesOverlap(existingRange, newRange)) {
        return false;
      }
    }
    return true;
  }, [allowDoubleShift, shiftPlan, shiftRanges]);
  const updateShiftSlot = (slotId: ShiftSlotId, patch: Partial<ShiftSlot>) => {
    setShiftSlots((prev) => prev.map((slot) => (slot.id === slotId ? { ...slot, ...patch } : slot)));
  };
  const handleAddShiftSlot = () => {
    const newId = makeId("shift");
    setShiftSlots((prev) => ([
      ...prev,
      { id: newId, label: "กะใหม่", start: "09:00", end: "17:00" }
    ]));
    setShiftMinimum((prev) => ({ ...prev, [newId]: 2 }));
    setShiftPlan((prev) => {
      const next: Record<string, ShiftPlanSlots> = {};
      for (const day of staffShiftDays) {
        next[day] = { ...(prev[day] ?? {}), [newId]: [] };
      }
      return next;
    });
  };
  const handleRemoveShiftSlot = (slotId: ShiftSlotId) => {
    setShiftSlots((prev) => prev.filter((slot) => slot.id !== slotId));
    setShiftMinimum((prev) => {
      const next = { ...prev };
      delete next[slotId];
      return next;
    });
    setShiftPlan((prev) => {
      const next: Record<string, ShiftPlanSlots> = {};
      for (const day of staffShiftDays) {
        const dayPlan = { ...(prev[day] ?? {}) };
        delete dayPlan[slotId];
        next[day] = dayPlan;
      }
      return next;
    });
  };
  const handleAddStaffToPlan = (day: string, slotId: ShiftSlotId, staffId: string) => {
    if (!canAssignStaffToSlot(day, slotId, staffId)) {
      setScheduleAlert("ไม่สามารถเพิ่มพนักงานได้ เนื่องจากซ้อนกะหรือเกินจำนวนควงกะ");
      return;
    }
    setShiftPlan((prev) => {
      const dayPlan = { ...(prev[day] ?? {}) };
      const current = dayPlan[slotId] ?? [];
      if (current.includes(staffId)) return prev;
      if (scheduleAlert) setScheduleAlert("");
      return {
        ...prev,
        [day]: {
          ...dayPlan,
          [slotId]: [...current, staffId]
        }
      };
    });
  };
  const handleRemoveStaffFromPlan = (day: string, slotId: ShiftSlotId, staffId: string) => {
    setShiftPlan((prev) => {
      const dayPlan = { ...(prev[day] ?? {}) };
      const current = dayPlan[slotId] ?? [];
      return {
        ...prev,
        [day]: {
          ...dayPlan,
          [slotId]: current.filter((id) => id !== staffId)
        }
      };
    });
    if (scheduleAlert) setScheduleAlert("");
  };

  const autoFillSchedule = () => {
    const nextPlan: Record<string, ShiftPlanSlots> = {};
    for (const day of staffShiftDays) {
      const dayPlan = shiftPlan[day] ?? {};
      const nextDay: ShiftPlanSlots = {};
      for (const slot of shiftSlots) {
        nextDay[slot.id] = [...(dayPlan[slot.id] ?? [])];
      }
      nextPlan[day] = nextDay;
    }

    const stats = new Map<string, { shifts: number; hours: number; daysWorked: Set<string> }>();
    for (const member of staffMembers) {
      stats.set(member.id, { shifts: 0, hours: 0, daysWorked: new Set() });
    }

    for (const day of staffShiftDays) {
      const dayPlan = nextPlan[day] ?? {};
      for (const slotId of Object.keys(dayPlan)) {
        for (const staffId of dayPlan[slotId] ?? []) {
          const stat = stats.get(staffId);
          if (!stat) continue;
          stat.shifts += 1;
          const range = shiftRanges.get(slotId);
          if (range) stat.hours += (range.end - range.start) / 60;
          stat.daysWorked.add(day);
        }
      }
    }

    const canAssignToPlan = (plan: Record<string, ShiftPlanSlots>, day: string, slotId: ShiftSlotId, staffId: string) => {
      const dayPlan = plan[day] ?? {};
      const assignedSlots = Object.keys(dayPlan).filter((id) => (dayPlan[id] ?? []).includes(staffId));
      if (!allowDoubleShift && assignedSlots.length >= 1) return false;
      if (allowDoubleShift && assignedSlots.length >= 2) return false;
      const newRange = shiftRanges.get(slotId);
      if (!newRange) return true;
      for (const existingSlotId of assignedSlots) {
        const existingRange = shiftRanges.get(existingSlotId);
        if (existingRange && rangesOverlap(existingRange, newRange)) return false;
      }
      return true;
    };

    let filled = 0;
    let remaining = 0;

    for (const day of staffShiftDays) {
      for (const slot of shiftSlots) {
        const required = shiftMinimum[slot.id] ?? 0;
        const assigned = nextPlan[day]?.[slot.id] ?? [];
        while (assigned.length < required) {
          const candidates = staffMembers
            .filter((member) => !assigned.includes(member.id) && canAssignToPlan(nextPlan, day, slot.id, member.id))
            .sort((a, b) => {
              const aStat = stats.get(a.id);
              const bStat = stats.get(b.id);
              const shiftDiff = (aStat?.shifts ?? 0) - (bStat?.shifts ?? 0);
              if (shiftDiff !== 0) return shiftDiff;
              const hourDiff = (aStat?.hours ?? 0) - (bStat?.hours ?? 0);
              if (hourDiff !== 0) return hourDiff;
              const dayDiff = (aStat?.daysWorked.size ?? 0) - (bStat?.daysWorked.size ?? 0);
              if (dayDiff !== 0) return dayDiff;
              return a.name.localeCompare(b.name);
            });

          if (candidates.length === 0) {
            remaining += required - assigned.length;
            break;
          }

          const chosen = candidates[0];
          assigned.push(chosen.id);
          const stat = stats.get(chosen.id);
          if (stat) {
            stat.shifts += 1;
            const range = shiftRanges.get(slot.id);
            if (range) stat.hours += (range.end - range.start) / 60;
            stat.daysWorked.add(day);
          }
          filled += 1;
        }
        nextPlan[day][slot.id] = assigned;
      }
    }

    setShiftPlan(nextPlan);
    if (remaining > 0) {
      setScheduleAlert(`เติมอัตโนมัติแล้ว ${filled} คน แต่ยังขาด ${remaining} ตำแหน่ง`);
    } else {
      setScheduleAlert(`เติมอัตโนมัติครบ ${filled} คน`);
    }
  };

  const openStaffModal = (member?: StaffMember) => {
    if (member) {
      setEditingStaff(member);
      setStaffDraft({
        name: member.name,
        nickname: member.nickname ?? "",
        role: member.role,
        team: member.team,
        phone: member.phone,
        email: member.email ?? "",
        pin: member.pin ?? "",
        status: member.status,
        hireDate: member.hireDate ?? "",
        avatar: member.avatar ?? "",
        emergencyName: member.emergencyContact?.name ?? "",
        emergencyPhone: member.emergencyContact?.phone ?? "",
        emergencyRelation: member.emergencyContact?.relation ?? "",
        salaryType: member.salaryType ?? "monthly",
        hourlyWage: member.hourlyWage != null ? String(member.hourlyWage) : "",
        dailyWage: member.dailyWage != null ? String(member.dailyWage) : "",
        monthlySalary: member.monthlySalary != null ? String(member.monthlySalary) : "",
        leaveQuotaSick: member.leaveQuotaSick != null ? String(member.leaveQuotaSick) : "30",
        leaveQuotaPersonal: member.leaveQuotaPersonal != null ? String(member.leaveQuotaPersonal) : "3",
        leaveQuotaVacation: member.leaveQuotaVacation != null ? String(member.leaveQuotaVacation) : "6"
      });
    } else {
      setEditingStaff(null);
      setStaffDraft({
        name: "",
        nickname: "",
        role: "SERVICE",
        team: "",
        phone: "",
        email: "",
        pin: "",
        status: "active",
        hireDate: "",
        avatar: "",
        emergencyName: "",
        emergencyPhone: "",
        emergencyRelation: "",
        salaryType: "monthly",
        hourlyWage: "",
        dailyWage: "",
        monthlySalary: "",
        leaveQuotaSick: "30",
        leaveQuotaPersonal: "3",
        leaveQuotaVacation: "6"
      });
    }
    setStaffFormError("");
    setStaffModalOpen(true);
  };

  const closeStaffModal = () => {
    setStaffModalOpen(false);
    setEditingStaff(null);
    setStaffFormError("");
  };

  const handleSaveStaff = async () => {
    if (!staffDraft.name.trim()) {
      setStaffFormError("กรุณากรอกชื่อพนักงาน");
      return;
    }
    if (!staffDraft.pin.trim() || staffDraft.pin.length < 4) {
      setStaffFormError("กรุณากรอก PIN อย่างน้อย 4 หลัก");
      return;
    }
    setStaffSaving(true);
    setStaffFormError("");
    const toNum = (s: string) => {
      const n = Number(s);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const hasEmergency = staffDraft.emergencyName.trim() || staffDraft.emergencyPhone.trim();
    const memberData = {
      id: editingStaff?.id,
      name: staffDraft.name.trim(),
      nickname: staffDraft.nickname.trim(),
      role: staffDraft.role,
      team: staffDraft.team.trim(),
      phone: staffDraft.phone.trim(),
      email: staffDraft.email.trim(),
      pin: staffDraft.pin.trim(),
      status: staffDraft.status,
      hireDate: staffDraft.hireDate || undefined,
      avatar: staffDraft.avatar.trim(),
      emergencyContact: hasEmergency ? {
        name: staffDraft.emergencyName.trim(),
        phone: staffDraft.emergencyPhone.trim(),
        relation: staffDraft.emergencyRelation.trim()
      } : null,
      salaryType: staffDraft.salaryType,
      hourlyWage: staffDraft.salaryType === "hourly" ? toNum(staffDraft.hourlyWage) : undefined,
      dailyWage: staffDraft.salaryType === "daily" ? toNum(staffDraft.dailyWage) : undefined,
      monthlySalary: staffDraft.salaryType === "monthly" ? toNum(staffDraft.monthlySalary) : undefined,
      leaveQuotaSick: toNum(staffDraft.leaveQuotaSick),
      leaveQuotaPersonal: toNum(staffDraft.leaveQuotaPersonal),
      leaveQuotaVacation: toNum(staffDraft.leaveQuotaVacation)
    };
    const res = await createOrUpdateStaffMember(memberData, performedBy);
    if (!res.ok) {
      setStaffFormError(res.error === "pin_already_used" ? "PIN นี้ถูกใช้แล้ว" : "บันทึกไม่สำเร็จ");
      setStaffSaving(false);
      return;
    }
    if (editingStaff) {
      setStaffMembers((prev) => prev.map((m) => (m.id === res.data.member.id ? res.data.member : m)));
      actions.appendActivity({ type: "staff_edit", status: "completed", message: `แก้ไขพนักงาน: ${memberData.name}`, actorName: userLabel, role: state.role ?? undefined });
    } else {
      setStaffMembers((prev) => [...prev, res.data.member]);
      actions.appendActivity({ type: "staff_add", status: "completed", message: `เพิ่มพนักงาน: ${memberData.name}`, actorName: userLabel, role: state.role ?? undefined });
    }
    setStaffSaving(false);
    closeStaffModal();
  };

  const handleDeleteStaff = async () => {
    if (!deleteStaffModal) return;
    const res = await deleteStaffMember(deleteStaffModal.id, performedBy);
    if (res.ok) {
      setStaffMembers((prev) => prev.filter((m) => m.id !== deleteStaffModal.id));
      actions.appendActivity({ type: "staff_delete", status: "completed", message: `ลบพนักงาน: ${deleteStaffModal.name}`, actorName: userLabel, role: state.role ?? undefined });
    }
    setDeleteStaffModal(null);
  };

  const openPermissionModal = (member: StaffMember) => {
    setPermissionStaff(member);
    const basePerms = rolePermissions[member.role] ?? [];
    const customPerms = member.customPermissions ?? [];
    setPermissionDraft([...new Set([...basePerms, ...customPerms])]);
    setPermissionModalOpen(true);
  };

  const closePermissionModal = () => {
    setPermissionModalOpen(false);
    setPermissionStaff(null);
  };

  const handleSavePermissions = async () => {
    if (!permissionStaff) return;
    setPermissionSaving(true);
    const res = await savePermissions(permissionStaff.id, permissionDraft, performedBy);
    if (res.ok) {
      setStaffMembers((prev) => prev.map((m) => (
        m.id === permissionStaff.id ? { ...m, customPermissions: permissionDraft } : m
      )));
    }
    setPermissionSaving(false);
    closePermissionModal();
  };

  const togglePermission = (permId: PermissionId) => {
    setPermissionDraft((prev) => (
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId]
    ));
  };

  const loadAttendance = useCallback(async () => {
    setAttendanceLoading(true);
    const res = await getAttendance();
    if (res.ok) {
      setAttendanceRecords(res.data.records);
    }
    setAttendanceLoading(false);
  }, []);

  const loadLeaveRequests = useCallback(async () => {
    setLeaveLoading(true);
    setLeaveError("");
    const res = await getLeaveRequests();
    if (res.ok) {
      setLeaveRequests(res.data.requests);
    } else {
      setLeaveError("โหลดคำขอลาไม่สำเร็จ");
    }
    setLeaveLoading(false);
  }, []);

  const openLeaveModal = () => {
    setLeaveDraft({
      staffId: staffMembers[0]?.id ?? "",
      type: "personal",
      startDate: toDateInput(new Date()),
      endDate: toDateInput(new Date()),
      reason: ""
    });
    setLeaveDraftError("");
    setLeaveModalOpen(true);
  };

  const handleSubmitLeave = async () => {
    if (!leaveDraft.staffId) {
      setLeaveDraftError("กรุณาเลือกพนักงาน");
      return;
    }
    if (!leaveDraft.startDate || !leaveDraft.endDate) {
      setLeaveDraftError("กรุณาเลือกช่วงวันที่");
      return;
    }
    if (new Date(leaveDraft.endDate) < new Date(leaveDraft.startDate)) {
      setLeaveDraftError("วันสิ้นสุดต้องไม่ก่อนวันเริ่ม");
      return;
    }
    setLeaveSaving(true);
    const res = await createLeaveRequest({
      staffId: leaveDraft.staffId,
      type: leaveDraft.type,
      startDate: leaveDraft.startDate,
      endDate: leaveDraft.endDate,
      reason: leaveDraft.reason.trim(),
      performedBy: userLabel
    });
    setLeaveSaving(false);
    if (!res.ok) {
      setLeaveDraftError(res.error === "staff_not_found" ? "ไม่พบพนักงาน" : "บันทึกไม่สำเร็จ");
      return;
    }
    setLeaveRequests((prev) => [res.data.request, ...prev]);
    setLeaveModalOpen(false);
  };

  const handleApproveLeave = async (req: LeaveRequest) => {
    const note = window.prompt(`อนุมัติคำขอลา (${req.days} วัน) - หมายเหตุ (ไม่บังคับ):`, "");
    if (note === null) return;
    const res = await reviewLeaveRequest(req.id, "approve", userLabel, note);
    if (res.ok) {
      setLeaveRequests((prev) => prev.map((r) => (r.id === req.id ? res.data.request : r)));
    } else {
      setLeaveError("อนุมัติไม่สำเร็จ");
    }
  };

  const handleRejectLeave = async (req: LeaveRequest) => {
    const note = window.prompt(`ปฏิเสธคำขอลา (${req.days} วัน) - เหตุผล:`, "");
    if (note === null) return;
    const res = await reviewLeaveRequest(req.id, "reject", userLabel, note);
    if (res.ok) {
      setLeaveRequests((prev) => prev.map((r) => (r.id === req.id ? res.data.request : r)));
    } else {
      setLeaveError("ปฏิเสธไม่สำเร็จ");
    }
  };

  const loadWorkHours = useCallback(async () => {
    setWorkHoursLoading(true);
    setWorkHoursError("");
    const res = await getAttendanceRange(workHoursStart, workHoursEnd);
    if (res.ok) {
      setWorkHoursRecords(res.data.records);
    } else {
      setWorkHoursError("โหลดข้อมูลชั่วโมงทำงานไม่สำเร็จ");
    }
    setWorkHoursLoading(false);
  }, [workHoursStart, workHoursEnd]);

  const handleWorkHoursPresetChange = (preset: "week" | "month" | "custom") => {
    setWorkHoursPreset(preset);
    const today = new Date();
    if (preset === "week") {
      const start = new Date(today);
      start.setDate(start.getDate() - start.getDay());
      setWorkHoursStart(toDateInput(start));
      setWorkHoursEnd(toDateInput(today));
    } else if (preset === "month") {
      const start = new Date(today.getFullYear(), today.getMonth(), 1);
      setWorkHoursStart(toDateInput(start));
      setWorkHoursEnd(toDateInput(today));
    }
  };

  const openCheckInModal = () => {
    setCheckInPin("");
    setCheckInError("");
    setCheckInStaff(null);
    setCheckInShift(shiftSlots[0]?.id ?? "");
    setCheckInModalOpen(true);
  };

  const handleVerifyPin = async () => {
    if (checkInPin.length < 4) {
      setCheckInError("กรุณากรอก PIN อย่างน้อย 4 หลัก");
      return;
    }
    const res = await verifyPin(checkInPin);
    if (!res.ok) {
      setCheckInError("PIN ไม่ถูกต้อง");
      return;
    }
    setCheckInStaff(res.data.staff);
    setCheckInError("");
  };

  const handleCheckIn = async () => {
    if (!checkInStaff || !checkInShift) return;
    const res = await checkIn(checkInStaff.id, checkInShift, performedBy);
    if (!res.ok) {
      setCheckInError(res.error === "already_checked_in" ? "เช็คอินแล้ว" : "เช็คอินไม่สำเร็จ");
      return;
    }
    await loadAttendance();
    setCheckInModalOpen(false);
  };

  const handleCheckOut = async (staffId: string) => {
    const res = await checkOut(staffId, performedBy);
    if (res.ok) {
      await loadAttendance();
    }
  };

  const handleStartBreak = async (staffId: string) => {
    const res = await startBreak(staffId, performedBy);
    if (res.ok) {
      await loadAttendance();
    }
  };

  const handleEndBreak = async (staffId: string) => {
    const res = await endBreak(staffId, performedBy);
    if (res.ok) {
      await loadAttendance();
    }
  };

  const handleOverrideAttendance = async (record: AttendanceRecord) => {
    const newStatus = window.prompt(
      `เปลี่ยนสถานะการเข้างานของ ${staffById.get(record.staffId)?.name ?? record.staffId}\n` +
      `(on_time / late / absent / leave / early_leave):`,
      record.status
    );
    if (!newStatus) return;
    const valid = ["on_time", "late", "absent", "leave", "early_leave"];
    if (!valid.includes(newStatus)) {
      window.alert("สถานะไม่ถูกต้อง");
      return;
    }
    const notes = window.prompt("เหตุผล/หมายเหตุ:", record.notes ?? "") ?? "";
    const res = await overrideAttendance(record.id, newStatus, notes, userLabel);
    if (res.ok) {
      await loadAttendance();
    } else {
      window.alert("แก้ไขสถานะไม่สำเร็จ");
    }
  };

  const handleSaveSchedule = async () => {
    setScheduleSaveNote("");
    if (scheduleIssues.errors.length > 0) {
      setScheduleSaveNote("พบข้อผิดพลาดในแผนกะ กรุณาแก้ไขก่อนบันทึก");
      return;
    }
    setScheduleSaving(true);
    const [shiftRes, scheduleRes, daysOffRes] = await Promise.all([
      saveShiftStore({ slots: shiftSlots, minimum: shiftMinimum }),
      saveScheduleStore({ plan: shiftPlan }),
      saveDaysOffStore({
        mode: daysOffMode,
        manual: manualDaysOff,
        minPerWeek: daysOffMin,
        maxPerWeek: daysOffMax,
        allowDoubleShift
      })
    ]);
    if (!shiftRes.ok || !scheduleRes.ok || !daysOffRes.ok) {
      setScheduleSaveNote("บันทึกแผนกะไม่สำเร็จ");
    } else {
      setScheduleSaveNote("บันทึกแผนกะเรียบร้อย");
    }
    setScheduleSaving(false);
  };
  const dineZones = useMemo(() => floorZones.filter((zone) => zone.type === "DINE_IN"), [floorZones]);
  const takeawayZones = useMemo(() => floorZones.filter((zone) => zone.type === "TAKEAWAY"), [floorZones]);
  const activeFloorZones = floorType === "DINE_IN" ? dineZones : takeawayZones;
  const floorZoneCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const table of floorTables) {
      map[table.zoneId] = (map[table.zoneId] ?? 0) + 1;
    }
    return map;
  }, [floorTables]);
  const activeFloorZone = activeFloorZones.find((zone) => zone.id === floorZoneId) ?? null;
  const activeFloorTables = useMemo(
    () => floorTables.filter((table) => table.zoneId === floorZoneId),
    [floorTables, floorZoneId]
  );
  const floorZoneLabel = floorType === "DINE_IN" ? "โซน" : "ช่องทาง";
  const floorTableLabel = floorType === "DINE_IN" ? "โต๊ะ" : "คิว";
  const floorSeatDefault = floorType === "DINE_IN" ? 4 : 0;

  useEffect(() => {
    if (activeFloorZones.length === 0) {
      if (floorZoneId) setFloorZoneId("");
      return;
    }
    if (!activeFloorZones.some((zone) => zone.id === floorZoneId)) {
      setFloorZoneId(activeFloorZones[0].id);
    }
  }, [activeFloorZones, floorZoneId]);
  useEffect(() => {
    if (attendanceShiftFilter === "all") return;
    if (!shiftSlots.some((slot) => slot.id === attendanceShiftFilter)) {
      setAttendanceShiftFilter("all");
    }
  }, [attendanceShiftFilter, shiftSlots]);
  useEffect(() => {
    const prev = prevNavRef.current;
    if (activeNavId === "orders" && prev !== "orders") {
      setLastSeenOrderTs(latestHistoryTs);
      writeNumberStorage(ORDER_BADGE_STORAGE_KEY, latestHistoryTs);
    }
    if (activeNavId === "staff" && prev !== "staff") {
      loadAttendance();
      loadLeaveRequests();
      loadWorkHours();
    }
    prevNavRef.current = activeNavId;
  }, [activeNavId, latestHistoryTs, loadAttendance, loadLeaveRequests, loadWorkHours]);

  useEffect(() => {
    if (activeNavId === "staff") {
      loadWorkHours();
    }
  }, [workHoursStart, workHoursEnd, activeNavId, loadWorkHours]);
  const historyStartStamp = new Date(`${historyStart}T${historyStartTime || "00:00"}`).getTime();
  const historyEndStamp = new Date(`${historyEnd}T${historyEndTime || "23:59"}`).getTime();
  const safeHistoryStart = Number.isNaN(historyStartStamp) ? 0 : historyStartStamp;
  const safeHistoryEnd = Number.isNaN(historyEndStamp) ? nowTs : historyEndStamp;
  const rangeStart = Math.min(safeHistoryStart, safeHistoryEnd);
  const rangeEnd = Math.max(safeHistoryStart, safeHistoryEnd);
  const inProgressOrders = activeOrders.filter((order) => inProgressStatuses.includes(order.status));
  const completedTodayOrders = historyOrders.filter((order) => (
    order.status === "PAID" && typeof order.paidAt === "number" && isSameDay(order.paidAt, nowTs)
  ));
  const voidedOrders = historyOrders.filter((order) => order.status === "VOID");
  const historyOrdersInRange = historyOrders.filter((order) => {
    const stamp = order.paidAt ?? order.createdAt;
    return stamp >= rangeStart && stamp <= rangeEnd;
  });
  const orderCounts = {
    in_progress: inProgressOrders.length,
    completed_today: completedTodayOrders.length,
    voided: voidedOrders.length,
    history: historyOrdersInRange.length
  };
  const statCards = useMemo(() => {
    const revenueChange = buildChangeMeta(dashboardStats.paidRevenueToday, dashboardStats.paidRevenueYesterday);
    const orderChange = buildChangeMeta(dashboardStats.ordersTodayCount, dashboardStats.ordersYesterdayCount);
    const dineZoneIds = new Set(dineZones.map((zone) => zone.id));
    const dineTables = floorTables.filter((table) => dineZoneIds.has(table.zoneId));
    const occupiedTables = dineTables.filter((table) => Boolean(state.tickets[table.id])).length;
    const totalTables = dineTables.length;
    const occupancyRate = totalTables > 0 ? Math.round((occupiedTables / totalTables) * 100) : 0;
    const voidRate = dashboardStats.ordersTodayCount > 0
      ? (dashboardStats.voidOrdersToday / dashboardStats.ordersTodayCount) * 100
      : 0;
    const voidRateYesterday = dashboardStats.ordersYesterdayCount > 0
      ? (dashboardStats.voidOrdersYesterday / dashboardStats.ordersYesterdayCount) * 100
      : 0;
    const voidTrend: "up" | "down" = voidRate <= voidRateYesterday ? "down" : "up";
    return [
      {
        title: "ยอดขายวันนี้",
        value: formatCurrency(dashboardStats.paidRevenueToday),
        subValue: revenueChange.label,
        icon: "฿",
        trend: revenueChange.trend,
        variant: "emerald"
      },
      {
        title: "จำนวนออเดอร์",
        value: `${dashboardStats.ordersTodayCount} บิล`,
        subValue: orderChange.label,
        icon: "ORD",
        trend: orderChange.trend,
        variant: "blue"
      },
      {
        title: "สถานะโต๊ะ",
        value: `${occupiedTables} / ${totalTables}`,
        subValue: `Occupy ${occupancyRate}%`,
        icon: "TB",
        trend: occupiedTables > 0 ? "up" : "down",
        variant: "teal"
      },
      {
        title: "Void / Cancel",
        value: `${dashboardStats.voidOrdersToday} บิล`,
        subValue: `Loss Rate ${voidRate.toFixed(1)}%`,
        icon: "!",
        trend: voidTrend,
        variant: "orange"
      }
    ] satisfies {
      title: string;
      value: string;
      subValue: string;
      icon: string;
      trend: "up" | "down";
      variant: string;
    }[];
  }, [dashboardStats, dineZones, floorTables, state.tickets]);
  const tabOrders = (() => {
    switch (orderTab) {
      case "in_progress":
        return inProgressOrders;
      case "completed_today":
        return completedTodayOrders;
      case "voided":
        return voidedOrders;
      case "history":
        return historyOrdersInRange;
      default:
        return inProgressOrders;
    }
  })();
  const orderMatchesQuery = (order: OrderRecord) => {
    if (!query) return true;
    const info = [
      order.billNo,
      order.tableLabel,
      orderTypeLabel[order.orderType],
      orderStatusMeta[order.status].label,
      order.staff,
      order.cashier
    ]
      .join(" ")
      .toLowerCase();
    if (info.includes(query)) return true;
    return order.items.some((item) => item.name.toLowerCase().includes(query));
  };
  const orderMatchesFilters = (order: OrderRecord) => {
    if (orderStatusFilter !== "all" && order.status !== orderStatusFilter) return false;
    if (orderTypeFilter !== "all" && order.orderType !== orderTypeFilter) return false;
    return true;
  };
  const filteredOrders = tabOrders.filter((order) => orderMatchesQuery(order) && orderMatchesFilters(order));
  const sortedOrders = [...filteredOrders].sort((a, b) => {
    if (orderSortBy === "total") {
      return b.total - a.total;
    }
    return b.createdAt - a.createdAt;
  });
  const handleExportOrders = () => {
    if (sortedOrders.length === 0) return;
    const dateRange = orderTab === "history" ? { start: rangeStart, end: rangeEnd } : undefined;
    const csv = buildOrdersCsvWithSummary(sortedOrders, dateRange);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `orders-${toDateInput(new Date(nowTs))}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };
  const handleRefreshOrders = () => {
    setRefreshTick((prev) => prev + 1);
  };
  const handleReprint = (order: OrderRecord) => {
    window.alert(`สั่งพิมพ์ซ้ำบิล ${order.billNo}`);
  };
  const handleMarkPaid = (order: OrderRecord) => {
    if (order.status === "PAID" || order.status === "VOID") return;
    if (order.source !== "active") return;
    actions.setTableStatus(order.tableId, "BILLED");
    actions.setTableStatus(order.tableId, "AVAILABLE");
    setSelectedOrder(null);
  };
  const handleOpenVoid = (order: OrderRecord) => {
    if (order.source !== "history") return;
    setSelectedOrder(null);
    setVoidOrder(order);
    setVoidReason("");
    setVoidError("");
  };
  const handleDeleteOrder = (order: OrderRecord) => {
    if (order.source !== "history") return;
    if (!canVoid) return;
    setDeleteOrder(order);
    setDeleteError("");
  };
  const handleConfirmVoid = () => {
    if (!voidOrder) return;
    const reason = voidReason.trim();
    if (reason.length < 4) {
      setVoidError("กรุณาระบุเหตุผลอย่างน้อย 4 ตัวอักษร");
      return;
    }
    const ok = actions.voidOrder(voidOrder.id, reason);
    if (!ok) {
      setVoidError("ยกเลิกบิลไม่สำเร็จ");
      return;
    }
    if (selectedOrder?.id === voidOrder.id) {
      setSelectedOrder({
        ...selectedOrder,
        status: "VOID",
        voidReason: reason
      });
    }
    setVoidOrder(null);
    setVoidReason("");
    setVoidError("");
  };
  const handleConfirmDelete = () => {
    if (!deleteOrder) return;
    const deleted = actions.deleteOrderHistory(deleteOrder.id);
    if (!deleted) {
      setDeleteError("ลบข้อมูลไม่สำเร็จ");
      return;
    }
    if (selectedOrder?.id === deleteOrder.id) {
      setSelectedOrder(null);
    }
    setDeleteOrder(null);
    setDeleteError("");
  };
  const usedCategories = new Set(menuItems.map((item) => item.category));
  const filteredMenuItems = menuItems.filter((item) => {
    if (menuCategoryFilter !== "all" && item.category !== menuCategoryFilter) {
      return false;
    }
    const status = getMenuStockStatus(item);
    if (menuStockFilter !== "all" && status !== menuStockFilter) {
      return false;
    }
    if (!query) return true;
    const info = `${item.name} ${item.category} ${item.desc}`.toLowerCase();
    return info.includes(query);
  });
  const sortedMenuItems = [...filteredMenuItems].sort((a, b) => a.name.localeCompare(b.name, "th-TH"));
  const openNewMenu = () => {
    setEditingMenu(null);
    setMenuDraft(buildMenuDraft(menuCategories));
    setMenuFormError("");
    setMenuEditorOpen(true);
  };
  const openEditMenu = (item: MenuItemRecord) => {
    setEditingMenu(item);
    setMenuDraft(buildMenuDraft(menuCategories, item));
    setMenuFormError("");
    setMenuEditorOpen(true);
  };
  const handleSaveMenu = () => {
    const name = menuDraft.name.trim();
    if (!name) {
      setMenuFormError("กรุณากรอกชื่อเมนู");
      return;
    }
    if (!menuDraft.category) {
      setMenuFormError("กรุณาเลือกหมวดหมู่");
      return;
    }
    const priceInclVat = Number.isFinite(menuDraft.priceInclVat) ? menuDraft.priceInclVat : 0;
    const stock = Number.isFinite(menuDraft.stock) ? menuDraft.stock : 0;
    const lowStock = Number.isFinite(menuDraft.lowStock) ? menuDraft.lowStock : 0;
    const payload: MenuItemRecord = {
      id: menuDraft.id || makeId("menu"),
      name,
      priceInclVat,
      category: menuDraft.category,
      printerIds: menuDraft.printerIds,
      desc: menuDraft.desc.trim(),
      image: menuDraft.image || "🍽️",
      stockTracking: menuDraft.stockTracking,
      stock,
      lowStock,
      soldOut: menuDraft.soldOut,
      modifiers: menuDraft.modifiers
        .filter((mod) => mod.name.trim())
        .map((mod) => ({
          ...mod,
          name: mod.name.trim(),
          options: mod.options.filter((opt) => opt.label.trim())
        }))
    };
    const nextItems = editingMenu
      ? menuItems.map((item) => (item.id === editingMenu.id ? payload : item))
      : [payload, ...menuItems];
    const nextCategories = menuCategories.includes(payload.category)
      ? menuCategories
      : [...menuCategories, payload.category];
    actions.setMenuStore({ items: nextItems, categories: nextCategories });
    
    if (editingMenu) {
      actions.appendActivity({ type: "menu_edit", status: "completed", message: `แก้ไขเมนู: ${payload.name}`, actorName: userLabel, role: state.role ?? undefined });
    } else {
      actions.appendActivity({ type: "menu_add", status: "completed", message: `เพิ่มเมนู: ${payload.name}`, actorName: userLabel, role: state.role ?? undefined });
    }

    setMenuEditorOpen(false);
    setEditingMenu(null);
    setMenuFormError("");
  };
  const handleToggleSoldOut = (item: MenuItemRecord) => {
    const nextItems = menuItems.map((menuItem) => (
      menuItem.id === item.id ? { ...menuItem, soldOut: !menuItem.soldOut } : menuItem
    ));
    actions.setMenuStore({ items: nextItems, categories: menuCategories });
    const statusText = !item.soldOut ? "Sold Out" : "พร้อมขาย";
    actions.appendActivity({ type: "menu_soldout", status: "completed", message: `เปลี่ยนสถานะ ${item.name} เป็น ${statusText}`, actorName: userLabel, role: state.role ?? undefined });
  };
  const handleAdjustStock = (item: MenuItemRecord) => {
    if (!item.stockTracking) return;
    const raw = window.prompt(`ปรับสต็อก ${item.name} (+ เพิ่ม / - ลด)`, "0");
    if (raw === null) return;
    const delta = Number(raw);
    if (!Number.isFinite(delta) || delta === 0) {
      window.alert("กรุณากรอกจำนวนสต็อกที่ถูกต้อง");
      return;
    }
    const reason = window.prompt("เหตุผลในการปรับสต็อก (ไม่บังคับ)", "") ?? undefined;
    // Route through the stock ledger so the adjustment is recorded as a movement
    // (single source of truth — keeps Stock reports reconcilable).
    void actions.recordStockAdjustment(item.id, delta, reason || undefined).then((res) => {
      if (!res.ok) {
        window.alert(`ปรับสต็อกไม่สำเร็จ: ${res.error ?? "unknown"}`);
      }
    });
  };
  const handleAddCategory = () => {
    const value = categoryDraft.trim();
    if (!value) return;
    if (menuCategories.includes(value)) {
      setCategoryError("มีหมวดหมู่นี้แล้ว");
      return;
    }
    actions.setMenuStore({ items: menuItems, categories: [...menuCategories, value] });
    actions.appendActivity({ type: "category_add", status: "completed", message: `เพิ่มหมวดหมู่: ${value}`, actorName: userLabel, role: state.role ?? undefined });
    setCategoryDraft("");
    setCategoryError("");
  };
  const handleRemoveCategory = (category: string) => {
    if (usedCategories.has(category)) return;
    actions.setMenuStore({
      items: menuItems,
      categories: menuCategories.filter((item) => item !== category)
    });
    actions.appendActivity({ type: "category_delete", status: "completed", message: `ลบหมวดหมู่: ${category}`, actorName: userLabel, role: state.role ?? undefined });
    if (menuCategoryFilter === category) {
      setMenuCategoryFilter("all");
    }
  };
  const handleAddModifierGroup = () => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: [
        ...prev.modifiers,
        { id: makeId("mod"), name: "", options: [{ label: "", price: 0 }] }
      ]
    }));
  };
  const handleRemoveModifierGroup = (index: number) => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: prev.modifiers.filter((_, i) => i !== index)
    }));
  };
  const handleModifierNameChange = (index: number, value: string) => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: prev.modifiers.map((mod, i) => (i === index ? { ...mod, name: value } : mod))
    }));
  };
  const handleAddModifierOption = (index: number) => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: prev.modifiers.map((mod, i) => (
        i === index
          ? { ...mod, options: [...mod.options, { label: "", price: 0 }] }
          : mod
      ))
    }));
  };
  const handleRemoveModifierOption = (groupIndex: number, optionIndex: number) => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: prev.modifiers.map((mod, i) => {
        if (i !== groupIndex) return mod;
        return { ...mod, options: mod.options.filter((_, idx) => idx !== optionIndex) };
      })
    }));
  };
  const handleModifierOptionChange = (
    groupIndex: number,
    optionIndex: number,
    field: "label" | "price",
    value: string
  ) => {
    setMenuDraft((prev) => ({
      ...prev,
      modifiers: prev.modifiers.map((mod, i) => {
        if (i !== groupIndex) return mod;
        const options = mod.options.map((opt, idx) => {
          if (idx !== optionIndex) return opt;
          if (field === "label") {
            return { ...opt, label: value };
          }
          return { ...opt, price: Number(value) || 0 };
        });
        return { ...mod, options };
      })
    }));
  };
  const normalizedCrmQuery = crmQuery.trim().toLowerCase();
  const filteredCustomers = customers.filter((customer) => {
    if (!normalizedCrmQuery) return true;
    const info = `${customer.name} ${customer.phone} ${customer.email} ${customer.tier} ${customer.code ?? ""}`.toLowerCase();
    return info.includes(normalizedCrmQuery);
  });
  const sortedCustomers = [...filteredCustomers].sort((a, b) => b.lastVisit - a.lastVisit);
  const openCustomerModal = () => {
    setCustomerDraft(buildCustomerDraft());
    setCustomerFormError("");
    setCustomerModalOpen(true);
  };
  const handleSaveCustomer = () => {
    const name = customerDraft.name.trim();
    const phone = customerDraft.phone.trim();
    if (!name) {
      setCustomerFormError("กรุณากรอกชื่อ-สกุลลูกค้า");
      return;
    }
    if (!phone) {
      setCustomerFormError("กรุณากรอกเบอร์โทรศัพท์");
      return;
    }
    const payload: CustomerRecord = {
      id: makeId("cus"),
      code: generateCustomerCode(),
      name,
      phone,
      email: customerDraft.email.trim(),
      birthday: customerDraft.birthday,
      tier: customerDraft.tier,
      totalSpent: 0,
      lastVisit: Date.now(),
      notes: customerDraft.notes.trim(),
      orders: []
    };
    setCustomers((prev) => [payload, ...prev]);
    actions.appendActivity({ type: "customer_add", status: "completed", message: `เพิ่มสมาชิกลูกค้า: ${name}`, actorName: userLabel, role: state.role ?? undefined });
    setCustomerModalOpen(false);
    setCustomerFormError("");
  };
  const openCustomerProfile = (customer: CustomerRecord) => {
    setSelectedCustomer(customer);
    setCustomerNoteDraft(customer.notes);
  };
  const handleSaveCustomerNote = () => {
    if (!selectedCustomer) return;
    const notes = customerNoteDraft.trim();
    setCustomers((prev) => prev.map((customer) => (
      customer.id === selectedCustomer.id ? { ...customer, notes } : customer
    )));
    actions.appendActivity({ type: "customer_edit", status: "completed", message: `บันทึกโน้ตลูกค้า: ${selectedCustomer.name}`, actorName: userLabel, role: state.role ?? undefined });
    setSelectedCustomer({ ...selectedCustomer, notes });
  };
  const handleDeleteCustomer = () => {
    if (!selectedCustomer) return;
    if (confirm(`คุณต้องการลบข้อมูลลูกค้า ${selectedCustomer.name} ใช่หรือไม่?`)) {
      setCustomers((prev) => prev.filter((c) => c.id !== selectedCustomer.id));
      actions.appendActivity({ type: "customer_delete", status: "completed", message: `ลบสมาชิกลูกค้า: ${selectedCustomer.name}`, actorName: userLabel, role: state.role ?? undefined });
      setSelectedCustomer(null);
    }
  };
  const handleFloorReload = async () => {
    setFloorLoading(true);
    setFloorError("");
    const [zonesRes, tablesRes] = await Promise.all([getZones(), getTables()]);
    if (!zonesRes.ok || !tablesRes.ok) {
      setFloorError("โหลดข้อมูลโซน/โต๊ะไม่สำเร็จ");
      setFloorLoading(false);
      return;
    }
    setFloorZones(zonesRes.zones);
    setFloorTables(tablesRes.tables);
    setFloorLoading(false);
  };
  const handleFloorCreateZone = async () => {
    const id = floorZoneDraft.id.trim();
    const label = floorZoneDraft.label.trim() || id;
    const count = Number(floorZoneDraft.count || 0);
    const seats = floorType === "DINE_IN" ? Number(floorZoneDraft.seats || 0) : 0;
    if (!id) {
      setFloorZoneError(`กรุณากรอกชื่อ${floorZoneLabel}`);
      return;
    }
    const res = await createZone({ id, label, type: floorType });
    if (!res.ok) {
      setFloorZoneError(`เพิ่ม${floorZoneLabel}ไม่สำเร็จ`);
      return;
    }
    if (count > 0) {
      await bulkCreateTables({ zoneId: id, count, seats });
    }
    setFloorZoneModalOpen(false);
    setFloorZoneDraft({ id: "", label: "", count: 0, seats: floorSeatDefault });
    setFloorZoneError("");
    setFloorZoneId(id);
    actions.appendActivity({ type: "floor_zone_add", status: "completed", message: `เพิ่มโซน: ${label}`, actorName: userLabel, role: state.role ?? undefined });
    await handleFloorReload();
  };
  const handleFloorDeleteZone = async (zoneId: string) => {
    const tablesInZone = floorTables.filter((table) => table.zoneId === zoneId);
    const hasActive = tablesInZone.some((table) => Boolean(state.tickets[table.id]));
    if (hasActive) {
      const ok = window.confirm(`${floorZoneLabel} ${zoneId} มีออเดอร์กำลังใช้งานอยู่ ต้องการลบทั้งหมดหรือไม่?`);
      if (!ok) return;
    }
    const ok = window.confirm(`ยืนยันลบ${floorZoneLabel} ${zoneId} และ${floorTableLabel}ทั้งหมดหรือไม่?`);
    if (!ok) return;
    const res = await deleteZone(zoneId);
    if (!res.ok) {
      setFloorError(`ลบ${floorZoneLabel}ไม่สำเร็จ`);
      return;
    }
    actions.appendActivity({ type: "floor_zone_delete", status: "completed", message: `ลบโซน: ${zoneId}`, actorName: userLabel, role: state.role ?? undefined });
    await handleFloorReload();
  };
  const handleFloorBulkCreate = async () => {
    const count = Number(floorBulkDraft.count || 0);
    const seats = floorType === "DINE_IN" ? Number(floorBulkDraft.seats || 0) : 0;
    if (!floorZoneId || count <= 0) {
      setFloorError(`กรุณาเลือก${floorZoneLabel}และระบุจำนวน${floorTableLabel}ให้ถูกต้อง`);
      return;
    }
    await bulkCreateTables({ zoneId: floorZoneId, count, seats });
    setFloorBulkModalOpen(false);
    await handleFloorReload();
  };
  const handleFloorSaveTable = async () => {
    const id = floorTableDraft.id.trim();
    const label = floorTableDraft.label.trim() || id;
    const seats = floorType === "DINE_IN" ? Number(floorTableDraft.seats || 0) : 0;
    if (!floorZoneId) {
      setFloorTableError(`กรุณาเลือก${floorZoneLabel}ก่อน`);
      return;
    }
    if (!id) {
      setFloorTableError(`กรุณากรอกรหัส${floorTableLabel}`);
      return;
    }
    const res = await upsertTable({ id, label, zoneId: floorZoneId, seats });
    if (!res.ok) {
      setFloorTableError(`บันทึก${floorTableLabel}ไม่สำเร็จ`);
      return;
    }
    setFloorTableModalOpen(false);
    setFloorTableDraft({ id: "", label: "", seats: floorSeatDefault });
    setFloorTableError("");
    actions.appendActivity({ type: "floor_table_edit", status: "completed", message: `บันทึกข้อมูลโต๊ะ: ${label}`, actorName: userLabel, role: state.role ?? undefined });
    await handleFloorReload();
  };
  const handleFloorDeleteTable = async (tableId: string) => {
    const hasActive = Boolean(state.tickets[tableId]);
    if (hasActive) {
      const ok = window.confirm(`${floorTableLabel} ${tableId} มีออเดอร์อยู่ ต้องการลบหรือไม่?`);
      if (!ok) return;
    }
    const ok = window.confirm(`ยืนยันลบ${floorTableLabel} ${tableId} หรือไม่?`);
    if (!ok) return;
    const res = await deleteTable(tableId);
    if (!res.ok) {
      setFloorError(`ลบ${floorTableLabel}ไม่สำเร็จ`);
      return;
    }
    actions.appendActivity({ type: "floor_table_delete", status: "completed", message: `ลบโต๊ะ: ${tableId}`, actorName: userLabel, role: state.role ?? undefined });
    await handleFloorReload();
  };

  return (
    <div className="app-shell">
      <Topbar
        title="หลังบ้าน"
        right={
          <>
            <span className="badge">{state.role}</span>
            <button className="btn btn-ghost" onClick={actions.goModeSelect}>กลับหน้าเลือกประเภท</button>
            <button className="btn btn-ghost" onClick={actions.logout}>ออกจากระบบ</button>
          </>
        }
      />

      <div className="workspace">
        <div className={`backoffice-shell ${sidebarOpen ? "is-open" : "is-collapsed"}`}>
          <aside className="backoffice-sidebar">
            <div className="bo-brand">
              <div className="bo-brand-badge">P</div>
              <div className="bo-brand-text">
                <div className="bo-brand-title">POS ADMIN</div>
                <div className="bo-brand-sub">Backoffice</div>
              </div>
            </div>

            <nav className="bo-nav">
              <div className="bo-nav-group">
                <div className="bo-nav-group-title">Main</div>
                {navMain.map((item) => (
                  <SidebarItem
                    key={item.id}
                    label={item.label}
                    short={item.short}
                    active={activeNavId === item.id}
                    badge={item.id === "orders" ? ordersBadge : item.badge}
                    onClick={() => setActiveNavId(item.id)}
                  />
                ))}
              </div>
              <div className="bo-nav-group">
                <div className="bo-nav-group-title">Admin</div>
                {navAdmin.map((item) => (
                  <SidebarItem
                    key={item.id}
                    label={item.label}
                    short={item.short}
                    active={activeNavId === item.id}
                    onClick={() => setActiveNavId(item.id)}
                  />
                ))}
              </div>
            </nav>

            <div className="bo-sidebar-footer">
              <button type="button" className="bo-logout" onClick={actions.logout}>
                <span className="bo-nav-icon" aria-hidden="true">LG</span>
                <span className="bo-logout-label">ออกจากระบบ</span>
              </button>
            </div>
          </aside>

          <main className="backoffice-main">
            <header className="bo-header">
              <div className="bo-header-left">
                <label className="bo-burger">
                  <input
                    type="checkbox"
                    checked={sidebarOpen}
                    onChange={() => setSidebarOpen((open) => !open)}
                    aria-label={sidebarOpen ? "ย่อเมนู" : "ขยายเมนู"}
                  />
                  <span></span>
                  <span></span>
                  <span></span>
                </label>
                <div>
                  <div className="bo-header-title">{activeMeta.title}</div>
                  <div className="bo-header-sub">{activeMeta.subtitle}</div>
                </div>
              </div>

              <div className="bo-header-right">
                <div className="bo-search">
                  <svg viewBox="0 0 24 24" className="bo-search-icon" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" />
                    <line x1="16.5" y1="16.5" x2="21" y2="21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  <input
                    type="text"
                    placeholder="ค้นหาเมนู, ออเดอร์..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                <div className="bo-notify-wrap">
                  <button
                    type="button"
                    className="bo-notify"
                    aria-label="การแจ้งเตือน"
                    onClick={() => setShowNotifications((open) => !open)}
                  >
                    <svg className="bo-notify-icon" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="none" d="M0 0h24v24H0z" />
                      <path fill="currentColor" d="M20 17h2v2H2v-2h2v-7a8 8 0 1 1 16 0v7zm-2 0v-7a6 6 0 1 0-12 0v7h12zm-9 4h6v2H9v-2z" />
                    </svg>
                    <span className="bo-indicator" aria-hidden="true"></span>
                  </button>
                  {showNotifications ? (
                    <div className="bo-dropdown">
                      <div className="bo-dropdown-header">การแจ้งเตือนล่าสุด</div>
                      <div className="bo-dropdown-list">
                        {notificationItems.map((item) => (
                          <div key={item.id} className="bo-dropdown-item">
                            <span className={`bo-activity-icon ${item.status}`} aria-hidden="true">
                              {item.type === "order"
                                ? "O"
                                : item.type === "payment"
                                  ? "P"
                                  : item.type === "alert"
                                    ? "!"
                                    : "X"}
                            </span>
                            <div>
                              <div className="bo-dropdown-message">{item.message}</div>
                              <div className="bo-dropdown-time">{item.time}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="bo-dropdown-action"
                        onClick={() => {
                          setActiveNavId("orders");
                          setShowNotifications(false);
                        }}
                      >
                        ดูทั้งหมด
                      </button>
                    </div>
                  ) : null}
                </div>

                <div className="bo-user">
                  <div className="bo-user-meta">
                    <div className="bo-user-name">{userLabel}</div>
                    <div className="bo-user-branch">สาขา: {state.settings.branchName}</div>
                  </div>
                  <div className="bo-user-avatar">{userInitial}</div>
                </div>
              </div>
            </header>

            <div className="bo-content">
              {activeNavId === "orders" ? (
                <OrdersView
                  orderTab={orderTab}
                  onOrderTabChange={setOrderTab}
                  orderCounts={orderCounts}
                  sortedOrders={sortedOrders}
                  onRefreshOrders={handleRefreshOrders}
                  onExportOrders={handleExportOrders}
                  historyStart={historyStart}
                  onHistoryStartChange={setHistoryStart}
                  historyStartTime={historyStartTime}
                  onHistoryStartTimeChange={setHistoryStartTime}
                  historyEnd={historyEnd}
                  onHistoryEndChange={setHistoryEnd}
                  historyEndTime={historyEndTime}
                  onHistoryEndTimeChange={setHistoryEndTime}
                  rangeStart={rangeStart}
                  rangeEnd={rangeEnd}
                  orderStatusFilter={orderStatusFilter}
                  onOrderStatusFilterChange={setOrderStatusFilter}
                  orderTypeFilter={orderTypeFilter}
                  onOrderTypeFilterChange={setOrderTypeFilter}
                  orderSortBy={orderSortBy}
                  onOrderSortByChange={setOrderSortBy}
                  onSelectOrder={setSelectedOrder}
                  onReprint={handleReprint}
                  onOpenVoid={handleOpenVoid}
                  canVoid={canVoid}
                />
              ) : activeNavId === "menu" ? (
                <MenuView
                  menuCategories={menuCategories}
                  menuLoading={menuLoading}
                  menuError={menuError}
                  menuCategoryFilter={menuCategoryFilter}
                  onMenuCategoryFilterChange={setMenuCategoryFilter}
                  menuStockFilter={menuStockFilter}
                  onMenuStockFilterChange={setMenuStockFilter}
                  sortedMenuItems={sortedMenuItems}
                  menuSales={menuSales}
                  totalSoldQty={totalSoldQty}
                  lowStockCount={lowStockCount}
                  onOpenCategoryModal={() => setCategoryModalOpen(true)}
                  onOpenNewMenu={openNewMenu}
                  onOpenEditMenu={openEditMenu}
                  onAdjustStock={handleAdjustStock}
                  onToggleSoldOut={handleToggleSoldOut}
                />
              ) : activeNavId === "stock" ? (
                <StockView
                  performedBy={state.staffId ?? state.role ?? "system"}
                  canAdjust={canAdjustStock}
                />
              ) : activeNavId === "crm" ? (
                <CrmView
                  crmQuery={crmQuery}
                  onCrmQueryChange={setCrmQuery}
                  sortedCustomers={sortedCustomers}
                  onOpenCustomerModal={openCustomerModal}
                  onOpenCustomerProfile={openCustomerProfile}
                />
              ) : activeNavId === "staff" ? (
                <>
                <div className="bo-staff-header-bar">
                  <div>
                    <div className="bo-panel-title">พนักงาน</div>
                    <div className="bo-panel-sub">จัดการสิทธิ์และการเข้างานของทีม</div>
                  </div>
                  <div className="bo-staff-header-actions">
                    <button type="button" className="bo-btn ghost" onClick={openCheckInModal}>
                      เช็คอินด่วน
                    </button>
                    <button type="button" className="bo-btn" onClick={() => openStaffModal()}>
                      + เพิ่มพนักงาน
                    </button>
                  </div>
                </div>
                <StaffTabsNav
                  activeTab={staffTab}
                  onTabChange={setStaffTab}
                  pendingLeaveCount={leaveRequests.filter((r) => r.status === "pending").length}
                />
                {staffTab === "today" && (
                  <TodayTab
                    staffMembers={staffMembers}
                    attendanceRecords={attendanceRecords}
                    shiftSlots={shiftSlots}
                    attendanceLoading={attendanceLoading}
                    pendingLeaves={leaveRequests.filter((r) => r.status === "pending")}
                    onCheckOut={handleCheckOut}
                    onStartBreak={handleStartBreak}
                    onEndBreak={handleEndBreak}
                    onOverrideAttendance={handleOverrideAttendance}
                    onOpenCheckInModal={openCheckInModal}
                    onGoToLeave={() => setStaffTab("leave")}
                    onReload={loadAttendance}
                  />
                )}
                {(staffTab === "members" || staffTab === "schedule") && (
                <StaffView
                  tab={staffTab}
                  staffMembers={staffMembers}
                  activeStaffCount={activeStaffCount}
                  checkedInCount={checkedInCount}
                  missingCheckInCount={missingCheckInCount}
                  attendanceSummary={attendanceSummary}
                  staffError={staffError}
                  staffLoading={staffLoading}
                  staffQuery={staffQuery}
                  onStaffQueryChange={setStaffQuery}
                  staffRoleFilter={staffRoleFilter}
                  onStaffRoleFilterChange={setStaffRoleFilter}
                  staffRoleOptions={staffRoleOptions}
                  staffTeamFilter={staffTeamFilter}
                  onStaffTeamFilterChange={setStaffTeamFilter}
                  staffTeams={staffTeams}
                  staffStatusFilter={staffStatusFilter}
                  onStaffStatusFilterChange={setStaffStatusFilter}
                  filteredStaffMembers={filteredStaffMembers}
                  onOpenStaffModal={openStaffModal}
                  onOpenPermissionModal={openPermissionModal}
                  onDeleteStaff={setDeleteStaffModal}
                  attendanceLoading={attendanceLoading}
                  attendanceShiftFilter={attendanceShiftFilter}
                  onAttendanceShiftFilterChange={setAttendanceShiftFilter}
                  attendanceStatusFilter={attendanceStatusFilter}
                  onAttendanceStatusFilterChange={setAttendanceStatusFilter}
                  filteredAttendanceRecords={filteredAttendanceRecords}
                  shiftSlots={shiftSlots}
                  shiftSlotById={shiftSlotById}
                  staffById={staffById}
                  onLoadAttendance={loadAttendance}
                  onOpenCheckInModal={openCheckInModal}
                  onCheckOut={handleCheckOut}
                  onStartBreak={handleStartBreak}
                  onEndBreak={handleEndBreak}
                  onOverrideAttendance={handleOverrideAttendance}
                  scheduleSaving={scheduleSaving}
                  scheduleIssues={scheduleIssues}
                  scheduleAlert={scheduleAlert}
                  scheduleSaveNote={scheduleSaveNote}
                  shiftMinimum={shiftMinimum}
                  onSetShiftMinimum={setShiftMinimum}
                  shiftMinimumSummary={shiftMinimumSummary}
                  shiftPlan={shiftPlan}
                  workloadByStaff={workloadByStaff}
                  workloadStats={workloadStats}
                  canAssignStaffToSlot={canAssignStaffToSlot}
                  onAutoFillSchedule={autoFillSchedule}
                  onSaveSchedule={handleSaveSchedule}
                  onUpdateShiftSlot={updateShiftSlot}
                  onAddShiftSlot={handleAddShiftSlot}
                  onRemoveShiftSlot={handleRemoveShiftSlot}
                  onAddStaffToPlan={handleAddStaffToPlan}
                  onRemoveStaffFromPlan={handleRemoveStaffFromPlan}
                  daysOffMode={daysOffMode}
                  onDaysOffModeChange={setDaysOffMode}
                  daysOffMin={daysOffMin}
                  onDaysOffMinChange={setDaysOffMin}
                  daysOffMax={daysOffMax}
                  onDaysOffMaxChange={setDaysOffMax}
                  allowDoubleShift={allowDoubleShift}
                  onAllowDoubleShiftChange={setAllowDoubleShift}
                  daysOffAuto={daysOffAuto}
                  manualDaysOff={manualDaysOff}
                  onSetManualDaysOff={setManualDaysOff}
                />
                )}
                {staffTab === "leave" && (
                  <LeaveRequestPanel
                    requests={leaveRequests}
                    staffById={staffById}
                    loading={leaveLoading}
                    error={leaveError}
                    filter={leaveFilter}
                    onFilterChange={setLeaveFilter}
                    onReload={loadLeaveRequests}
                    onOpenNewRequest={openLeaveModal}
                    onApprove={handleApproveLeave}
                    onReject={handleRejectLeave}
                    canManageLeave={canManageAttendance}
                  />
                )}
                {staffTab === "hours" && (
                  <WorkHoursPanel
                    records={workHoursRecords}
                    staffMembers={staffMembers}
                    rangeStart={workHoursStart}
                    rangeEnd={workHoursEnd}
                    onRangeStartChange={setWorkHoursStart}
                    onRangeEndChange={setWorkHoursEnd}
                    loading={workHoursLoading}
                    error={workHoursError}
                    onReload={loadWorkHours}
                    preset={workHoursPreset}
                    onPresetChange={handleWorkHoursPresetChange}
                  />
                )}
                </>
              ) : activeNavId === "floor" ? (
                <FloorView
                  canManageFloor={canManageFloor}
                  floorLoading={floorLoading}
                  floorError={floorError}
                  floorType={floorType}
                  onFloorTypeChange={setFloorType}
                  floorZoneId={floorZoneId}
                  onFloorZoneIdChange={setFloorZoneId}
                  activeFloorZones={activeFloorZones}
                  activeFloorTables={activeFloorTables}
                  activeFloorZone={activeFloorZone}
                  floorZoneCounts={floorZoneCounts}
                  floorZoneLabel={floorZoneLabel}
                  floorTableLabel={floorTableLabel}
                  floorSeatDefault={floorSeatDefault}
                  onFloorReload={handleFloorReload}
                  onFloorDeleteZone={handleFloorDeleteZone}
                  onFloorDeleteTable={handleFloorDeleteTable}
                  onOpenZoneModal={(draft) => {
                    setFloorZoneDraft(draft);
                    setFloorZoneError("");
                    setFloorZoneModalOpen(true);
                  }}
                  onOpenBulkModal={(draft) => {
                    setFloorBulkDraft(draft);
                    setFloorBulkModalOpen(true);
                  }}
                  onOpenTableModal={(draft) => {
                    setFloorTableDraft(draft);
                    setFloorTableError("");
                    setFloorTableModalOpen(true);
                  }}
                />
              ) : activeNavId === "reports" ? (
                <ActivityLogView
                  activityLog={state.activityLog}
                  filter={auditLogFilter}
                  onFilterChange={setAuditLogFilter}
                  search={auditLogSearch}
                  onSearchChange={setAuditLogSearch}
                />
              ) : (
                <DashboardView
                  statCards={statCards}
                  rangeMeta={rangeMeta}
                  chartRange={chartRange}
                  onChartRangeChange={setChartRange}
                  chart={chart}
                  chartTicks={chartTicks}
                  orderChannelGradient={orderChannelGradient}
                  dashboardStats={dashboardStats}
                  trafficRanges={trafficRanges}
                  trafficRange={trafficRange}
                  onTrafficRangeChange={setTrafficRange}
                  trafficData={trafficData}
                  trafficMax={trafficMax}
                  showActivityMenu={showActivityMenu}
                  onToggleActivityMenu={() => setShowActivityMenu((open) => !open)}
                  activityFilter={activityFilter}
                  onActivityFilterChange={(f) => { setActivityFilter(f); setShowActivityMenu(false); }}
                  activityItems={activityItems}
                  displayedProducts={displayedProducts}
                  canToggleProducts={canToggleProducts}
                  showAllProducts={showAllProducts}
                  onToggleAllProducts={() => setShowAllProducts((prev) => !prev)}
                />
              )}
            </div>
          </main>
          {selectedOrder ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setSelectedOrder(null)}
            >
              <div
                className="modal bo-order-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div>
                    <div className="modal-title">รายละเอียดออเดอร์ {selectedOrder.billNo}</div>
                    <div className="bo-modal-sub">
                      {selectedOrder.tableLabel} - {orderTypeLabel[selectedOrder.orderType]}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setSelectedOrder(null)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-order-summary">
                    <div className="bo-order-summary-row bo-order-summary-row-status">
                      <div className="bo-summary-label">สถานะ</div>
                      <span className={`bo-status-pill ${orderStatusMeta[selectedOrder.status].tone}`}>
                        {orderStatusMeta[selectedOrder.status].label}
                      </span>
                    </div>
                    <div className="bo-order-summary-row">
                      <div className="bo-summary-label">เวลาที่สั่ง</div>
                      <div className="bo-summary-value">
                        {formatDate(selectedOrder.createdAt)} {formatTime(selectedOrder.createdAt)}
                      </div>
                    </div>
                    <div className="bo-order-summary-row">
                      <div className="bo-summary-label">เวลาชำระเงิน</div>
                      <div className="bo-summary-value">
                        {selectedOrder.paidAt
                          ? `${formatDate(selectedOrder.paidAt)} ${formatTime(selectedOrder.paidAt)}`
                          : "ยังไม่ชำระ"}
                      </div>
                    </div>
                    <div className="bo-order-summary-row">
                      <div className="bo-summary-label">พนักงานรับออเดอร์</div>
                      <div className="bo-summary-value">{selectedOrder.staff || "-"}</div>
                    </div>
                    <div className="bo-order-summary-row">
                      <div className="bo-summary-label">แคชเชียร์</div>
                      <div className="bo-summary-value">{selectedOrder.cashier || "-"}</div>
                    </div>
                  </div>

                  <div className="bo-order-items">
                    <div className="bo-order-items-head">
                      <div className="bo-summary-label">รายการอาหาร</div>
                      <div className="bo-summary-value">{selectedOrder.items.length} รายการ</div>
                    </div>
                    {selectedOrder.items.length === 0 ? (
                      <div className="bo-empty">ไม่มีรายการอาหาร</div>
                    ) : (
                      selectedOrder.items.map((item, index) => (
                        <div key={`${item.name}-${index}`} className="bo-order-item">
                          <div>
                            <div className="bo-order-item-name">{item.name}</div>
                            <div className="bo-order-item-meta">
                              {item.qty} x {formatCurrency(item.price)}
                            </div>
                          </div>
                          <div className="bo-order-item-total">
                            {formatCurrency(item.qty * item.price)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="bo-order-grand">
                    <span>ยอดรวมสุทธิ</span>
                    <strong>{formatCurrency(selectedOrder.total)}</strong>
                  </div>

                  {selectedOrder.status === "VOID" && selectedOrder.voidReason ? (
                    <div className="bo-order-void-reason">
                      เหตุผลยกเลิก: {selectedOrder.voidReason}
                    </div>
                  ) : null}
                </div>
                <div className="modal-foot">
                  <button type="button" className="bo-btn ghost" onClick={() => setSelectedOrder(null)}>
                    ปิด
                  </button>
                  {selectedOrder.status !== "PAID" && selectedOrder.status !== "VOID" ? (
                    <button
                      type="button"
                      className="bo-btn"
                      onClick={() => handleMarkPaid(selectedOrder)}
                    >
                      รับชำระเงิน
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="bo-btn"
                    onClick={() => handleReprint(selectedOrder)}
                    disabled={selectedOrder.status === "VOID"}
                  >
                    พิมพ์ซ้ำ
                  </button>
                  {selectedOrder.source === "history" ? (
                    <button
                      type="button"
                      className="bo-btn danger"
                      onClick={() => handleDeleteOrder(selectedOrder)}
                      disabled={!canVoid}
                      title={canVoid ? "ลบถาวร" : "เฉพาะ Supervisor/Owner"}
                    >
                      ลบถาวร
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="bo-btn danger"
                    onClick={() => handleOpenVoid(selectedOrder)}
                    disabled={!canVoid || selectedOrder.status === "VOID" || selectedOrder.source !== "history"}
                  >
                    ยกเลิกบิล
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {voidOrder ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setVoidOrder(null)}
            >
              <div
                className="modal bo-void-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">ยกเลิกบิล {voidOrder.billNo}</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setVoidOrder(null)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-void-warning">
                    การยกเลิกบิลจะบันทึกเหตุผลและไม่สามารถย้อนกลับได้
                  </div>
                  <div className="bo-void-meta">
                    {voidOrder.tableLabel} - {orderTypeLabel[voidOrder.orderType]}
                  </div>
                  <label className="bo-field-label" htmlFor="void-reason">เหตุผลการยกเลิก</label>
                  <textarea
                    id="void-reason"
                    className="bo-textarea"
                    rows={3}
                    value={voidReason}
                    onChange={(event) => {
                      setVoidReason(event.target.value);
                      if (voidError) setVoidError("");
                    }}
                  />
                  {voidError ? <div className="bo-error">{voidError}</div> : null}
                </div>
                <div className="modal-foot">
                  <button type="button" className="bo-btn ghost" onClick={() => setVoidOrder(null)}>
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn danger" onClick={handleConfirmVoid}>
                    ยืนยันยกเลิก
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {deleteOrder ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => {
                setDeleteOrder(null);
                setDeleteError("");
              }}
            >
              <div
                className="modal bo-void-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">ลบถาวร {deleteOrder.billNo}</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => {
                      setDeleteOrder(null);
                      setDeleteError("");
                    }}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-void-warning">
                    ข้อมูลนี้จะถูกลบออกจากประวัติและไม่สามารถกู้คืนได้
                  </div>
                  <div className="bo-void-meta">
                    {deleteOrder.tableLabel} - {orderTypeLabel[deleteOrder.orderType]}
                  </div>
                  {deleteError ? <div className="bo-error">{deleteError}</div> : null}
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => {
                      setDeleteOrder(null);
                      setDeleteError("");
                    }}
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    className="bo-btn danger"
                    onClick={handleConfirmDelete}
                    disabled={!canVoid}
                    title={canVoid ? "ลบถาวร" : "เฉพาะ Supervisor/Owner"}
                  >
                    ยืนยันลบถาวร
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {menuEditorOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setMenuEditorOpen(false)}
            >
              <div
                className="modal bo-menu-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">
                    {editingMenu ? "แก้ไขเมนู" : "เพิ่มเมนูใหม่"}
                  </div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setMenuEditorOpen(false)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-form-grid">
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="menu-name">ชื่อเมนู</label>
                      <input
                        id="menu-name"
                        type="text"
                        value={menuDraft.name}
                        onChange={(event) => setMenuDraft((prev) => ({ ...prev, name: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="menu-price">ราคา</label>
                      <input
                        id="menu-price"
                        type="number"
                        min="0"
                        value={menuDraft.priceInclVat}
                        onChange={(event) => setMenuDraft((prev) => ({ ...prev, priceInclVat: Number(event.target.value) }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="menu-category">หมวดหมู่</label>
                      <select
                        id="menu-category"
                        className="bo-select"
                        value={menuDraft.category}
                        onChange={(event) => setMenuDraft((prev) => ({ ...prev, category: event.target.value }))}
                      >
                        {menuCategories.map((category) => (
                          <option key={category} value={category}>{category}</option>
                        ))}
                      </select>
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label">จุดพิมพ์ KOT</label>
                      {printers.length === 0 ? (
                        <div className="bo-printer-empty">ยังไม่มีเครื่องพิมพ์ — เพิ่มในหน้าตั้งค่าระบบ</div>
                      ) : (
                        <div className="bo-printer-menu">
                          <button
                            type="button"
                            className={`bo-printer-trigger${printerMenuOpen ? " open" : ""}`}
                            onClick={() => setPrinterMenuOpen((v) => !v)}
                          >
                            <span className="bo-printer-trigger-dots">
                              {menuDraft.printerIds.length > 0 ? (
                                menuDraft.printerIds.map((pid) => (
                                  <span key={pid} className={`bo-printer-dot-mini${printerStatuses[pid] === "online" ? " online" : ""}`} />
                                ))
                              ) : (
                                <span className="bo-printer-dot-mini" />
                              )}
                            </span>
                            <span className="bo-printer-trigger-label">
                              {menuDraft.printerIds.length === 0
                                ? "เลือกเครื่องพิมพ์"
                                : menuDraft.printerIds.length === 1
                                  ? printers.find((p) => p.id === menuDraft.printerIds[0])?.name ?? "1 เครื่อง"
                                  : `${menuDraft.printerIds.length} เครื่อง`}
                            </span>
                            <span className="bo-printer-trigger-arrow">{printerMenuOpen ? "▲" : "▼"}</span>
                          </button>
                          {printerMenuOpen && (
                            <div className="bo-printer-dropdown">
                              {printers.map((p) => {
                                const isSelected = menuDraft.printerIds.includes(p.id);
                                const isOnline = printerStatuses[p.id] === "online";
                                return (
                                  <button
                                    key={p.id}
                                    type="button"
                                    className={`bo-printer-dropdown-item${isSelected ? " selected" : ""}${isOnline ? " online" : ""}`}
                                    onClick={() => {
                                      setMenuDraft((prev) => {
                                        const has = prev.printerIds.includes(p.id);
                                        return {
                                          ...prev,
                                          printerIds: has
                                            ? prev.printerIds.filter((x) => x !== p.id)
                                            : [...prev.printerIds, p.id]
                                        };
                                      });
                                    }}
                                  >
                                    <span className={`bo-printer-dot-status${isOnline ? " online" : ""}`} />
                                    <span className="bo-printer-dropdown-body">
                                      <span className="bo-printer-dropdown-name">{p.name}</span>
                                      {p.ip ? (
                                        <span className="bo-printer-dropdown-sub">{p.ip}</span>
                                      ) : null}
                                    </span>
                                    {isSelected && <span className="bo-printer-dropdown-check">✓</span>}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="menu-desc">คำอธิบาย</label>
                      <input
                        id="menu-desc"
                        type="text"
                        value={menuDraft.desc}
                        onChange={(event) => setMenuDraft((prev) => ({ ...prev, desc: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field bo-field-full">
                      <label className="bo-field-label">อัปโหลดรูปภาพ</label>
                      <div className="bo-upload">
                        <div className="bo-upload-preview">{menuDraft.image}</div>
                        <div className="bo-upload-meta">
                          <div className="bo-upload-name">
                            {menuDraft.imageName || "ยังไม่ได้เลือกไฟล์"}
                          </div>
                          <label className="bo-upload-btn">
                            เลือกรูปภาพ
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(event) => {
                                const file = event.target.files?.[0];
                                setMenuDraft((prev) => ({
                                  ...prev,
                                  imageName: file?.name ?? "",
                                  image: file ? "📷" : prev.image
                                }));
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="bo-stock-section">
                    <div className="bo-stock-toggle">
                      <input
                        id="stock-tracking"
                        type="checkbox"
                        checked={menuDraft.stockTracking}
                        onChange={(event) => setMenuDraft((prev) => ({ ...prev, stockTracking: event.target.checked }))}
                      />
                      <label htmlFor="stock-tracking">เปิดการนับสต็อกสำหรับเมนูนี้</label>
                    </div>
                    <div className="bo-form-grid">
                      <div className="bo-field">
                        <label className="bo-field-label" htmlFor="menu-stock">สต็อกคงเหลือ</label>
                        <input
                          id="menu-stock"
                          type="number"
                          min="0"
                          disabled={!menuDraft.stockTracking}
                          value={menuDraft.stock}
                          onChange={(event) => setMenuDraft((prev) => ({ ...prev, stock: Number(event.target.value) }))}
                        />
                      </div>
                      <div className="bo-field">
                        <label className="bo-field-label" htmlFor="menu-low">จุดแจ้งเตือนใกล้หมด</label>
                        <input
                          id="menu-low"
                          type="number"
                          min="0"
                          disabled={!menuDraft.stockTracking}
                          value={menuDraft.lowStock}
                          onChange={(event) => setMenuDraft((prev) => ({ ...prev, lowStock: Number(event.target.value) }))}
                        />
                      </div>
                      <div className="bo-field bo-field-full">
                        <label className="bo-toggle">
                          <input
                            type="checkbox"
                            checked={menuDraft.soldOut}
                            onChange={(event) => setMenuDraft((prev) => ({ ...prev, soldOut: event.target.checked }))}
                          />
                          <span>ปิดการขายชั่วคราว (Sold Out วันนี้)</span>
                        </label>
                      </div>
                    </div>
                  </div>

                  <div className="bo-modifiers">
                    <div className="bo-modifiers-head">
                      <div className="bo-panel-title">ตัวเลือกเสริม (Modifiers)</div>
                      <button type="button" className="bo-btn ghost" onClick={handleAddModifierGroup}>
                        + เพิ่มกลุ่มตัวเลือก
                      </button>
                    </div>
                    {menuDraft.modifiers.length === 0 ? (
                      <div className="bo-empty">ยังไม่มีตัวเลือกเสริม</div>
                    ) : (
                      menuDraft.modifiers.map((mod, index) => (
                        <div key={mod.id} className="bo-modifier-group">
                          <div className="bo-modifier-head">
                            <input
                              type="text"
                              placeholder="ชื่อกลุ่มตัวเลือก เช่น ระดับความสุก"
                              value={mod.name}
                              onChange={(event) => handleModifierNameChange(index, event.target.value)}
                            />
                            <button
                              type="button"
                              className="bo-action-btn danger"
                              onClick={() => handleRemoveModifierGroup(index)}
                            >
                              ลบกลุ่ม
                            </button>
                          </div>
                          <div className="bo-modifier-options">
                            {mod.options.map((option, optionIndex) => (
                              <div key={`${mod.id}-${optionIndex}`} className="bo-modifier-option">
                                <input
                                  type="text"
                                  placeholder="ตัวเลือก"
                                  value={option.label}
                                  onChange={(event) => handleModifierOptionChange(index, optionIndex, "label", event.target.value)}
                                />
                                <input
                                  type="number"
                                  min="0"
                                  placeholder="+ ราคา"
                                  value={option.price}
                                  onChange={(event) => handleModifierOptionChange(index, optionIndex, "price", event.target.value)}
                                />
                                <button
                                  type="button"
                                  className="bo-action-btn ghost"
                                  onClick={() => handleRemoveModifierOption(index, optionIndex)}
                                  disabled={mod.options.length <= 1}
                                >
                                  ลบ
                                </button>
                              </div>
                            ))}
                          </div>
                          <button
                            type="button"
                            className="bo-action-btn ghost"
                            onClick={() => handleAddModifierOption(index)}
                          >
                            + เพิ่มตัวเลือก
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  {menuFormError ? <div className="bo-error">{menuFormError}</div> : null}
                </div>
                <div className="modal-foot">
                  <button type="button" className="bo-btn ghost" onClick={() => setMenuEditorOpen(false)}>
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn" onClick={handleSaveMenu}>
                    บันทึกเมนู
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {floorZoneModalOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => {
                setFloorZoneModalOpen(false);
                setFloorZoneError("");
              }}
            >
              <div
                className="modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">เพิ่ม{floorZoneLabel}ใหม่</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => {
                      setFloorZoneModalOpen(false);
                      setFloorZoneError("");
                    }}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="stack">
                    <label className="setting-field">
                      <span className="setting-label">
                        ชื่อ{floorZoneLabel} (เช่น {floorType === "DINE_IN" ? "AIR_E" : "GF"})
                      </span>
                      <input
                        type="text"
                        value={floorZoneDraft.id}
                        onChange={(event) => {
                          setFloorZoneDraft((prev) => ({ ...prev, id: event.target.value }));
                          if (floorZoneError) setFloorZoneError("");
                        }}
                      />
                    </label>
                    <label className="setting-field">
                      <span className="setting-label">ป้ายแสดงผล</span>
                      <input
                        type="text"
                        value={floorZoneDraft.label}
                        onChange={(event) => setFloorZoneDraft((prev) => ({ ...prev, label: event.target.value }))}
                      />
                    </label>
                    <label className="setting-field">
                      <span className="setting-label">จำนวน{floorTableLabel}ที่จะสร้าง</span>
                      <input
                        type="number"
                        min="0"
                        value={floorZoneDraft.count}
                        onChange={(event) => setFloorZoneDraft((prev) => ({ ...prev, count: Number(event.target.value) }))}
                      />
                    </label>
                    {floorType === "DINE_IN" ? (
                      <label className="setting-field">
                        <span className="setting-label">จำนวนที่นั่งต่อโต๊ะ</span>
                        <input
                          type="number"
                          min="0"
                          value={floorZoneDraft.seats}
                          onChange={(event) => setFloorZoneDraft((prev) => ({ ...prev, seats: Number(event.target.value) }))}
                        />
                      </label>
                    ) : null}
                    {floorZoneError ? <div className="bo-error">{floorZoneError}</div> : null}
                  </div>
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => {
                      setFloorZoneModalOpen(false);
                      setFloorZoneError("");
                    }}
                  >
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn" onClick={handleFloorCreateZone}>
                    บันทึก
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {floorBulkModalOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setFloorBulkModalOpen(false)}
            >
              <div
                className="modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">เพิ่ม{floorTableLabel}หลายตัว</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setFloorBulkModalOpen(false)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="stack">
                    <label className="setting-field">
                      <span className="setting-label">จำนวน{floorTableLabel}</span>
                      <input
                        type="number"
                        min="1"
                        value={floorBulkDraft.count}
                        onChange={(event) => setFloorBulkDraft((prev) => ({ ...prev, count: Number(event.target.value) }))}
                      />
                    </label>
                    {floorType === "DINE_IN" ? (
                      <label className="setting-field">
                        <span className="setting-label">จำนวนที่นั่งต่อโต๊ะ</span>
                        <input
                          type="number"
                          min="0"
                          value={floorBulkDraft.seats}
                          onChange={(event) => setFloorBulkDraft((prev) => ({ ...prev, seats: Number(event.target.value) }))}
                        />
                      </label>
                    ) : null}
                  </div>
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => setFloorBulkModalOpen(false)}
                  >
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn" onClick={handleFloorBulkCreate}>
                    บันทึก
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {floorTableModalOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setFloorTableModalOpen(false)}
            >
              <div
                className="modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">เพิ่ม/แก้ไข{floorTableLabel}</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setFloorTableModalOpen(false)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="stack">
                    <label className="setting-field">
                      <span className="setting-label">รหัส{floorTableLabel}</span>
                      <input
                        type="text"
                        value={floorTableDraft.id}
                        onChange={(event) => {
                          setFloorTableDraft((prev) => ({ ...prev, id: event.target.value }));
                          if (floorTableError) setFloorTableError("");
                        }}
                        placeholder={floorZoneId ? `${floorZoneId}-001` : "ZONE-001"}
                      />
                    </label>
                    <label className="setting-field">
                      <span className="setting-label">ป้ายแสดงผล</span>
                      <input
                        type="text"
                        value={floorTableDraft.label}
                        onChange={(event) => setFloorTableDraft((prev) => ({ ...prev, label: event.target.value }))}
                      />
                    </label>
                    {floorType === "DINE_IN" ? (
                      <label className="setting-field">
                        <span className="setting-label">จำนวนที่นั่ง</span>
                        <input
                          type="number"
                          min="0"
                          value={floorTableDraft.seats}
                          onChange={(event) => setFloorTableDraft((prev) => ({ ...prev, seats: Number(event.target.value) }))}
                        />
                      </label>
                    ) : null}
                    {floorTableError ? <div className="bo-error">{floorTableError}</div> : null}
                  </div>
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => setFloorTableModalOpen(false)}
                  >
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn" onClick={handleFloorSaveTable}>
                    บันทึก
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {categoryModalOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => {
                setCategoryModalOpen(false);
                setCategoryDraft("");
                setCategoryError("");
              }}
            >
              <div
                className="modal bo-category-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">จัดการหมวดหมู่</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => {
                      setCategoryModalOpen(false);
                      setCategoryDraft("");
                      setCategoryError("");
                    }}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-category-add">
                    <input
                      type="text"
                      placeholder="เพิ่มหมวดหมู่ใหม่"
                      value={categoryDraft}
                      onChange={(event) => {
                        setCategoryDraft(event.target.value);
                        if (categoryError) setCategoryError("");
                      }}
                    />
                    <button type="button" className="bo-btn" onClick={handleAddCategory}>
                      เพิ่ม
                    </button>
                  </div>
                  {categoryError ? <div className="bo-error">{categoryError}</div> : null}
                  <div className="bo-category-list">
                    {menuCategories.map((category) => {
                      const isUsed = usedCategories.has(category);
                      return (
                        <div key={category} className="bo-category-row">
                          <div className="bo-category-name">{category}</div>
                          <div className="bo-category-actions">
                            {isUsed ? (
                              <span className="bo-category-used">กำลังใช้งาน</span>
                            ) : (
                              <button
                                type="button"
                                className="bo-action-btn danger"
                                onClick={() => handleRemoveCategory(category)}
                              >
                                ลบ
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => {
                      setCategoryModalOpen(false);
                      setCategoryDraft("");
                      setCategoryError("");
                    }}
                  >
                    ปิด
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {customerModalOpen ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => {
                setCustomerModalOpen(false);
                setCustomerFormError("");
              }}
            >
              <div
                className="modal bo-crm-edit-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">เพิ่มลูกค้าใหม่</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => {
                      setCustomerModalOpen(false);
                      setCustomerFormError("");
                    }}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-form-grid">
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="crm-name">ชื่อ-สกุล</label>
                      <input
                        id="crm-name"
                        type="text"
                        value={customerDraft.name}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, name: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="crm-phone">เบอร์โทรศัพท์</label>
                      <input
                        id="crm-phone"
                        type="text"
                        value={customerDraft.phone}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, phone: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="crm-email">อีเมล</label>
                      <input
                        id="crm-email"
                        type="email"
                        value={customerDraft.email}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, email: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="crm-birthday">วันเกิด</label>
                      <input
                        id="crm-birthday"
                        type="date"
                        value={customerDraft.birthday}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, birthday: event.target.value }))}
                      />
                    </div>
                    <div className="bo-field">
                      <label className="bo-field-label" htmlFor="crm-tier">ระดับสมาชิก</label>
                      <select
                        id="crm-tier"
                        className="bo-select"
                        value={customerDraft.tier}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, tier: event.target.value as CustomerTier }))}
                      >
                        {Object.keys(customerTierMeta).map((tier) => (
                          <option key={tier} value={tier}>{tier}</option>
                        ))}
                      </select>
                    </div>
                    <div className="bo-field bo-field-full">
                      <label className="bo-field-label" htmlFor="crm-notes">บันทึก (Notes)</label>
                      <textarea
                        id="crm-notes"
                        className="bo-textarea"
                        rows={3}
                        value={customerDraft.notes}
                        onChange={(event) => setCustomerDraft((prev) => ({ ...prev, notes: event.target.value }))}
                      />
                    </div>
                  </div>
                  {customerFormError ? <div className="bo-error">{customerFormError}</div> : null}
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="bo-btn ghost"
                    onClick={() => {
                      setCustomerModalOpen(false);
                      setCustomerFormError("");
                    }}
                  >
                    ยกเลิก
                  </button>
                  <button type="button" className="bo-btn" onClick={handleSaveCustomer}>
                    บันทึกลูกค้า
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {selectedCustomer ? (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setSelectedCustomer(null)}
            >
              <div
                className="modal bo-crm-modal"
                role="dialog"
                aria-modal="true"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="modal-head">
                  <div className="modal-title">โปรไฟล์ลูกค้า</div>
                  <button
                    type="button"
                    className="bo-icon-btn"
                    onClick={() => setSelectedCustomer(null)}
                    aria-label="ปิดหน้าต่าง"
                  >
                    X
                  </button>
                </div>
                <div className="modal-body">
                  <div className="bo-crm-profile-layout">
                    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                      <div className="bo-crm-profile">
                        <div className="bo-crm-profile-head">
                          <div className="bo-crm-avatar">{selectedCustomer.name.charAt(0) || "C"}</div>
                          <div>
                            <div className="bo-crm-name">{selectedCustomer.name}</div>
                            <span className={`bo-tier-pill ${customerTierMeta[selectedCustomer.tier].tone}`}>
                              {customerTierMeta[selectedCustomer.tier].label}
                            </span>
                          </div>
                          <div className="bo-crm-spend">
                            <div className="bo-summary-label">ยอดใช้จ่ายสะสม</div>
                            <div className="bo-summary-value">{formatCurrency(selectedCustomer.totalSpent)}</div>
                          </div>
                        </div>

                        <div className="bo-crm-barcode-section">
                          <div className="bo-crm-barcode-card">
                            <div className="bo-summary-label">รหัสสมาชิก</div>
                            <div className="bo-crm-code-large">{selectedCustomer.code ?? "00000000"}</div>
                            <div className="bo-crm-barcode" dangerouslySetInnerHTML={{ __html: generateBarcodeSVG(selectedCustomer.code ?? "00000000", 48, 2) }} />
                          </div>
                        </div>

                        <div className="bo-crm-info-grid">
                          <div className="bo-crm-info-item">
                            <span className="bo-summary-label">เบอร์โทร</span>
                            <div className="bo-summary-value">{selectedCustomer.phone}</div>
                          </div>
                          <div className="bo-crm-info-item">
                            <span className="bo-summary-label">อีเมล</span>
                            <div className="bo-summary-value">{selectedCustomer.email || "-"}</div>
                          </div>
                          <div className="bo-crm-info-item">
                            <span className="bo-summary-label">วันเกิด</span>
                            <div className="bo-summary-value">{formatBirthday(selectedCustomer.birthday)}</div>
                          </div>
                          <div className="bo-crm-info-item">
                            <span className="bo-summary-label">ใช้งานล่าสุด</span>
                            <div className="bo-summary-value">
                              {formatDate(selectedCustomer.lastVisit)} {formatTime(selectedCustomer.lastVisit)}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                      <div className="bo-crm-section">
                        <div className="bo-panel-title">ประวัติการสั่งซื้อ</div>
                        {selectedCustomer.orders.length === 0 ? (
                          <div className="bo-empty">ยังไม่มีประวัติการสั่งซื้อ</div>
                        ) : (
                          <div className="bo-crm-history">
                            {selectedCustomer.orders.map((order) => (
                              <div key={order.id} className="bo-crm-history-item">
                                <div>
                                  <div className="bo-crm-history-id">{order.id}</div>
                                  <div className="bo-crm-history-meta">
                                    {formatDate(order.date)} {formatTime(order.date)} • {order.items.join(", ")}
                                  </div>
                                </div>
                                <div className="bo-crm-history-total">{formatCurrency(order.total)}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="bo-crm-section">
                        <div className="bo-panel-title">บันทึก (Notes)</div>
                        <textarea
                          className="bo-textarea"
                          rows={3}
                          value={customerNoteDraft}
                          onChange={(event) => setCustomerNoteDraft(event.target.value)}
                        />
                        <div className="bo-crm-note-actions">
                          <button type="button" className="bo-btn ghost" onClick={() => setCustomerNoteDraft(selectedCustomer.notes)}>
                            รีเซ็ต
                          </button>
                          <button type="button" className="bo-btn" onClick={handleSaveCustomerNote}>
                            บันทึกโน้ต
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="modal-foot" style={{ justifyContent: "space-between" }}>
                  <button type="button" className="bo-btn ghost danger" onClick={handleDeleteCustomer}>
                    ลบข้อมูลลูกค้า
                  </button>
                  <button type="button" className="bo-btn ghost" onClick={() => setSelectedCustomer(null)}>
                    ปิด
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {staffModalOpen && (
            <div
              className="bo-modal-overlay"
              role="button"
              tabIndex={0}
              onClick={closeStaffModal}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Enter" || e.key === " ") closeStaffModal();
              }}
            >
              <div className="bo-modal bo-staff-modal" onClick={(e) => e.stopPropagation()}>
                <div className="bo-modal-header">
                  <div className="bo-modal-title">{editingStaff ? "แก้ไขพนักงาน" : "เพิ่มพนักงานใหม่"}</div>
                </div>
                <div className="bo-modal-body">
                  <div className="bo-form-group">
                    <label>ชื่อ *</label>
                    <input
                      type="text"
                      value={staffDraft.name}
                      onChange={(e) => setStaffDraft((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="ชื่อพนักงาน"
                    />
                  </div>
                  <div className="bo-form-group">
                    <label>ชื่อเล่น</label>
                    <input
                      type="text"
                      value={staffDraft.nickname}
                      onChange={(e) => setStaffDraft((prev) => ({ ...prev, nickname: e.target.value }))}
                      placeholder="ชื่อเล่น"
                    />
                  </div>
                  <div className="bo-form-row">
                    <div className="bo-form-group">
                      <label>บทบาท</label>
                      <select
                        value={staffDraft.role}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, role: e.target.value as StaffRoleId }))}
                      >
                        {Object.entries(staffRoleMeta).map(([id, meta]) => (
                          <option key={id} value={id}>{meta.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="bo-form-group">
                      <label>ทีม</label>
                      <input
                        type="text"
                        value={staffDraft.team}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, team: e.target.value }))}
                        placeholder="เช่น หน้าร้าน, ครัว"
                      />
                    </div>
                  </div>
                  <div className="bo-form-row">
                    <div className="bo-form-group">
                      <label>เบอร์โทร</label>
                      <input
                        type="tel"
                        value={staffDraft.phone}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, phone: e.target.value }))}
                        placeholder="0xx-xxx-xxxx"
                      />
                    </div>
                    <div className="bo-form-group">
                      <label>อีเมล</label>
                      <input
                        type="email"
                        value={staffDraft.email}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, email: e.target.value }))}
                        placeholder="email@example.com"
                      />
                    </div>
                  </div>
                  <div className="bo-form-row">
                    <div className="bo-form-group">
                      <label>PIN (สำหรับเช็คอิน) *</label>
                      <div style={{ display: "flex", gap: "4px" }}>
                        <input
                          type={showStaffPin ? "text" : "password"}
                          value={staffDraft.pin}
                          onChange={(e) => setStaffDraft((prev) => ({ ...prev, pin: e.target.value }))}
                          placeholder="อย่างน้อย 4 หลัก"
                          maxLength={6}
                          style={{ flex: 1 }}
                        />
                        <button
                          type="button"
                          className="bo-btn ghost"
                          onClick={() => setShowStaffPin((v) => !v)}
                          title={showStaffPin ? "ซ่อน PIN" : "แสดง PIN"}
                          style={{ padding: "0 8px", fontSize: "12px" }}
                        >
                          {showStaffPin ? "ซ่อน" : "แสดง"}
                        </button>
                      </div>
                    </div>
                    <div className="bo-form-group">
                      <label>สถานะ</label>
                      <select
                        value={staffDraft.status}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, status: e.target.value as StaffStatus }))}
                      >
                        {Object.entries(staffStatusMeta).map(([id, meta]) => (
                          <option key={id} value={id}>{meta.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="bo-form-section-title">ข้อมูลการจ้าง</div>
                  <div className="bo-form-row">
                    <div className="bo-form-group">
                      <label>วันที่เริ่มงาน</label>
                      <input
                        type="date"
                        value={staffDraft.hireDate}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, hireDate: e.target.value }))}
                      />
                    </div>
                    <div className="bo-form-group">
                      <label>รูปประจำตัว (URL)</label>
                      <input
                        type="text"
                        value={staffDraft.avatar}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, avatar: e.target.value }))}
                        placeholder="https://... หรือ /assets/..."
                      />
                    </div>
                  </div>
                  <div className="bo-form-row">
                    <div className="bo-form-group">
                      <label>ประเภทค่าจ้าง</label>
                      <select
                        value={staffDraft.salaryType}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, salaryType: e.target.value as "hourly" | "daily" | "monthly" }))}
                      >
                        <option value="monthly">รายเดือน</option>
                        <option value="daily">รายวัน</option>
                        <option value="hourly">รายชั่วโมง</option>
                      </select>
                    </div>
                    <div className="bo-form-group">
                      <label>
                        {staffDraft.salaryType === "monthly" ? "เงินเดือน (บาท)" : staffDraft.salaryType === "daily" ? "ค่าจ้างต่อวัน (บาท)" : "ค่าจ้างต่อชั่วโมง (บาท)"}
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        value={
                          staffDraft.salaryType === "monthly" ? staffDraft.monthlySalary
                          : staffDraft.salaryType === "daily" ? staffDraft.dailyWage
                          : staffDraft.hourlyWage
                        }
                        onChange={(e) => setStaffDraft((prev) => {
                          if (prev.salaryType === "monthly") return { ...prev, monthlySalary: e.target.value };
                          if (prev.salaryType === "daily") return { ...prev, dailyWage: e.target.value };
                          return { ...prev, hourlyWage: e.target.value };
                        })}
                        placeholder="0"
                      />
                    </div>
                  </div>

                  <div className="bo-form-section-title">โควต้าวันลา (วัน/ปี)</div>
                  <div className="bo-form-row">
                    <div className="bo-form-group">
                      <label>ลาป่วย</label>
                      <input
                        type="number"
                        min="0"
                        value={staffDraft.leaveQuotaSick}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, leaveQuotaSick: e.target.value }))}
                      />
                    </div>
                    <div className="bo-form-group">
                      <label>ลากิจ</label>
                      <input
                        type="number"
                        min="0"
                        value={staffDraft.leaveQuotaPersonal}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, leaveQuotaPersonal: e.target.value }))}
                      />
                    </div>
                    <div className="bo-form-group">
                      <label>ลาพักร้อน</label>
                      <input
                        type="number"
                        min="0"
                        value={staffDraft.leaveQuotaVacation}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, leaveQuotaVacation: e.target.value }))}
                      />
                    </div>
                  </div>

                  <div className="bo-form-section-title">ผู้ติดต่อกรณีฉุกเฉิน (ไม่บังคับ)</div>
                  <div className="bo-form-row">
                    <div className="bo-form-group">
                      <label>ชื่อ</label>
                      <input
                        type="text"
                        value={staffDraft.emergencyName}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, emergencyName: e.target.value }))}
                        placeholder="ชื่อ-นามสกุล"
                      />
                    </div>
                    <div className="bo-form-group">
                      <label>เบอร์โทร</label>
                      <input
                        type="tel"
                        value={staffDraft.emergencyPhone}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, emergencyPhone: e.target.value }))}
                        placeholder="0xx-xxx-xxxx"
                      />
                    </div>
                    <div className="bo-form-group">
                      <label>ความสัมพันธ์</label>
                      <input
                        type="text"
                        value={staffDraft.emergencyRelation}
                        onChange={(e) => setStaffDraft((prev) => ({ ...prev, emergencyRelation: e.target.value }))}
                        placeholder="เช่น พ่อ, แม่, คู่สมรส"
                      />
                    </div>
                  </div>

                  {staffFormError && <div className="bo-form-error">{staffFormError}</div>}
                </div>
                <div className="bo-modal-footer">
                  <button type="button" className="bo-btn ghost" onClick={closeStaffModal}>ยกเลิก</button>
                  <button type="button" className="bo-btn" onClick={handleSaveStaff} disabled={staffSaving}>
                    {staffSaving ? "กำลังบันทึก..." : "บันทึก"}
                  </button>
                </div>
              </div>
            </div>
          )}

          <LeaveRequestModal
            open={leaveModalOpen}
            draft={leaveDraft}
            staffMembers={staffMembers}
            error={leaveDraftError}
            saving={leaveSaving}
            onChange={(patch) => setLeaveDraft((prev) => ({ ...prev, ...patch }))}
            onClose={() => setLeaveModalOpen(false)}
            onSubmit={handleSubmitLeave}
          />

          {deleteStaffModal && (
            <div
              className="bo-modal-overlay"
              role="button"
              tabIndex={0}
              onClick={() => setDeleteStaffModal(null)}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Enter" || e.key === " ") setDeleteStaffModal(null);
              }}
            >
              <div className="bo-modal bo-confirm-modal" onClick={(e) => e.stopPropagation()}>
                <div className="bo-modal-header">
                  <div className="bo-modal-title">ยืนยันการลบ</div>
                </div>
                <div className="bo-modal-body">
                  <p>คุณต้องการลบพนักงาน <strong>{deleteStaffModal.name}</strong> ใช่หรือไม่?</p>
                  <p className="bo-text-muted">การลบจะไม่สามารถกู้คืนได้</p>
                </div>
                <div className="bo-modal-footer">
                  <button type="button" className="bo-btn ghost" onClick={() => setDeleteStaffModal(null)}>ยกเลิก</button>
                  <button type="button" className="bo-btn danger" onClick={handleDeleteStaff}>ลบพนักงาน</button>
                </div>
              </div>
            </div>
          )}

          {permissionModalOpen && permissionStaff && (
            <div
              className="bo-modal-overlay"
              role="button"
              tabIndex={0}
              onClick={closePermissionModal}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Enter" || e.key === " ") closePermissionModal();
              }}
            >
              <div className="bo-modal bo-permission-modal" onClick={(e) => e.stopPropagation()}>
                <div className="bo-modal-header">
                  <div className="bo-modal-title">ปรับสิทธิ์: {permissionStaff.name}</div>
                  <div className="bo-modal-sub">บทบาท: {staffRoleMeta[permissionStaff.role].label}</div>
                </div>
                <div className="bo-modal-body">
                  <div className="bo-permission-list">
                    {staffPermissionMeta.map((perm) => {
                      const isBase = rolePermissions[permissionStaff.role]?.includes(perm.id);
                      const isChecked = permissionDraft.includes(perm.id);
                      return (
                        <label key={perm.id} className="bo-permission-item">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => togglePermission(perm.id)}
                          />
                          <span className="bo-permission-label">
                            {perm.label}
                            {isBase && <span className="bo-permission-base"> (ค่าเริ่มต้น)</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="bo-modal-footer">
                  <button type="button" className="bo-btn ghost" onClick={closePermissionModal}>ยกเลิก</button>
                  <button type="button" className="bo-btn" onClick={handleSavePermissions} disabled={permissionSaving}>
                    {permissionSaving ? "กำลังบันทึก..." : "บันทึกสิทธิ์"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {checkInModalOpen && (
            <div
              className="bo-modal-overlay"
              role="button"
              tabIndex={0}
              onClick={() => setCheckInModalOpen(false)}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Enter" || e.key === " ") setCheckInModalOpen(false);
              }}
            >
              <div className="bo-modal bo-checkin-modal" onClick={(e) => e.stopPropagation()}>
                <div className="bo-modal-header">
                  <div className="bo-modal-title">เช็คอิน</div>
                </div>
                <div className="bo-modal-body">
                  {!checkInStaff ? (
                    <>
                      <div className="bo-form-group">
                        <label>กรอก PIN</label>
                        <input
                          type="password"
                          value={checkInPin}
                          onChange={(e) => setCheckInPin(e.target.value)}
                          placeholder="PIN 4-6 หลัก"
                          maxLength={6}
                          autoFocus
                        />
                      </div>
                      {checkInError && <div className="bo-form-error">{checkInError}</div>}
                      <button type="button" className="bo-btn" onClick={handleVerifyPin}>ยืนยัน PIN</button>
                    </>
                  ) : (
                    <>
                      <div className="bo-checkin-staff">
                        <div className="bo-checkin-name">{checkInStaff.name}</div>
                        <div className="bo-checkin-role">{staffRoleMeta[checkInStaff.role]?.label}</div>
                      </div>
                      <div className="bo-form-group">
                        <label>เลือกกะ</label>
                        <select
                          value={checkInShift}
                          onChange={(e) => setCheckInShift(e.target.value)}
                        >
                          {shiftSlots.map((slot) => (
                            <option key={slot.id} value={slot.id}>{slot.label} ({slot.start} - {slot.end})</option>
                          ))}
                        </select>
                      </div>
                      {checkInError && <div className="bo-form-error">{checkInError}</div>}
                      <button type="button" className="bo-btn" onClick={handleCheckIn}>เช็คอิน</button>
                    </>
                  )}
                </div>
                <div className="bo-modal-footer">
                  <button type="button" className="bo-btn ghost" onClick={() => setCheckInModalOpen(false)}>ปิด</button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
