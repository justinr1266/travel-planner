import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {flightReadiness} from '../flight-import-readiness.mjs';
import {parseGoogleFlightsSearchResults,searchOptionMatchesLeg} from '../google-flights-search.mjs';

// Execute the actual production DOM adapter with mocked card elements. It
// exports its pure capture helpers only in a test/module environment.
const source=readFileSync(new URL('../flights-overlay.js',import.meta.url),'utf8');
const sandbox={module:{exports:{}},URL};
vm.runInNewContext(source,sandbox);
const {cardRecord,collectCards,capturePayload,escapeAttribute}=sandbox.module.exports;
const MAD_SPC_2027='https://www.travelimpactmodel.org/lookup/flight?itinerary=MAD-SPC-I2-1531-20270111';
const iberiaLabel='From 163 euros round trip total. Nonstop flight with Iberia Express. Leaves Adolfo Suárez Madrid-Barajas Airport at 11:30 AM on Monday, January 11 and arrives at La Palma Airport at 1:35 PM on Monday, January 11. Total duration 3 hr 5 min. Unknown emissions. Select flight';
const operatedLabel='From 172 euros round trip total. Nonstop flight with Iberia. Operated by Iberia Express. Leaves Adolfo Suárez Madrid-Barajas Airport at 11:30 AM on Monday, January 11 and arrives at La Palma Airport at 1:35 PM on Monday, January 11. Total duration 3 hr 5 min. Select flight';
function fakeCard(label,{travel=MAD_SPC_2027,codes=['MAD','SPC'],visible=true}={}) {
  const link={getAttribute:name=>name==='aria-label'?label:''};
  const card={
    querySelector:selector=>selector.includes('[role="link"]')?link:null,
    querySelectorAll:selector=>selector==='div,span'?codes.map(code=>({children:[],textContent:code})):
      selector==='[data-travelimpactmodelwebsiteurl]'?(travel?[{getAttribute:()=>travel}]:[]):[],
    getClientRects:()=>visible?[{left:50,right:800,top:100,bottom:200}]:[]
  };
  link.closest=selector=>selector==='li'?card:null;
  return {card,link};
}
test('per-card overlay snapshot feeds the current Google Flights importer safely',()=>{
  const {card}=fakeCard(iberiaLabel);
  const record=cardRecord(card);
  assert.equal(record.from,'MAD');assert.equal(record.to,'SPC');
  assert.equal(record.dateISO,'2027-01-11');
  assert.equal(record.price,163);assert.equal(record.carrier,'Iberia Express');
  assert.equal(record.depart,'11:30 AM');assert.equal(record.arrive,'1:35 PM');
  const parsed=parseGoogleFlightsSearchResults(record.snapshot);
  assert.equal(parsed.options.length,1);
  assert.equal(parsed.options[0].dateISO,'2027-01-11');
  assert.equal(parsed.options[0].departureClock,'11:30');
  assert.equal(parsed.options[0].arrivalClock,'13:35');
  assert.equal(parsed.options[0].quotedRoundTripEur,163);
  assert.equal(parsed.options[0].priceScope,'round_trip_search_quote');
});
test('overlay page import keeps separate prices for same-time flights',()=>{
  const first=fakeCard(iberiaLabel);const second=fakeCard(operatedLabel);
  const root={querySelectorAll:()=>[first.link,second.link,first.link]};
  const cards=collectCards(root);
  assert.equal(cards.length,2);
  const payload=capturePayload(cards,'https://www.google.com/travel/flights/search','2026-11-13T00:00:00Z');
  assert.equal(payload.captureCount,2);assert.equal(payload.captureMode,'page');
  assert.equal(payload.sourceUrl,'https://www.google.com/travel/flights/search');
  const parsed=parseGoogleFlightsSearchResults(payload.text);
  assert.equal(parsed.options.length,2);
  assert.equal(parsed.options.map(o=>o.carrier).join('|'),'Iberia Express|Iberia');
  assert.equal(parsed.options.map(o=>o.quotedRoundTripEur).join('|'),'163|172');
  assert.equal(parsed.options.every(option=>searchOptionMatchesLeg(option,{
    key:'MAD|SPC|2027-01-11|flight',mode:'flight',from:'MAD',to:'SPC',date:'2027-01-11'
  })),true);
});
test('connecting flight destinations come from visible endpoint codes rather than intermediate emissions leg',()=>{
  const label='From 131 euros round trip total. 1 stop flight with Binter Canarias. Leaves Madrid Airport at 7:00 AM on Monday, January 11 and arrives at La Palma Airport at 10:30 AM on Monday, January 11. Total duration 4 hr 30 min. Select flight';
  const {card}=fakeCard(label,{travel:'https://www.travelimpactmodel.org/lookup/flight?itinerary=MAD-TFN-NT-6073-20270111',codes:['MAD','SPC']});
  const record=cardRecord(card); const option=parseGoogleFlightsSearchResults(record.snapshot).options[0];
  assert.equal(option.from,'MAD');assert.equal(option.to,'SPC');
  assert.equal(option.stops,1);
  assert.equal(option.quotedRoundTripEur,131);
});
test('card capture is limited to supported cards and skips hidden cards',()=>{
  const visible=fakeCard(iberiaLabel),hidden=fakeCard(operatedLabel,{visible:false});
  const unrelated=fakeCard('From $100 one way. Travel to La Palma.');
  const cards=collectCards({querySelectorAll:()=>[hidden.link,unrelated.link,visible.link]});
  assert.equal(cards.length,1);
  assert.equal(capturePayload(cards,'https://www.google.com/travel/flights').captureMode,'card');
  assert.throws(()=>capturePayload([],'https://www.google.com/travel/flights'),/No supported/);
});
test('attribute serialization escapes untrusted labels and no automatic fare save is possible',()=>{
  const name='From 163 euros round trip total. Nonstop flight with Air & Co. Leaves Madrid Airport at 11:30 AM on Monday, January 11 and arrives at La Palma Airport at 1:35 PM on Monday, January 11. Total duration 3 hr. Select flight';
  const record=cardRecord(fakeCard(name).card);
  assert.match(record.snapshot,/Air &amp; Co/);
  assert.equal(escapeAttribute('"<script>'),'&quot;&lt;script&gt;');
  assert.doesNotMatch(source,/fetch\(|XMLHttpRequest|chrome\.cookies/);
  assert.match(source,/chrome\.storage\.local\.set\(\{pendingFlightCapture:payload\}\)/);
});
test('manifest scope and side-panel bridge are correctly configured',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../manifest.json',import.meta.url),'utf8'));
  assert.equal(manifest.version,JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version);
  assert.equal(manifest.content_scripts[0].matches[0],'https://www.google.com/travel/flights*');
  assert.equal(manifest.content_scripts[0].js[0],'flights-overlay.js');
  assert.equal(manifest.permissions.includes('scripting'),false);
  const panel=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  assert.match(panel,/routewise:show-flight-overlay/);
  assert.match(panel,/if\(importLegKey && pendingFlightCapture\?\.text\)usePendingCapture\(\)/);
});

