// Last-sale prints only. Snapshots, plan changes and reconnects establish a
// baseline. Every crossing is rechecked against the server before sounding.
export function crossing(v, last, price) {
  if (!v?.target || v.note || !(last>0 && price>0)) return '';
  const side=v.idea.side;
  if ((last-v.effective)*side>0 && (price-v.effective)*side<=0) return 'stop';
  if ((last-v.target)*side<0 && (price-v.target)*side>=0) return 'target';
  return '';
}
function tone(ctx, type, level) {
  if(type==='target')return register(ctx,level);
  const notes=[[0,116,.69],[0,123,.69],[0,233,.67]];
  for(const [delay,hz,len] of notes){
    const osc=ctx.createOscillator(), gain=ctx.createGain(), t=ctx.currentTime+delay;
    osc.type='sawtooth'; osc.frequency.value=hz;
    gain.gain.setValueAtTime(.0001,t);
    gain.gain.linearRampToValueAtTime(level*.035,t+.006);
    gain.gain.setValueAtTime(level*.033,t+len-.06);
    gain.gain.exponentialRampToValueAtTime(.0001,t+len);
    osc.connect(gain).connect(ctx.destination);osc.start(t);osc.stop(t+len);
  }
}
// One impact sequence, with a shared time origin for the latch and hammer.
// Render once per context so subsequent crossings need only one source node.
const registers=new WeakMap();
function register(ctx,level){
  let buffer=registers.get(ctx);
  if(!buffer){
    const rate=ctx.sampleRate;
    buffer=ctx.createBuffer(1,Math.ceil(rate*1.24),rate);
    const wave=buffer.getChannelData(0);
    let seed=731;
    function impact(at,hz,amplitude,decay,noise=false){
      const start=Math.round(at*rate), end=Math.min(wave.length,start+Math.ceil(7*decay*rate));
      const fall=Math.exp(-1/(rate*decay)),step=2*Math.PI*hz/rate;
      let low=0;
      for(let i=start;i<end;i++){
        let sample;
        if(noise){
          seed=(Math.imul(1664525,seed)+1013904223)>>>0;
          const white=seed/2147483648-1;
          low+=Math.min(1,step)*(white-low);
          sample=low;
        }else sample=Math.sin((i-start)*step);
        wave[i]+=amplitude*sample*Math.min(1,(i-start)/(rate*.00065),(end-i)/(rate*.015));
        amplitude*=fall;
      }
    }
    // Heavy key bottoming out, followed by the pawl skating over its teeth.
    impact(0,215,.125,.023);
    impact(.002,487,.081,.014);
    impact(0,4200,.18,.009,true);
    impact(.031,865,.048,.011);
    for(const at of [.052,.074,.093,.109,.123]){
      impact(at,3300,.116,.004,true);
      impact(at,1360,.039,.006);
    }
    // Drawer release and the second, hollow knock of the sliding tray.
    for(const at of [.136,.274]){
      impact(at,285,.083,.022);
      impact(at,634,.048,.016);
      impact(at,2350,.135,.015,true);
    }
    // A single brass bell. Near-coincident modes beat as the higher ones fade.
    impact(.174,5900,.17,.005,true);
    for(const [hz,gain,tau] of [[1618,.085,.201],[1622.6,.043,.166],
      [3029,.046,.112],[4307,.026,.069],[5982,.014,.038]]){
      impact(.175,hz,gain,tau);
    }
    // Loose change bounces against the drawer, well below the struck bell.
    for(const [at,hz,a] of [[.33,3471,.024],[.386,2749,.021],[.421,3544,.016],
      [.492,3962,.013],[.514,2808,.012],[.575,3723,.008]]){
      impact(at,hz,a,.024);
      impact(at,hz*1.47,a*.65,.014);
      impact(at,5300,a*2,.006,true);
    }
    registers.set(ctx,buffer);
  }
  const source=ctx.createBufferSource(),gain=ctx.createGain();
  source.buffer=buffer;
  gain.gain.setValueAtTime(level,ctx.currentTime);
  source.connect(gain).connect(ctx.destination);
  source.start();
}
const money=p=>p>0?Number(p.toFixed(4)).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4}):'—';
const fingerprint=v=>v&&[v.token,v.phase,v.effective,v.reference,v.target,v.note].join('/');
export function installPlan(state,audio,eligible){
  const root=document.querySelector('#signalPlan');
  const [label,details,levels,now,button]=root.children;
  let current, last, seq=0, when=0, checked=0, dismissed='', revision=0;
  const hasTarget=v=>state.stopDrafts?.symbol===v.symbol &&
    state.stopDrafts.generation===state.streamGeneration && performance.now()-state.stopDrafts.received<1500 &&
    state.stopDrafts.prices?.targets?.[v.idea?.side===-1?'short':'long'];
  function reset(){last=undefined;when=Date.now();seq=Number.MAX_SAFE_INTEGER}
  function overlay(v){
    if(fingerprint(state.signalView)!==fingerprint(v)){
      state.signalView=v;state.dirtyChart=state.dirtyReplayChart=true;
    }
  }
  function hide(){root.hidden=true;current=null;overlay(null);reset()}
  const live=()=>['live','massive'].includes(state.status?.mode)&&state.status.connected&&!state.rewind.active&&!state.pendingReplayReset;
  async function read(){
    const res=await fetch('/api/desk-plan',{headers:{'X-Desk':'preview'},cache:'no-store',signal:AbortSignal.timeout(1100)});
    if(!res.ok)throw Error('plan unavailable');
    return res.json();
  }
  function scale(v,last){
    const open=v.phase.startsWith('Open');
    const marks=[[ 'STOP',v.effective],[open?'FILL':'ENTRY REF',v.reference],['+1R',v.target]].sort((a,b)=>b[1]-a[1]);
    const hi=Math.max(marks[0][1],last||0),lo=Math.min(marks[2][1],last||Infinity);
    const pos=p=>(6+88*(hi-p)/(hi-lo))+'%';
    marks.forEach(([name,p],i)=>{
      const cell=levels.children[i];cell.textContent=name+' '+money(p);
      cell.dataset.kind=name;levels.children[i+3].style.top=pos(p);
      levels.children[i+3].dataset.kind=name;
    });
    levels.lastElementChild.hidden=!last;
    if(last)levels.lastElementChild.style.top=pos(last);
  }
  function display(v){
    overlay(v);
    const p=v.idea,open=v.phase.startsWith('Open'), priced=v.target>0&&!v.note;
    label.textContent=[v.symbol,p?.side===1?'LONG':p?'SHORT':'',p?.setup,p?.rank?p.rank+'/10':'',v.phase].filter(Boolean).join(' · ');
    button.hidden=open||v.phase==='Submitted'||v.phase==='Closed';
    const rounded=p&&(p.side===1?Math.floor(p.stop*100+1e-7):Math.ceil(p.stop*100-1e-7))/100;
    const stage=p&&(p.basis==='edge'?'Forming watch':p.basis==='next'?'Trigger · next print':'Trigger print')+
      ' · Signal stop '+money(p.stop)+' / +1R '+money(2*p.entry-p.stop);
    details.textContent=stage?stage+(!priced?'':open?' · initial risk':v.effective!==rounded?' · edited':Math.abs(rounded-p.stop)>.000001?' · rounded':''):v.note;
    levels.hidden=!priced;
    if(!priced){now.textContent=(p?v.note+' · ':'')+'Alerts paused';return}
    scale(v,last);
    const delta=(last-v.reference)*p.side;
    now.textContent=!last?'Awaiting live print':('Last '+money(last)+'\n'+(delta?money(Math.abs(delta)):'0.00')+(delta===0?' flat':delta>0?' favorable/share':' adverse/share')+
       ((last-v.effective)*p.side<=0?' · At/past stop':(last-v.target)*p.side>=0?' · At/past +1R':''));
  }
  async function poll(){
    const rev=revision;
    try{
      if(state.status?.mode==='replay'&&!state.rewind.active){
        if(Date.now()-checked>1600)hide();return;
      }
      if(!state.symbol||!['live','massive'].includes(state.status?.mode)||state.rewind.active)return hide();
      const v=await read();
      if(rev!==revision)return;
      if(!v||v.symbol!==state.symbol||dismissed===v.token)return hide();
      // A manual edit supersedes the old signal. Keep the amber draft and
      // broker stop, and retire the signal target and threshold sounds.
      if(hasTarget(v)||v.phase==='Manual stop'||(!v.idea&&state.stopDrafts?.symbol===v.symbol))return hide();
      if(!live()||fingerprint(v)!==fingerprint(current)||Date.now()-checked>1500)reset();
      current=v;checked=Date.now();root.hidden=false;display(v);
      if(!live()){now.textContent='Feed offline · Alerts paused';overlay(null)}
    }catch{hide()}finally{setTimeout(poll,current?350:600)}
  }
  button.onclick=async()=>{
    if(!current||button.hidden)return;
    dismissed=current.token;revision++;hide();
    try{
      const r=await fetch('/api/desk-plan',{method:'POST',headers:{'X-Desk':'preview','X-Dismiss-Plan':dismissed}});
      if(r.status===409){dismissed="";return}
      if(!r.ok)throw Error();
    }catch{if(!current){label.textContent='Dismissal unconfirmed · check YTT stop';details.textContent=now.textContent='';levels.hidden=button.hidden=true;root.hidden=false}}
  };
  async function alert(v,kind,t){
    const key='signal-touch/'+(v.phase.startsWith('Open')?'open':'preview')+'/'+kind;
    const canPlay=()=>audio.enabled&&audio.ready&&audio.context?.state==='running'&&state.settings?.audio?.masterVolume>0;
    if(!canPlay())return;
    try{
      await navigator.locks.request(key,async()=>{
        if(localStorage.getItem(key)===v.token||fingerprint(await read())!==fingerprint(v))return;
        if(!canPlay()||!live()||fingerprint(current)!==fingerprint(v)||Date.now()-t>2000||state.symbol!==v.symbol)return;
        localStorage.setItem(key,v.token);
        tone(audio.context,kind,state.settings.audio.masterVolume);
      });
    }catch{/* No shared claim or no confirmed plan. Stay silent. */}
  }
  poll();
  return {reset,hide,history(c){
    const p=c.review;
    if(!p||state.rewind.active||!c.attached||c.symbol!==state.symbol||c.generation!==state.streamGeneration||c.state!=='paused'||c.controller_id!=='signals-review')return hide();
    checked=Date.now();root.hidden=false;button.hidden=true;
    const v={symbol:c.symbol,phase:'Historical',token:String(c.target_us),reference:p.entry,effective:p.stop,target:2*p.entry-p.stop};
    overlay(v);label.textContent='REPLAY · '+c.symbol+(p.side===1?' LONG':' SHORT');
    details.textContent='Historical decision · no orders';now.textContent='Alerts paused';
    levels.hidden=false;scale(v,null);
  },prints(trades){
    if(!current||current.symbol!==state.symbol||hasTarget(current)||!live()||Date.now()-checked>1500)return reset();
    for(const trade of trades){
      const t=Number(trade.t),price=Number(trade.p),age=Date.now()-t;
      if(!eligible(trade)||!Number.isFinite(t)||!(price>0)||t<when||(t===when&&!(trade.s>seq))||(seq!==Number.MAX_SAFE_INTEGER&&trade.s<=seq)||age>2000||age< -250)continue;
      const kind=crossing(current,last,price);last=price;when=t;seq=trade.s;
      if(kind)void alert(current,kind,t);
    }
  }};
}

