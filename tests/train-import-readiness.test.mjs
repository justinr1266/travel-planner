import test from 'node:test';
import assert from 'node:assert/strict';
import {trainResultFingerprint,matchingTrainJourneys,waitForStableTrainResults} from '../train-import-readiness.mjs';

const journey=(fare='€19')=>({fromStation:'Barcelona Sants',toStation:'Valencia-Estacio Del Nord',
  departureText:'7:15 AM',arrivalText:'10:10 AM',priceText:fare,provider:'Renfe'});
const page=(journeys=[journey()],extras={})=>({ok:true,sourceUrl:'https://www.omio.com/links/sample',
  readyState:'complete',tabComplete:true,cardSource:'omio_result_cards',journeys,...extras});

function fakeClock(){
  let time=0;
  return {now:()=>time,sleep:async ms=>{time+=ms;},time:()=>time};
}

test('no response or partially loaded tab cannot produce a ready train capture',async()=>{
  const clock=fakeClock();
  const responses=[null,page([journey()],{readyState:'interactive'}),page([journey()],{tabComplete:false}),page([journey()],{pageBusy:true})];
  let calls=0;
  const result=await waitForStableTrainResults({
    read:async()=>responses[calls++]||null,now:clock.now,sleep:clock.sleep,
    timeoutMs:6000,pollMs:1000,settleMs:2000,stableReads:2
  });
  assert.equal(result.status,'timeout');
  assert.equal(trainResultFingerprint(page([],{})),null);
});

test('late arriving Omio journeys reset the stabilization clock',async()=>{
  const clock=fakeClock();
  const initial=page([journey('€46')]);
  const final=page([journey('€46'),journey('€19')]);
  let calls=0;
  const result=await waitForStableTrainResults({
    read:async()=>calls++<3?initial:final,now:clock.now,sleep:clock.sleep,
    timeoutMs:25000,pollMs:1000,settleMs:4000,stableReads:3
  });
  assert.equal(result.status,'ready');
  assert.deepEqual(result.capture.journeys,final.journeys);
  assert.ok(clock.time()>=6000,'must wait for the FINAL results to stabilize');
});

test('price changes reset the stabilization clock, not just card count',async()=>{
  const clock=fakeClock();
  let calls=0;
  const result=await waitForStableTrainResults({
    read:async()=>calls++<4?page([journey('€46')]):page([journey('€39')]),
    now:clock.now,sleep:clock.sleep,timeoutMs:25000,pollMs:1000,settleMs:4000,stableReads:3
  });
  assert.equal(result.status,'ready');
  assert.equal(result.capture.journeys[0].priceText,'€39');
  assert.ok(clock.time()>=8000);
});

test('redirect or transient capture failure resets the stabilization clock',async()=>{
  const clock=fakeClock();
  let calls=0;
  const result=await waitForStableTrainResults({
    read:async()=>{calls++;if(calls===4)throw new Error('Navigating');return page();},
    now:clock.now,sleep:clock.sleep,timeoutMs:25000,pollMs:1000,settleMs:4000,stableReads:3
  });
  assert.equal(result.status,'ready');
  assert.ok(clock.time()>=7000);
});

test('stop interrupts the wait without recording a fare',async()=>{
  const clock=fakeClock();
  let calls=0;
  const result=await waitForStableTrainResults({
    read:async()=>{calls++;return null;},
    shouldStop:()=>calls>=3,now:clock.now,sleep:clock.sleep,
    timeoutMs:25000,pollMs:1000
  });
  assert.equal(result.status,'stopped');
  assert.equal(calls,3);
});

test('non-journey fallbacks do not count as finished Omio results',()=>{
  assert.equal(trainResultFingerprint(page([],{cardSource:'text_fallback',cards:['€19 from nearby'] })),null);
  assert.equal(trainResultFingerprint(page([],{cardSource:'omio_result_cards'})),null);
});

