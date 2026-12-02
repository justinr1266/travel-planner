import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {estimateRoute,researchKey} from '../broad-research.mjs';
import {itineraryPriceDisplay,legPriceDisplay,journeyTiming,sameAirportConnectionMinutes,compactCityLabel} from '../itinerary-display.mjs';
import {buildRoundTripTicket} from '../roundtrip-tickets.mjs';
const leg=(from,to,date,mode='flight')=>({from,to,date,mode,key:`${from}|${to}|${date}|${mode}`});
const out=leg('BCN','SPC','2027-01-11'),back=leg('SPC','MAD','2027-01-18');
const route={id:'basic',legs:[out,back],primaryStay:{destination:'SPC',arrivalDate:out.date,departureDate:back.date,possibleNights:7}};
const record=(l,departureClock,arrivalClock,estimatedEur,arrivalDayOffset=0)=>({capturedAt:new Date().toISOString(),options:[{...l,departureClock,arrivalClock,estimatedEur,arrivalDayOffset}]});
const cache={[researchKey(out)]:record(out,'23:10','13:35',190,1),[researchKey(back)]:record(back,'11:20','22:45',55)};

test('overnight example displays captured dates and precise terminal-to-terminal stay',()=>{
  const row=estimateRoute(route,cache);
  assert.deepEqual(row.destinationStay,{arrivalDate:'2027-01-12',departureDate:'2027-01-18',arrivalClock:'13:35',departureClock:'11:20',nights:6,minutes:8505});
  assert.equal(row.destinationHours,141.8);
  assert.deepEqual(itineraryPriceDisplay(row),{totalLegs:2,priced:2,checked:0,indicative:2,missing:0,amount:245,complete:true,conflict:false,label:'Estimated total'});
  assert.deepEqual(legPriceDisplay(row.selected[0]),{label:'Indicative fare',tone:'indicative'});
});
test('unknown transfer remains missing and the indicative subtotal is not a complete total',()=>{
  const local=leg('MAD','city:Madrid','2027-01-18','transfer');
  const row=estimateRoute({...route,legs:[out,back,local]},cache);
  assert.equal(itineraryPriceDisplay(row).amount,245);
  assert.equal(itineraryPriceDisplay(row).missing,1);
  assert.equal(itineraryPriceDisplay(row).label,'Known subtotal');
  assert.equal(itineraryPriceDisplay(row).complete,false);
  assert.equal(legPriceDisplay(row.selected[2]).tone,'missing');
});
test('mixed checked and indicative fares retain separate coverage counts',()=>{
  const row=estimateRoute(route,cache,{[out.key]:{fare:200,bagFee:10}});
  const display=itineraryPriceDisplay(row);
  assert.equal(display.amount,265);assert.equal(display.checked,1);assert.equal(display.indicative,1);
  assert.equal(display.label,'Estimated total');assert.equal(row.destinationStay,null);
  assert.equal(legPriceDisplay(row.selected[0]).label,'Checked fare');
});
test('linked checked round trip is priced once and covers two legs',()=>{
  const returning=leg('SPC','BCN','2027-01-18');
  const ticket=buildRoundTripTicket({totalEur:'123',seller:'Test',confirmed:true,baggageVerified:true},out,returning);
  const row=estimateRoute({...route,legs:[out,returning]},cache,{}, {[ticket.id]:ticket});
  const display=itineraryPriceDisplay(row);
  assert.equal(display.amount,123);assert.equal(display.priced,2);assert.equal(display.checked,2);
  assert.equal(display.indicative,0);assert.equal(display.label,'Recorded total');
});
test('no fare does not show zero as an estimated trip total',()=>{
  const display=itineraryPriceDisplay(estimateRoute(route,{}));
  assert.equal(display.amount,null);assert.equal(display.priced,0);
});
test('connection conflicts are distinguished from missing prices',()=>{
  assert.deepEqual(legPriceDisplay({kind:'connection_conflict',costEur:null}),{label:'Connection conflict',tone:'conflict'});
  const row=estimateRoute(route,cache);row.conflicts=1;
  assert.equal(itineraryPriceDisplay(row).conflict,true);
});
test('details consume the exact comparison row rather than reselecting fares',()=>{
  const source=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  assert.match(source,/itineraryPriceDisplay\(comparison\)/);
  assert.match(source,/legPriceDisplay\(chosen\)/);
  assert.match(source,/const selectedStay=comparison.destinationStay/);
  assert.match(source,/selected stay times unavailable/);
});
test('assumed local transfer displays its own fare status and total label',()=>{
  const selected=[{kind:'assumed_transfer_estimate',costEur:10}];
  assert.equal(legPriceDisplay(selected[0]).label,'Assumed local transfer fare');
  assert.equal(itineraryPriceDisplay({route:{legs:[{}]},selected,known:10}).label,'Total incl. assumed transfers');
});

