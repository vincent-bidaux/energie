// Graphiques SVG faits main, dessinés à la taille réelle du conteneur, avec lecture au doigt (style Santé).
import { num } from './util.js';

const specs = new Map();
let seq = 0;

/** Réserve un graphique : renvoie le HTML du conteneur, dessiné ensuite par drawCharts() */
export function chart(spec) {
  const id = `c${++seq}`;
  specs.set(id, spec);
  const h = spec.height ?? 180;
  return `<div class="chart ${spec.cls || ''}" data-chart="${id}" style="--h:${typeof h === 'number' ? `${h}px` : h}"><div class="rule" hidden></div><div class="callout" hidden></div></div>`;
}
export function resetCharts() { specs.clear(); }

export function drawCharts(root = document) {
  root.querySelectorAll('[data-chart]').forEach((el) => {
    const spec = specs.get(el.dataset.chart);
    if (!spec) return;
    const W = Math.max(60, Math.floor(el.clientWidth)), H = Math.max(40, Math.floor(el.clientHeight));
    const g = geometry(spec, W, H);
    const svg = (spec.type === 'scatter' ? drawScatter : drawSeries)(spec, g);
    el.querySelector('svg')?.remove();
    el.insertAdjacentHTML('afterbegin', svg);
    el._g = g;
    if (!el._wired && spec.tip) wire(el, spec);
  });
}

// ——— Échelles ———
function niceStep(x) {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x)), f = x / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function scaleY(vmin, vmax, ticks = 3) {
  let lo = vmin, hi = vmax;
  if (!(hi > lo)) hi = lo + 1;
  const step = niceStep((hi - lo) / ticks);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const t = [];
  for (let v = lo; v <= hi + step / 2; v += step) t.push(+v.toFixed(10));
  return { lo, hi, ticks: t };
}

function geometry(spec, W, H) {
  const bare = spec.bare;
  const pad = { l: bare ? 0 : spec.padL ?? 2, r: bare ? 0 : spec.padR ?? 38, t: bare ? 2 : 10, b: bare ? 0 : spec.ticks ? 22 : 6 };
  if (spec.y2) pad.l = 34;
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  let vmax = -Infinity, vmin = Infinity;
  const take = (v) => { if (v != null && Number.isFinite(v)) { vmax = Math.max(vmax, v); vmin = Math.min(vmin, v); } };
  if (spec.type === 'scatter') {
    let xmin = Infinity, xmax = -Infinity;
    for (const s of spec.series) for (const [x, y] of s.pts) { take(y); xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); }
    const xs = scaleY(spec.xMin ?? xmin, spec.xMax ?? xmax, 5);
    if (spec.xMin == null && xmin > 0) xs.lo = Math.floor(xmin / niceStep((xmax - xmin) / 5)) * niceStep((xmax - xmin) / 5);
    const ys = scaleY(0, vmax === -Infinity ? 1 : vmax, 3);
    return { W, H, pad, iw, ih, ys, xs, x: (v) => pad.l + ((v - xs.lo) / (xs.hi - xs.lo)) * iw, y: (v) => pad.t + ih - ((v - ys.lo) / (ys.hi - ys.lo)) * ih };
  }
  const n = spec.n;
  if (spec.stack) spec.stack.forEach((row) => take(row ? row.reduce((a, b) => a + (b || 0), 0) : null));
  (spec.values || []).forEach(take);
  (spec.ghost || []).forEach(take);
  (spec.series || []).forEach((s) => s.values.forEach(take));
  if (spec.yMax != null) vmax = Math.max(vmax === -Infinity ? 0 : vmax, spec.yMax);
  if (vmax === -Infinity) { vmax = 1; vmin = 0; }
  const ys = scaleY(spec.yMin ?? Math.min(0, vmin), vmax, spec.yTicks ?? 3);
  const bw = iw / n;
  let y2 = null;
  if (spec.y2) {
    const v = spec.y2.values.filter((x) => x != null);
    const lo = Math.floor(Math.min(...v, spec.y2.min ?? Infinity) - 1), hi = Math.ceil(Math.max(...v, spec.y2.max ?? -Infinity) + 1);
    y2 = { lo, hi, y: (val) => pad.t + ih - ((val - lo) / (hi - lo || 1)) * ih };
  }
  return { W, H, pad, iw, ih, ys, bw, n, y2, cx: (i) => pad.l + (i + 0.5) * bw, y: (v) => pad.t + ih - ((v - ys.lo) / (ys.hi - ys.lo)) * ih };
}

