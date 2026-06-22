import type { StockMovement, StockSnapshotItem } from "@pos/shared";

const MOVEMENT_LABEL: Record<StockMovement["type"], string> = {
  receive: "รับเข้า",
  waste: "ของเสีย",
  count: "นับสต็อก",
  adjust: "ปรับปรุง",
  sale: "ขาย",
  transfer: "โอน"
};

function formatDate(ts: number) {
  return new Date(ts).toLocaleString("th-TH", { hour12: false });
}

function csvEscape(value: string | number | undefined | null) {
  if (value == null) return "";
  const s = String(value);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function downloadCsv(filename: string, rows: (string | number | undefined | null)[][]) {
  const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\n");
  // BOM helps Excel detect UTF-8 (especially with Thai text)
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function movementsToCsvRows(movements: StockMovement[]) {
  const header = [
    "วันที่",
    "เมนู",
    "หมวด",
    "ประเภท",
    "จำนวน",
    "ก่อน",
    "หลัง",
    "เหตุผล",
    "อ้างอิง",
    "ต้นทุน/หน่วย",
    "พนักงาน"
  ];
  const rows = movements.map((m) => [
    formatDate(m.performedAt),
    m.menuName,
    m.category || "",
    MOVEMENT_LABEL[m.type] || m.type,
    m.qty,
    m.beforeStock,
    m.afterStock,
    m.reason || "",
    m.reference || "",
    m.unitCost ?? "",
    m.performedBy
  ]);
  return [header, ...rows];
}

export function snapshotToCsvRows(items: StockSnapshotItem[]) {
  const header = [
    "เมนู",
    "หมวด",
    "คงเหลือ",
    "เตือนต่ำ",
    "ตัดสต็อก",
    "สถานะ",
    "เคลื่อนไหววันนี้",
    "อัพเดตล่าสุด"
  ];
  const rows = items.map((it) => [
    it.menuName,
    it.category,
    it.stock,
    it.lowStock,
    it.stockTracking ? "ใช่" : "ไม่",
    it.status,
    it.movementsToday,
    it.lastMovementAt ? formatDate(it.lastMovementAt) : ""
  ]);
  return [header, ...rows];
}

function htmlEscape(value: string | number | undefined | null) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function openPrintableHtml(title: string, headerHtml: string, bodyTable: string) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${htmlEscape(title)}</title>
<style>
  body{font-family:'Kanit','Segoe UI',Tahoma,sans-serif;color:#1c2128;padding:24px;max-width:900px;margin:0 auto;}
  h1{font-size:20px;margin:0 0 4px}
  .meta{color:#6b7280;font-size:12px;margin-bottom:14px;border-bottom:1px solid #cbd5e1;padding-bottom:10px}
  .meta-row{display:flex;justify-content:space-between;gap:12px;padding:2px 0}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th{text-align:left;font-weight:600;background:#f1f5f9;padding:8px 10px;border-bottom:2px solid #cbd5e1}
  td{padding:6px 10px;border-bottom:1px solid #e5e7eb;vertical-align:top}
  tr:nth-child(even) td{background:#fafbfd}
  .r{text-align:right}
  .c{text-align:center}
  .ok{color:#059669;font-weight:600}
  .bad{color:#dc2626;font-weight:600}
  .warn{color:#b45309;font-weight:600}
  @media print{body{padding:8px;max-width:none}.no-print{display:none}}
  .toolbar{position:sticky;top:0;background:#fff;padding-bottom:10px;display:flex;gap:8px;justify-content:flex-end}
  .btn{padding:8px 14px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;cursor:pointer;font:inherit;font-weight:600}
  .btn.primary{background:#ff7a00;color:#fff;border-color:#ff7a00}
</style></head><body>
<div class="toolbar no-print"><button class="btn" onclick="window.close()">ปิด</button><button class="btn primary" onclick="window.print()">🖨 พิมพ์</button></div>
${headerHtml}
${bodyTable}
</body></html>`;
  const win = window.open("", "_blank", "width=920,height=720");
  if (!win) {
    alert("กรุณาอนุญาตให้เปิด popup เพื่อพิมพ์");
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
}

export function printMovements(movements: StockMovement[], title = "รายงานการเคลื่อนไหวสต็อก") {
  const dateRange = movements.length
    ? `${formatDate(movements[movements.length - 1].performedAt)} - ${formatDate(movements[0].performedAt)}`
    : "ไม่มีข้อมูล";
  const header = `
    <h1>${htmlEscape(title)}</h1>
    <div class="meta">
      <div class="meta-row"><span>ช่วงเวลา</span><span>${htmlEscape(dateRange)}</span></div>
      <div class="meta-row"><span>จำนวนรายการ</span><span>${movements.length} รายการ</span></div>
      <div class="meta-row"><span>พิมพ์เมื่อ</span><span>${formatDate(Date.now())}</span></div>
    </div>`;
  const rows = movements
    .map(
      (m) => `<tr>
        <td>${formatDate(m.performedAt)}</td>
        <td>${htmlEscape(m.menuName)}<div style="font-size:10px;color:#6b7280">${htmlEscape(m.category || "")}</div></td>
        <td class="c"><b>${htmlEscape(MOVEMENT_LABEL[m.type] || m.type)}</b></td>
        <td class="r ${m.qty > 0 ? "ok" : m.qty < 0 ? "bad" : ""}">${m.qty > 0 ? "+" : ""}${m.qty}</td>
        <td class="r">${m.beforeStock} → ${m.afterStock}</td>
        <td>${htmlEscape(m.reason || "")}</td>
        <td>${htmlEscape(m.performedBy)}</td>
      </tr>`
    )
    .join("");
  const body = `<table>
    <thead><tr><th>วันที่</th><th>เมนู</th><th class="c">ประเภท</th><th class="r">จำนวน</th><th class="r">ก่อน → หลัง</th><th>เหตุผล</th><th>พนักงาน</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="7" class="c" style="padding:24px;color:#6b7280">ไม่มีข้อมูล</td></tr>`}</tbody>
  </table>`;
  openPrintableHtml(title, header, body);
}

export function printSnapshot(items: StockSnapshotItem[], title = "ใบนับสต็อก") {
  const trackedItems = items.filter((i) => i.stockTracking);
  const header = `
    <h1>${htmlEscape(title)}</h1>
    <div class="meta">
      <div class="meta-row"><span>วันที่</span><span>${formatDate(Date.now())}</span></div>
      <div class="meta-row"><span>รายการที่ตัดสต็อก</span><span>${trackedItems.length} รายการ</span></div>
      <div class="meta-row"><span>ใกล้หมด</span><span>${trackedItems.filter((i) => i.status === "low_stock").length} รายการ</span></div>
      <div class="meta-row"><span>หมด</span><span>${trackedItems.filter((i) => i.status === "sold_out").length} รายการ</span></div>
    </div>`;
  const rows = trackedItems
    .map(
      (it) => `<tr>
        <td>${htmlEscape(it.menuName)}<div style="font-size:10px;color:#6b7280">${htmlEscape(it.category)}</div></td>
        <td class="r">${it.stock}</td>
        <td class="r">${it.lowStock || "-"}</td>
        <td class="r" style="border-bottom:2px solid #1c2128;width:80px">_________</td>
        <td class="r" style="border-bottom:2px solid #1c2128;width:80px">_________</td>
        <td style="border-bottom:2px solid #1c2128;width:140px">&nbsp;</td>
      </tr>`
    )
    .join("");
  const body = `<table>
    <thead><tr><th>เมนู</th><th class="r">ระบบ</th><th class="r">เตือนต่ำ</th><th class="r">นับจริง</th><th class="r">ส่วนต่าง</th><th>หมายเหตุ</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="6" class="c" style="padding:24px;color:#6b7280">ไม่มีรายการที่ตัดสต็อก</td></tr>`}</tbody>
  </table>
  <div style="margin-top:24px;display:flex;justify-content:space-between;font-size:11px;color:#6b7280">
    <div>ผู้นับ: ____________________</div>
    <div>วันที่: ____________________</div>
    <div>ผู้ตรวจ: ____________________</div>
  </div>`;
  openPrintableHtml(title, header, body);
}
