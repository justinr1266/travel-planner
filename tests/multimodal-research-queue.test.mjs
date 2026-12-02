import test from 'node:test';
import assert from 'node:assert/strict';
import {buildResearchTasks,rankResearchTasks} from '../research-priority.mjs';
import {runMultimodalResearchQueue} from '../multimodal-research-queue.mjs';
import {compareBroadRoutes,researchKey} from '../broad-research.mjs';
import {trainResearchKey} from '../train-research.mjs';
import {excludeUnavailableFlightRoutes} from '../flight-availability.mjs';
const date='2027-02-10';
const flight=(from,to,d=date)=>({mode:'flight',from,to,date:d,key:`${from}|${to}|${d}|flight`});
const train=(from,to)=>({mode:'train',from,to,date,key:`${from}|${to}|${date}|train`});
const route=(id,...legs)=>({id,legs});
const direct=flight('BCN','JFK'),mad=flight('MAD','JFK'),vlc=flight('VLC','JFK');
const rail=train('Barcelona','Madrid'),otherRail=train('Barcelona','Valencia');
const routes=[route('baseline',direct),route('madrid',rail,mad),route('valencia',otherRail,vlc)];
const key=l=>researchKey(l)||trainResearchKey(l);
const quote=price=>({options:[{estimatedEur:price,departureClock:'12:00',arrivalClock:'16:00',duration:'9 hr'}]});