test('explicit no-results Google Flights screen is recognized despite nearby airport prices',()=>{
  const {explicitNoMatchingFlights,sameOpenedSearch}=sandbox.module.exports;
  const heading={textContent:'No options matching your search'};
  const announcement={textContent:'No results returned, alternative suggestions found.'};
  const main={
    textContent:'Search results No results returned, alternative suggestions found. No options matching your search Try changing your dates or destination to see results Fly from BCN from €208 Fly from VLC from €114',
    querySelectorAll:selector=>selector==='h3'?[heading]:selector==='[aria-live]'?[announcement]:[]
  };
  const page={querySelector:selector=>selector==='[role="main"]'?main:null};
  assert.equal(explicitNoMatchingFlights(page),true);
  const url='https://www.google.com/travel/flights/search?tfs=EXACT_REU_SPC_20270111&curr=EUR';
  assert.equal(sameOpenedSearch(url,url),true);
  assert.equal(sameOpenedSearch(url.replace('EXACT_REU','EXACT_BCN'),url),false);
  assert.equal(sameOpenedSearch(url.replace('curr=EUR','curr=USD'),url),false);
  assert.equal(explicitNoMatchingFlights({querySelector:()=>null}),false);
  assert.equal(explicitNoMatchingFlights({querySelector:()=>({...main,querySelectorAll:selector=>selector==='h3'?[{textContent:'Try nearby airports'}]:[]})}),false);
  assert.equal(explicitNoMatchingFlights({querySelector:()=>({...main,querySelectorAll:selector=>selector==='h3'?[heading]:[] ,textContent:'No flights found? not sure'})}),false);
});

