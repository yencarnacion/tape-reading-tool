// Run with Playwright on NODE_PATH. Mock every URL, socket and audio node.
const {chromium}=require("playwright"),assert=require("node:assert/strict"),fs=require("fs"),path=require("path");
(async()=>{
const browser=await chromium.launch({channel:"chrome",headless:true,args:["--mute-audio","--disable-background-networking"]});
try{
const page=await browser.newPage({viewport:{width:1280,height:650}});
const errors=[];page.on("pageerror",e=>errors.push(e.message));
let position={available:true};
let plan={token:"preview",symbol:"TEST",phase:"Signals only",idea:{side:-1,setup:"Fashionably Late",rank:8,stop:273.3721,entry:273.1456,basis:"next"},effective:273.38,reference:273.1456,target:272.9112};
await page.route("**/*",async r=>{
 const u=new URL(r.request().url());
 if(u.hostname!=="127.0.0.1")return r.abort();
 if(u.pathname==="/api/trading-position")return r.fulfill({json:position});
 if(u.pathname==="/api/desk-plan"){
  if(r.request().method()==="POST")plan=null;
  return r.fulfill({contentType:"application/json",body:JSON.stringify(plan)});
 }
 const f=path.join("internal/server/web",u.pathname==="/"?"index.html":u.pathname);
 if(!fs.existsSync(f)||!fs.statSync(f).isFile())return r.fulfill({json:{}});
 return r.fulfill({path:f});
});
await page.addInitScript(()=>{
 window.notes=[];
 window.labels=[];
 window.draftLines=[];
 window.profitLines=[];
 const stroke=CanvasRenderingContext2D.prototype.stroke;
 CanvasRenderingContext2D.prototype.stroke=function(...args){
   if(this.strokeStyle==="#ffce74" && this.lineWidth>=3 && !this.getLineDash().length)draftLines.push(this.canvas.id);
   if(this.strokeStyle==="#61f4bc" && this.lineWidth===3 && this.getLineDash().join(",")==="15,6")profitLines.push(this.canvas.id);
   return stroke.call(this,...args);
 };
 const original=CanvasRenderingContext2D.prototype.fillText;
 CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...rest){
   if(/TAKE PROFIT|^STOP |STOP DRAFT|^AVG /.test(text))labels.push({id:this.canvas.id,text,x,y});
   return original.call(this,text,x,y,...rest);
 };
 const node=()=>({connect:x=>x,disconnect(){},gain:{setTargetAtTime(){},setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}},port:{postMessage(){}}});
 window.AudioContext=class{state='running';currentTime=1;audioWorklet={addModule:async()=>{}};sampleRate=48000;
 createBuffer(channels,length,sampleRate){return new AudioBuffer({numberOfChannels:channels,length,sampleRate})}
 createBufferSource(){return {...node(),start(){
   const a=this.buffer.getChannelData(0);
   const peak=(start,end)=>a.slice(start*48000,end*48000).reduce((m,v)=>Math.max(m,Math.abs(v)),0);
   notes.push(peak(0,.05)>.05&&peak(.17,.24)>.08&&peak(.45,.55)>.01&&peak(1,1.24)<.005&&peak(0,1.24)<.5?'register':'invalid');
 }}}
 createGain=node;async resume(){} createOscillator(){return {...node(),frequency:{},start(){notes.push(this.frequency.value)},stop(){}}}};
 window.AudioWorkletNode=class{constructor(){return node()}};
 window.WebSocket=class {static OPEN=1;readyState=1;constructor(){window.sock=this}send(){} close(){}};
 window.push=m=>window.sock.onmessage({data:JSON.stringify(m)});
});
await page.goto("http://127.0.0.1:8097/");
await page.waitForFunction(()=>window.sock?.onmessage!=null);
const snapshot=()=>page.evaluate(mode=>push({type:"snapshot",market_chart:true,xtra:true,snapshot:{symbol:"TEST",quote:{},history:[],status:{mode,state:"live",connected:true},trades:Array.from({length:1200},(_,i)=>{
const t=Date.now()-(1200-i)*5000;return {s:i+1,t,r:t*1000,p:273.15+.30*Math.sin(i/54)+.035*Math.sin(i/2),z:60+i%150,d:i%3?1:-1,c:1}
})}}),process.env.TEST_FEED||"massive");
await snapshot();
const strip=page.locator("#signalPlan");
await strip.waitFor({timeout:3000});
await page.waitForTimeout(50);
await page.evaluate(()=>push({type:"trades",symbol:"TEST",trades:[{s:1201,t:Date.now(),p:273.1111,z:50,r:Date.now()*1000,d:-1}]}));
await page.waitForTimeout(450);
for(const width of [1280,1920,1440]){
 await page.setViewportSize({width,height:width===1280?650:900});
 const text=await strip.innerText();
 assert.match(text,/273.1111/);assert.match(text,/SHORT/);
 const measured=await strip.evaluate(el=>[el.offsetHeight,document.querySelector('#app').offsetTop,el.scrollWidth,el.clientWidth,...[...el.children].map(n=>n.scrollHeight-n.clientHeight)]);
 console.log(width,text.replaceAll("\n"," "),measured);
 assert(measured[0]<=measured[1]&&measured[2]<=measured[3]);
 if(process.env.PREVIEW_DIR&&width===1280)await page.screenshot({path:process.env.PREVIEW_DIR+"/short.png",clip:{x:0,y:0,width,height:650}});
}
await page.locator("#soundButton").click({timeout:2000});
await page.waitForTimeout(120);
const prints=async(prices,delay=0)=>{
 await page.evaluate(({prices,delay})=>{let t=Date.now()-delay;window.nn=window.nn||1201;push({type:'trades',symbol:'TEST',trades:prices.map(p=>({s:++nn,t,p,r:t*1000,z:60,d:1}))})},{prices,delay});
 await page.waitForTimeout(180);
};
await prints([273.5],5000);
await prints([273.1111,272.9112,273.45,273.1,272.8]);
assert.deepEqual(await page.evaluate(()=>notes),['register',116,123,233]);
await prints([273.52,272.7]);
assert.equal(await page.evaluate(()=>notes.length),4);
plan={...plan,token:"long",phase:"YTT draft",idea:{...plan.idea,side:1,stop:272.89,setup:"Backside"},effective:273.04,target:273.2512};
await page.waitForTimeout(620);
await prints([273.14]);
await page.waitForTimeout(350);
if(process.env.PREVIEW_DIR)await page.screenshot({path:process.env.PREVIEW_DIR+"/long.png"});
await page.evaluate(()=>{document.getElementById("dayContext").style.display="none";labels.length=0});
await page.setViewportSize({width:1280,height:650});
await page.waitForTimeout(300);
const badges=await page.evaluate(()=>labels.slice(-4));
console.log(badges);
for(const name of ["STOP","TAKE PROFIT"])assert(badges.some(b=>b.text.includes(name)&&b.x<90));
if(process.env.PREVIEW_DIR)await page.screenshot({path:process.env.PREVIEW_DIR+"/left.png"});
await prints([273.2512,273.04]);
assert.equal(await page.evaluate(()=>notes.length),8);
await page.locator("#soundButton").click();
plan={...plan,token:"muted"};await page.waitForTimeout(500);await prints([273.15,273.9,272.7]);
assert.equal(await page.evaluate(()=>notes.length),8);
plan={...plan,phase:"YTT draft",note:"Stop missing or on wrong side"};
await page.waitForTimeout(600);assert.match(await strip.innerText(),/Alerts paused/);
if(process.env.PREVIEW_DIR)await strip.screenshot({path:process.env.PREVIEW_DIR+"/paused.png"});
const signalReference=plan;
await page.getByRole("button",{name:"Dismiss plan"}).click();
await strip.waitFor({state:"hidden"});assert.equal(plan,null);
plan={...signalReference,phase:"Manual stop",token:"manual",target:0,note:"Signal levels paused"};
position={available:true,draft_symbol:"TEST",draft_stops:{long:273.05,short:273.31}};
await page.evaluate(()=>labels.length=0);
await page.waitForFunction(()=>labels.some(x=>x.text.includes("LONG STOP DRAFT"))&&labels.some(x=>x.text.includes("SHORT STOP DRAFT")),null,{timeout:3500});
const charts=await page.evaluate(()=>Array.from(new Set(labels.filter(x=>x.text.includes("DRAFT")).map(x=>x.id))));
assert.equal(charts.length,2,JSON.stringify(charts));
console.log("Draft stops on",charts);
await page.waitForTimeout(650);
assert(await strip.isHidden());
assert(!await page.evaluate(()=>labels.some(x=>x.text.includes("TAKE PROFIT"))));
if(process.env.PREVIEW_DIR)await page.screenshot({path:process.env.PREVIEW_DIR+"/draft.png"});
// A disarmed demo can supply just manual levels, without a position or a signal.
plan=null;
position={available:true,source_mode:"demo",draft_symbol:"TEST",draft_stops:{long:270.04,short:273.17}};
await page.evaluate(()=>{labels.length=0;draftLines.length=0});
await page.waitForFunction(ids=>ids.every(id=>draftLines.includes(id) &&
 labels.some(x=>x.id===id && x.text.startsWith("DEMO SHORT STOP DRAFT") && x.text.includes("273.17")) &&
 labels.some(x=>x.id===id && x.text.includes("↓ DEMO LONG STOP DRAFT") && x.text.includes("270.04"))),charts,{timeout:3000});
if(process.env.PREVIEW_DIR)await page.screenshot({path:process.env.PREVIEW_DIR+"/demo-draft.png"});
position.draft_stops.short=273.18;
await page.waitForFunction(ids=>ids.every(id=>labels.some(x=>x.id===id && x.text.includes("DEMO SHORT STOP DRAFT") && x.text.includes("273.18"))),charts,{timeout:3000});
assert(await strip.isHidden());
await page.evaluate(()=>labels.length=0);
position={available:true,source_mode:"demo",draft_symbol:"TEST",take_profits:{short:{price:273.13,state:"DRAFT"},long:{price:279.25,state:"DRAFT"}}};
await page.waitForFunction(ids=>ids.every(id=>profitLines.includes(id) &&
 labels.some(x=>x.id===id && x.text.includes("DEMO SHORT TAKE PROFIT · DRAFT · ASK ≤") && x.text.includes("273.13")) &&
 labels.some(x=>x.id===id && x.text.includes("↑ DEMO LONG TAKE PROFIT") && x.text.includes("279.25"))),charts,{timeout:3000});
position.take_profits.short.state="PAUSED";
await page.waitForFunction(ids=>ids.every(id=>labels.some(x=>x.id===id && x.text.includes("SHORT TAKE PROFIT · PAUSED"))),charts,{timeout:2500});
await page.evaluate(()=>{labels.length=0;profitLines.length=0});
position={available:true,symbol:"TEST",shares:10,average_cost:273.20,stop:273.07,draft_symbol:"TEST",draft_stops:{edit:273.08},take_profits:{long:{price:273.21,state:"ACTIVE"}}};
await page.waitForFunction(()=>labels.some(x=>x.text.includes("EDIT STOP DRAFT") && x.text.includes("273.08")),null,{timeout:2500});
await page.waitForFunction(()=>new Set(labels.filter(x=>x.text.includes("EDIT STOP DRAFT")).map(x=>x.id)).size===2);
for(const chart of charts){
 const stamps=await page.evaluate(id=>labels.filter(x=>x.id===id),chart);
 const draft=stamps.find(x=>x.text.includes("EDIT STOP DRAFT"));
 const active=stamps.find(x=>x.text.startsWith("STOP ")&&x.text.includes("273.07"));
 assert(active && Math.abs(draft.y-active.y)>=17,JSON.stringify(stamps));
 const entry=stamps.find(x=>x.text.startsWith("AVG "));
 const tp=stamps.find(x=>x.text.includes("LONG TAKE PROFIT · ACTIVE · BID ≥") && x.text.includes("273.21"));
 assert(tp && entry && Math.abs(tp.y-entry.y)>=17,JSON.stringify(stamps));
}
if(process.env.PREVIEW_DIR)await page.screenshot({path:process.env.PREVIEW_DIR+"/edit.png"});
position.draft_stops.edit=273.07;
await page.waitForTimeout(700);
await page.evaluate(()=>labels.length=0);
await prints([273.15]);
assert(!(await page.evaluate(()=>labels.some(x=>x.text.includes("EDIT STOP DRAFT")))));
position={available:true,draft_symbol:"OTHER",draft_stops:{short:273.31},take_profits:{short:{price:273.12,state:"ACTIVE"}}};
await page.waitForTimeout(650);
await page.evaluate(()=>labels.length=0);
await prints([273.14]);
assert(!(await page.evaluate(()=>labels.some(x=>x.text.includes("DRAFT") || x.text.includes("TAKE PROFIT")))));
assert.equal(await page.evaluate(()=>notes.length),8);
assert.deepEqual(errors,[]);
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)})