const requested={mode:'train',fromLabel:'Barcelona Sants',toLabel:'Valencia-Estacio Del Nord',date:'2027-01-11'};
test('unrelated Omio fare changes do not stall a stabilized exact-station price',async()=>{
  const clock=fakeClock();let count=0;
  const matching=journey('€19');
  const result=await waitForStableTrainResults({task:requested,
    read:async()=>page([matching,{...journey(`€${40+count++}`),toStation:'Valencia-Joaquín Sorolla'}]),
    now:clock.now,sleep:clock.sleep,timeoutMs:20000,pollMs:1000,settleMs:4000,stableReads:3});
  assert.equal(result.status,'ready');
  assert.equal(matchingTrainJourneys(result.capture,requested).length,1);
  assert.ok(clock.time()>=4000);
});

test('changed fare at exact station still resets the stability timer',async()=>{
  const clock=fakeClock();let count=0;
  const result=await waitForStableTrainResults({task:requested,
    read:async()=>page([journey(count++<3?'€20':'€19'),{...journey('€43'),toStation:'Valencia-Joaquín Sorolla'}]),
    now:clock.now,sleep:clock.sleep,timeoutMs:20000,pollMs:1000,settleMs:4000,stableReads:3});
  assert.equal(result.status,'ready');
  assert.equal(result.capture.journeys[0].priceText,'€19');
  assert.ok(clock.time()>=6000);
});

test('perpetually changing cards are returned for review, not auto-saved',async()=>{
  const clock=fakeClock();let count=0;
  const result=await waitForStableTrainResults({task:requested,
    read:async()=>page([journey(`€${20+count++}`)]),
    now:clock.now,sleep:clock.sleep,timeoutMs:5500,pollMs:1000,settleMs:3000,stableReads:2});
  assert.equal(result.status,'review');
  assert.ok(result.capture.journeys.length);
});

test('a settled Omio homepage redirect is distinct from no matching train service',async()=>{
  const clock=fakeClock();
  const home=page([],{sourceUrl:'https://www.omio.com/',cardSource:'text_fallback'});
  const result=await waitForStableTrainResults({read:async()=>home,now:clock.now,sleep:clock.sleep,
    timeoutMs:25000,pollMs:1000,settleMs:4000,stableReads:3});
  assert.equal(result.status,'homepage_redirect');
  assert.equal(result.capture,undefined);
  assert.ok(clock.time()>=4000&&clock.time()<25000);
});
test('a transient homepage does not interrupt a search that subsequently resolves',async()=>{
  const clock=fakeClock();let count=0;
  const home=page([],{sourceUrl:'https://omio.com/',cardSource:'text_fallback'});
  const result=await waitForStableTrainResults({read:async()=>count++<2?home:page(),now:clock.now,sleep:clock.sleep,
    timeoutMs:25000,pollMs:1000,settleMs:4000,stableReads:3});
  assert.equal(result.status,'ready');
  assert.equal(result.capture.journeys[0].priceText,'€19');
});

test('default matching train capture settles in one second with five readings',async()=>{
  const clock=fakeClock();
  const result=await waitForStableTrainResults({task:requested,read:async()=>page(),now:clock.now,sleep:clock.sleep});
  assert.equal(result.status,'ready');
  assert.equal(result.attempts,5);
  assert.equal(clock.time(),1000);
});

test('default fast window restarts for late matching cards and loading state',async()=>{
  const clock=fakeClock();
  const final=page([journey('€19'),journey('€12')]);
  const result=await waitForStableTrainResults({task:requested,now:clock.now,sleep:clock.sleep,
    read:async()=>clock.time()<1000?page():clock.time()<2000?page(final.journeys,{pageBusy:true}):final});
  assert.equal(result.status,'ready');
  assert.equal(clock.time(),3000);
  assert.deepEqual(result.capture.journeys,final.journeys);
});

test('default review window remains eight seconds for a nonmatching result',async()=>{
  const clock=fakeClock();
  const result=await waitForStableTrainResults({task:requested,now:clock.now,sleep:clock.sleep,
    read:async()=>page([{...journey(),toStation:'Madrid Atocha'}])});
  assert.equal(result.status,'ready');
  assert.equal(clock.time(),8000);
});