test('builds unique provider tasks with distinct route dependencies and skips airport legacy rail',()=>{
  const old={...rail,researchEndpoints:{from:{kind:'city',id:'bcn',searchName:'Barcelona, Spain'},to:{kind:'airport',id:'MAD',searchName:'Madrid Airport'}}};
  const tasks=buildResearchTasks([...routes,route('shared',rail,rail,flight('MAD','EWR')),route('legacy',old)]);
  const shared=tasks.find(t=>t.key===key(rail));
  assert.deepEqual(shared.routeIds,['madrid','shared']);
  assert.equal(tasks.filter(t=>t.mode==='train').length,2);
});
test('baseline runs first and an inexpensive flight promotes its connecting train using real comparison code',()=>{
  const cache={};
  const rank=()=>rankResearchTasks({routes,comparisons:compareBroadRoutes(routes,cache),isCached:t=>Boolean(cache[t.key])});
  assert.equal(rank()[0].key,key(direct));
  cache[key(direct)]=quote(650);cache[key(mad)]=quote(310);
  assert.equal(rank()[0].key,key(rail));
  assert.equal(rank()[0].factors.completion,1);
  assert.ok(rank()[0].factors.improvement>.5);
  cache[key(mad)]=quote(700);
  assert.equal(rank().find(t=>t.key===key(rail)).factors.improvement,0);
  assert.ok(rank().some(t=>t.key===key(rail))); // low priority is not exclusion
});
test('deterministic tie order and unknown fares stay neutral',()=>{
  const options={routes,comparisons:[],attempted:new Set([key(direct)])};
  const ranked=rankResearchTasks(options);
  assert.deepEqual(ranked.map(t=>t.key),rankResearchTasks({...options,tasks:buildResearchTasks(routes).reverse()}).map(t=>t.key));
  assert.ok(ranked.every(t=>t.factors.improvement===.5));
});
test('interleaves flight and train based on imports, caches shared work, preserves flight tab across train',async()=>{
  const cache={},done=new Set(),calls=[];
  const report=await runMultimodalResearchQueue({getContext:()=>({routes,comparisons:compareBroadRoutes(routes,cache)}),isCached:t=>done.has(t.key),
    importTask:async(t,opts)=>{calls.push([t.key,opts.reuseTabId,opts.reuseDocumentId]);done.add(t.key);if(t.mode==='flight')cache[t.key]=quote(t.key===key(direct)?650:310);return {ok:true,tabId:t.mode==='flight'?7:22,documentId:t.mode==='train'?t.key:null};}});
  assert.deepEqual(calls.slice(0,3).map(c=>c[0]),[key(direct),key(mad),key(rail)]);
  assert.equal(calls.find(c=>c[0]===key(vlc))[1],7);
  assert.equal(calls.find(c=>c[0]===key(rail))[1],null);
  assert.deepEqual(calls.find(c=>c[0]===key(otherRail)).slice(1),[22,key(rail)]);
  assert.deepEqual(report.imported,{flight:3,train:2});assert.deepEqual(report.remaining,{flight:0,train:0});
  assert.equal(report.decisions.length,5);assert.ok(report.decisions.every(d=>d.outcome==='imported'));
});
test('exact no-options removes orphan rail tasks before another browser search',async()=>{
  let active=routes;const done=new Set(),calls=[];
  const report=await runMultimodalResearchQueue({getContext:()=>({routes:active}),isCached:t=>done.has(t.key),importTask:async t=>{
    calls.push(t.key);done.add(t.key);
    if(t.key===key(mad)){active=excludeUnavailableFlightRoutes(active,{[t.key]:{status:'no_flights',source:'google_flights_exact_search'}});return {ok:true,unavailable:true};}return {ok:true};}});
  assert.ok(!calls.includes(key(rail)));assert.equal(report.unavailable,1);
});
test('flight and train failures are deferred without retrying or preventing other imports',async()=>{
  const done=new Set();const calls=[];const report=await runMultimodalResearchQueue({getContext:()=>({routes}),isCached:t=>done.has(t.key),importTask:async(t,options)=>{
    calls.push({t,options});
    if(t.key===key(direct))throw Error('capture failed');
    if(t.key===key(rail))return {ok:false,error:'review Omio',tabId:22};
    done.add(t.key);return {ok:true,tabId:t.mode==='flight'?7:23};}});
  assert.equal(report.paused,false);assert.equal(report.failures.length,2);assert.equal(report.decisions.filter(d=>d.key===key(direct)).length,1);
  assert.deepEqual(report.imported,{flight:2,train:1});assert.deepEqual(report.remaining,{flight:1,train:1});
  assert.equal(report.failures.find(f=>f.task.mode==='train').tabId,22);
  assert.equal(calls.length,5);assert.equal(report.unavailable,0);
  const retried=await runMultimodalResearchQueue({getContext:()=>({routes}),isCached:t=>done.has(t.key),importTask:async t=>{done.add(t.key);return {ok:true};}});
  assert.deepEqual(retried.imported,{flight:1,train:1});assert.deepEqual(retried.remaining,{flight:0,train:0});
});
test('stop completes current task and never starts another; resuming uses cache',async()=>{
  let stop=false;const done=new Set();const args={getContext:()=>({routes}),isCached:t=>done.has(t.key),shouldStop:()=>stop,importTask:async t=>{done.add(t.key);stop=true;return {ok:true};}};
  const first=await runMultimodalResearchQueue(args);assert.equal(first.stopped,true);assert.equal(first.decisions.length,1);
  stop=false;const second=await runMultimodalResearchQueue(args);assert.notEqual(second.decisions[0].key,first.decisions[0].key);
});
test('per-provider budget limits attempts, cached tasks do not count, rail-only works',async()=>{
  const many=Array.from({length:14},(_,i)=>route(`r${i}`,{...train('Barcelona',`City ${i}`)}));
  const done=new Set([key(many[0].legs[0])]);const report=await runMultimodalResearchQueue({getContext:()=>({routes:many}),isCached:t=>done.has(t.key),budget:12,importTask:async t=>{done.add(t.key);return {ok:true};}});
  assert.deepEqual(report.attempted,{flight:0,train:12});assert.deepEqual(report.remaining,{flight:0,train:1});
});


test('decision log records task elapsed time and saved option counts, not cached work',async()=>{
  let time=0;const done=new Set([key(direct)]);
  const report=await runMultimodalResearchQueue({getContext:()=>({routes}),isCached:t=>done.has(t.key),now:()=>time,
    importTask:async t=>{time+=3200;done.add(t.key);return {ok:true,options:8,timing:{firstResultsMs:500,observationMs:1000}};}});
  assert.equal(report.decisions.length,4);
  assert.ok(report.decisions.every(d=>d.elapsedMs===3200&&d.options===8&&d.timing.observationMs===1000));
  assert.ok(report.decisions.every(d=>d.key!==key(direct)));
});

