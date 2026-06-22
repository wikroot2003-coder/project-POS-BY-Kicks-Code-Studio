// ESC/POS encoder with Thai CP874 support
// All functions return arrays of bytes. Compose with Buffer.from([...a, ...b]).

const ESC = 0x1B;
const GS = 0x1D;
const LF = 0x0A;

export function init() {
  return [ESC, 0x40]; // ESC @
}

export function setThaiCodepage() {
  // ESC t n — select character code table. n=21 selects CP874 (Thai) on most
  // ESC/POS thermal printers. Some Epson models need n=15 — adjust per printer.
  return [ESC, 0x74, 21];
}

export function setAlign(align) {
  const n = align === "center" ? 1 : align === "right" ? 2 : 0;
  return [ESC, 0x61, n];
}

export function setBold(on) {
  return [ESC, 0x45, on ? 1 : 0];
}

export function setDoubleSize(on) {
  // GS ! n — width(bit4-7) | height(bit0-3). 0x11 = double both.
  return [GS, 0x21, on ? 0x11 : 0x00];
}

export function feed(n) {
  return [ESC, 0x64, Math.max(0, Math.min(255, n))];
}

export function cut() {
  // GS V m — m=66 partial cut after feed
  return [GS, 0x56, 0x42, 0x00];
}

export function beep(times = 1, durationDeci = 3) {
  // ESC B n t (some printers); fallback: ESC ( A might also be used
  return [ESC, 0x42, Math.min(9, times), Math.min(9, durationDeci)];
}

// Convert a JS string (UTF-16) to CP874 (Windows-874, Thai) byte sequence.
// Non-Thai chars beyond ASCII become '?' (0x3F).
export function encodeText(text) {
  const bytes = [];
  for (const char of String(text)) {
    const code = char.codePointAt(0);
    if (code == null) continue;
    if (code <= 0x7F) {
      bytes.push(code);
      continue;
    }
    if (code === 0x0E3F) {
      bytes.push(0xDF); // ฿ baht sign
      continue;
    }
    if (code >= 0x0E01 && code <= 0x0E3A) {
      bytes.push(0xA0 + (code - 0x0E00));
      continue;
    }
    if (code >= 0x0E3F && code <= 0x0E5B) {
      bytes.push(0xA0 + (code - 0x0E00));
      continue;
    }
    bytes.push(0x3F);
  }
  return bytes;
}

export function line(text) {
  return [...encodeText(text), LF];
}

// Best-effort visual width of a Thai/Latin string for 32-col padding.
// Combining marks (above/below vowels, tone marks) don't take width.
function visualWidth(text) {
  let n = 0;
  for (const ch of String(text)) {
    const c = ch.codePointAt(0) ?? 0;
    const combining =
      (c >= 0x0E31 && c <= 0x0E3A && c !== 0x0E30 && c !== 0x0E32 && c !== 0x0E33) ||
      (c >= 0x0E47 && c <= 0x0E4E);
    if (!combining) n += 1;
  }
  return n;
}

function pad(left, right, cols = 32) {
  const lw = visualWidth(left);
  const rw = visualWidth(right);
  const spaces = Math.max(1, cols - lw - rw);
  return left + " ".repeat(spaces) + right;
}

