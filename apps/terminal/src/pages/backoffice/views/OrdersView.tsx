import { formatTime } from "../../../utils/helpers";
import { orderStatusMeta, orderTabs, orderTypeClass, orderTypeLabel } from "../constants";
import { formatCurrency, formatDate } from "../utils/format";
import { calculateOrderSummary } from "../utils/orderHelpers";
import type { OrderRecord, OrderStatus, OrderTab, OrderType } from "../types";

type OrdersViewProps = {
  orderTab: OrderTab;
  onOrderTabChange: (tab: OrderTab) => void;
  orderCounts: Record<OrderTab, number>;
  sortedOrders: OrderRecord[];
  onRefreshOrders: () => void;
  onExportOrders: () => void;
  historyStart: string;
  onHistoryStartChange: (value: string) => void;
  historyStartTime: string;
  onHistoryStartTimeChange: (value: string) => void;
  historyEnd: string;
  onHistoryEndChange: (value: string) => void;
  historyEndTime: string;
  onHistoryEndTimeChange: (value: string) => void;
  rangeStart: number;
  rangeEnd: number;
  orderStatusFilter: OrderStatus | "all";
  onOrderStatusFilterChange: (value: OrderStatus | "all") => void;
  orderTypeFilter: OrderType | "all";
  onOrderTypeFilterChange: (value: OrderType | "all") => void;
  orderSortBy: "createdAt" | "total";
  onOrderSortByChange: (value: "createdAt" | "total") => void;
  onSelectOrder: (order: OrderRecord) => void;
  onReprint: (order: OrderRecord) => void;
  onOpenVoid: (order: OrderRecord) => void;
  canVoid: boolean;
};