// Controlled completions, rather than timing-sensitive sleeps, demonstrate
// actual overlap and allow exact assertions on reservations and drain behavior.
const turn=()=>new Promise(resolve=>setImmediate(resolve));
function controlledBatch(extra={}){
  const done=new Set(),calls=[],inFlight=new Map(),progress=[];
  let peak=0,stopped=false;
  const args={parallel:true,getContext:()=>({routes}),isCached:t=>done.has(t.key),shouldStop:()=>stopped,onProgress:p=>progress.push(p),...extra,
    importTask:(task,options)=>new Promise(resolve=>{
      assert.ok(!inFlight.has(task.mode),'provider already active');
      assert.ok(!calls.some(c=>c.task.key===task.key),'duplicate dispatch');
      calls.push({task,options});
      inFlight.set(task.mode,{task,resolve});peak=Math.max(peak,inFlight.size);
    })};
  const finish=(mode,result={ok:true})=>{
    const entry=inFlight.get(mode);assert.ok(entry,`missing ${mode} worker`);
    inFlight.delete(mode);if(result.ok)done.add(entry.task.key);
    entry.resolve({...result,tabId:mode==='flight'?7:22,documentId:mode==='train'?entry.task.key:null});
  };
  return {args,done,calls,inFlight,progress,finish,stop:()=>{stopped=true;},peak:()=>peak};
}
test('parallel workers overlap, refill independently, reuse separate tabs and report wall time',async()=>{
  let time=100;
  const b=controlledBatch({now:()=>time});
  const promise=runMultimodalResearchQueue(b.args);await turn();
  assert.equal(b.peak(),2);assert.equal(b.calls[0].task.key,key(direct));
  assert.ok(b.progress.some(p=>p.activeTasks.length===2));
  assert.deepEqual(b.progress.find(p=>p.activeTasks.length===2).planned,{flight:3,train:2});
  time=2100;b.finish('flight');await turn();
  assert.equal(b.inFlight.size,2);assert.equal(b.calls[2].task.mode,'flight');assert.equal(b.calls[2].options.reuseTabId,7);
  time=3100;b.finish('train');await turn();
  assert.equal(b.calls[3].task.mode,'train');assert.equal(b.calls[3].options.reuseTabId,22);assert.equal(b.calls[3].options.reuseDocumentId,b.calls[1].task.key);
  time=4100;b.finish('flight');await turn();
  time=5100;b.finish('flight');b.finish('train');const report=await promise;
  assert.deepEqual(report.imported,{flight:3,train:2});assert.equal(report.elapsedMs,5000);
  assert.ok(report.decisions.reduce((sum,d)=>sum+d.elapsedMs,0)>report.elapsedMs);
  assert.equal(report.decisions[0].startedOffsetMs,0);assert.equal(report.decisions[2].startedOffsetMs,2000);
  assert.deepEqual(report.remaining,{flight:0,train:0});
  assert.deepEqual(report.planned,{flight:3,train:2});
  assert.equal(b.progress.at(-1).activeTasks.length,0);
});
test('parallel stop drains both active imports and continuation skips their cached keys',async()=>{
  const b=controlledBatch();const promise=runMultimodalResearchQueue(b.args);await turn();
  b.stop();b.finish('train');await turn();assert.equal(b.calls.length,2);assert.equal(b.inFlight.size,1);
  b.finish('flight');const report=await promise;assert.equal(report.stopped,true);assert.deepEqual(report.imported,{flight:1,train:1});
  assert.deepEqual(report.planned,{flight:3,train:2});
  const resumed=await runMultimodalResearchQueue({...b.args,shouldStop:()=>false,importTask:async task=>{assert.ok(!b.done.has(task.key));b.done.add(task.key);return {ok:true};}});
  assert.deepEqual(resumed.imported,{flight:2,train:1});
});
test('Omio review leaves its tab available and both parallel workers continue',async()=>{
  const b=controlledBatch();const promise=runMultimodalResearchQueue(b.args);await turn();
  const failedKey=b.inFlight.get('train').task.key;
  b.finish('train',{ok:false,error:'review'});await turn();
  assert.equal(b.calls.length,3);assert.equal(b.progress.at(-1).paused,false);
  assert.equal(b.calls[2].task.mode,'train');assert.equal(b.calls[2].options.reuseTabId,null);assert.equal(b.calls[2].options.reuseDocumentId,null);
  b.finish('train');b.finish('flight');await turn();b.finish('flight');await turn();b.finish('flight');
  const report=await promise;
  assert.equal(report.paused,false);assert.equal(report.failures.length,1);assert.equal(report.failures[0].task.key,failedKey);assert.equal(report.failures[0].tabId,22);
  assert.deepEqual(report.imported,{flight:3,train:1});assert.deepEqual(report.remaining,{flight:0,train:1});assert.equal(report.decisions.length,5);
});
test('parallel rescores after flight exclusion and never starts newly orphaned rail',async()=>{
  let current=routes;
  const b=controlledBatch({getContext:()=>({routes:current})});const promise=runMultimodalResearchQueue(b.args);await turn();
  const activeRail=b.inFlight.get('train').task.key;
  // Remove the route owning the other, not-yet-dispatched rail task.
  current=current.filter(r=>r.id==='baseline'||r.legs.some(l=>key(l)===activeRail));
  b.finish('flight',{ok:true,unavailable:true});await turn();
  b.finish('train');await turn();
  if(b.inFlight.has('flight'))b.finish('flight');
  const report=await promise;assert.equal(report.unavailable,1);assert.equal(b.calls.filter(c=>c.task.mode==='train').length,1);
});
test('parallel provider budgets count reservations and never double-dispatch shared keys',async()=>{
  const many=Array.from({length:15},(_,i)=>route(`r${i}`,flight('BCN',`X${String(i).padStart(2,'0')}`),train('Barcelona',`City ${i}`)));
  // Use actual airport codes for the synthetic flight tasks.
  const codes=['MAD','SVQ','BIO','VLC','CDT','ILD','RJL','ZAZ','AGP','ALC','PMI','IBZ','LPA','TFN','TFS'];
  for(let i=0;i<many.length;i++)many[i].legs[0]=flight('BCN',codes[i]);
  const done=new Set(),active=new Set();
  const report=await runMultimodalResearchQueue({parallel:true,budget:12,getContext:()=>({routes:many}),isCached:t=>done.has(t.key),importTask:async t=>{
    assert.ok(!active.has(t.mode));active.add(t.mode);await turn();active.delete(t.mode);assert.ok(!done.has(t.key));done.add(t.key);return {ok:true};}});
  assert.deepEqual(report.attempted,{flight:12,train:12});assert.equal(done.size,24);
  assert.deepEqual(report.remaining,{flight:3,train:3});
});

test('failed reused train tab is abandoned for the next train, with prior document identity cleared',async()=>{
  const many=[rail,otherRail,train('Barcelona','Seville')].map((leg,i)=>route(`rail${i}`,leg));
  const done=new Set(),calls=[];
  const report=await runMultimodalResearchQueue({getContext:()=>({routes:many}),isCached:t=>done.has(t.key),importTask:async(t,options)=>{
    calls.push(options);if(calls.length===2)return {ok:false,error:'redirect',tabId:11};
    done.add(t.key);return {ok:true,tabId:calls.length===1?11:12,documentId:`doc${calls.length}`};}});
  assert.equal(calls[1].reuseTabId,11);assert.equal(calls[1].reuseDocumentId,'doc1');
  assert.equal(calls[2].reuseTabId,null);assert.equal(calls[2].reuseDocumentId,null);
  assert.equal(report.failures[0].tabId,11);assert.equal(report.imported.train,2);assert.equal(report.remaining.train,1);
});
