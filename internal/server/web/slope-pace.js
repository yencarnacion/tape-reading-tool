const minuteMS = 60000;
const dayMS = 86400000;
const minimumSamples = 12;
const timeZone = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function clockMinute(time) {
  const [hour, minute] = timeZone.format(time).split(':').map(Number);
  return hour * 60 + minute;
}

function phase(clock) {
  if (clock < 570) return 'premarket';
  if (clock < 960) return 'regular hours';
  return 'after hours';
}

function basisPoints(start, end) {
  return 10000 * Math.log1p((end - start) / start);
}

function signed(value, maximumFractionDigits) {
  const unit = 10 ** -maximumFractionDigits;
  if (value && Math.abs(value) < unit / 2) return (value < 0 ? '−' : '+') + '<' + unit.toFixed(maximumFractionDigits);
  return value.toLocaleString('en-US', { maximumFractionDigits, signDisplay: 'exceptZero', useGrouping: false });
}

function median(values) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function intradayReference(history, start, end, minutes) {
  if (minutes < 1) return { reason: 'Typical pace needs at least a one-minute measurement.' };
  const span = Math.round(minutes);
  const startClock = clockMinute(start);
  const session = phase(startClock);
  if (phase(clockMinute(end)) !== session || end - start >= dayMS || clockMinute(end) < startClock) {
    return { reason: 'Typical pace is shown for lines within one part of one trading day.' };
  }
  const earliest = start - 10 * dayMS;
  const samples = [];
  // The chart history is sorted by candle start. Compare close-to-close rates
  // over the same duration, only where every intervening candle is present.
  // Use completed history prior to the first point so replay cannot look ahead.
  for (let i = history.length - 1; i >= span && samples.length < 120; i--) {
    const right = history[i];
    if (right.timeUS / 1000 + minuteMS > start) continue;
    const left = history[i - span];
    const leftMS = left.timeUS / 1000;
    if (leftMS < earliest) break;
    if (right.timeUS - left.timeUS !== span * minuteMS * 1000 || !(left.close > 0 && right.close > 0)) continue;
    const sampleClock = clockMinute(leftMS) + 1; // the left candle's closing time
    const sampleEnd = sampleClock + span;
    if (Math.abs(sampleClock - startClock) > 60 || phase(sampleClock) !== session || phase(sampleEnd) !== session) continue;
    const rate = Math.abs(basisPoints(left.close, right.close)) / span;
    if (Number.isFinite(rate)) samples.push(rate);
  }
  const typical = samples.length >= minimumSamples ? median(samples) : 0;
  if (!(typical > 0)) return { reason: 'Typical pace needs 12 comparable windows and a nonzero median move.', samples: samples.length };
  return { typical, span, samples: samples.length, session };
}

// Use market time for the rate, sorted by timestamp so drawing from either
// end reports the same sign. Preview skips the historical search.
export function slopeReading(first, second, period, history) {
  const [start, end] = first.time <= second.time ? [first, second] : [second, first];
  const elapsed = end.time - start.time;
  const daily = period === 'daily';
  const duration = daily ? Math.round(elapsed / dayMS) : elapsed / minuteMS;
  if (!(duration > 0 && start.price > 0 && end.price > 0)) return null;
  const change = basisPoints(start.price, end.price);
  const rate = change / duration;
  if (!Number.isFinite(rate)) return null;
  const unit = daily ? 'bp/day' : 'bp/min';
  const speed = signed(rate, Math.abs(rate) < .1 ? 4 : 2) + ' ' + unit;
  const reference = history && !daily ? intradayReference(history, start.time, end.time, duration) : null;
  const pace = reference?.typical ? rate / reference.typical : null;
  const scale = pace === null ? '' : signed(pace, Math.abs(pace) < .1 ? 2 : 1) + '×';
  const label = scale ? scale + ' · ' + speed : speed;
  const context = pace !== null
    ? ' Typical pace was ' + signed(reference.typical, 4).replace(/^\+/, '') + ' bp/min over ' +
      reference.samples + ' prior ' + reference.span + '-minute windows near the same time of day during ' + reference.session + '.'
    : reference ? ' ' + reference.reason : '';
  const percent = signed(100 * (end.price - start.price) / start.price, 4) + '%';
  return {
    label, standout: Math.abs(pace) >= 3,
    detail: label + ' | ' + percent + ' over ' + duration.toLocaleString('en-US', { maximumFractionDigits: 2, maximumSignificantDigits: 4 }) +
      (daily ? ' days.' : ' min.') + context
  };
}