export default function OrdersView({
  orderTab,
  onOrderTabChange,
  orderCounts,
  sortedOrders,
  onRefreshOrders,
  onExportOrders,
  historyStart,
  onHistoryStartChange,
  historyStartTime,
  onHistoryStartTimeChange,
  historyEnd,
  onHistoryEndChange,
  historyEndTime,
  onHistoryEndTimeChange,
  rangeStart,
  rangeEnd,
  orderStatusFilter,
  onOrderStatusFilterChange,
  orderTypeFilter,
  onOrderTypeFilterChange,
  orderSortBy,
  onOrderSortByChange,
  onSelectOrder,
  onReprint,
  onOpenVoid,
  canVoid
}: OrdersViewProps) {
  return (
    <>
      <section className="bo-panel bo-orders-panel">
        <div className="bo-orders-toolbar">
          <div className="bo-orders-tabs">
            {orderTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`bo-tab${orderTab === tab.id ? " active" : ""}`}
                onClick={() => onOrderTabChange(tab.id)}
              >
                <span>{tab.label}</span>
                <span className="bo-tab-count">{orderCounts[tab.id]}</span>
              </button>
            ))}
          </div>
          <div className="bo-orders-actions">
            <span className="bo-live-pill">
              <span className="bo-live-dot" aria-hidden="true"></span>
              Live
            </span>
            <button type="button" className="bo-btn ghost" onClick={onRefreshOrders}>
              รีเฟรช
            </button>
            <button
              type="button"
              className="bo-btn"
              onClick={onExportOrders}
              disabled={sortedOrders.length === 0}
            >
              Export CSV
            </button>
          </div>
        </div>

        {orderTab === "history" ? (
          <div className="bo-history-filters">
            <div className="bo-history-group">
              <span className="bo-history-label">เริ่ม</span>
              <input
                type="date"
                className="bo-history-input"
                value={historyStart}
                onChange={(e) => onHistoryStartChange(e.target.value)}
              />
              <input
                type="time"
                className="bo-history-input time"
                value={historyStartTime}
                onChange={(e) => onHistoryStartTimeChange(e.target.value)}
              />
            </div>
            <div className="bo-history-group">
              <span className="bo-history-label">สิ้นสุด</span>
              <input
                type="date"
                className="bo-history-input"
                value={historyEnd}
                onChange={(e) => onHistoryEndChange(e.target.value)}
              />
              <input
                type="time"
                className="bo-history-input time"
                value={historyEndTime}
                onChange={(e) => onHistoryEndTimeChange(e.target.value)}
              />
            </div>
            <div className="bo-history-note">
              ช่วงที่เลือก {formatDate(rangeStart)} {formatTime(rangeStart)} - {formatDate(rangeEnd)} {formatTime(rangeEnd)}
            </div>
          </div>
        ) : null}

        <div className="bo-orders-filter-bar">
          <div className="bo-filter-group">
            <label className="bo-filter-label">สถานะ</label>
            <select
              className="bo-filter-select"
              value={orderStatusFilter}
              onChange={(e) => onOrderStatusFilterChange(e.target.value as OrderStatus | "all")}
            >
              <option value="all">ทั้งหมด</option>
              <option value="COOKING">กำลังปรุง</option>
              <option value="READY">พร้อมเสิร์ฟ</option>
              <option value="PENDING_PAYMENT">รอชำระเงิน</option>
              <option value="PAID">จ่ายแล้ว</option>
              <option value="VOID">ยกเลิก</option>
            </select>
          </div>
          <div className="bo-filter-group">
            <label className="bo-filter-label">ประเภท</label>
            <select
              className="bo-filter-select"
              value={orderTypeFilter}
              onChange={(e) => onOrderTypeFilterChange(e.target.value as OrderType | "all")}
            >
              <option value="all">ทั้งหมด</option>
              <option value="DINE_IN">ทานที่ร้าน</option>
              <option value="TAKEAWAY">กลับบ้าน</option>
              <option value="DELIVERY">Delivery</option>
            </select>
          </div>
          <div className="bo-filter-group">
            <label className="bo-filter-label">เรียงตาม</label>
            <select
              className="bo-filter-select"
              value={orderSortBy}
              onChange={(e) => onOrderSortByChange(e.target.value as "createdAt" | "total")}
            >
              <option value="createdAt">เวลาล่าสุด</option>
              <option value="total">ยอดรวมมากสุด</option>
            </select>
          </div>
        </div>

        <div className="bo-table-wrap">
          <table className="bo-table bo-orders-table">
            <thead>
              <tr>
                <th>เลขที่บิล</th>
                <th>โต๊ะ / ประเภท</th>
                <th className="bo-center">สถานะ</th>
                <th className="bo-right">ยอดรวม</th>
                <th className="bo-center">เวลาที่สั่ง</th>
                <th>พนักงาน</th>
                <th className="bo-center">การกระทำ</th>
              </tr>
            </thead>
            <tbody>
              {sortedOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="bo-empty">ไม่พบออเดอร์ในรายการนี้</td>
                </tr>
              ) : (
                sortedOrders.map((order) => {
                  const statusMeta = orderStatusMeta[order.status];
                  return (
                    <tr key={order.id}>
                      <td>
                        <div className="bo-order-bill">{order.billNo}</div>
                        <div className="bo-order-sub">#{order.id}</div>
                      </td>
                      <td>
                        <div className="bo-order-table">{order.tableLabel}</div>
                        <span className={`bo-type-pill ${orderTypeClass[order.orderType]}`}>
                          {orderTypeLabel[order.orderType]}
                        </span>
                      </td>
                      <td className="bo-center">
                        <span className={`bo-status-pill ${statusMeta.tone}`}>{statusMeta.label}</span>
                      </td>
                      <td className="bo-right">
                        <div className="bo-order-total">{formatCurrency(order.total)}</div>
                        {order.status === "VOID" && order.voidReason ? (
                          <div className="bo-order-void">{order.voidReason}</div>
                        ) : null}
                      </td>
                      <td className="bo-center">
                        <div className="bo-order-time">{formatTime(order.createdAt)}</div>
                        <div className="bo-order-sub">{formatDate(order.createdAt)}</div>
                      </td>
                      <td>
                        <div className="bo-order-staff">{order.staff}</div>
                        <div className="bo-order-sub">แคชเชียร์ {order.cashier}</div>
                      </td>
                      <td className="bo-center">
                        <div className="bo-order-actions">
                          <button
                            type="button"
                            className="bo-action-btn"
                            onClick={() => onSelectOrder(order)}
                          >
                            ดูรายละเอียด
                          </button>
                          <button
                            type="button"
                            className="bo-action-btn ghost"
                            onClick={() => onReprint(order)}
                            disabled={order.status === "VOID"}
                          >
                            พิมพ์ซ้ำ
                          </button>
                          <button
                            type="button"
                            className="bo-action-btn danger"
                            onClick={() => onOpenVoid(order)}
                            disabled={!canVoid || order.status === "VOID" || order.source !== "history"}
                            title={canVoid ? "ยกเลิกบิล" : "เฉพาะ Supervisor/Owner"}
                          >
                            ยกเลิกบิล
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              {sortedOrders.length > 0 ? (() => {
                const summary = calculateOrderSummary(sortedOrders);
                return (
                  <>
                    <tr className="bo-summary-row">
                      <td colSpan={3} className="bo-summary-label">รวมทั้งสิ้น</td>
                      <td className="bo-right bo-summary-value">
                        <strong>{formatCurrency(summary.totalRevenue)}</strong>
                      </td>
                      <td className="bo-center bo-summary-value">{summary.totalOrders} บิล</td>
                      <td colSpan={2}></td>
                    </tr>
                    <tr className="bo-summary-detail-row">
                      <td colSpan={7}>
                        <div className="bo-summary-details">
                          <div className="bo-summary-item">
                            <span className="bo-summary-stat-label">ค่าเฉลี่ย</span>
                            <span className="bo-summary-stat-value">{formatCurrency(summary.averageOrderValue)}</span>
                          </div>
                          <div className="bo-summary-item">
                            <span className="bo-summary-stat-label">ทานที่ร้าน</span>
                            <span className="bo-summary-stat-value">{summary.dineInCount}</span>
                          </div>
                          <div className="bo-summary-item">
                            <span className="bo-summary-stat-label">กลับบ้าน</span>
                            <span className="bo-summary-stat-value">{summary.takeawayCount}</span>
                          </div>
                          <div className="bo-summary-item">
                            <span className="bo-summary-stat-label">Delivery</span>
                            <span className="bo-summary-stat-value">{summary.deliveryCount}</span>
                          </div>
                          <div className="bo-summary-item">
                            <span className="bo-summary-stat-label">จ่ายแล้ว</span>
                            <span className="bo-summary-stat-value success">{summary.paidOrders}</span>
                          </div>
                          <div className="bo-summary-item">
                            <span className="bo-summary-stat-label">รอชำระ</span>
                            <span className="bo-summary-stat-value pending">{summary.pendingPaymentOrders}</span>
                          </div>
                          <div className="bo-summary-item">
                            <span className="bo-summary-stat-label">ยกเลิก</span>
                            <span className="bo-summary-stat-value danger">{summary.voidOrders}</span>
                          </div>
                        </div>
                      </td>
                    </tr>
                  </>
                );
              })() : null}
            </tfoot>
          </table>
        </div>

        {!canVoid ? (
          <div className="bo-orders-note">* ยกเลิกบิลได้เฉพาะ Supervisor/Owner</div>
        ) : null}
      </section>
    </>
  );
}
