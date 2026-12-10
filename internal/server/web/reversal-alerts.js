const styles = {
  spring: { label: 'Spring', color: '#56b4e9', dy: 1 },
  upthrust: { label: 'Upthrust', color: '#e69f00', dy: -1 }
};

export function drawReversals(ctx, alerts, bars, xAt, priceY, top, bottom) {
  const geometry = [];
  if (!alerts.length || !bars.length) return geometry;
  const indexes = new Map(bars.map((bar, index) => [bar.timeUS, index]));
  const stacks = new Map();
  ctx.save();
  ctx.setLineDash([]);
  ctx.lineWidth = 1.7;
  ctx.strokeStyle = '#091018';
  for (const alert of alerts) {
    const i = indexes.get(alert.minute_us), style = styles[alert.kind];
    if (i === undefined || !style) continue;
    const bar = bars[i], x = xAt(i), dy = style.dy;
    const key = i * 2 + (dy === 1 ? 1 : 0);
    const stack = stacks.get(key) || 0;
    stacks.set(key, stack + 1);
    const tip = priceY(dy === 1 ? bar.low : bar.high) + dy * (3 + stack * 10);
    const y = Math.max(top + 6, Math.min(bottom - 6, tip + dy * 5));
    ctx.beginPath();
    ctx.moveTo(x, y - dy * 5);
    ctx.lineTo(x + 5, y + dy * 4);
    ctx.lineTo(x - 5, y + dy * 4);
    ctx.closePath();
    ctx.fillStyle = style.color;
    ctx.fill();
    ctx.stroke();
    geometry.push({ x, y, alert });
  }
  ctx.restore();
  return geometry;
}

export function reversalDescription(a) {
  const arrow = sign => sign > 0 ? '↑' : sign < 0 ? '↓' : '→';
  const details = [styles[a.kind].label, a.level + ' $' + Number(a.trigger.toFixed(4)),
    a.seconds.toFixed(2) + 's reclaim', '3D ' + arrow(a.three) + ' / 5D ' + arrow(a.five)];
  if (a.volume_ratio) details.push(a.volume_ratio.toFixed(1) + '× volume');
  if (a.print_ratio) details.push(a.print_ratio.toFixed(1) + '× prints');
  if (a.stall) details.push('Stall');
  return details.join(' · ');
}

// Both partials pass through the existing print master gain. Mute applies
// even to a bell already decaying, and silent reconstruction never calls this.
export function ringReversal(audio, delayMS = 0) {
  if (!audio.ready || !audio.enabled || !audio.reversalOutput || audio.context.state !== 'running') return;
  const ctx = audio.context, at = ctx.currentTime + delayMS / 1000;
  for (const [frequency, amplitude, duration] of [[1320, .22, .38], [3470, .055, .16]]) {
    playTone(audio.context, audio.reversalOutput, at, frequency, amplitude, duration);
  }
}

function playTone(ctx, output, at, frequency, amplitude, duration) {
  const carrier = ctx.createOscillator(), envelope = ctx.createGain();
  carrier.frequency.value = frequency;
  envelope.gain.setValueAtTime(.0001, at);
  envelope.gain.exponentialRampToValueAtTime(amplitude, at + .004);
  envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
  carrier.connect(envelope).connect(output);
  carrier.onended = () => { carrier.disconnect(); envelope.disconnect(); };
  carrier.start(at);
  carrier.stop(at + duration);
}

export async function loadImbalancePhone(context) {
  const response = await fetch('/imbalance-phone.wav');
  if (!response.ok) throw new Error('Telephone ring HTTP ' + response.status);
  return context.decodeAudioData(await response.arrayBuffer());
}

function ringPhone(audio, rising, at) {
  if (audio.phoneBuffer) {
    const source = audio.context.createBufferSource();
    source.buffer = audio.phoneBuffer;
    source.playbackRate.value = rising ? 1.04 : .96;
    source.connect(audio.imbalanceOutput);
    source.onended = () => source.disconnect();
    source.start(at);
    return;
  }
  // Retain a telephone trill if the local sample could not be loaded.
  const base = rising ? 940 : 840;
  for (let strike = 0; strike < 10; strike++) {
    const time = at + strike * .055;
    playTone(audio.context, audio.imbalanceOutput, time, base, .32, .065);
    playTone(audio.context, audio.imbalanceOutput, time, base * 2.47, .19, .075);
  }
}

export function ringTradeAlerts(audio, trade, delayMS) {
  if (!audio.ready || !audio.enabled || audio.context.state !== 'running') return;
  if (trade.reversal) ringReversal(audio, delayMS);
  if (trade.imbalance && audio.imbalanceOutput) {
    const at = audio.context.currentTime + delayMS / 1000;
    ringPhone(audio, trade.imbalance.extreme < trade.imbalance.open, at);
  }
}