// ——— Dessin ———
const r1 = (x) => Math.round(x * 10) / 10;
function axis(spec, g) {
  if (spec.bare) return '';
  const { W, pad, ys } = g;
  let s = '<g class="grid">';
  for (const v of ys.ticks) {
    const y = r1(g.y(v));
    s += `<line x1="${pad.l}" x2="${W - pad.r + 4}" y1="${y}" y2="${y}" class="${v === 0 ? 'zero' : ''}"/>`;
    s += `<text x="${W - pad.r + 8}" y="${y + 4}" class="yl">${spec.yFmt ? spec.yFmt(v) : num(v)}</text>`;
  }
  s += '</g>';
  if (spec.ticks) {
    s += '<g class="xl">';
    const nT = spec.type === 'scatter' ? null : spec.n;
    for (const [i, label, anchor0] of spec.ticks) {
      const anchor = anchor0 || (nT && spec.tickAt !== 'edge' && g.bw < 40 ? (i === 0 ? 'start' : i === nT - 1 ? 'end' : null) : null);
      const x = r1(spec.type === 'scatter' ? g.x(i) : g.pad.l + (spec.tickAt === 'edge' ? i : i + 0.5) * g.bw);
      const xx = anchor === 'start' && spec.tickAt !== 'edge' && nT ? r1(g.cx(i) - g.bw / 2) : anchor === 'end' && spec.tickAt !== 'edge' && nT ? r1(g.cx(i) + g.bw / 2) : x;
      s += `<text x="${xx}" y="${g.H - 5}" text-anchor="${anchor || 'middle'}">${label}</text>`;
    }
    s += '</g>';
  }
  if (g.y2) {
    s += '<g class="y2l">';
    const step = Math.max(1, niceStep((g.y2.hi - g.y2.lo) / 3));
    for (let v = Math.ceil(g.y2.lo / step) * step; v <= g.y2.hi; v += step) s += `<text x="${pad.l - 6}" y="${r1(g.y2.y(v)) + 4}" text-anchor="end">${v}°</text>`;
    s += '</g>';
  }
  return s;
}

function bar(x, y0, y1, w, rx, cls, style = '') {
  const h = Math.max(0, y0 - y1);
  if (h <= 0.2) return '';
  const r = Math.min(rx, w / 2, h);
  return `<rect x="${r1(x)}" y="${r1(y1)}" width="${r1(w)}" height="${r1(h)}" rx="${r1(r)}" class="${cls}" ${style ? `style="${style}"` : ''}/>`;
}

function drawSeries(spec, g) {
  const { W, H } = g;
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">`;
  s += axis(spec, g);
  const bwid = Math.max(1, g.bw * (spec.barRatio ?? (g.bw > 14 ? 0.62 : 0.72)));
  const rx = spec.rx ?? Math.min(5, bwid * 0.35);
  const y0 = g.y(Math.max(0, g.ys.lo));
  // Bandes de fond (ex. heures creuses)
  if (spec.bands) {
    for (const [a, b, cls] of spec.bands) s += `<rect x="${r1(g.pad.l + a * g.bw)}" y="${g.pad.t}" width="${r1((b - a) * g.bw)}" height="${g.ih}" class="band ${cls || ''}"/>`;
  }
  if (spec.ghost) {
    spec.ghost.forEach((v, i) => { if (v != null) s += bar(g.cx(i) - bwid / 2, y0, g.y(v), bwid, rx, 'ghost'); });
  }
  if (spec.ghostLine) s += linePath(spec.ghostLine, g, 'ghostline');
  if (spec.stack) {
    spec.stack.forEach((row, i) => {
      if (!row) return;
      let acc = 0;
      row.forEach((v, k) => {
        if (!v) return;
        const c = typeof spec.stackColors === 'function' ? spec.stackColors(i, k) : spec.stackColors[k];
        s += bar(g.cx(i) - bwid / 2, g.y(acc), g.y(acc + v) + (acc ? 0 : 0), bwid, k === row.length - 1 || !row.slice(k + 1).some(Boolean) ? rx : 1, 'b', `fill:${c}`);
        acc += v;
      });
    });
  } else if (spec.values) {
    spec.values.forEach((v, i) => {
      if (v == null) return;
      const c = spec.colors ? (typeof spec.colors === 'function' ? spec.colors(i, v) : spec.colors[i]) : null;
      s += bar(g.cx(i) - bwid / 2, y0, g.y(v), bwid, rx, `b${spec.highlight === i ? ' hl' : ''}`, c ? `fill:${c}` : '');
    });
  }
  if (spec.series) {
    for (const ser of spec.series) {
      if (ser.area) s += areaPath(ser.values, g, ser.color);
      s += linePath(ser.values, g, ser.cls || 'line', ser.color, ser.width, ser.dash);
      if (ser.dots) ser.values.forEach((v, i) => { if (v != null) s += `<circle cx="${r1(g.cx(i))}" cy="${r1(g.y(v))}" r="${ser.dots}" style="fill:${ser.color}"/>`; });
    }
  }
  if (spec.y2) s += linePath(spec.y2.values, { ...g, y: g.y2.y }, 'line y2', spec.y2.color, 1.6);
  if (spec.refLine != null) { const y = r1(g.y(spec.refLine.value)); s += `<line x1="${g.pad.l}" x2="${g.W - g.pad.r}" y1="${y}" y2="${y}" class="ref"/>${spec.refLine.label ? `<text x="${g.pad.l + 4}" y="${y - 5}" class="reft">${spec.refLine.label}</text>` : ''}`; }
  if (spec.strip) {
    const sy = g.H - (spec.ticks ? 20 : 4);
    for (let i = 0; i < g.n; i++) {
      const c = spec.strip(i);
      if (c) s += `<rect x="${r1(g.cx(i) - bwid / 2)}" y="${sy}" width="${r1(bwid)}" height="3" rx="1.5" class="strip s-${c}"/>`;
    }
  }
  return `${s}</svg>`;
}

