import StatCard from "../components/StatCard";
import { stockTone } from "../constants";
import type {
  ActivityFilter,
  ChartRange,
  DonutItem,
  TopProduct,
  TrafficPoint,
  TrafficRange
} from "../types";

type StatCardProps = {
  title: string;
  value: string;
  subValue: string;
  icon: string;
  trend: "up" | "down";
  variant: string;
};

type ChartPaths = {
  width: number;
  height: number;
  todayLine: string;
  todayArea: string;
  yesterdayLine: string;
  yesterdayArea: string;
};

type RangeMeta = { label: string; compare: string; subtitle: string };

type DashboardStats = {
  orderChannelTotal: number;
  orderChannelItems: DonutItem[];
};

type TrafficRangeMeta = { label: string; data: TrafficPoint[] };

type ActivityItem = {
  id: string;
  status: string;
  type: string;
  message: string;
  time: string;
};

type DashboardViewProps = {
  statCards: StatCardProps[];
  rangeMeta: RangeMeta;
  chartRange: ChartRange;
  onChartRangeChange: (range: ChartRange) => void;
  chart: ChartPaths;
  chartTicks: string[];
  orderChannelGradient: string;
  dashboardStats: DashboardStats;
  trafficRanges: Record<TrafficRange, TrafficRangeMeta>;
  trafficRange: TrafficRange;
  onTrafficRangeChange: (range: TrafficRange) => void;
  trafficData: TrafficPoint[];
  trafficMax: number;
  showActivityMenu: boolean;
  onToggleActivityMenu: () => void;
  activityFilter: ActivityFilter;
  onActivityFilterChange: (filter: ActivityFilter) => void;
  activityItems: ActivityItem[];
  displayedProducts: TopProduct[];
  canToggleProducts: boolean;
  showAllProducts: boolean;
  onToggleAllProducts: () => void;
};

