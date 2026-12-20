// Small SVG line charts for the blood-pressure dashboard. No chart library:
// the page loads nothing from outside, and these charts only need lines,
// points, reference lines and a few axis labels.
//
//   timeChart({ series: [{ label, color, points: [{ t, v, tip }] }],
//               refs: [{ v, label }], yMin, yMax, step, xLabel: (t) => text,
//               ariaLabel })

const NS = 'http://www.w3.org/2000/svg';
export const COLORS = Object.freeze({ sys: '#B5482F', dia: '#3F6E8C', pulse: '#8B5E1A', ref: '#686458', grid: '#D8D0BE' });

function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  for (const k of kids) if (k !== null && k !== undefined) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}

/** Evenly spaced time ticks (at most `n`) across [a, b]. */
export function timeTicks(a, b, n = 4) {
  if (b <= a) return [a];
  const out = [];
  for (let i = 0; i < n; i++) out.push(a + ((b - a) * i) / (n - 1));
  return out;
}

/** y-axis range that fits the data and the reference lines, in whole steps. */
export function yRange(values, { refs = [], step = 20, floor = 40, pad = 10 } = {}) {
  const all = [...values, ...refs].filter((v) => Number.isFinite(v));
  if (!all.length) return { yMin: floor, yMax: floor + 4 * step };
  const lo = Math.max(floor, Math.floor((Math.min(...all) - pad) / step) * step);
  const hi = Math.ceil((Math.max(...all) + pad) / step) * step;
  return { yMin: lo, yMax: Math.max(hi, lo + 2 * step) };
}

// A 320-unit-wide drawing with 14-unit text: on a 320px phone the card is
// about 256px wide, so labels still render near 11px.
export function timeChart({ series, refs = [], yMin, yMax, step = 20, xLabel = (t) => new Date(t).toISOString().slice(5, 10), ariaLabel = '', width = 320, height = 210 }) {
  const pad = { l: 36, r: 10, t: 12, b: 28 };
  const W = width - pad.l - pad.r;
  const H = height - pad.t - pad.b;
  const ts = series.flatMap((x) => x.points.map((p) => p.t));
  let tMin = Math.min(...ts);
  let tMax = Math.max(...ts);
  if (!ts.length) { tMin = 0; tMax = 1; }
  if (tMin === tMax) { tMin -= 12 * 3_600_000; tMax += 12 * 3_600_000; }
  const x = (t) => pad.l + ((t - tMin) / (tMax - tMin)) * W;
  const y = (v) => pad.t + (1 - (v - yMin) / (yMax - yMin)) * H;

  const svg = s('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart', role: 'img', 'aria-label': ariaLabel, preserveAspectRatio: 'xMidYMid meet' });
  // grid + y labels (a reference value is labelled once, in bold, below)
  const refVals = new Set(refs.map((r) => r.v));
  for (let v = yMin; v <= yMax + 0.001; v += step) {
    svg.append(s('line', { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), stroke: COLORS.grid, 'stroke-width': 1 }));
    if (!refVals.has(v)) svg.append(s('text', { x: pad.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'ax' }, v));
  }
  // x labels
  for (const t of timeTicks(tMin, tMax, Math.min(4, Math.max(2, new Set(ts).size)))) {
    svg.append(s('text', { x: x(t), y: height - 7, 'text-anchor': t === tMin ? 'start' : t === tMax ? 'end' : 'middle', class: 'ax' }, xLabel(t)));
  }
  // reference lines (e.g. 140 / 90)
  for (const r of refs) {
    if (r.v < yMin || r.v > yMax) continue;
    svg.append(s('line', { x1: pad.l, x2: width - pad.r, y1: y(r.v), y2: y(r.v), stroke: COLORS.ref, 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }));
    if (r.label) svg.append(s('text', { x: pad.l - 6, y: y(r.v) + 4, 'text-anchor': 'end', class: 'ref' }, r.label));
  }
  // series
  for (const sr of series) {
    const pts = [...sr.points].sort((a, b) => a.t - b.t);
    if (pts.length > 1) {
      svg.append(s('path', { d: pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' '), fill: 'none', stroke: sr.color, 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    }
    // Point shapes differ per series, so the lines are told apart without colour.
    const r = pts.length > 40 ? 2.5 : 4;
    for (const p of pts) {
      const cx = x(p.t);
      const cy = y(p.v);
      const tip = s('title', {}, p.tip || `${sr.label} ${p.v}`);
      svg.append(sr.shape === 'square'
        ? s('rect', { x: (cx - r).toFixed(1), y: (cy - r).toFixed(1), width: 2 * r, height: 2 * r, fill: '#FFFFFF', stroke: sr.color, 'stroke-width': 2 }, tip)
        : s('circle', { cx: cx.toFixed(1), cy: cy.toFixed(1), r, fill: '#FFFFFF', stroke: sr.color, 'stroke-width': 2 }, tip));
    }
  }
  return svg;
}
