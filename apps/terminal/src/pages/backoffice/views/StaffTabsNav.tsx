export type StaffTabId = "today" | "members" | "schedule" | "leave" | "hours";

type StaffTabsNavProps = {
  activeTab: StaffTabId;
  onTabChange: (tab: StaffTabId) => void;
  pendingLeaveCount: number;
};

type TabDef = {
  id: StaffTabId;
  label: string;
  iconClass: string;
};

const tabs: TabDef[] = [
  { id: "today", label: "ภาพรวมวันนี้", iconClass: "bo-staff-tab-icon today" },
  { id: "members", label: "พนักงาน", iconClass: "bo-staff-tab-icon members" },
  { id: "schedule", label: "ตารางกะ", iconClass: "bo-staff-tab-icon schedule" },
  { id: "leave", label: "คำขอลา", iconClass: "bo-staff-tab-icon leave" },
  { id: "hours", label: "ชั่วโมง & ค่าจ้าง", iconClass: "bo-staff-tab-icon hours" }
];

export default function StaffTabsNav({ activeTab, onTabChange, pendingLeaveCount }: StaffTabsNavProps) {
  return (
    <div className="bo-staff-tabs">
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id;
        const showBadge = tab.id === "leave" && pendingLeaveCount > 0;
        return (
          <button
            key={tab.id}
            type="button"
            className={`bo-staff-tab${isActive ? " active" : ""}`}
            onClick={() => onTabChange(tab.id)}
            aria-current={isActive ? "page" : undefined}
          >
            <span className={tab.iconClass} aria-hidden="true" />
            <span>{tab.label}</span>
            {showBadge ? <span className="bo-staff-tab-badge">{pendingLeaveCount}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