test('timeline displays exact selected carrier and overnight clocks, never fabricates a schedule',()=>{
  const chosen={option:{carrier:'Vueling',departureClock:'23:10',arrivalClock:'00:40',arrivalDayOffset:1,stops:0}};
  assert.deepEqual(journeyTiming(out,chosen),{departure:'23:10',arrival:'00:40',arrivalOffset:1,carrier:'Vueling',stops:0});
  assert.deepEqual(journeyTiming(out,{kind:'verified',option:null}),{departure:null,arrival:null,arrivalOffset:null,carrier:'',stops:null});
  assert.equal(journeyTiming(out,{option:{departureClock:'09:00',arrivalClock:'10:00'}}).arrivalOffset,null);
});
test('train timing uses the selected operator and inferable arrival offset only',()=>{
  const train=leg('BCN','MAD','2027-01-11','train');
  const option={operator:'Renfe',departureClock:'23:00',arrivalClock:'01:00',duration:'2h'};
  assert.equal(journeyTiming(train,{option}).arrivalOffset,1);
  assert.equal(journeyTiming(train,{option}).carrier,'Renfe');
  assert.equal(journeyTiming(train,{option:{...option,duration:''}}).arrivalOffset,null);
});
test('connection gap only compares known local clocks at the same airport and excludes the preferred stay',()=>{
  const a={leg:leg('BCN','LPA','2027-01-11'),option:{departureClock:'07:00',arrivalClock:'09:35',arrivalDayOffset:0}};
  const b={leg:leg('LPA','SPC','2027-01-11'),option:{departureClock:'11:50',arrivalClock:'12:40',arrivalDayOffset:0}};
  assert.equal(sameAirportConnectionMinutes(a,b,'SPC'),135);
  assert.equal(sameAirportConnectionMinutes(a,b,'LPA'),null);
  assert.equal(sameAirportConnectionMinutes({...a,option:{...a.option,arrivalDayOffset:undefined}},b,'SPC'),null);
  assert.equal(sameAirportConnectionMinutes(a,{...b,leg:{...b.leg,from:'TFN'}},'SPC'),null);
  assert.equal(sameAirportConnectionMinutes(a,{...b,option:{...b.option,departureClock:'08:00'}},'SPC'),null);
  assert.equal(sameAirportConnectionMinutes({...a,option:{...a.option,arrivalClock:'00:35',arrivalDayOffset:1}},{...b,leg:{...b.leg,date:'2027-01-12'},option:{...b.option,departureClock:'02:50'}},'SPC'),135);
});
test('long island labels are shortened without losing the airport identity in the renderer',()=>{
  assert.equal(compactCityLabel('Sta Cruz de la Palma, La Palma Island'),'La Palma');
  assert.equal(compactCityLabel('Gran Canaria Island'),'Gran Canaria');
  assert.equal(compactCityLabel('Barcelona'),'Barcelona');
  const js=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  assert.match(js,/class="journey-code">\$\{escapeHtml\(code\)\}/);
});
test('each journey exposes one search action and keeps manual controls behind a disclosure',()=>{
  const js=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  const [main,tools]=js.split('class="journey-main"')[1].split('class="journey-tools"');
  assert.match(main,/data-search=/);
  assert.doesNotMatch(main,/data-import-flight|data-import-train|data-edit=/);
  assert.match(tools,/data-import-flight/);assert.match(tools,/data-import-train/);assert.match(tools,/data-edit=/);
  assert.match(js,/openJourneyTools.has/);assert.match(js,/openDiagnostics.has/);
});

test('traveler warnings and recovery tools are available without exposing routine diagnostics',async()=>{
 const {showJourneyTools,travelerItineraryWarnings}=await import('../itinerary-display.mjs');
 assert.equal(showJourneyTools({price:{tone:'indicative'},leg:{mode:'flight'}}),false);
 assert.equal(showJourneyTools({developer:true,price:{tone:'indicative'}}),true);
 assert.equal(showJourneyTools({price:{tone:'missing'}}),true);
 assert.equal(showJourneyTools({price:{tone:'indicative'},connection:{status:'unknown'}}),true);
 assert.equal(showJourneyTools({price:{tone:'indicative'},leg:{mode:'transfer'}}),true);
 assert.deepEqual(travelerItineraryWarnings({assessment:{complete:true}}),[]);
 assert.match(travelerItineraryWarnings({assessment:{complete:true,assumedTransfers:1,stale:1}}).join(' '),/assumed.*24 hours/);
 const source=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
 assert.match(source,/developerDetails\?`<details class="manual-import-tools route-diagnostics"/);
});

test('12-hour display preserves local midnight, noon, evening and unknown values',async()=>{
  const {displayClock,displayLocalDateTime}=await import('../itinerary-display.mjs');
  assert.deepEqual(['00:00','01:05','11:59','12:00','13:05','22:30','23:59',null,'unknown'].map(displayClock),['12:00 am','1:05 am','11:59 am','12:00 pm','1:05 pm','10:30 pm','11:59 pm','','unknown']);
  assert.equal(displayLocalDateTime('2027-01-12T00:30'),'2027-01-12 12:30 am');
  assert.equal(displayLocalDateTime('Not available'),'Not available');
});