function wrap(text, cols = 32) {
  const out = [];
  const words = String(text).split(/\s+/);
  let line = "";
  for (const word of words) {
    if (visualWidth(line) + visualWidth(word) + 1 > cols) {
      if (line) out.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) out.push(line);
  return out;
}

export function formatKOT(payload, cols = 32) {
  const { header, tableId, zone, seq, createdAt, isReminder, lines } = payload;
  const out = [];
  out.push(...init());
  out.push(...setThaiCodepage());

  out.push(...setAlign("center"));
  out.push(...setBold(true));
  out.push(...setDoubleSize(true));
  out.push(...line(isReminder ? "*** REMIND ***" : (header || "KOT")));
  out.push(...setDoubleSize(false));
  out.push(...setBold(false));

  out.push(...setAlign("left"));
  const dateStr = new Date(createdAt || Date.now()).toLocaleString("th-TH", { hour12: false });
  out.push(...line(`${zone || ""} • ${tableId || ""}  #${seq ?? "-"}`));
  out.push(...line(dateStr));
  out.push(...line("-".repeat(cols)));

  for (const item of lines || []) {
    out.push(...setBold(true));
    out.push(...setDoubleSize(true));
    out.push(...line(`${item.qty}x  ${item.name}`));
    out.push(...setDoubleSize(false));
    out.push(...setBold(false));
    if (Array.isArray(item.modifiers) && item.modifiers.length) {
      for (const w of wrap(`> ${item.modifiers.join(", ")}`, cols - 4)) {
        out.push(...line("    " + w));
      }
    }
    if (item.note) {
      for (const w of wrap(`! ${item.note}`, cols - 4)) {
        out.push(...line("    " + w));
      }
    }
  }

  out.push(...line("-".repeat(cols)));
  out.push(...feed(3));
  out.push(...cut());
  if (isReminder) out.push(...beep(2, 5));
  return out;
}

export function formatInvoice(payload, cols = 32) {
  const {
    storeName,
    branchName,
    tableId,
    openedAt,
    billedAt,
    items,
    totals,
    customer,
    vatRate,
    serviceChargeRate,
    staffName,
    orderLabel
  } = payload;

  const out = [];
  out.push(...init());
  out.push(...setThaiCodepage());

  out.push(...setAlign("center"));
  out.push(...setBold(true));
  out.push(...setDoubleSize(true));
  out.push(...line(storeName || "ร้าน"));
  out.push(...setDoubleSize(false));
  if (branchName) out.push(...line(branchName));
  out.push(...setBold(false));
  out.push(...line(""));

  out.push(...setAlign("left"));
  const issuedAt = new Date(billedAt || Date.now()).toLocaleString("th-TH", { hour12: false });
  const openedAtStr = new Date(openedAt || Date.now()).toLocaleString("th-TH", { hour12: false });
  out.push(...line(pad(`${orderLabel || "โต๊ะ"}: ${tableId || "-"}`, issuedAt, cols)));
  out.push(...line(`เปิด: ${openedAtStr}`));
  if (staffName) out.push(...line(`พนักงาน: ${staffName}`));
  if (customer && customer.name) {
    const phone = customer.phone ? ` (${customer.phone})` : "";
    out.push(...line(`ลูกค้า: ${customer.name}${phone}`));
  }
  out.push(...line("-".repeat(cols)));

  for (const item of items || []) {
    const left = `${item.qty}x ${item.name}`;
    const right = (Number(item.priceInclVat) * Number(item.qty)).toFixed(2);
    const wrapped = wrap(left, cols - right.length - 1);
    if (wrapped.length === 0) {
      out.push(...line(pad("", right, cols)));
    } else {
      out.push(...line(pad(wrapped[0], right, cols)));
      for (let i = 1; i < wrapped.length; i += 1) {
        out.push(...line(wrapped[i]));
      }
    }
    if (Array.isArray(item.modifiers) && item.modifiers.length) {
      for (const w of wrap(item.modifiers.join(", "), cols - 4)) {
        out.push(...line("    " + w));
      }
    }
  }

  out.push(...line("-".repeat(cols)));

  const fmtTotalRow = (label, val) =>
    pad(label, `฿${Number(val).toFixed(2)}`, cols);

  out.push(...line(fmtTotalRow("ยอดก่อน VAT", totals?.baseAfterDiscount ?? 0)));
  if ((totals?.discountAmount ?? 0) > 0) {
    out.push(...line(fmtTotalRow("ส่วนลด", -(totals?.discountAmount ?? 0))));
  }
  out.push(...line(fmtTotalRow(`VAT (${vatRate ?? 7}%)`, totals?.vat ?? 0)));
  if ((serviceChargeRate ?? 0) > 0) {
    out.push(...line(fmtTotalRow(`Service (${serviceChargeRate}%)`, totals?.serviceCharge ?? 0)));
  }
  out.push(...line("-".repeat(cols)));

  out.push(...setBold(true));
  out.push(...setDoubleSize(true));
  out.push(...line(pad("รวมสุทธิ", `฿${Number(totals?.totalWithService ?? 0).toFixed(2)}`, cols / 2)));
  out.push(...setDoubleSize(false));
  out.push(...setBold(false));

  out.push(...feed(2));
  out.push(...setAlign("center"));
  out.push(...line("ขอบคุณที่ใช้บริการ"));
  out.push(...feed(3));
  out.push(...cut());

  return out;
}

export function buildPrintBytes(kind, payload, cols = 32) {
  if (kind === "kot") return formatKOT(payload, cols);
  if (kind === "invoice") return formatInvoice(payload, cols);
  if (kind === "raw" && Array.isArray(payload?.bytes)) return payload.bytes;
  if (kind === "raw" && typeof payload?.base64 === "string") {
    return Array.from(Buffer.from(payload.base64, "base64"));
  }
  throw new Error("unsupported_kind");
}