test('two-day arrival survives real overlay capture and raw HTML import',()=>{
  const label='From 142 euros one way. 1 stop flight with Iberia and Binter Canarias. Leaves Barcelona Airport at 11:10 PM on Monday, January 11 and arrives at La Palma Airport at 10:05 AM on Wednesday, January 13. Total duration 35 hr 55 min. Select flight';
  const {card}=fakeCard(label,{travel:'https://www.travelimpactmodel.org/lookup/flight?itinerary=BCN-MAD-IB-1234-20270111',codes:['BCN','SPC']});
  const option=parseGoogleFlightsSearchResults(cardRecord(card).snapshot).options[0];
  assert.equal(option.arrivalDayOffset,2);
  assert.equal(option.duration,'35 hr 55 min');
  const raw=`<li><div role="link" aria-label="${label}"></div><span>BCN</span><span>SPC</span></li>`;
  assert.equal(parseGoogleFlightsSearchResults(raw).options[0].arrivalDayOffset,2);
  const legacy=cardRecord(card).snapshot.replace(/data-routewise-arrival-date-label="[^"]*"/,'data-routewise-arrival-offset="1"');
  assert.equal(parseGoogleFlightsSearchResults(legacy).options[0].arrivalDayOffset,2);
});
test('arrival date offsets support year and leap-day boundaries and do not invent unsupported dates',()=>{
  const parse=(dep,arr,date)=>{
    const label=`From 100 euros one way. 1 stop flight with Iberia. Leaves Barcelona Airport at 11:10 PM on ${dep} and arrives at La Palma Airport at 10:05 AM on ${arr}. Total duration 35 hr 55 min. Select flight`;
    const {card}=fakeCard(label,{travel:`https://www.travelimpactmodel.org/lookup/flight?itinerary=BCN-MAD-IB-1234-${date}`,codes:['BCN','SPC']});
    return parseGoogleFlightsSearchResults(cardRecord(card).snapshot).options[0].arrivalDayOffset;
  };
  assert.equal(parse('Thursday, December 31','Saturday, January 2','20261231'),2);
  assert.equal(parse('Monday, February 28','Wednesday, March 1','20280228'),2);
  assert.equal(parse('Monday, January 11','Thursday, January 14','20270111'),null);
});

test('flight readiness uses elapsed stable time rather than faster poll count',()=>{
  const ready=flightReadiness();
  const cards=[{price:82,snapshot:'flight A'}];
  for(let now=0;now<750;now+=250)assert.equal(ready(cards,false,now),'waiting');
  assert.equal(ready(cards,false,750),'priced');
});
test('new flight cards and changing prices restart the stabilization window',()=>{
  const ready=flightReadiness();
  const a={price:82,snapshot:'flight A 82'};
  const b={price:95,snapshot:'flight B 95'};
  assert.equal(ready([a],false,0),'waiting');
  assert.equal(ready([a,b],false,1750),'waiting');
  const changed=[{price:75,snapshot:'flight A 75'},b];
  assert.equal(ready(changed,false,3500),'waiting');
  assert.equal(ready(changed,false,3750),'waiting');
  assert.equal(ready(changed,false,4000),'waiting');
  assert.equal(ready(changed,false,4250),'priced');
});
test('transient no-options and unpriced results do not qualify as stable',()=>{
  const ready=flightReadiness();
  assert.equal(ready([],true,0),'waiting');
  assert.equal(ready([],false,1500),'waiting');
  assert.equal(ready([],true,1750),'waiting');
  assert.equal(ready([],true,3250),'waiting');
  assert.equal(ready([],true,3500),'empty');
  const unpriced=[{price:null,snapshot:'loading'}];
  assert.equal(ready(unpriced,false,3750),'waiting');
  assert.equal(ready(unpriced,false,7000),'waiting');
  assert.equal(ready([{price:82,snapshot:'flight A'}],false,7250),'waiting');
});


test('standard mode retains two-second observation and fast mode needs four samples',()=>{
  const cards=[{price:82,snapshot:'flight A'}];
  const standard=flightReadiness({standard:true});
  for(let now=0;now<2000;now+=250)assert.equal(standard(cards,false,now),'waiting');
  assert.equal(standard(cards,false,2000),'priced');
  const fast=flightReadiness();
  for(const now of [0,1000,2000])assert.equal(fast(cards,false,now),'waiting');
  assert.equal(fast(cards,false,3000),'priced');
});
test('cosmetic accessibility prose and card ordering do not restart stable structured fields',()=>{
  const ready=flightReadiness();
  const card=(price,prose)=>({price,snapshot:`<li data-routewise-price="${price}"><div aria-label="${prose}"></div></li>`});
  assert.equal(ready([card(82,'loading'),card(95,'other')],false,0),'waiting');
  assert.equal(ready([card(95,'other'),card(82,'cheapest')],false,250),'waiting');
  assert.equal(ready([card(82,'changed'),card(95,'other')],false,500),'waiting');
  assert.equal(ready([card(95,'other'),card(82,'done')],false,750),'priced');
  assert.equal(ready([card(95,'other'),card(81,'done')],false,1000),'waiting');
});


