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
  const notes=type==='target'?[[0,1400,.07],[.065,2093,.32],[.08,2637,.27],[.1,4186,.2]]:
    [[0,116,.69],[0,123,.69],[0,233,.67]];
  for(const [delay,hz,len] of notes){
    const osc=ctx.createOscillator(), gain=ctx.createGain(), t=ctx.currentTime+delay;
    osc.type=type==='target'?'sine':'sawtooth'; osc.frequency.value=hz;
    gain.gain.setValueAtTime(.0001,t);
    gain.gain.linearRampToValueAtTime(level*(type==='target'?.085:.035),t+.006);
    gain.gain.setValueAtTime(level*.033,t+(type==='target'?.01:len-.06));
    gain.gain.exponentialRampToValueAtTime(.0001,t+len);
    osc.connect(gain).connect(ctx.destination);osc.start(t);osc.stop(t+len);
  }
}
const money=p=>p>0?Number(p.toFixed(4)).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4}):'—';
const fingerprint=v=>v&&[v.token,v.phase,v.effective,v.reference,v.target,v.note].join('/');
export function installPlan(state,audio,eligible){
  const root=document.querySelector('#signalPlan');
  const [label,details,levels,now,button]=root.children;
  let current, last, seq=0, when=0, checked=0, dismissed='', revision=0;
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
    if(!current||current.symbol!==state.symbol||!live()||Date.now()-checked>1500)return reset();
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
export function drawSignalLevels(ctx,v,y,min,max,left,right,top,bottom,position,inset){
  if(!v?.target||v.note||right-left<100||bottom-top<42||!(max>min))return;
  if(position?.symbol===v.symbol&&!v.phase.startsWith('Open'))return;
  const rows=[
    {price:v.effective,color:'#ff907e',text:'STOP',dash:[]},
    {price:v.target,color:'#68ffcf',text:'TAKE PROFIT +1R',dash:[10,5]}
  ].sort((a,b)=>b.price-a.price);
  const clamp=n=>Math.min(bottom-10,Math.max(top+10,n));
  const ys=rows.map(r=>clamp(y(r.price)));
  ys[1]=Math.max(ys[1],ys[0]+21);
  if(ys[1]>bottom-10){ys[1]=bottom-10;ys[0]=ys[1]-21}
  ctx.save();
  ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
  ctx.font='bold 12px system-ui';ctx.textBaseline='middle';ctx.textAlign='left';
  rows.forEach((r,i)=>{
    const py=y(r.price), edge=r.price>max?'↑ ':r.price<min?'↓ ':'';
    const tag=(edge+(v.phase==='Historical'?'REPLAY ':'')+r.text);
    const full=tag+'  '+money(r.price);
    const text=ctx.measureText(full).width+20<right-left?full:tag;
    const width=ctx.measureText(text).width+14;
    let x=left+5;
    if(inset?.offsetWidth){
      const a=inset.getBoundingClientRect(),b=ctx.canvas.getBoundingClientRect();
      if(a.top-b.top<ys[i]+10&&a.bottom-b.top>ys[i]-10&&a.left-b.left<x+width&&a.right-b.left>x)
        x=Math.min(right-width-4,a.right-b.left+6);
    }
    if(!edge){
      ctx.setLineDash(r.dash);
      ctx.strokeStyle=r.color;ctx.lineWidth=2;
      ctx.beginPath();ctx.moveTo(left,py);ctx.lineTo(right,py);ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x+width,ys[i]);ctx.lineTo(x+width+10,py);ctx.stroke();
    }
    ctx.fillStyle=edge?'#0b131d':r.color;ctx.fillRect(x,ys[i]-9,width,18);
    if(edge){ctx.strokeStyle=r.color;ctx.lineWidth=1;ctx.strokeRect(x,ys[i]-9,width,18)}
    ctx.fillStyle=edge?r.color:'#071323';ctx.fillText(text,x+7,ys[i],width-10);
  });
  ctx.restore();
}
