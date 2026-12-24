const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs, text) => {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text !== undefined) n.textContent = text;
  return n;
};

export function ticks(min, max, count) {
  const raw = (max - min) / count || 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * p).find(v => v >= raw * 0.999);
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

/** Scatter plot. points: [{x, y, id}]; tapping or arrow keys report the nearest point. */
export function scatter(svg, { points, domain, zeroX, xFmt, yFmt, xTitle, avg, selected, onSelect, label }) {
  const W = svg.clientWidth || 340, H = 208, L = 34, R = 12, T = 14, B = xTitle ? 44 : 28;
  let [x0, x1] = domain;
  if (zeroX) { x0 = 0; x1 = x1 * 1.12 || 1; }
  else { const pad = (x1 - x0) * 0.04 || Math.max(1, Math.abs(x1) * 0.01); x0 -= pad; x1 += pad; }
  const yt = ticks(0, Math.max(...points.map(p => p.y), avg || 0, 1) * 1.08, 4);
  const y1 = Math.max(yt.at(-1), Math.max(...points.map(p => p.y)) * 1.08);
  const X = v => L + ((v - x0) / (x1 - x0)) * (W - L - R);
  const Y = v => H - B - (v / y1) * (H - T - B);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('height', H);
  svg.setAttribute('role', 'group');
  svg.setAttribute('tabindex', '0');
  svg.setAttribute('aria-label', label);
  const kids = [];
  for (const v of yt) kids.push(s('line', { class: 'grid', x1: L, x2: W - R, y1: Y(v), y2: Y(v) }), s('text', { x: L - 7, y: Y(v) + 4, 'text-anchor': 'end' }, yFmt(v)));
  const xt = zeroX ? ticks(0, x1, 4) : [0, 1, 2].map(i => domain[0] + ((domain[1] - domain[0]) * i) / 2);
  const seen = new Set();
  xt.forEach((v, i) => {
    const t = xFmt(v);
    if (seen.has(t)) return;
    seen.add(t);
    const alone = domain[0] === domain[1] && !zeroX;
    kids.push(s('text', { x: X(v), y: H - B + 19, 'text-anchor': zeroX || alone ? 'middle' : ['start', 'middle', 'end'][i] }, t));
  });
  if (xTitle) kids.push(s('text', { x: (L + W - R) / 2, y: H - 5, 'text-anchor': 'middle' }, xTitle));
  if (avg !== null && avg !== undefined) kids.push(s('line', { class: 'avg', x1: L, x2: W - R, y1: Y(avg), y2: Y(avg) }));
  const at = points.map(p => ({ ...p, px: X(p.x), py: Y(p.y) }));
  for (const p of at) kids.push(s('circle', { cx: p.px, cy: p.py, r: p.id === selected ? 7.5 : 5.5, class: p.id === selected ? 'on' : '' }));
  svg.replaceChildren(...kids);
  svg.onclick = e => {
    const r = svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const d = p => Math.hypot(p.px - x, p.py - y);
    onSelect(at.reduce((a, b) => (d(b) < d(a) ? b : a)).id);
  };
  svg.onpointermove = e => { if (e.pointerType === 'mouse') svg.onclick(e); };
  svg.onkeydown = e => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const order = [...at].sort((a, b) => a.x - b.x);
    const i = order.findIndex(p => p.id === selected);
    onSelect(order[Math.max(0, Math.min(order.length - 1, i < 0 ? order.length - 1 : i + step))].id);
  };
}
