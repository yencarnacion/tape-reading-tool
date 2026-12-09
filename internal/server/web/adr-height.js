// The ADR panel uses the mean completed-session high/low return. Express the
// distance between the two prices on that same scale, in either click order.
export function adrHeightReading(first, second, baseline) {
  const low = Math.min(first.price, second.price);
  const high = Math.max(first.price, second.price);
  if (!Number.isFinite(high) || !(low > 0)) return null;
  if (!baseline) return { label: 'ADR20 loading…', detail: 'Loading 20 completed sessions for this ticker.' };
  if (baseline.status !== 'ready' || !(baseline.adr > 0) || !Number.isFinite(baseline.adr)) {
    const detail = baseline.status === 'insufficient'
      ? `Only ${baseline.completeSessions} of 20 completed sessions are available.`
      : 'A positive 20-session average daily range is unavailable.';
    return { label: 'ADR20 unavailable', detail };
  }
  const range = (high - low) / low;
  const height = range / baseline.adr;
  const value = height > 0 && height < 0.005 ? '<0.01' : height.toFixed(2);
  const label = value + ' ADR';
  return { label, detail: `${label} · Price span ${(range * 100).toFixed(2)}% · ADR20 ${(baseline.adr * 100).toFixed(2)}%.` };
}
