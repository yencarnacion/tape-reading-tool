import assert from 'node:assert/strict';
import { drawBarRVOL, minutePaneLayout, minuteRVOL, relativeVolumeColor } from '../internal/server/web/bar-rvol.js';

const open = Date.parse('2026-11-20T09:30:00-05:00') * 1000;
const minute = 60e6;
const candle = (n, volume) => ({timeUS: open + n * minute, volume});
const history = Array.from({length: 19}, (_, i) => candle(i, 100));
assert.deepEqual(minuteRVOL(history), Array(19).fill(null));
const forming = [...history, candle(19, 50)];
assert.equal(minuteRVOL(forming).at(-1), 50 / (1950 / 20), 'the forming minute uses only volume received so far');
const closed = [...history, candle(19, 500)];
const next = [...closed, candle(20, 60)];
assert.deepEqual(minuteRVOL(next).slice(-2), [500 / 120, 60 / 118], 'each candle has a separate ratio and the oldest volume rolls off');
assert.deepEqual(minuteRVOL(next, 20), minuteRVOL(next).slice(20), 'offscreen history seeds the first visible candle');
assert.equal(minuteRVOL([...history, candle(19, 0)]).at(-1), 0);
assert.equal(minuteRVOL(closed.map(bar => ({...bar, volume:0}))).at(-1), null);
const missing = [...history, candle(19, NaN), candle(20, 100)];
assert.deepEqual(minuteRVOL(missing, 19), [null, 1], 'skip a missing volume, count a genuine zero');
assert.deepEqual(minuteRVOL(missing, 20), [1], 'an offscreen missing volume cannot shorten the baseline');
assert.deepEqual(minuteRVOL([...history, candle(1440, 100)]).slice(-1), [1], 'a time gap adds no synthetic bars');
assert.deepEqual([.79, .8, 1.249, 1.25, 3.999, 4].map(relativeVolumeColor),
  ['#f23645', '#2962ff', '#2962ff', '#5b9cf6', '#5b9cf6', '#90bff9']);

for (const height of [280,500,650]) {
  const originalVolume = Math.max(45, Math.min(92, (height - 25 - 20) * .22));
  const original = minutePaneLayout(height,true,false);
  assert.equal(original.volumeHeight, originalVolume);
  assert.equal(original.priceBottom, height - 20 - originalVolume - 8);
  const both = minutePaneLayout(height,true,true);
  assert.ok(both.priceBottom > both.top + 100 && both.volumeBottom < both.rvolTop);
  assert.ok(minutePaneLayout(height,false,true).priceBottom > both.priceBottom);
  assert.equal(minutePaneLayout(height,false,false).priceBottom, height - 20);
}

const rects = [], labels = [], guides = [];
const ctx = new Proxy({}, {
  get(target, key) {
    if (key === 'fillRect') return (...args) => rects.push([target.fillStyle, ...args]);
    if (key === 'fillText') return label => labels.push(label);
    if (key === 'stroke') return () => guides.push(target.strokeStyle);
    return () => {};
  }
});
const pane = {start: 0, xAt: i => 10 + i * 8, bodyWidth: 4, left: 7, right: 300, width: 356, top: 100, bottom: 188};
assert.ok(drawBarRVOL(ctx, next, pane).includes('0.51×'));
assert.deepEqual(guides.slice(-3), ['#787b86','#787b86','#e040fb']);
const columns = rects.filter(([color]) => color === '#90bff9' || color === '#f23645');
assert.deepEqual(columns.map(([color,x,,width]) => [color,x,width]), [['#90bff9',160,4],['#f23645',168,4]],
  'adjacent minute columns use their own candle centers and body widths');
assert.ok(labels.includes('0.51×') && labels.includes('RVOL 1m · 20'));
rects.length = 0;
drawBarRVOL(ctx, next, {...pane,start:20});
assert.deepEqual(rects.filter(([color])=>color === '#f23645').map(row => [row[1],row[3]]), [[8,4]]);
console.log('Passed 20-bar one-minute RVOL formula, forming bars, candle alignment, warmup, colors, and pane layout.');
