type SidebarItemProps = {
  label: string;
  short: string;
  active?: boolean;
  badge?: string;
  onClick?: () => void;
};

export default function SidebarItem({ label, short, active, badge, onClick }: SidebarItemProps) {
  return (
    <button
      type="button"
      className={`bo-nav-item${active ? " active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
    >
      <span className="bo-nav-icon" aria-hidden="true">{short}</span>
      <span className="bo-nav-label">{label}</span>
      {badge ? <span className="bo-nav-badge">{badge}</span> : null}
    </button>
  );
}
