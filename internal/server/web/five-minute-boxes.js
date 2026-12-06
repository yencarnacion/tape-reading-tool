const periodUS = 5 * 60 * 1_000_000;

// Keep the true OHLC when the left edge of the viewport cuts through a
// period. Only a few preceding minutes and the visible bars are needed.
export function fiveMinuteRanges(bars, start) {
  if (!bars[start]) return [];
  const firstPeriodUS = Math.floor(bars[start].timeUS / periodUS) * periodUS;
  let first = start;
  while (first > 0 && bars[first - 1].timeUS >= firstPeriodUS) first--;

  const ranges = [];
  let range;
  for (let i = first; i < bars.length; i++) {
    const bar = bars[i];
    const fromUS = Math.floor(bar.timeUS / periodUS) * periodUS;
    if (!range || range.fromUS !== fromUS) {
      range = { fromUS, first: i, last: i, open: bar.open, high: bar.high, low: bar.low, close: bar.close };
      ranges.push(range);
    } else {
      range.last = i;
      range.high = Math.max(range.high, bar.high);
      range.low = Math.min(range.low, bar.low);
      range.close = bar.close;
    }
  }
  return ranges;
}

const rising = { color: '#70b7eb', dash: [] };
const falling = { color: '#e9ab62', dash: [4, 2] };
const flat = { color: '#b1bac4', dash: [1, 2] };

function clipPricePane(ctx, { left, right, top, bottom }) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();
}

export function drawFiveMinuteBoxes(ctx, bars, plot) {
  const { start, xAt, step, priceY, left, right, top, bottom } = plot;
  const boxes = [];
  clipPricePane(ctx, plot);
  ctx.lineWidth = 1;
  // Inset the edges slightly so adjacent periods remain distinct.
  const halfSlot = step / 2 - Math.min(1.5, step * 0.12);
  for (const range of fiveMinuteRanges(bars, start)) {
    const style = range.close === range.open ? flat : range.close > range.open ? rising : falling;
    const x = xAt(range.first - start) - halfSlot;
    const width = xAt(range.last - start) + halfSlot - x;
    const openY = priceY(range.open);
    const closeY = priceY(range.close);
    ctx.fillStyle = style.color;
    ctx.globalAlpha = 0.09;
    ctx.fillRect(x, Math.min(openY, closeY), width, Math.max(1, Math.abs(closeY - openY)));
    ctx.strokeStyle = style.color;
    ctx.globalAlpha = 0.52;
    ctx.setLineDash(style.dash);
    const highY = priceY(range.high);
    const height = Math.max(1, priceY(range.low) - highY);
    ctx.strokeRect(x, highY, width, height);
    // A flat range still has a small hover target. Keep hit testing inside
    // the price pane, including when the first period is partly offscreen.
    boxes.push({ range, style, x, highY, width, height, openY, closeY,
      left: Math.max(left, x), right: Math.min(right, x + width),
      top: Math.max(top, highY - 3), bottom: Math.min(bottom, highY + height + 3) });
  }
  ctx.restore();
  return boxes;
}

export function fiveMinuteBoxAt(boxes, point) {
  if (!point) return null;
  return boxes.find(box => point.x >= box.left && point.x <= box.right &&
    point.y >= box.top && point.y <= box.bottom) ?? null;
}

// Short price ticks leave the center of the box free for the one-minute bars.
function drawPriceMark(ctx, edge, y, width, isOpen, selected) {
  const radius = Math.min(selected ? 3.8 : 2.9, width * 0.115);
  const direction = isOpen ? 1 : -1;
  const dotX = edge + direction * (radius + 0.5);
  const tipX = edge + direction * Math.min(selected ? 20 : 14, width * 0.42);
  const ink = selected ? '#ffffff' : '#dde8ef';
  const halo = '#101419';
  ctx.beginPath();
  ctx.moveTo(dotX, y);
  ctx.lineTo(tipX, y);
  ctx.strokeStyle = halo;
  ctx.lineWidth = selected ? 5 : 3.8;
  ctx.stroke();
  ctx.strokeStyle = ink;
  ctx.lineWidth = selected ? 2.5 : 1.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(dotX, y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = halo;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = isOpen ? halo : ink;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

export function drawFiveMinuteMarks(ctx, boxes, selected, plot) {
  clipPricePane(ctx, plot);
  if (selected) {
    ctx.strokeStyle = selected.style.color;
    ctx.lineWidth = 3;
    ctx.setLineDash(selected.style.dash);
    ctx.strokeRect(selected.x, selected.highY, selected.width, selected.height);
  }
  ctx.setLineDash([]);
  ctx.lineCap = 'round';
  for (const box of boxes) {
    const width = box.right - box.left;
    if (width <= 0) continue;
    drawPriceMark(ctx, box.left, box.openY, width, true, box === selected);
    drawPriceMark(ctx, box.right, box.closeY, width, false, box === selected);
  }
  ctx.restore();
}
