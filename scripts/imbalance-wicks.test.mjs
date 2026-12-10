import assert from 'node:assert/strict';
import {drawImbalanceWicks, rememberWick} from '../internal/server/web/imbalance-wicks.js';
import {ringTradeAlerts} from '../internal/server/web/reversal-alerts.js';

const wicks = new Map();
const bullish = {minute_us: 60e6, open: 51, extreme: 50.95};
const bearish = {minute_us: 120e6, open: 50, extreme: 50.08};
for (const wick of [bullish, bearish, bullish]) rememberWick(wicks, wick);
const strokes = [], badges = [], signs = [];
const canvas = {
  save() {}, restore() {}, rect() {}, clip() {}, setLineDash() {}, closePath() {},
  beginPath() { this.path = []; },
  moveTo(x, y) { this.path.push([x, y]); },
  lineTo(x, y) { this.path.push([x, y]); },
  arc(x, y, radius) { this.path.push([x, y, radius]); },
  stroke() { strokes.push([this.lineWidth, this.strokeStyle, this.path]); },
  fill() { badges.push([this.fillStyle, this.path]); },
  fillRect(...rect) { signs.push(rect); }
};
const bars = [{timeUS: 60e6, open: 51, close: 48, low: 48}, {timeUS: 120e6, open: 50, close: 54, high: 54}, {timeUS: 180e6}];
const plot = {left: 0, right: 100, top: 0, bottom: 100};
const priceY = p => 100 - p;
drawImbalanceWicks(canvas, wicks, bars, i => 24 + i * 32, priceY, plot);
assert.deepEqual(strokes.filter(([width]) => width === 5), [
  [5, '#fff23a', [[24, 49], [24, 100 - 50.95]]],
  [5, '#a25bff', [[56, 50], [56, 100 - 50.08]]]
]);
assert.deepEqual(badges, [
  ['#fff23a', [[24, 65, 7]]],
  ['#a25bff', [[56, 25], [64, 33], [56, 41], [48, 33]]]
]);
assert.deepEqual(signs, [[20, 63.75, 8, 2.5], [22.75, 61, 2.5, 8], [52, 31.75, 8, 2.5]]);
badges.length = 0;
drawImbalanceWicks(canvas, wicks, bars.slice(0, 1), () => 24, priceY, plot, [
  {x: 24, y: 63, alert: {kind: 'spring', minute_us: 60e6}}
]);
assert.deepEqual(badges[0][1], [[24, 78, 7]], 'clear the existing spring arrow');

const tones = [], rings = [], master = {}, phoneBuffer = {};
const context = {
  state: 'running', currentTime: 2,
  createBufferSource() {
    return {
      playbackRate: {}, connect(target) { assert.equal(target, master); },
      start(at) { assert.equal(this.buffer, phoneBuffer); rings.push([this.playbackRate.value,at]); }
    };
  },
  createGain() {
    return {
      gain: {setValueAtTime() {}, exponentialRampToValueAtTime() {}},
      connect(target) { assert.equal(target, master); return target; }
    };
  },
  createOscillator() {
    return {
      frequency: {}, connect(envelope) { return envelope; },
      start(at) { tones.push([this.frequency.value, at]); }, stop() {}
    };
  }
};
const audio = {context, reversalOutput: master, imbalanceOutput: master, phoneBuffer, enabled: true, ready: true};
for (const [wick, rate] of [[bullish, 1.04], [bearish, .96]]) {
  tones.length = rings.length = 0;
  ringTradeAlerts(audio, {reversal: {}, imbalance: wick}, 50);
  assert.deepEqual(tones, [[1320, 2.05], [3470, 2.05]]);
  assert.deepEqual(rings, [[rate, 2.05]]);
}
for (const [triangles, wicks] of [[true, false], [false, true], [false, false]]) {
  tones.length = rings.length = 0;
  audio.reversalOutput = triangles ? master : null;
  audio.imbalanceOutput = wicks ? master : null;
  ringTradeAlerts(audio, {reversal: {}, imbalance: bullish}, 0);
  assert.equal(tones.length, triangles ? 2 : 0);
  assert.equal(rings.length, wicks ? 1 : 0);
}
audio.reversalOutput = audio.imbalanceOutput = master;
audio.enabled = false;
tones.length = rings.length = 0;
ringTradeAlerts(audio, {reversal: {}, imbalance: bullish}, 0);
assert.deepEqual(tones, []);
assert.deepEqual(rings, []);
audio.enabled = true;
audio.phoneBuffer = null;
ringTradeAlerts(audio, {imbalance: bearish}, 0);
assert.equal(tones.length, 20);
console.log('Fixed wick prices, thick strokes, signed badges, spring separation, telephone ring, and mute passed.');
