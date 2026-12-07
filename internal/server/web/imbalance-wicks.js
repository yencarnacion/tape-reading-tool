// Minute keys keep the rendering cost proportional to visible candles. A
// snapshot or a late warmup may contain a marker the browser already has.
export function rememberWick(wicks, wick) {
  wicks.set(wick.minute_us, wick);
  if (wicks.size > 512) wicks.delete(wicks.keys().next().value);
}

const bullColor = '#fff23a';
const bearColor = '#a25bff';
const outline = '#0c0f13';

export function drawImbalanceWicks(ctx, wicks, bars, xAt, priceY, plot, reversals = []) {
  if (!wicks.size) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.left, plot.top, plot.right - plot.left, plot.bottom - plot.top);
  ctx.clip();
  ctx.setLineDash([]);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  bars.forEach((bar, i) => {
    const wick = wicks.get(bar.timeUS);
    if (!wick) return;
    const bullish = wick.extreme < wick.open;
    const color = bullish ? bullColor : bearColor;
    const x = xAt(i);
    ctx.beginPath();
    ctx.moveTo(x, priceY(wick.open));
    ctx.lineTo(x, priceY(wick.extreme));
    ctx.lineWidth = 8;
    ctx.strokeStyle = outline;
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.strokeStyle = color;
    ctx.stroke();

    // Keep the exact price segment above. Give even a subpixel excursion a
    // readable sign outside the candle, clear of any same-side reversal arrow.
    const side = bullish ? 1 : -1;
    const edgeY = priceY(bullish ? bar.low : bar.high);
    let y = edgeY + side * 13;
    for (const marker of reversals) {
      if (marker.alert.minute_us === bar.timeUS && marker.alert.kind === (bullish ? 'spring' : 'upthrust')) {
        y = side * Math.max(side * y, side * marker.y + 15);
      }
    }
    const cy = Math.max(plot.top + 9, Math.min(plot.bottom - 9, y));
    // At a plot boundary step sideways if clamping would cover an arrow.
    let cx = x;
    if (reversals.some(m => Math.abs(m.x - x) < 12 && Math.abs(m.y - cy) < 14)) {
      cx += x + 24 <= plot.right ? 15 : -15;
    }
    cx = Math.max(plot.left + 9, Math.min(plot.right - 9, cx));
    ctx.beginPath();
    if (bullish) {
      ctx.arc(cx, cy, 7, 0, 2 * Math.PI);
    } else {
      ctx.moveTo(cx, cy - 8);
      ctx.lineTo(cx + 8, cy);
      ctx.lineTo(cx, cy + 8);
      ctx.lineTo(cx - 8, cy);
      ctx.closePath();
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = outline;
    ctx.stroke();
    ctx.fillStyle = outline;
    ctx.fillRect(cx - 4, cy - 1.25, 8, 2.5);
    if (bullish) ctx.fillRect(cx - 1.25, cy - 4, 2.5, 8);
  });
  ctx.restore();
}
