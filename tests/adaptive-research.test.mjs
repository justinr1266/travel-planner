import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptiveDeferrals} from '../adaptive-research.mjs';
import {buildResearchTasks} from '../research-priority.mjs';
import {runMultimodalResearchQueue} from '../multimodal-research-queue.mjs';
import {compareBroadRoutes,researchKey} from '../broad-research.mjs';
import {trainResearchKey} from '../train-research.mjs';

const date='2027-02-10';
const flight=(from,to)=>({mode:'flight',from,to,date,key:`${from}|${to}|${date}|flight`});
const train=(from,to)=>({mode:'train',from,to,date,key:`${from}|${to}|${date}|train`});
const route=(id,...legs)=>({id,legs});
const key=l=>researchKey(l)||trainResearchKey(l);
const quote=(...prices)=>({capturedAt:new Date().toISOString(),options:prices.map((estimatedEur,i)=>({estimatedEur,departureClock:`${10+i}:00`,arrivalClock:'17:00',duration:'7 hr'}))});
function fixture(){
  const a=flight('BCN','JFK'),b=flight('BCN','EWR'),c=flight('BCN','BOS'),expensive=flight('MAD','JFK'),cheap=flight('VLC','JFK');
  const rail=train('Barcelona','Madrid'),other=train('Barcelona','Valencia');
  const routes=[route('a',a),route('b',b),route('c',c),route('expensive',rail,expensive),route('cheap',other,cheap)];
  const cache={[key(a)]:quote(400),[key(b)]:quote(420),[key(c)]:quote(450),[key(expensive)]:quote(700,600),[key(cheap)]:quote(300)};
  const context=()=>({routes,goal:'lowest_cost',flightCache:cache,comparisons:compareBroadRoutes(routes,cache)});
  const isCached=t=>Boolean(cache[t.key]);
  const defer=(extra={})=>adaptiveDeferrals({...context(),tasks:buildResearchTasks(routes),enabled:true,isCached,...extra});
  return {routes,cache,context,isCached,defer,rail,other,expensive,cheap,a,b,c};
}
test('lowest-cost deferral requires three distinct complete fresh comparisons and a meaningful margin',()=>{
  const f=fixture();const deferred=f.defer();
  assert.deepEqual(deferred.map(d=>d.key),[key(f.rail)]);
  assert.equal(deferred[0].benchmark,450);assert.equal(deferred[0].threshold,540);assert.equal(deferred[0].minimumCapturedAirfare,600);
  f.cache[key(f.expensive)]=quote(541,540);assert.equal(f.defer().length,0);
  f.cache[key(f.expensive)]=quote(700);delete f.cache[key(f.c)];assert.equal(f.defer().length,0);
});
test('does not defer for speed, balance, destination time, or explicit deeper research',()=>{
  const f=fixture();
  for(const goal of ['fastest','balance','more_time_at_preferred',undefined])assert.equal(f.defer({goal}).length,0);
  assert.equal(f.defer({enabled:false}).length,0);
});
test('stale benchmark, stale expensive airfare, and unknown airfare cannot justify deferral',()=>{
  const f=fixture();f.cache[key(f.c)].capturedAt='2000-01-01T00:00:00Z';assert.equal(f.defer().length,0);
  f.cache[key(f.c)]=quote(450);f.cache[key(f.expensive)].capturedAt='2000-01-01T00:00:00Z';assert.equal(f.defer().length,0);
  delete f.cache[key(f.expensive)];assert.equal(f.defer().length,0);
});
test('shared tasks stay eligible if any dependent route has unknown or competitive fare',()=>{
  const f=fixture();f.routes.push(route('unknown',f.rail,flight('MAD','EWR')));
  assert.equal(f.defer().length,0);
});
test('duplicate baseline patterns do not count as distinct alternatives',()=>{
  const f=fixture();delete f.cache[key(f.c)];f.routes.push(route('duplicate',f.a));assert.equal(f.defer().length,0);
});
test('unpriced transfers, connection checks and manually verified prices cannot provide benchmarks',()=>{
  const f=fixture();const rows=f.context().comparisons;
  for(const patch of [{uncheckedConnections:1},{conflicts:1},{complete:false,missing:1},{selected:[{...rows.find(r=>r.routeId==='c').selected[0],kind:'verified'}]}]){
    assert.equal(f.defer({comparisons:rows.map(r=>r.routeId==='c'?{...r,...patch}:r)}).length,0);
  }
});
test('queue stops after competitive pending work and deeper research resumes deferred tasks',async()=>{
  const f=fixture(),done=new Set(),calls=[];
  const args={getContext:f.context,isCached:t=>f.isCached(t)||done.has(t.key),importTask:async t=>{calls.push(t.key);done.add(t.key);return {ok:true};}};
  const first=await runMultimodalResearchQueue({...args,adaptive:true});
  assert.deepEqual(calls,[key(f.other)]);assert.equal(first.adaptiveStopped,true);assert.deepEqual(first.remaining,{flight:0,train:1});assert.equal(first.deferred[0].key,key(f.rail));
  const second=await runMultimodalResearchQueue(args);assert.deepEqual(calls,[key(f.other),key(f.rail)]);assert.equal(second.adaptiveStopped,false);assert.equal(second.deferred.length,0);
});
test('recomputes deferrals after newly imported fares create sufficient comparison evidence',async()=>{
  const f=fixture();delete f.cache[key(f.c)];
  // Finish the third complete route, then defer the expensive connecting train.
  // The cheap train is already cached, so it is not queued for research.
  const done=new Set([key(f.other)]),calls=[];
  const report=await runMultimodalResearchQueue({adaptive:true,getContext:f.context,isCached:t=>f.isCached(t)||done.has(t.key),importTask:async t=>{
    calls.push(t.key);done.add(t.key);if(t.key===key(f.c))f.cache[t.key]=quote(450);return {ok:true};}});
  assert.deepEqual(calls,[key(f.c)]);assert.equal(report.adaptiveStopped,true);
});