test('partially priced or unknown arrival cards retain the conservative window',()=>{
  const options=[
    [{price:82,snapshot:'flight A'},{price:null,snapshot:'loading'}],
    [{price:82,snapshot:'<li data-routewise-arrival-offset="unknown"></li>'}]
  ];
  for(const cards of options){
    const ready=flightReadiness();
    for(let now=0;now<2000;now+=250)assert.equal(ready(cards,false,now),'waiting');
    assert.equal(ready(cards,false,2000),'priced');
  }
});

const chinaConnection='From 212 euros one way. 1 stop flight with China Southern. Leaves Tan Son Nhat International Airport at 2:35 AM on Wednesday, February 17 and arrives at Kansai International Airport at 2:10 PM on Wednesday, February 17. Total duration 9 hr 35 min. Select flight';
const chain='https://www.travelimpactmodel.org/lookup/flight?itinerary=SGN-CAN-CZ-123-20270217,CAN-KIX-CZ-456-20270217';
test('connecting flight route text can be a parent with nested airport spans and separate layover code',()=>{
  const {card}=fakeCard(chinaConnection,{travel:chain,codes:['SGN','KIX','CAN']});
  const query=card.querySelectorAll;
  card.querySelectorAll=selector=>selector==='div,span'?[...query(selector),{children:[{},{}],textContent:'SGN–KIX'}]:query(selector);
  const result=parseGoogleFlightsSearchResults(cardRecord(card).snapshot).options[0];
  assert.deepEqual([result.from,result.to,result.stops,result.displayedPriceEur],['SGN','KIX',1,212]);
  assert.equal(searchOptionMatchesLeg(result,{mode:'flight',from:'SGN',to:'KIX',date:'2027-02-17'}),true);
});
test('explicit layover duration identifies a third standalone code without assuming requested endpoints',()=>{
  const record=cardRecord(fakeCard(chinaConnection,{travel:'',codes:['SGN','KIX','CAN','3 hr 20 min CAN']}).card);
  assert.deepEqual([record.from,record.to],['SGN','KIX']);
  assert.equal(cardRecord(fakeCard(chinaConnection,{travel:'',codes:['SGN','KIX','CAN']}).card),null);
});
test('complete directed emissions chain identifies endpoints; partial or disconnected metadata is rejected',()=>{
  const make=(travel,codes=['SGN','CAN','KIX'])=>cardRecord(fakeCard(chinaConnection,{travel,codes}).card);
  const record=make(chain.replace(',','%2C'));
  assert.deepEqual([record.from,record.to],['SGN','KIX']);
  assert.equal(make(chain.split(',')[0]),null);
  assert.equal(make(chain.replace('CAN-KIX','HKG-KIX')),null);
  assert.equal(make(chain,['SGN','CAN','NRT']),null);
  const conflict=make(chain,['SGN–KIX','SGN–NRT']);assert.equal(conflict,null);
});
test('flight coverage counts rejected cards without counting unrelated or hidden elements',()=>{
  const a=fakeCard(chinaConnection,{travel:chain,codes:['SGN','CAN','KIX']});
  const b=fakeCard(chinaConnection,{travel:'',codes:['SGN','CAN','KIX']});
  const c=fakeCard(chinaConnection,{visible:false});
  const other=fakeCard('Help with your booking');
  const result=sandbox.module.exports.collectCardDiagnostics({querySelectorAll:selector=>selector==='li'?[a.card,b.card,c.card,other.card]:[a.link,b.link]});
  assert.equal(result.observed,2);assert.equal(result.rejected,1);assert.equal(result.records.length,1);
});
test('contradictory emissions date and visible departure date cannot be imported',()=>{
  const record=cardRecord(fakeCard(chinaConnection,{travel:chain.replaceAll('20270217','20270216'),codes:['SGN–KIX']}).card);
  assert.equal(parseGoogleFlightsSearchResults(record.snapshot),null);
});
