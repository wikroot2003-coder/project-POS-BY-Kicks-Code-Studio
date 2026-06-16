/**
 * Minimal Code128-B barcode encoder.
 * Generates an SVG string from a numeric/alphanumeric value.
 */

// Code128-B pattern table (bar+space widths, 6 elements per symbol)
const CODE128_B: number[][] = [
  [2,1,2,2,2,2],[2,2,2,1,2,2],[2,2,2,2,2,1],[1,2,1,2,2,3],[1,2,1,3,2,2],
  [1,3,1,2,2,2],[1,2,2,2,1,3],[1,2,2,3,1,2],[1,3,2,2,1,2],[2,2,1,2,1,3],
  [2,2,1,3,1,2],[2,3,1,2,1,2],[1,1,2,2,3,2],[1,2,2,1,3,2],[1,2,2,2,3,1],
  [1,1,3,2,2,2],[1,2,3,1,2,2],[1,2,3,2,2,1],[2,2,3,2,1,1],[2,2,1,1,3,2],
  [2,2,1,2,3,1],[2,1,3,2,1,2],[2,2,3,1,1,2],[3,1,2,1,3,1],[3,1,1,2,2,2],
  [3,2,1,1,2,2],[3,2,1,2,2,1],[3,1,2,2,1,2],[3,2,2,1,1,2],[3,2,2,2,1,1],
  [2,1,2,1,2,3],[2,1,2,3,2,1],[2,3,2,1,2,1],[1,1,1,3,2,3],[1,3,1,1,2,3],
  [1,3,1,3,2,1],[1,1,2,3,1,3],[1,3,2,1,1,3],[1,3,2,3,1,1],[2,1,1,3,1,3],
  [2,3,1,1,1,3],[2,3,1,3,1,1],[1,1,2,1,3,3],[1,1,2,3,3,1],[1,3,2,1,3,1],
  [1,1,3,1,2,3],[1,1,3,3,2,1],[1,3,3,1,2,1],[3,1,3,1,2,1],[2,1,1,3,3,1],
  [2,3,1,1,3,1],[2,1,3,1,1,3],[2,1,3,3,1,1],[2,1,3,1,3,1],[3,1,1,1,2,3],
  [3,1,1,3,2,1],[3,3,1,1,2,1],[3,1,2,1,1,3],[3,1,2,3,1,1],[3,3,2,1,1,1],
  [3,1,4,1,1,1],[2,2,1,4,1,1],[4,3,1,1,1,1],[1,1,1,2,2,4],[1,1,1,4,2,2],
  [1,2,1,1,2,4],[1,2,1,4,2,1],[1,4,1,1,2,2],[1,4,1,2,2,1],[1,1,2,2,1,4],
  [1,1,2,4,1,2],[1,2,2,1,1,4],[1,2,2,4,1,1],[1,4,2,1,1,2],[1,4,2,2,1,1],
  [2,4,1,2,1,1],[2,2,1,1,1,4],[4,1,3,1,1,1],[2,4,1,1,1,2],[1,3,4,1,1,1],
  [1,1,1,2,4,2],[1,2,1,1,4,2],[1,2,1,2,4,1],[1,1,4,2,1,2],[1,2,4,1,1,2],
  [1,2,4,2,1,1],[4,1,1,2,1,2],[4,2,1,1,1,2],[4,2,1,2,1,1],[2,1,2,1,4,1],
  [2,1,4,1,2,1],[4,1,2,1,2,1],[1,1,1,1,4,3],[1,1,1,3,4,1],[1,3,1,1,4,1],
  [1,1,4,1,1,3],[1,1,4,3,1,1],[4,1,1,1,1,3],[4,1,1,3,1,1],[1,1,3,1,4,1],
  [1,1,4,1,3,1],[3,1,1,1,4,1],[4,1,1,1,3,1],[2,1,1,4,1,2],[2,1,1,2,1,4],
  [2,1,1,2,3,2],[2,3,3,1,1,1],[2,1,1,1,3,2],
];

const START_B = 104;
const STOP = [2,3,3,1,1,1,2]; // stop pattern

function encodeCode128B(text: string): number[] {
  const values: number[] = [];
  values.push(START_B);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i) - 32;
    values.push(code);
  }
  // compute check digit
  let sum = values[0];
  for (let i = 1; i < values.length; i++) {
    sum += values[i] * i;
  }
  values.push(sum % 103);
  return values;
}

function valuesToBars(values: number[]): string {
  let bars = "";
  for (const val of values) {
    const pattern = CODE128_B[val];
    for (let i = 0; i < pattern.length; i++) {
      bars += (i % 2 === 0 ? "1" : "0").repeat(pattern[i]);
    }
  }
  // stop pattern
  for (let i = 0; i < STOP.length; i++) {
    bars += (i % 2 === 0 ? "1" : "0").repeat(STOP[i]);
  }
  return bars;
}

/**
 * Generate an SVG barcode string for the given text.
 * @param text  - text to encode (printable ASCII)
 * @param height - bar height in px (default 40)
 * @param moduleWidth - single module width in px (default 1.5)
 */
export function generateBarcodeSVG(text: string, height = 40, moduleWidth = 1.5): string {
  const values = encodeCode128B(text);
  const bars = valuesToBars(values);
  const width = bars.length * moduleWidth;

  let rects = "";
  let i = 0;
  while (i < bars.length) {
    if (bars[i] === "1") {
      const start = i;
      while (i < bars.length && bars[i] === "1") i++;
      const barWidth = (i - start) * moduleWidth;
      rects += `<rect x="${start * moduleWidth}" y="0" width="${barWidth}" height="${height}" fill="#1e293b"/>`;
    } else {
      i++;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${rects}</svg>`;
}

/**
 * Generate a unique 8-digit customer code.
 * Uses timestamp + random to ensure uniqueness.
 */
export function generateCustomerCode(): string {
  const ts = Date.now() % 100000000; // last 8 digits of timestamp
  const rand = Math.floor(Math.random() * 100);
  const raw = (ts * 100 + rand) % 100000000;
  return String(raw).padStart(8, "0");
}
