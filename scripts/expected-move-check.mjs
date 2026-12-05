import assert from 'node:assert/strict';
import {ExpectedMoveSource, drawOpening, remainingText, openingText} from '../internal/server/web/expected-move.js';
const jobs=[];
const source=new ExpectedMoveSource(()=>{},(url,options)=>new Promise(resolve=>jobs.push({url,options,resolve})));
const day='2026-12-04';
const time=Date.parse(day+'T14:31:00Z')*1000;
const finish=()=>new Promise(resolve=>setImmediate(resolve));
function update(symbol,us,gen=1){source.sync(symbol,'replay',gen,day,us,true,0);}
update('AAA',time);
update('BBB',time,2);
assert.equal(jobs[0].options.signal.aborted,true);
const sample={dollars:2.5,percent:0.5,low:497.5,high:502.5,quote_at:day+'T14:31:00Z'};
function send(n,symbol){jobs[n].resolve({ok:true,json:async()=>({symbol,date:day,status:'ok',opening:sample,remaining:sample})});}
send(0,'AAA'); await finish(); assert.equal(source.value,null);
send(1,'BBB'); await finish();
assert.match(remainingText(source.value),/±\$2\.50 \(0.50%\).*497.50.*502.50.*09:31:00 ET/);
assert.match(openingText(source.value),/497.50–502.50/);
assert.match(remainingText({...source.value,opening_status:'budget_limit'}),/±\$2.50/);
update('BBB',time-60e6,2);assert.equal(source.value,null);assert.match(jobs[2].url,new RegExp('through_us='+(time-60e6)));
const labels=[];const ctx=new Proxy({}, {get:(_,k)=>k==='fillText'?text=>labels.push(text):()=>{}});
drawOpening(ctx,sample,[{timeUS:time-120e6}],()=>0,n=>n-400,0,100,0,150);assert.equal(labels.length,0);
drawOpening(ctx,sample,[{timeUS:time}],()=>0,n=>n-400,0,100,0,150);assert.deepEqual(labels,['EM high 502.50','EM low 497.50']);
console.log('0DTE chart, ADR, budget isolation, ticker switch and replay seek passed');
