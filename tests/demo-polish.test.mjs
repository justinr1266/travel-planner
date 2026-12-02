import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {itineraryText,unsupportedTripMessage,MULTI_STAY_MARKER,interpretationErrorMessage} from '../demo-polish.mjs';
import {protectReviewedTrip} from '../trip-consistency.mjs';
const request='Start in Madrid, spend January 11 to 14 in Milan, spend January 15 to 18 in Barcelona, end in Madrid';
test('explicit multiple stay requests are blocked even before interpretation',()=>{
  assert.match(unsupportedTripMessage(request),/one required vacation destination/);
  assert.match(protectReviewedTrip({request}).error,/one required vacation destination/);
});
test('AI marker blocks matching interpreted text but does not block revised requests',()=>{
  const original='Visit Milan and Barcelona in that order';
  const plan={hard_constraints:[MULTI_STAY_MARKER]};
  assert.ok(protectReviewedTrip({request:original},{parsedPlan:plan,parsedRequest:original}).error);
  assert.equal(protectReviewedTrip({request:'Visit Milan'},{parsedPlan:plan,parsedRequest:original}).error,null);
  assert.equal(unsupportedTripMessage('Start in Barcelona, spend a week in La Palma, connect through Tenerife if possible, end in Madrid'),null);
  assert.equal(unsupportedTripMessage('Spend a week in Milan or Barcelona'),null);
});
const leg=(from,to,date,mode='flight')=>({from,to,date,mode});
const legs=[leg('BCN','LPA','2027-01-11'),leg('LPA','SPC','2027-01-11'),leg('SPC','MAD','2027-01-18')];
const selected=legs.map((leg,i)=>({leg,kind:'flight_estimate',costEur:[35,67,55][i],option:{carrier:['Vueling','Canaryfly','Binter Canarias'][i],departureClock:['07:00','11:50','11:20'][i],arrivalClock:['09:35','12:40','22:45'][i],arrivalDayOffset:0}}));
const row={route:{legs,primaryStay:{destination:'SPC'}},selected,known:157,destinationStay:{minutes:10000,nights:7,arrivalDate:'2027-01-11',departureDate:'2027-01-18'},assessment:{},uncheckedConnections:1};
test('copied plan uses chosen journeys, total, connection gap and exact stay',()=>{
 const text=itineraryText(row,c=>({BCN:'Barcelona',LPA:'Gran Canaria Island',SPC:'La Palma',MAD:'Madrid'}[c]));
 for(const fragment of ['Estimated total: €157.00','Vueling','Barcelona (BCN) → Gran Canaria (LPA)','7:00 am → 9:35 am','2h 15m between flights','Stay in La Palma: 6d 22h 40m','€67.00','11:20 am → 10:45 pm','Connections need checking','not guaranteed booking offers'])assert.ok(text.includes(fragment),fragment);
});
test('copy keeps unknown schedules, overnight arrivals, and linked fares honest',()=>{
 const choices=[{...selected[0],option:{...selected[0].option,arrivalDayOffset:1},kind:'verified_roundtrip',charge:true,costEur:123},{...selected[1],kind:'verified_roundtrip',charge:false,costEur:0,option:null},{...selected[2],kind:'assumed_transfer_estimate',costEur:10,option:null}];
 const text=itineraryText({...row,selected:choices,known:133,assessment:{assumedTransfers:1}});
 assert.match(text,/\(\+1d\)/);assert.match(text,/Schedule to confirm/);assert.match(text,/Included in linked round-trip fare/);assert.doesNotMatch(text,/€0\.00/);assert.match(text,/verify timing and cost/);
});
test('interpretation failures distinguish service connectivity and timeout',()=>{
 assert.match(interpretationErrorMessage(new TypeError('fetch failed')),/npm run server/);
 assert.match(interpretationErrorMessage({name:'TimeoutError'}),/timed out/);
 assert.match(interpretationErrorMessage(new Error('Invalid date')),/Invalid date/);
});
test('new trip and clipboard fallback reuse the existing owner and preserve caches',()=>{
 const js=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
 assert.match(js,/resetTravelerTrip\(true\)/);assert.match(js,/if\(newTrip\)trip.request=''/);assert.match(js,/routes=\[\]; sessionCleared=true;selectedComparisonId=null/);
 assert.match(js,/navigator.clipboard.writeText\(text\)/);assert.match(js,/fallback.select\(\)/);assert.match(js,/selectedComparisonId!==exportButton.dataset.copyItinerary/);
});

test('explicit single preferred stay between endpoints does not trigger spurious model multi-stay marker',()=>{
 const prompt='I want to go on a trip from denver starting on january 19, maximizing time in new york city before ending in boston on january 26';
 assert.equal(unsupportedTripMessage(prompt,{hard_constraints:[MULTI_STAY_MARKER]}),null);
 assert.match(unsupportedTripMessage('Start in Denver, spend 3 nights in Chicago, maximizing time in New York before ending in Boston',{hard_constraints:[MULTI_STAY_MARKER]}),/one required vacation destination/);
});
