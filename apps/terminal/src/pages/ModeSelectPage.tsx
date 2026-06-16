import Topbar from "../components/Topbar";
import { useApp } from "../state/AppContext";
import type { OrderMode } from "../state/types";

const MODES: { id: OrderMode; title: string; subtitle: string; action: string }[] = [
  {
    id: "DINE_IN",
    title: "สั่งลงโต๊ะ",
    subtitle: "ไปที่ผังโต๊ะเพื่อเลือกโซน เปิดโต๊ะ และจัดการออเดอร์",
    action: "เปิดผังโต๊ะ"
  },
  {
    id: "TAKEAWAY",
    title: "สั่งห่อกลับบ้าน",
    subtitle: "จัดคิวออเดอร์ห่อในผังห่อ (ลักษณะคล้ายผังโต๊ะ)",
    action: "เปิดผังห่อ"
  },
  {
    id: "BACKOFFICE",
    title: "ระบบหลังบ้าน",
    subtitle: "แดชบอร์ดหลังบ้าน (กำลังพัฒนา)",
    action: "ไปหลังบ้าน"
  }
];

export default function ModeSelectPage() {
  const { state, actions } = useApp();

  return (
    <div className="app-shell">
      <Topbar
        title="เลือกประเภทการใช้งาน"
        right={
          <>
            <span className="badge">{state.role}</span>
            <button className="btn btn-ghost" onClick={actions.logout}>ออกจากระบบ</button>
          </>
        }
      />

      <div className="mode-select">
        <div className="mode-grid">
          {MODES.map((m) => (
            <button key={m.id} className="mode-card card" onClick={() => actions.chooseMode(m.id)}>
              <div className="mode-title">{m.title}</div>
              <div className="mode-sub">{m.subtitle}</div>
              <div className="mode-action">{m.action}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