test('panel evidence gate can keep the slow window until a valid capture appears',async()=>{
  const clock=fakeClock();
  const result=await waitForStableTrainResults({task:requested,now:clock.now,sleep:clock.sleep,
    read:async()=>page([journey()],{departureDateText:clock.time()<3000?'Tue, Jan 12':'Mon, Jan 11'}),
    canFastSettle:snapshot=>snapshot.departureDateText==='Mon, Jan 11'});
  assert.equal(result.status,'ready');
  assert.equal(clock.time(),4000);
});

test('default homepage redirect retains the eight-second grace period',async()=>{
  const clock=fakeClock();
  const result=await waitForStableTrainResults({task:requested,now:clock.now,sleep:clock.sleep,
    read:async()=>page([],{sourceUrl:'https://www.omio.com/',cardSource:'text_fallback'})});
  assert.equal(result.status,'homepage_redirect');
  assert.equal(clock.time(),8000);
});


test('standard train capture keeps two seconds and reports observable stages',async()=>{
  const clock=fakeClock();
  const result=await waitForStableTrainResults({task:requested,standard:true,read:async()=>clock.time()<500?null:page(),now:clock.now,sleep:clock.sleep});
  assert.equal(result.status,'ready');
  assert.equal(clock.time(),2500);
  assert.deepEqual(result.timing,{firstCardsMs:500,firstResultsMs:500,observationMs:2000,finalStableMs:2000,samples:11});
});

test('fast matching Omio results can settle before unrelated resources finish',async()=>{
  const clock=fakeClock();
  const result=await waitForStableTrainResults({task:requested,now:clock.now,sleep:clock.sleep,
    read:async()=>page([journey()],{documentId:'fresh',readyState:'interactive',tabComplete:false,departureDateText:'Mon, Jan 11'}),
    canFastSettle:s=>s.departureDateText==='Mon, Jan 11'});
  assert.equal(result.status,'ready');assert.equal(clock.time(),1000);
  assert.equal(result.timing.firstCardsMs,0);assert.equal(result.timing.firstResultsMs,0);
});
test('standard mode waits for full load even when all other evidence is present',async()=>{
  const clock=fakeClock();
  const result=await waitForStableTrainResults({task:requested,standard:true,now:clock.now,sleep:clock.sleep,
    read:async()=>page([journey()],{readyState:clock.time()<2000?'interactive':'complete',tabComplete:clock.time()>=2000}),canFastSettle:()=>true});
  assert.equal(result.status,'ready');assert.equal(clock.time(),4000);assert.equal(result.timing.firstCardsMs,0);assert.equal(result.timing.firstResultsMs,2000);
});
test('early Omio results must have valid evidence and no busy result containers',async()=>{
  for(const busy of [false,true]){
    const clock=fakeClock();
    const result=await waitForStableTrainResults({task:requested,now:clock.now,sleep:clock.sleep,timeoutMs:3000,
      read:async()=>page([journey()],{readyState:'interactive',tabComplete:false,pageBusy:busy}),canFastSettle:()=>busy});
    assert.equal(result.status,'timeout');
  }
});
test('Omio document identity change resets the partial-load observation',async()=>{
  const clock=fakeClock();
  const result=await waitForStableTrainResults({task:requested,now:clock.now,sleep:clock.sleep,
    read:async()=>page([journey()],{documentId:clock.time()<500?'first':'second',readyState:'interactive',tabComplete:false}),canFastSettle:()=>true});
  assert.equal(result.status,'ready');assert.equal(clock.time(),1500);
});

test('stable observed but unpriced cards reach manual review, never no-service or ready import',async()=>{
  const clock=fakeClock();
  const snapshot=page([],{documentId:'new',observedCards:[{...journey(),priceText:'¥7000'}]});
  const result=await waitForStableTrainResults({read:async()=>snapshot,now:clock.now,sleep:clock.sleep,timeoutMs:15000,pollMs:500,reviewSettleMs:8000,canFastSettle:()=>false});
  assert.equal(result.status,'review');assert.ok(clock.time()>=8000&&clock.time()<15000);assert.equal(result.capture.observedCards[0].priceText,'¥7000');
});
