import assert from 'node:assert/strict';
import { drawFiveMinuteBoxes, drawFiveMinuteMarks, fiveMinuteBoxAt, fiveMinuteRanges } from '../internal/server/web/five-minute-boxes.js';

const minute = 60_000_000;
const open = Date.parse('2026-11-24T09:30:00-05:00') * 1000;
const bar = (offset, o, h, l, c) => ({ timeUS: open + offset * minute, open: o, high: h, low: l, close: c });
const bars = [
  bar(-1, 99, 101, 98, 100), bar(0, 100, 110, 99, 102), bar(2, 101, 104, 97, 103),
  bar(4, 103, 106, 101, 105), bar(5, 105, 107, 104, 106), bar(6, 106, 106, 101, 102),
  bar(15, 103, 104, 102, 103), bar(24 * 60, 104, 105, 100, 101)
];

assert.deepEqual(fiveMinuteRanges([], 0), []);
const ranges = fiveMinuteRanges(bars, 0);
assert.deepEqual(ranges.map(r => r.fromUS), [-5, 0, 5, 15, 1440].map(m => open + m * minute));
assert.deepEqual(ranges[1], { fromUS: open, first: 1, last: 3, open: 100, high: 110, low: 97, close: 105 });
assert.deepEqual(fiveMinuteRanges(bars, 3), ranges.slice(1), 'retain offscreen OHLC of first visible period');

const through0935 = fiveMinuteRanges(bars.slice(0, 5), 0);
assert.deepEqual(through0935.at(-1), { fromUS: open + 5 * minute, first: 4, last: 4, open: 105, high: 107, low: 104, close: 106 });
assert.deepEqual(ranges[2], { fromUS: open + 5 * minute, first: 4, last: 5, open: 105, high: 107, low: 101, close: 102 });
assert.deepEqual(through0935.slice(0, -1), ranges.slice(0, 2), 'later tape only changes the forming period');

const borders = [], dots = [];
const ctx = {
  save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {}, setLineDash() {},
  moveTo() {}, lineTo() {}, stroke() {},
  strokeRect(x, y) { borders.push({ x, y, weight: this.lineWidth }); },
  arc(x, y) { this.dot = { x, y }; },
  fill() { dots.push({ ...this.dot, fill: this.fillStyle }); }
};
const plot = { start: 3, xAt: i => 5 + 10 * i, step: 10, priceY: p => 120 - p, left: 0, right: 70, top: 0, bottom: 40 };
const boxes = drawFiveMinuteBoxes(ctx, bars, plot);
const hovered = fiveMinuteBoxAt(boxes, { x: 5, y: 15 });
assert.equal(hovered.range.open, 100, 'partly visible box keeps its true open');
assert.equal(fiveMinuteBoxAt(boxes, { x: -1, y: 15 }), null);
assert.equal(fiveMinuteBoxAt(boxes, { x: 5, y: 35 }), null);
assert.equal(fiveMinuteBoxAt(boxes, null), null);
assert.ok(borders.every(b => b.weight === 1));
drawFiveMinuteMarks(ctx, boxes, hovered, plot);
assert.deepEqual(borders.slice(boxes.length), [{ x: hovered.x, y: hovered.highY, weight: 3 }]);
for (const [i, box] of boxes.entries()) {
  const [o, c] = dots.slice(i * 2, i * 2 + 2);
  assert.ok(o.x < c.x && o.x >= plot.left && c.x <= plot.right);
  assert.equal(o.y, plot.priceY(box.range.open));
  assert.equal(c.y, plot.priceY(box.range.close));
  assert.notEqual(o.fill, c.fill, 'open and close stay distinct when prices coincide');
}
