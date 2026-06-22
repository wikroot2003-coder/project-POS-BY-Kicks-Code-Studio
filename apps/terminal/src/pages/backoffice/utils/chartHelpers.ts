import type { DonutItem, SalesPoint } from "../types";

export function buildChangeMeta(current: number, previous: number) {
  if (previous <= 0) {
    return {
      trend: current >= previous ? "up" : "down",
      label: "เทียบเมื่อวาน -"
    } as const;
  }
  const diff = current - previous;
  const percent = Math.abs((diff / previous) * 100);
  return {
    trend: diff >= 0 ? "up" : "down",
    label: `${percent.toFixed(1)}% เทียบเมื่อวาน`
  } as const;
}

export function buildChartPaths(data: SalesPoint[]) {
  const width = 300;
  const height = 140;
  const values = data.flatMap((item) => [item.today, item.yesterday]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(1, max - min);
  const count = Math.max(1, data.length - 1);
  const round = (value: number) => Number(value.toFixed(2));

  const pointsFor = (key: "today" | "yesterday") =>
    data.map((item, index) => {
      const x = (index / count) * width;
      const y = height - ((item[key] - min) / range) * height;
      return [round(x), round(y)] as const;
    });

  const smoothPath = (points: readonly (readonly [number, number])[]) => {
    if (points.length === 0) return "";
    if (points.length === 1) return `M ${points[0][0]} ${points[0][1]}`;
    let d = `M ${points[0][0]} ${points[0][1]}`;
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[i - 1] ?? points[i];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[i + 2] ?? p2;
      const cp1x = round(p1[0] + (p2[0] - p0[0]) / 6);
      const cp1y = round(p1[1] + (p2[1] - p0[1]) / 6);
      const cp2x = round(p2[0] - (p3[0] - p1[0]) / 6);
      const cp2y = round(p2[1] - (p3[1] - p1[1]) / 6);
      d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2[0]} ${p2[1]}`;
    }
    return d;
  };

  const toArea = (path: string) =>
    `${path} L ${width} ${height} L 0 ${height} Z`;

  const todayPoints = pointsFor("today");
  const yesterdayPoints = pointsFor("yesterday");
  const todayLine = smoothPath(todayPoints);
  const yesterdayLine = smoothPath(yesterdayPoints);

  return {
    width,
    height,
    todayLine,
    todayArea: toArea(todayLine),
    yesterdayLine,
    yesterdayArea: toArea(yesterdayLine)
  };
}

export function buildConicGradient(items: DonutItem[]) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  if (total <= 0) return "conic-gradient(#f1f5f9 0% 100%)";
  let current = 0;
  const stops = items.map((item) => {
    const start = current;
    const end = current + (item.count / total) * 100;
    current = end;
    return `${item.color} ${start}% ${end}%`;
  });
  return `conic-gradient(${stops.join(", ")})`;
}
