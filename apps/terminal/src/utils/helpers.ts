export function pad(n: number, len: number) {
  return String(n).padStart(len, "0");
}

export function now() {
  return Date.now();
}

export function formatTime(ts: number) {
  const d = new Date(ts);
  const hh = pad(d.getHours(), 2);
  const mm = pad(d.getMinutes(), 2);
  return `${hh}:${mm}`;
}

export function makeId(prefix: string) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
}

export function vatBase(priceInclVat: number, vatRate = 7) {
  const factor = 1 + vatRate / 100;
  return +(priceInclVat / factor).toFixed(2);
}

export function vatAmount(priceInclVat: number, vatRate = 7) {
  return +(priceInclVat - vatBase(priceInclVat, vatRate)).toFixed(2);
}