function linePath(values, g, cls, color, width, dash) {
  let d = '', pen = false;
  values.forEach((v, i) => {
    if (v == null) { pen = false; return; }
    d += `${pen ? 'L' : 'M'}${r1(g.cx(i))},${r1(g.y(v))}`;
    pen = true;
  });
  if (!d) return '';
  return `<path d="${d}" class="${cls}" style="${color ? `stroke:${color};` : ''}${width ? `stroke-width:${width};` : ''}${dash ? `stroke-dasharray:${dash};` : ''}"/>`;
}
function areaPath(values, g, color) {
  const y0 = g.y(Math.max(0, g.ys.lo));
  let d = '', start = null, last = null;
  values.forEach((v, i) => {
    if (v == null) return;
    const x = r1(g.cx(i));
    if (start == null) { d += `M${x},${y0}L${x},${r1(g.y(v))}`; start = x; } else d += `L${x},${r1(g.y(v))}`;
    last = x;
  });
  if (start == null) return '';
  return `<path d="${d}L${last},${y0}Z" class="area" style="fill:${color}"/>`;
}

function drawScatter(spec, g) {
  const { W, H } = g;
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">`;
  s += axis({ ...spec, ticks: g.xs.ticks.filter((_, i, a) => a.length < 8 || i % 2 === 0).map((v) => [v, spec.xFmt ? spec.xFmt(v) : num(v)]) }, g);
  for (const ser of spec.series) for (const [x, y] of ser.pts) s += `<circle cx="${r1(g.x(x))}" cy="${r1(g.y(y))}" r="${ser.r || 2.6}" style="fill:${ser.color}" class="pt"/>`;
  for (const l of spec.lines || []) {
    const x0 = Math.max(g.xs.lo, l.x0 ?? g.xs.lo), x1 = Math.min(g.xs.hi, l.x1 ?? g.xs.hi);
    s += `<line x1="${r1(g.x(x0))}" y1="${r1(g.y(Math.max(0, l.a + l.b * x0)))}" x2="${r1(g.x(x1))}" y2="${r1(g.y(Math.max(0, l.a + l.b * x1)))}" class="fit" style="stroke:${l.color}"/>`;
  }
  return `${s}</svg>`;
}

// ——— Lecture au doigt / à la souris ———
function wire(el, spec) {
  el._wired = true;
  const rule = el.querySelector('.rule'), call = el.querySelector('.callout');
  let hideT = null;
  const show = (ev) => {
    const g = el._g;
    if (!g || !g.bw) return;
    const rect = el.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const i = Math.min(g.n - 1, Math.max(0, Math.floor((x - g.pad.l) / g.bw)));
    const html = spec.tip(i);
    if (!html) { rule.hidden = true; call.hidden = true; return; }
    const cx = g.cx(i);
    rule.style.left = `${cx}px`; rule.style.top = `${g.pad.t}px`; rule.style.height = `${g.ih}px`;
    rule.hidden = false;
    call.innerHTML = html;
    call.hidden = false;
    const cw = call.offsetWidth;
    call.style.left = `${Math.max(0, Math.min(rect.width - cw, cx - cw / 2))}px`;
    el.classList.add('scrub');
    if (spec.onScrub) spec.onScrub(i);
  };
  const hide = () => { rule.hidden = true; call.hidden = true; el.classList.remove('scrub'); if (spec.onScrub) spec.onScrub(null); };
  el.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) { clearTimeout(hideT); show(e); } });
  el.addEventListener('pointerdown', (e) => { clearTimeout(hideT); show(e); if (e.pointerType !== 'mouse') el.setPointerCapture?.(e.pointerId); });
  el.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') hideT = setTimeout(hide, 2200); });
  el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
}

/** Petites barres horizontales de comparaison (sans SVG) */
export function hbars(rows, fmt) {
  const max = Math.max(...rows.map((r) => r.value || 0), 1e-9);
  return `<div class="hbars">${rows.map((r) => `
    <div class="hbar${r.current ? ' cur' : ''}">
      <span class="hl">${r.label}</span>
      <span class="ht"><i style="width:${Math.max(1.5, (100 * (r.value || 0)) / max)}%;${r.color ? `background:${r.color}` : ''}"></i></span>
      <span class="hv">${r.value == null ? '—' : fmt(r.value)}</span>
    </div>`).join('')}</div>`;
}
