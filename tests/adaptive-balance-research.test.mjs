import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptiveDeferrals,capturedStayCeiling} from '../adaptive-research.mjs';
import {buildResearchTasks,rankResearchTasks} from '../research-priority.mjs';
import {runMultimodalResearchQueue} from '../multimodal-research-queue.mjs';
import {compareBroadRoutes,researchKey} from '../broad-research.mjs';

const start='2027-02-10',end='2027-02-17';
const flight=(from,to,date=start)=>({mode:'flight',from,to,date,key:`${from}|${to}|${date}|flight`});
const route=(id,...legs)=>({id,legs,primaryStay:{destination:'MAD'},arrivalDeadline:end,arrivalRule:'by'});
const key=researchKey;
const q=(estimatedEur,arrivalClock,departureClock='07:00',arrivalDayOffset=0)=>({estimatedEur,arrivalClock,departureClock,arrivalDayOffset,duration:'2 hr'});
function fixture(){
  const a=flight('BCN','MAD'),b=flight('GRO','MAD'),c=flight('VLC','MAD');
  const back=flight('MAD','JFK',end),missing=flight('BCN','SVQ'),expensive=flight('SVQ','MAD');
  const routes=[route('a',a,back),route('b',b,back),route('c',c,back),route('late',missing,expensive,back)];
  const cache={};
  const put=(leg,...options)=>cache[key(leg)]={capturedAt:new Date().toISOString(),options};
  put(a,q(120,'09:00'));put(b,q(125,'10:00'));put(c,q(130,'11:00'));
  put(back,q(200,'20:00','15:00'));put(expensive,q(650,'20:00','18:00'),q(700,'17:00','15:00'));
  const context=()=>({routes,goal:'balance',timeWeight:50,flightCache:cache,comparisons:compareBroadRoutes(routes,cache,{}, {},{goal:'balance',timeWeight:50,arrivalDeadline:end,arrivalRule:'by'})});
  const isCached=t=>Boolean(cache[t.key]);
  const defer=(extra={})=>adaptiveDeferrals({...context(),tasks:buildResearchTasks(routes),enabled:true,isCached,...extra});
  return {routes,cache,put,back,expensive,missing,a,b,c,context,isCached,defer};
}

test('balanced first pass defers only when three fresh complete peers beat both optimistic dimensions',()=>{
  const f=fixture();
  const d=f.defer();assert.deepEqual(d.map(x=>x.key),[key(f.missing)]);
  assert.equal(d[0].policy,'balance');assert.equal(d[0].maximumCapturedStayHours,166);
  assert.equal(d[0].minimumCapturedAirfare,850);assert.equal(d[0].benchmark,330);
  assert.equal(d[0].routeEvidence[0].peerStay,172);
  // An expensive early arrival must still be considered even if the cheapest
  // captured fare arrives late. The bound uses ALL captured clocks.
  f.put(f.expensive,q(650,'20:00','18:00'),q(1000,'08:00','06:00'));
  assert.equal(f.defer().length,0);
});
test('stay ceiling handles arrival day offsets and uses the latest captured departure',()=>{
  const f=fixture();f.put(f.expensive,q(650,'01:00','23:00',1));
  f.put(f.back,q(200,'20:00','15:00'),q(400,'23:00','19:00'));
  assert.equal(capturedStayCeiling(f.routes[3],f.cache),162);
  delete f.cache[key(f.expensive)].options[0].arrivalDayOffset;
  assert.equal(capturedStayCeiling(f.routes[3],f.cache),null);
  assert.equal(f.defer().length,0);
});
test('unknown or stale boundary data and non-comparable peers do not justify balance deferral',()=>{
  const f=fixture();f.cache[key(f.expensive)].capturedAt='2000-01-01T00:00:00Z';assert.equal(f.defer().length,0);
  f.put(f.expensive,q(650,'20:00','18:00'));
  const rows=f.context().comparisons;
  assert.equal(f.defer({comparisons:rows.map(r=>r.routeId==='c'?{...r,deadline:{status:'unknown'}}:r)}).length,0);
  assert.equal(f.defer({comparisons:rows.map(r=>r.routeId==='c'?{...r,route:{...r.route,primaryStay:{destination:'BCN'}}}:r)}).length,0);
  assert.equal(f.defer({comparisons:rows.map(r=>r.routeId==='c'?{...r,destinationHours:null}:r)}).length,0);
  assert.equal(f.defer({comparisons:rows.map(r=>r.routeId==='c'?{...r,uncheckedConnections:1}:r)}).length,0);
});
test('protect metro baseline, shared promising work, time-only and continuation modes',()=>{
  const f=fixture();assert.equal(f.defer({timeWeight:100}).length,0);assert.equal(f.defer({enabled:false}).length,0);
  assert.equal(f.defer({timeWeight:0})[0].policy,'cost');
  f.routes[3].airportAlternative={to:'GRO'};assert.equal(f.defer().length,0);delete f.routes[3].airportAlternative;
  f.routes.push(route('unknown',f.missing,flight('SVQ','MAD',end),f.back));assert.equal(f.defer().length,0);
});
test('parallel first pass leaves deferred work eligible for explicit continuation',async()=>{
  const f=fixture(),calls=[];
  const args={getContext:f.context,isCached:f.isCached,parallel:true,importTask:async t=>{calls.push(t.key);f.put(t.leg,q(20,'12:00'));return {ok:true};}};
  const first=await runMultimodalResearchQueue({...args,adaptive:true});
  assert.equal(first.adaptiveStopped,true);assert.equal(first.remaining.flight,1);assert.deepEqual(calls,[]);
  const second=await runMultimodalResearchQueue(args);
  assert.deepEqual(calls,[key(f.missing)]);assert.equal(second.remaining.flight,0);
});
test('published network and metro evidence break close research priorities without excluding unmeasured routes',()=>{
  const a=route('base',flight('BCN','MAD')),b=route('unknown',flight('MAD','JFK')),c={...route('known',flight('MAD','BOS')),flightNetworkEvidence:{connections:[{from:'BCN',via:'MAD',to:'BOS'}]}};
  const ranked=rankResearchTasks({routes:[a,b,c]});
  assert.equal(ranked[0].key,key(a.legs[0]));assert.equal(ranked[1].key,key(c.legs[0]));
  assert.equal(ranked[1].factors.evidence,1);assert.equal(ranked[2].factors.evidence,0);
});
