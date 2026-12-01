/** Squarified treemap: bigger value = bigger box, boxes kept close to square so labels fit. */
export interface Box {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function treemap(values: number[], width: number, height: number): Box[] {
  const items = values.map((v, index) => ({ v, index })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  const total = items.reduce((a, x) => a + x.v, 0);
  if (!total || width <= 0 || height <= 0) return [];
  const scale = (width * height) / total;
  const out: Box[] = [];
  let x = 0, y = 0, w = width, h = height, i = 0;
  while (i < items.length) {
    const side = Math.min(w, h);
    // Grow the row while the worst box gets squarer.
    let n = 0, sum = 0, best = Infinity;
    while (i + n < items.length) {
      const s = sum + items[i + n].v * scale;
      const worst = Math.max((side * side * items[i].v * scale) / (s * s), (s * s) / (side * side * items[i + n].v * scale));
      if (n && worst > best) break;
      best = worst;
      sum = s;
      n++;
    }
    const thick = sum / side;
    let off = 0;
    for (let k = 0; k < n; k++) {
      const len = (items[i + k].v * scale) / thick;
      out.push(w >= h ? { index: items[i + k].index, x, y: y + off, w: thick, h: len } : { index: items[i + k].index, x: x + off, y, w: len, h: thick });
      off += len;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    i += n;
  }
  return out;
}
