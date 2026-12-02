import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {estimateRoute,researchKey} from '../broad-research.mjs';
import {itineraryPriceDisplay,legPriceDisplay} from '../itinerary-display.mjs';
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
