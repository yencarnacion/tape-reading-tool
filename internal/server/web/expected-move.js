// One request per selected symbol and clock, shared by the chart and ADR panel.
export class ExpectedMoveSource {
  constructor(onChange, request = fetch) {
    this.onChange = onChange; this.request = request;
    this.key = ''; this.value = null; this.next = 0; this.clock = 0;
  }
  sync(symbol, mode, generation, date, us, enabled, now) {
    const replay = mode === 'replay' || mode === 'render';
    const key = enabled && symbol && date && (replay || mode === 'live' || mode === 'massive')
      ? [symbol, mode, generation, date].join('|') : '';
    if (key !== this.key || (replay && us < this.clock)) {
      this.pending?.abort(); this.pending = null;
      this.key = key; this.value = null; this.next = 0; this.onChange();
    }
    this.clock = us;
    const time = replay ? us/1000 : now;
    if (!key || this.pending || time < this.next || (replay && !us)) return;
    this.next = time + (replay ? 5000 : 15000);
    const pending = new AbortController(); this.pending = pending;
    const query = new URLSearchParams({symbol});
    if (replay) query.set('through_us', String(Math.floor(us)));
    this.request('/api/panel-data/expected-move?' + query, {signal:pending.signal})
      .then(async response => {
        if (!response.ok) throw Error('expected move unavailable');
        const data = await response.json();
        if (pending !== this.pending) return;
        this.value = data.symbol === symbol && (!data.date || data.date === date) ? data : null;
      }).catch(() => {
        if (pending === this.pending) this.value = {symbol,status:'unavailable',opening:this.value?.opening};
      }).finally(() => {
        if (pending === this.pending) {this.pending = null; this.onChange();}
      });
  }
}

const clock = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const price = n => Number(n).toFixed(2);
const states = {no_0dte:'No expiry today', unreliable:'Quotes unreliable', not_recorded:'No recorded quote',
  closed:'Session closed', not_configured:'Server not configured', provider_unavailable:'OPRA unavailable',
  stale:'Stale',calendar_unavailable:'Calendar unavailable',offline:'Offline',unavailable:'Server unavailable',
  budget_limit:'History budget reached',pending:'Waiting',insufficient_strikes:'Insufficient strikes',archive_unavailable:'Archive unavailable'};
export function remainingText(data) {
  const r=data?.remaining;
  if (data?.status==='ok' && r) return '±$'+price(r.dollars)+' ('+price(r.percent)+'%) · $'+price(r.low)+'–$'+price(r.high)+' · '+clock.format(new Date(r.quote_at))+' ET';
  return (states[data?.status] || 'Waiting')+(data?.last_good?' · Last '+clock.format(new Date(data.last_good))+' ET':'');
}
export function openingText(data) {
  const o=data?.opening;
  return o ? '0DTE open '+price(o.low)+'–'+price(o.high) : '0DTE open · '+(states[data?.opening_status] || states[data?.status] || 'Unrecorded');
}
export function drawOpening(ctx,range,bars,xAt,yAt,left,right,top,bottom) {
  if (!range || !bars.length) return;
  const observed = Date.parse(range.quote_at)*1000;
  const first = bars.findIndex(b => b.timeUS + 60e6 > observed);
  if (first<0) return;
  const start = Math.max(left,xAt(first));
  ctx.save(); ctx.strokeStyle='#c998ff';ctx.fillStyle='#c998ff';ctx.font='10px ui-monospace,monospace';
  ctx.textAlign='right';ctx.textBaseline='middle';ctx.setLineDash([5,4]);
  for (const [label,value] of [['EM high',range.high],['EM low',range.low]]) {
    const y = yAt(value);
    if (y<top || y>bottom) {
      let edge = y<top ? top+7 : bottom-7;
      if (label==='EM low' && y<top && yAt(range.high)<top) edge+=13;
      if (label==='EM high' && y>bottom && yAt(range.low)>bottom) edge-=13;
      ctx.fillText((y<top?'↑ ':'↓ ')+label+' '+price(value),right-3,edge);
      continue;
    }
    ctx.beginPath();ctx.moveTo(start,y);ctx.lineTo(right,y);ctx.stroke();
    ctx.fillText(label+' '+price(value),right-3,Math.min(bottom-6,Math.max(top+6,y-7)));
  }
  ctx.restore();
}