export default function DashboardView({
  statCards,
  rangeMeta,
  chartRange,
  onChartRangeChange,
  chart,
  chartTicks,
  orderChannelGradient,
  dashboardStats,
  trafficRanges,
  trafficRange,
  onTrafficRangeChange,
  trafficData,
  trafficMax,
  showActivityMenu,
  onToggleActivityMenu,
  activityFilter,
  onActivityFilterChange,
  activityItems,
  displayedProducts,
  canToggleProducts,
  showAllProducts,
  onToggleAllProducts
}: DashboardViewProps) {
  return (
    <>
      <section className="bo-grid bo-grid-4">
        {statCards.map((stat) => (
          <StatCard key={stat.title} {...stat} />
        ))}
      </section>

      <section className="bo-grid bo-grid-3">
        <div className="bo-panel bo-span-2">
          <div className="bo-panel-header">
            <div>
              <div className="bo-panel-title">ยอดขายรายชั่วโมง (Hourly Sales)</div>
              <div className="bo-panel-sub">{rangeMeta.subtitle}</div>
            </div>
            <div className="bo-panel-actions">
              <select
                className="bo-select"
                value={chartRange}
                onChange={(e) => onChartRangeChange(e.target.value as ChartRange)}
              >
                <option value="today">วันนี้</option>
                <option value="week">สัปดาห์นี้</option>
                <option value="month">เดือนนี้</option>
              </select>
            </div>
          </div>

          <div className="bo-chart">
            <svg viewBox={`0 0 ${chart.width} ${chart.height}`} preserveAspectRatio="none">
              <defs>
                <linearGradient id="boArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#ff7a00" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#ff7a00" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="boAreaAlt" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#ffd1a6" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#ffd1a6" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path className="bo-chart-area alt" d={chart.yesterdayArea} fill="url(#boAreaAlt)" />
              <path className="bo-chart-area main" d={chart.todayArea} fill="url(#boArea)" />
              <path className="bo-chart-line alt" d={chart.yesterdayLine} stroke="#f3b881" strokeDasharray="6 6" />
              <path className="bo-chart-line main" d={chart.todayLine} stroke="#ff7a00" />
            </svg>
          </div>

          <div className="bo-chart-legend">
            <div className="bo-legend-item">
              <span className="bo-legend-dot today"></span> {rangeMeta.label}
            </div>
            <div className="bo-legend-item">
              <span className="bo-legend-dot yesterday"></span> {rangeMeta.compare}
            </div>
          </div>

          <div className="bo-chart-axis">
            {chartTicks.map((tick) => (
              <span key={tick}>{tick}</span>
            ))}
          </div>
        </div>

        <div className="bo-panel">
          <div>
            <div className="bo-panel-title">ประเภทออเดอร์วันนี้</div>
            <div className="bo-panel-sub">สัดส่วนออเดอร์ตามช่องทาง</div>
          </div>

          <div className="bo-donut" style={{ background: orderChannelGradient }}>
            <div className="bo-donut-hole">
              <div className="bo-donut-value">{dashboardStats.orderChannelTotal}</div>
              <div className="bo-donut-label">บิลวันนี้</div>
            </div>
          </div>

          {dashboardStats.orderChannelItems.length === 0 ? (
            <div className="bo-empty">ยังไม่มีออเดอร์ที่ชำระวันนี้</div>
          ) : (
            <div className="bo-legend-list">
              {dashboardStats.orderChannelItems.map((item) => (
                <div key={item.name} className="bo-legend-row">
                  <div className="bo-legend-left">
                    <span className="bo-legend-swatch" style={{ backgroundColor: item.color }}></span>
                    <span>{item.name}</span>
                  </div>
                  <span className="bo-legend-value">{item.percent}%</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="bo-panel bo-traffic">
        <div className="bo-panel-header bo-traffic-header">
          <div>
            <div className="bo-panel-title">แท่งเปรียบเทียบยอดขาย</div>
            <div className="bo-panel-sub">เปรียบเทียบยอดขายทานที่ร้าน vs กลับบ้าน/เดลิเวอรี</div>
          </div>
          <div className="bo-traffic-filters">
            {(Object.keys(trafficRanges) as TrafficRange[]).map((key) => (
              <button
                key={key}
                type="button"
                className={`bo-filter-pill${trafficRange === key ? " active" : ""}`}
                onClick={() => onTrafficRangeChange(key)}
              >
                {trafficRanges[key].label}
              </button>
            ))}
          </div>
        </div>

        <div className="bo-traffic-legend">
          <span className="bo-legend-item">
            <span className="bo-legend-dot direct"></span> ทานที่ร้าน
          </span>
          <span className="bo-legend-item">
            <span className="bo-legend-dot online"></span> กลับบ้าน/เดลิเวอรี
          </span>
        </div>

        <div className="bo-traffic-chart">
          {trafficData.map((item) => {
            const directHeight = (item.direct / trafficMax) * 100;
            const onlineHeight = (item.online / trafficMax) * 100;
            return (
              <div key={item.label} className={`bo-bar${item.current ? " current" : ""}`}>
                <div className="bo-bar-stack">
                  <span className="bo-bar-segment online" style={{ height: `${onlineHeight}%` }}></span>
                  <span className="bo-bar-segment direct" style={{ height: `${directHeight}%` }}></span>
                </div>
                <div className="bo-bar-label">{item.label}</div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="bo-grid bo-grid-3">
        <div className="bo-panel">
          <div className="bo-panel-header">
            <div className="bo-panel-title">ความเคลื่อนไหวล่าสุด (Live Feed)</div>
            <div className="bo-activity-menu">
              <button
                type="button"
                className="bo-icon-btn"
                aria-label="เมนูเพิ่มเติม"
                onClick={onToggleActivityMenu}
              >
                <span className="bo-more-icon">...</span>
              </button>
              {showActivityMenu ? (
                <div className="bo-dropdown">
                  <button
                    type="button"
                    className={`bo-dropdown-item${activityFilter === "all" ? " active" : ""}`}
                    onClick={() => onActivityFilterChange("all")}
                  >
                    ทั้งหมด
                  </button>
                  <button
                    type="button"
                    className={`bo-dropdown-item${activityFilter === "alerts" ? " active" : ""}`}
                    onClick={() => onActivityFilterChange("alerts")}
                  >
                    แจ้งเตือนเท่านั้น
                  </button>
                  <button
                    type="button"
                    className={`bo-dropdown-item${activityFilter === "payments" ? " active" : ""}`}
                    onClick={() => onActivityFilterChange("payments")}
                  >
                    การชำระเงิน
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className={`bo-activity-list${activityItems.length === 0 ? " empty" : ""}`}>
            {activityItems.length > 0 ? (
              <span className="bo-activity-line" aria-hidden="true"></span>
            ) : null}
            {activityItems.length === 0 ? (
              <div className="bo-empty">ไม่พบความเคลื่อนไหวที่ค้นหา</div>
            ) : (
              activityItems.map((activity) => (
                <div key={activity.id} className="bo-activity-item">
                  <span className={`bo-activity-icon ${activity.status}`} aria-hidden="true">
                    {activity.type === "order"
                      ? "O"
                      : activity.type === "payment"
                        ? "P"
                        : activity.type === "alert"
                          ? "!"
                          : "X"}
                  </span>
                  <div>
                    <div className="bo-activity-message">{activity.message}</div>
                    <div className="bo-activity-time">{activity.time}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bo-panel bo-span-2">
          <div className="bo-panel-header">
            <div className="bo-panel-title">สินค้าขายดี & สต็อก (Top Products)</div>
            {canToggleProducts ? (
              <button
                type="button"
                className="bo-link"
                onClick={onToggleAllProducts}
              >
                {showAllProducts ? "แสดงน้อยลง" : "ดูทั้งหมด"}
              </button>
            ) : null}
          </div>

          <div className="bo-table-wrap">
            <table className="bo-table">
              <thead>
                <tr>
                  <th>สินค้า</th>
                  <th className="bo-center">ยอดขาย (จาน)</th>
                  <th className="bo-right">รายรับ (฿)</th>
                  <th className="bo-center">สถานะสต็อก</th>
                </tr>
              </thead>
              <tbody>
                {displayedProducts.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="bo-empty">ไม่พบสินค้าที่ค้นหา</td>
                  </tr>
                ) : (
                  displayedProducts.map((product) => {
                    const stockClass = stockTone[product.stockStatus] ?? "in";
                    return (
                      <tr key={product.id}>
                        <td>
                          <div className="bo-product">
                            <div className="bo-product-icon">{product.image}</div>
                            <div>
                              <div className="bo-product-name">{product.name}</div>
                              <div className="bo-product-sub">{product.category}</div>
                            </div>
                          </div>
                        </td>
                        <td className="bo-center">{product.sales}</td>
                        <td className="bo-right">{product.revenue.toLocaleString()}</td>
                        <td className="bo-center">
                          <span className={`bo-stock-pill ${stockClass}`}>
                            <span className="bo-stock-dot"></span>
                            {product.stockLabel}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </>
  );
}