// Price geometry belongs to the chart. Shift labels, never the underlying
// levels. A price outside the viewport only gets an arrow, never a fake line.
export function drawSignalLevels(ctx,v,y,min,max,left,right,top,bottom,position,inset,drafts){
  if(right-left<100||bottom-top<42||!(max>min))return;
  const rows=[];
  const badge=mode=>({demo:'DEMO ',shadow:'SHADOW ',simulation:'SIM '})[mode]||'';
  const explicit=drafts?.targets?.[v?.idea?.side===-1?'short':'long'];
  if(v?.target&&!v.note && !explicit && (position?.symbol!==v.symbol || v.phase.startsWith('Open'))){
    rows.push({price:v.effective,color:'#ff907e',text:'STOP',dash:[]},
      {price:v.target,color:'#68ffcf',text:'TAKE PROFIT +1R',dash:[10,5]});
  }
  // Display-only. Drafts never participate in signal crossings, targets or fills.
  for(const [key,label] of [['edit','EDIT'],['long','LONG'],['short','SHORT']]){
    const price=drafts?.[key];
    if(!Number.isFinite(price)||price<=0||price===Number(position?.stop)||
       rows.some(r=>r.price===price && r.text!=='TAKE PROFIT +1R')) continue;
    const mode=badge(drafts.mode);
    rows.push({price,color:'#ffce74',text:mode+label+' STOP DRAFT',width:3,dash:[]});
  }
  // A local target is never a broker order or a Signals +1R alert. Pair
  // the color with a distinct dash, state, side and execution quote.
  for(const side of ['long','short']){
    const t=drafts?.targets?.[side];
    if(!Number.isFinite(t?.price)||t.price<=0)continue;
    const condition=side==='long'?'BID ≥':'ASK ≤';
    const state=({DRAFT:'DRAFT',PENDING:'PENDING',ACTIVE:'ACTIVE',PAUSED:'PAUSED',
      WAITING_QUOTE:'WAITING',REVIEW:'REVIEW'})[t.state];
    if(!state)continue;
    const paused=['REVIEW','PAUSED','WAITING_QUOTE'].includes(t.state);
    rows.push({price:t.price,color:paused?'#d7c6ff':'#61f4bc',
      text:badge(drafts.mode)+side.toUpperCase()+' TAKE PROFIT · '+state+' · '+condition,
      width:3,dash:[15,6]});
  }
  // While editing, lay out the broker labels and the draft together. The
  // two prices may be just a cent apart, especially on a small tick chart.
  const includePosition=!!(drafts&&position);
  if(includePosition){
    const average=Number(position.average_cost),stop=Number(position.stop);
    const mode=badge(position.source_mode);
    if(average>0)rows.push({price:average,color:'#58c8e8',text:mode+'AVG',dash:[],suffix:' · '+Math.abs(position.shares)+' SH'});
    if(stop>0&&!rows.some(r=>r.price===stop&&r.text==='STOP'))
      rows.push({price:stop,color:'#ff6b76',text:mode+'STOP',dash:[5,4]});
  }
  if(!rows.length)return;
  rows.sort((a,b)=>b.price-a.price);
  const clamp=n=>Math.min(bottom-10,Math.max(top+10,n));
  const ys=rows.map(r=>clamp(y(r.price)));
  const gap=Math.min(21,(bottom-top-20)/Math.max(1,rows.length-1));
  for(let i=1;i<ys.length;i++)ys[i]=Math.max(ys[i],ys[i-1]+gap);
  ys[ys.length-1]=Math.min(ys.at(-1),bottom-10);
  for(let i=ys.length-2;i>=0;i--)ys[i]=Math.min(ys[i],ys[i+1]-gap);
  ctx.save();
  ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
  ctx.font='bold 12px system-ui';ctx.textBaseline='middle';ctx.textAlign='left';
  const labels=rows.map((r,i)=>{
    const py=y(r.price), edge=r.price>max?'↑ ':r.price<min?'↓ ':'';
    const tag=(edge+(v?.phase==='Historical'?'REPLAY ':'')+r.text);
    const full=tag+'  '+money(r.price)+(r.suffix||'');
    const text=ctx.measureText(full).width+20<right-left ? full : tag.replace(' STOP DRAFT',' DRAFT')+' '+money(r.price);
    const width=Math.min(right-left-10,ctx.measureText(text).width+14);
    // The minute chart's pivot labels occupy the far left. Leave them
    // room when possible, without moving the horizontal price level.
    let x=left+(inset && drafts && right-left-width>132 ? 115 : 5);
    if(inset?.offsetWidth){
      const a=inset.getBoundingClientRect(),b=ctx.canvas.getBoundingClientRect();
      if(a.top-b.top<ys[i]+10&&a.bottom-b.top>ys[i]-10&&a.left-b.left<x+width&&a.right-b.left>x)
        x=Math.min(right-width-4,a.right-b.left+6);
    }
    if(!edge){
      ctx.setLineDash(r.dash);
      ctx.beginPath();ctx.moveTo(left,py);ctx.lineTo(right,py);
      if(r.width===3){ctx.strokeStyle='#071323';ctx.lineWidth=5;ctx.stroke()}
      ctx.strokeStyle=r.color;ctx.lineWidth=r.width||2;ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x+width,ys[i]);ctx.lineTo(x+width+10,py);ctx.stroke();
    }
    return {x,width,edge,text};
  });
  // Paint all text last. A nearby broker line cannot cross the draft price.
  labels.forEach(({x,width,edge,text},i)=>{
    const r=rows[i];
    ctx.fillStyle=edge?'#0b131d':r.color;ctx.fillRect(x,ys[i]-9,width,18);
    if(edge){ctx.strokeStyle=r.color;ctx.lineWidth=1;ctx.strokeRect(x,ys[i]-9,width,18)}
    ctx.fillStyle=edge?r.color:'#071323';ctx.fillText(text,x+7,ys[i],width-10);
  });
  ctx.restore();
  return includePosition;
}
