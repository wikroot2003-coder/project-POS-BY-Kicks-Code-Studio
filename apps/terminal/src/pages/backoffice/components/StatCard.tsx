type StatCardProps = {
  title: string;
  value: string;
  subValue: string;
  icon: string;
  trend: "up" | "down";
  variant: string;
};

export default function StatCard({ title, value, subValue, icon, trend, variant }: StatCardProps) {
  return (
    <div className="bo-panel bo-stat-card">
      <div>
        <div className="bo-stat-title">{title}</div>
        <div className="bo-stat-value">{value}</div>
        <div className={`bo-stat-meta ${trend}`}>
          <span className={`bo-trend ${trend}`} aria-hidden="true">
            {trend === "up" ? "▲" : "▼"}
          </span>
          <span>{subValue}</span>
        </div>
      </div>
      <span className={`bo-stat-icon ${variant}`} aria-hidden="true">{icon}</span>
    </div>
  );
}
