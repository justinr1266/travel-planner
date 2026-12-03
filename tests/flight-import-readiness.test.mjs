import test from 'node:test';
import assert from 'node:assert/strict';
import {waitForFlightResults} from '../flight-import-readiness.mjs';
const expectedUrl='https://www.google.com/travel/flights/search?tfs=BCN_SPC&curr=EUR';
const otherUrl=expectedUrl.replace('BCN_SPC','MAD_SPC');
const snapshot=(overrides={})=>({ok:true,documentId:'new',sourceUrl:expectedUrl,
  records:[{price:82,snapshot:'flight A'}],explicitEmpty:false,
  capture:{text:'flight A',sourceUrl:expectedUrl,capturedAt:'2027-01-01T00:00:00Z'},...overrides});
const run=async(read,options={})=>{let time=0;const result=await waitForFlightResults({expectedUrl,read:()=>read(time),now:()=>time,sleep:async ms=>{time+=ms;},...options});return {result,time};};
test('panel polls once per interval, accepts four stable snapshots at 750ms',async()=>{
  const {result,time}=await run(t=>t<500?null:snapshot());
  assert.equal(time,1250);assert.equal(result.ok,true);assert.equal(result.capture.text,'flight A');
  assert.deepEqual(result.timing,{documentWaitMs:500,firstResultsMs:0,observationMs:750,finalStableMs:750,samples:4});
});
test('transient message failures restart the stable window',async()=>{
  const {result,time}=await run(t=>{if(t===500)throw Error('Navigation');return snapshot();});
  assert.equal(result.ok,true);assert.equal(time,1500);
});
test('document change restarts stability even if the route and price are identical',async()=>{
  const {result,time}=await run(t=>snapshot({documentId:t<500?'first':'second'}));
  assert.equal(result.ok,true);assert.equal(time,1250);
});
test('wrong search cannot produce fares or an unavailable result',async()=>{
  const {result}=await run(()=>snapshot({sourceUrl:otherUrl,records:[],explicitEmpty:true}),{navigationTimeoutMs:3000});
  assert.equal(result.ok,false);assert.equal(result.unavailable,undefined);
});
test('explicit empty evidence retains its elapsed window on the correct search',async()=>{
  const {result,time}=await run(()=>snapshot({records:[],explicitEmpty:true,capture:null}));
  assert.equal(result.unavailable,true);assert.equal(time,1750);
});
test('standard external polling still requires two seconds',async()=>{
  const {result,time}=await run(()=>snapshot(),{standard:true});assert.equal(result.ok,true);assert.equal(time,2000);
});
test('payload from a different search cannot be returned as a valid capture',async()=>{
  const {result}=await run(()=>snapshot({capture:{text:'flight A',sourceUrl:otherUrl}}),{resultTimeoutMs:2000});assert.equal(result.ok,false);
});
test('thin or partially parsed results receive two seconds of stable observation and report coverage',async()=>{
  const {result,time}=await run(()=>snapshot({observedCards:4,rejectedCards:3}));
  assert.equal(time,2000);assert.equal(result.timing.observedCards,4);assert.equal(result.timing.capturedCards,1);assert.equal(result.timing.rejectedCards,3);
});
test('newly visible cards restart coverage stability even if parsed records remain unchanged',async()=>{
  const {result,time}=await run(t=>snapshot({observedCards:t<1000?3:4,rejectedCards:t<1000?2:3}));
  assert.equal(time,3000);assert.equal(result.timing.rejectedCards,3);
});
