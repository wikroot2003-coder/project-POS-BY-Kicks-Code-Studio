import { useState } from "react";
import Topbar from "../components/Topbar";
import Keypad from "../components/Keypad";
import { useApp } from "../state/AppContext";

export default function LoginPage() {
  const { actions } = useApp();
  const [pin, setPin] = useState("");

  function onKey(k: string) {
    if (k === "C") return setPin("");
    if (k === "←") return setPin((p) => p.slice(0, -1));
    if (!/^\d$/.test(k)) return;
    setPin((p) => (p.length >= 6 ? p : p + k));
  }

  return (
    <div className="app-shell">
      <Topbar title="Restaurant POS" right={<div className="muted">PIN พนักงานตัวอย่าง: 1111/2222/3333/4444/5555/9999</div>} />

      <div className="auth">
        <div className="card auth-card">
          <h2>ใส่รหัส PIN</h2>

          <div className="pin-box">
            <div className="pin-dots">
              {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
                <span key={i} className={"dot " + (i < pin.length ? "filled" : "")} />
              ))}
            </div>
            <div className="pin-text">{pin ? "•".repeat(pin.length) : "—"}</div>
          </div>

          <Keypad onKey={onKey} />

          <button className="btn btn-primary" onClick={() => actions.login(pin)} disabled={pin.length < 4}>
            เข้าสู่ระบบ
          </button>
        </div>
      </div>
    </div>
  );
}
