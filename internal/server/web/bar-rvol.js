// Twenty one-minute bars cover the same trading time as TradingView's ten two-minute bars.
const LOOKBACK = 20;
const BANDS = [0.8, 1.25, 4];
const COLORS = ['#f23645', '#2962ff', '#5b9cf6', '#90bff9'];

function hasVolume(bar) {
  return Number.isFinite(bar.volume) && bar.volume >= 0;
}

// Return one value per visible price candle, with earlier history seeding the first average.
export function minuteRVOL(bars, start = 0) {
  let first = start;
  let priorSamples = 0;
  while (first > 0 && priorSamples < LOOKBACK - 1) {
    first--;
    if (hasVolume(bars[first])) priorSamples++;
  }

  const ratios = [];
  const volumes = [];
  let sum = 0;
  for (let i = first; i < bars.length; i++) {
    const bar = bars[i];
    let ratio = null;
    if (hasVolume(bar)) {
      volumes.push(bar.volume);
      sum += bar.volume;
      if (volumes.length > LOOKBACK) sum -= volumes.shift();
      if (volumes.length === LOOKBACK && sum > 0) ratio = bar.volume / (sum / LOOKBACK);
    }
    if (i >= start) ratios.push(ratio);
  }
  return ratios;
}

export function relativeVolumeColor(ratio) {
  if (ratio < BANDS[0]) return COLORS[0];
  if (ratio < BANDS[1]) return COLORS[1];
  if (ratio < BANDS[2]) return COLORS[2];
  return COLORS[3];
}

export function minutePaneLayout(height, showVolume, showRVOL) {
  const top = 25, axisBottom = 20, gap = 8;
  const volumeHeight = showVolume ? Math.max(45, Math.min(92, (height - top - axisBottom) * .22)) : 0;
  const rvolHeight = showRVOL ? Math.max(48, Math.min(88, (height - top - axisBottom) * .18)) : 0;
  const rvolBottom = height - axisBottom;
  const rvolTop = rvolBottom - rvolHeight;
  const volumeBottom = showRVOL ? rvolTop - gap : rvolBottom;
  const volumeTop = volumeBottom - volumeHeight;
  const priceBottom = showVolume ? volumeTop - gap : showRVOL ? rvolTop - gap : rvolBottom;
  return { top, volumeHeight, volumeBottom, volumeTop, priceBottom, rvolTop, rvolBottom };
}

export function drawBarRVOL(ctx, bars, { start, xAt, bodyWidth, left, right, width, top, bottom }) {
  const ratios = minuteRVOL(bars, start);
  const maximum = ratios.reduce((high, ratio) => Math.max(high, ratio ?? 0), BANDS[2]);
  const latest = ratios.at(-1);
  const reading = Number.isFinite(latest) ? latest.toFixed(2) + '×' : '—';
  const missing = 'Need 20 one-minute bars with a positive average';
  const plotBottom = bottom - 2;
  const yAt = value => plotBottom - value / (maximum * 1.05) * (plotBottom - top - 16);

  ctx.save();
  ctx.beginPath(); ctx.rect(0, top, width, bottom - top); ctx.clip();
  ctx.fillStyle = '#0c0f13'; ctx.fillRect(0, top, width, bottom - top);
  ctx.strokeStyle = '#3a424c'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(left, top); ctx.lineTo(width, top); ctx.stroke();

  ctx.setLineDash([1, 3]);
  for (const band of BANDS) {
    const y = yAt(band);
    ctx.strokeStyle = band === BANDS[2] ? '#e040fb' : '#787b86';
    ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
  }
  ctx.setLineDash([]);
  ratios.forEach((ratio, i) => {
    if (ratio === null) return;
    const y = yAt(ratio);
    ctx.fillStyle = relativeVolumeColor(ratio);
    ctx.fillRect(xAt(i) - bodyWidth / 2, y, bodyWidth, plotBottom - y);
  });

  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillStyle = '#e3e6ed'; ctx.fillText('RVOL 1m · 20', left + 2, top + 8);
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillStyle = '#a1a8b3';
  if (right - left > 175) {
    ctx.fillText(latest == null ? 'Waiting for baseline' : '0.8 / 1.25 / 4×', left + 87, top + 8, right - left - 90);
  }
  ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillStyle = Number.isFinite(latest) ? relativeVolumeColor(latest) : '#a1a8b3';
  ctx.fillText(reading, right + 4, top + 8, width - right - 8);
  ctx.restore();
  return '1-minute relative volume (20 bars): ' + (Number.isFinite(latest) ? reading : missing);
}
