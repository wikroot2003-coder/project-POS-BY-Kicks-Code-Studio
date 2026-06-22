import { useState, useEffect, type ReactNode } from "react";
import { useApp } from "../state/AppContext";
import { getPrinters, savePrinter, deletePrinter, getPrinterStatuses, discoverPrinters } from "../utils/printerApi";
import type { Printer, PrinterStatus } from "@pos/shared";

export default function Topbar({
  title,
  right
}: {
  title: ReactNode;
  right?: ReactNode;
}) {
  const { state, actions } = useApp();
  const [open, setOpen] = useState(false);
  const settings = state.settings;
  const [printers, setPrinters] = useState<Printer[]>([]);
  const [printerStatuses, setPrinterStatuses] = useState<Record<string, PrinterStatus>>({});
  const [printerDraft, setPrinterDraft] = useState<Partial<Printer>>({});
  const [showPrinterForm, setShowPrinterForm] = useState(false);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoveredIps, setDiscoveredIps] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const load = async () => {
      try {
        const [psRes, stsRes] = await Promise.all([getPrinters(), getPrinterStatuses()]);
        if (alive) {
          if (psRes.ok) setPrinters(psRes.data.printers);
          if (stsRes.ok) setPrinterStatuses(stsRes.data.statuses);
        }
      } catch (err) {
        console.error("Failed to load printers in settings", err);
      }
    };
    load();
    const interval = setInterval(async () => {
      try {
        const stsRes = await getPrinterStatuses();
        if (alive && stsRes.ok) setPrinterStatuses(stsRes.data.statuses);
      } catch (err) { /* ignore */ }
    }, 15000);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, [open]);

  async function handleSavePrinter() {
    if (!printerDraft.name || !printerDraft.ip) return;
    const saveRes = await savePrinter({
      id: printerDraft.id,
      name: printerDraft.name,
      ip: printerDraft.ip,
      port: printerDraft.port || 9100,
      type: printerDraft.type ?? "kitchen",
      cols: printerDraft.cols ?? 32
    });
    if (!saveRes.ok) {
      alert("Failed to save printer");
      return;
    }
    const psRes = await getPrinters();
    if (psRes.ok) setPrinters(psRes.data.printers);
    const stsRes = await getPrinterStatuses();
    if (stsRes.ok) setPrinterStatuses(stsRes.data.statuses);
    setPrinterDraft({});
    setShowPrinterForm(false);
  }

  async function handleDeletePrinter(id: string) {
    if (!confirm("ลบเครื่องพิมพ์นี้?")) return;
    const delRes = await deletePrinter(id);
    if (!delRes.ok) {
      alert("Failed to delete printer");
      return;
    }
    const psRes = await getPrinters();
    if (psRes.ok) setPrinters(psRes.data.printers);
  }

  function updateSettings(patch: Partial<typeof settings>) {
    actions.updateSettings(patch);
  }

  async function handleDiscoverPrinters() {
    setIsDiscovering(true);
    setDiscoveredIps([]);
    try {
      const res = await discoverPrinters();
      if (res.ok) {
        setDiscoveredIps(res.data.ips);
      }
    } catch (err) {
      console.error("Discovery failed", err);
    } finally {
      setIsDiscovering(false);
    }
  }

  return (
    <>
      <header className="appbar">
        <div className="appbar-title">{title}</div>
        <div className="appbar-actions">
          {right}
          <button className="btn btn-ghost" onClick={() => setOpen(true)}>ตั้งค่า</button>
        </div>
      </header>

      {open ? (
        <div className="settings-backdrop" onClick={() => setOpen(false)}>
          <div className="settings-panel" onClick={(e) => e.stopPropagation()}>
            <div className="settings-header">
              <div>
                <div className="settings-title">ตั้งค่า</div>
                <div className="muted">ปรับค่าระบบและการพิมพ์</div>
              </div>
              <button className="btn btn-ghost" onClick={() => setOpen(false)}>ปิด</button>
            </div>

            <div className="settings-section">
              <div className="section-title">ร้านค้า</div>
              <div className="settings-grid">
                <label className="setting-field">
                  <span className="setting-label">ชื่อร้าน</span>
                  <input
                    value={settings.storeName}
                    onChange={(e) => updateSettings({ storeName: e.target.value })}
                    placeholder="ชื่อร้าน"
                  />
                </label>
                <label className="setting-field">
                  <span className="setting-label">สาขา</span>
                  <input
                    value={settings.branchName}
                    onChange={(e) => updateSettings({ branchName: e.target.value })}
                    placeholder="สาขา"
                  />
                </label>
                <label className="setting-field">
                  <span className="setting-label">สกุลเงิน</span>
                  <input
                    value={settings.currency}
                    onChange={(e) => updateSettings({ currency: e.target.value })}
                    placeholder="THB"
                  />
                </label>
              </div>
            </div>

            <div className="settings-section">
              <div className="section-title">ภาษีและค่าบริการ</div>
              <div className="settings-grid">
                <label className="setting-field">
                  <span className="setting-label">VAT (%)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={settings.vatRate}
                    onChange={(e) => updateSettings({ vatRate: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </label>
                <label className="setting-field">
                  <span className="setting-label">Service Charge (%)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={settings.serviceChargeRate}
                    onChange={(e) => updateSettings({ serviceChargeRate: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </label>
              </div>
            </div>

            <div className="settings-section">
              <div className="section-title">การพิมพ์</div>
              <div className="settings-grid">
                <label className="setting-toggle">
                  <input
                    type="checkbox"
                    checked={settings.autoPrintKot}
                    onChange={(e) => updateSettings({ autoPrintKot: e.target.checked })}
                  />
                  <span>พิมพ์ KOT อัตโนมัติ</span>
                </label>
                <label className="setting-toggle">
                  <input
                    type="checkbox"
                    checked={settings.autoPrintBill}
                    onChange={(e) => updateSettings({ autoPrintBill: e.target.checked })}
                  />
                  <span>พิมพ์ใบเสร็จอัตโนมัติ</span>
                </label>
              </div>
            </div>

            <div className="settings-section">
              <div className="section-title">เครื่องพิมพ์ KOT</div>
              
              <div className="bo-printer-list" style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                {printers.map((p) => (
                  <div key={p.id} className="bo-printer-card">
                    <div className="bo-printer-info">
                      <span className={`bo-printer-dot ${printerStatuses[p.id] === "online" ? "online" : ""}`} />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <span className="bo-printer-name">
                          {p.name}{" "}
                          <span style={{ fontSize: 11, padding: '2px 6px', borderRadius: 6, background: p.type === "cashier" ? '#dbeafe' : '#fef3c7', color: p.type === "cashier" ? '#1f7ae0' : '#b45309', fontWeight: 600, marginLeft: 4 }}>
                            {p.type === "cashier" ? "แคชเชียร์" : "ครัว"}
                          </span>
                        </span>
                        <span className="bo-printer-ip">{p.ip}:{p.port || 9100}{p.cols ? ` • ${p.cols} cols` : ""}</span>
                      </div>
                    </div>
                    <div className="bo-printer-actions">
                      <button className="btn btn-ghost" onClick={() => { setPrinterDraft(p); setShowPrinterForm(true); }}>แก้ไข</button>
                      <button className="btn btn-ghost" style={{ color: 'var(--danger)' }} onClick={() => handleDeletePrinter(p.id)}>ลบ</button>
                    </div>
                  </div>
                ))}
                {printers.length === 0 && !showPrinterForm && (
                  <div className="muted" style={{ fontSize: '13px', textAlign: 'center', padding: '12px', border: '1.5px dashed var(--bo-border)', borderRadius: '8px' }}>ไม่มีเครื่องพิมพ์</div>
                )}
              </div>

              {showPrinterForm ? (
                <div style={{ background: 'var(--bo-soft)', padding: '12px', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '4px' }}>
                    {printerDraft.id ? 'แก้ไขเครื่องพิมพ์' : 'เพิ่มเครื่องพิมพ์'}
                  </div>
                  <input
                    placeholder="ชื่อเครื่องพิมพ์ (เช่น ครัวหลัก)"
                    value={printerDraft.name || ""}
                    onChange={(e) => setPrinterDraft(p => ({ ...p, name: e.target.value }))}
                  />
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      placeholder="IP Address (เช่น 192.168.1.100)"
                      value={printerDraft.ip || ""}
                      onChange={(e) => setPrinterDraft(p => ({ ...p, ip: e.target.value }))}
                      style={{ flex: 2 }}
                    />
                    <input
                      placeholder="Port"
                      type="number"
                      value={printerDraft.port || 9100}
                      onChange={(e) => setPrinterDraft(p => ({ ...p, port: Number(e.target.value) }))}
                      style={{ flex: 1 }}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <select
                      value={printerDraft.type ?? "kitchen"}
                      onChange={(e) => setPrinterDraft(p => ({ ...p, type: e.target.value as "kitchen" | "cashier" }))}
                      style={{ flex: 2 }}
                    >
                      <option value="kitchen">ครัว (KOT)</option>
                      <option value="cashier">แคชเชียร์ (ใบเสร็จ)</option>
                    </select>
                    <input
                      placeholder="Cols (32)"
                      type="number"
                      value={printerDraft.cols ?? 32}
                      onChange={(e) => setPrinterDraft(p => ({ ...p, cols: Number(e.target.value) || 32 }))}
                      style={{ flex: 1 }}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '4px' }}>
                    <button className="btn btn-ghost" onClick={() => { setShowPrinterForm(false); setPrinterDraft({}); }}>ยกเลิก</button>
                    <button className="btn btn-primary" onClick={handleSavePrinter} disabled={!printerDraft.name || !printerDraft.ip}>บันทึก</button>
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ marginBottom: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <button 
                      className="btn btn-outline" 
                      onClick={handleDiscoverPrinters}
                      disabled={isDiscovering}
                      style={{ width: '100%', background: '#fff' }}
                    >
                      {isDiscovering ? "กำลังค้นหา..." : "ค้นหาในเครือข่าย"}
                    </button>
                    {discoveredIps.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
                        {discoveredIps.filter(ip => !printers.some(p => p.ip === ip)).map(ip => (
                          <button
                            key={ip}
                            className="bo-printer-discover-btn"
                            onClick={() => {
                              setPrinterDraft({ ip, port: 9100 });
                              setShowPrinterForm(true);
                              setDiscoveredIps([]);
                            }}
                          >
                            ค้นพบ IP: {ip} - คลิกเพื่อเพิ่ม
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button className="btn btn-outline" style={{ width: '100%' }} onClick={() => { setPrinterDraft({}); setShowPrinterForm(true); }}>+ เพิ่มเครื่องพิมพ์</button>
                </>
              )}
            </div>

            <div className="settings-actions">
              <button className="btn btn-primary" onClick={() => setOpen(false)}>บันทึก</button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
