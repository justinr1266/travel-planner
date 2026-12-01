import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parseTrainCapture,trainSearchUrl,trainResearchKey,automaticTrainSearchEvidence,indicativeTrainQuote,runAirportFirstTrainSearch} from '../train-research.mjs';
import {airportCityFallback} from '../train-endpoints.mjs';
import {matchingTrainJourneys,trainResultFingerprint} from '../train-import-readiness.mjs';
import {resolveRailAlternatives} from '../resolved-rail-routes.mjs';
import {connectionWindows} from '../connection-windows.mjs';
import {estimateRoute} from '../broad-research.mjs';
import {legKey} from '../core.mjs';
const date='2027-01-11';
const bcn={kind:'city',id:'city:ES:barcelona',label:'Barcelona',city:'Barcelona',country:'ES',searchName:'Barcelona, Spain',airportCode:'BCN'};
const mad={kind:'airport',id:'MAD',label:'Adolfo Suarez Madrid Barajas Airport',city:'Madrid',country:'ES',searchName:'Madrid Barajas Airport, Spain',airportCode:'MAD'};
const train={mode:'train',date,from:bcn.id,to:mad.id,fromLabel:bcn.label,toLabel:mad.label,fromKind:'city',toKind:'airport',researchEndpoints:{from:bcn,to:mad},optionalAirportSearch:true};
train.key=legKey(train);
const flight={mode:'flight',from:'MAD',to:'SPC',date};flight.key=legKey(flight);
const route={id:'test',legs:[train,flight],places:{[bcn.id]:bcn.label,MAD:mad.label}};
const alt={fromStation:'Barcelona Sants',toStation:'Madrid-Puerta de Atocha-Almudena Grandes',departureText:'8:45 AM',arrivalText:'12:02 PM',durationText:'3h 17m',changesText:'Direct',priceText:'€19',provider:'iryo',alternativeRoute:true,toDistanceKm:8,fromDistanceKm:null};
const cap=(journeys=[alt])=>({ok:true,readyState:'complete',tabComplete:true,sourceUrl:'https://www.omio.com/app/search-frontend/results/test/train',cardSource:'omio_result_cards',departureDateText:'Mon, Jan 11',journeys});
const cacheFor=(leg=train,journey=alt)=>{const parsed=parseTrainCapture(cap([journey]),leg);assert.equal(parsed.options.length,1);return {[trainResearchKey(leg)]:{...parsed,selected:parsed.options[0]}};};
test('explicit nearby Madrid station is a partial airport-targeted option, never an exact station/airport match',()=>{
  const parsed=parseTrainCapture(cap(),train);const option=parsed.options[0];
  assert.equal(option.fareEur,19);assert.equal(option.toDistanceKm,8);assert.equal(option.transferRequired,true);assert.equal(option.stationMatch,false);assert.equal(option.endpointMatch,true);
  assert.equal(option.arrivalClock,'12:02');assert.equal(matchingTrainJourneys(cap(),train).length,1);
  assert.ok(automaticTrainSearchEvidence(cap(),train,{openedUrl:trainSearchUrl(train)}));
  assert.equal(automaticTrainSearchEvidence({...cap(),departureDateText:'Tue, Jan 12'},train,{openedUrl:trainSearchUrl(train)}),null);
  assert.notEqual(trainResultFingerprint(cap(),train),trainResultFingerprint(cap([{...alt,toDistanceKm:9}]),train));
});
test('reject ambiguous badges, wrong cities, missing endpoint markers, mismatched distances, non-Omio cards',()=>{
  for(const card of [{...alt,alternativeRoute:false},{...alt,toDistanceKm:null},{...alt,toStation:'Valencia Nord'},{...alt,toStation:'Madrid Atocha +9 km'}, {...alt,toDistanceKm:Infinity},{...alt,toDistanceKm:-1},{...alt,toDistanceKm:101},{...alt,fromDistanceKm:3},{...alt,toStation:'Madrid Barajas Airport'}]){
    assert.equal(parseTrainCapture(cap([card]),train).options.length,0,JSON.stringify(card));
  }
  assert.equal(parseTrainCapture({...cap(),cardSource:'journey_elements'},train).options.length,0);
  assert.equal(parseTrainCapture(cap([{...alt,toStation:'Madrid Atocha +8 km',toDistanceKm:null}]),train).options[0].toDistanceKm,8);
});
test('selected nearby-station quote projects actual station identities and a separate unpriced transfer without mutating candidates',()=>{
  const cache=cacheFor(),out=resolveRailAlternatives(route,cache);
  assert.deepEqual(out.legs.map(l=>l.mode),['train','transfer','flight']);
  const [rail,transfer]=out.legs;
  assert.equal(rail.fromLabel,'Barcelona Sants');assert.equal(rail.toLabel,alt.toStation);assert.equal(transfer.from,rail.to);assert.equal(transfer.to,'MAD');
  assert.equal(transfer.omioDistanceKm,8);assert.equal(transfer.verifiedSchedule,false);
  assert.equal(trainResearchKey(rail),trainResearchKey(train));assert.notEqual(rail.key,train.key);
  assert.equal(indicativeTrainQuote(cache,rail).fareEur,19);
  assert.equal(resolveRailAlternatives(out,cache),out);
  assert.equal(resolveRailAlternatives(route,{}),route);assert.equal(route.legs.length,2);
  const comparison=estimateRoute(route,{},{},{},{trainCache:cache});
  assert.equal(comparison.known,19);assert.equal(comparison.total,null);assert.equal(comparison.selected[1].kind,'missing');assert.ok(comparison.uncheckedConnections>0);
  assert.equal(connectionWindows(out,{}, {groundTimes:{[rail.key]:{arrivalDate:date,arrivalClock:'12:02',arrivalTimezone:'Europe/Madrid'}}})[0].status,'transfer_unverified');
});
test('reverse airport departure and dual airport alternatives add origin transfer(s) on the correct side',()=>{
  const reverse={...train,from:'MAD',to:bcn.id,fromLabel:mad.label,toLabel:bcn.label,fromKind:'airport',toKind:'city',researchEndpoints:{from:mad,to:bcn}};reverse.key=legKey(reverse);
  const rev={...alt,fromStation:alt.toStation,toStation:alt.fromStation,fromDistanceKm:8,toDistanceKm:null};
  const out=resolveRailAlternatives({legs:[reverse]},cacheFor(reverse,rev));
  assert.deepEqual(out.legs.map(l=>l.mode),['transfer','train']);assert.equal(out.legs[0].from,'MAD');assert.equal(out.legs[0].to,out.legs[1].from);
  const bcnAirport={...bcn,id:'BCN',label:'Barcelona El Prat Airport',kind:'airport'};
  const dual={...train,from:'BCN',fromKind:'airport',researchEndpoints:{from:bcnAirport,to:mad}};dual.key=legKey(dual);
  const both=resolveRailAlternatives({legs:[dual]},cacheFor(dual,{...alt,fromDistanceKm:12}));
  assert.deepEqual(both.legs.map(l=>l.mode),['transfer','train','transfer']);assert.equal(both.legs[0].from,'BCN');assert.equal(both.legs[2].to,'MAD');
});
test('content script captures only a distance nested in a station field, not a card-wide distance',()=>{
  const e=(innerText)=>({innerText,getClientRects:()=>[{}]});
  const fields={price:'€19',departurePosition:'Barcelona Sants',arrivalPosition:'Madrid-Puerta de Atocha-Almudena Grandes\n+8 km',departureTime:'8:45 AM',arrivalTime:'12:02 PM',duration:'3h 17m',numberOfChanges:'Direct'};
  const card={...e('Recommended Alternative route Barcelona Sants Madrid Atocha +8 km'),querySelector:selector=>selector.startsWith('img')?{getAttribute:()=> 'iryo'}:e(fields[selector.match(/"([^"]+)"/)[1]]||'')};
  let listener;const context={location:{hostname:'www.omio.com',href:cap().sourceUrl},document:{querySelectorAll:()=>[card],querySelector:()=>e('Mon, Jan 11'),title:'Train results',readyState:'complete'},chrome:{runtime:{onMessage:{addListener:fn=>{listener=fn;}}}}};
  vm.runInNewContext(readFileSync(new URL('../train-results.js',import.meta.url),'utf8'),context);
  let result;listener({type:'routewise:capture-train-results'},null,r=>{result=r;});
  assert.equal(result.journeys[0].toDistanceKm,8);assert.equal(result.journeys[0].fromDistanceKm,null);assert.equal(result.journeys[0].alternativeRoute,true);assert.equal(result.journeys[0].toStation,alt.toStation);
  fields.arrivalPosition=alt.toStation;listener({type:'routewise:capture-train-results'},null,r=>{result=r;});
  assert.equal(result.journeys[0].toDistanceKm,null);assert.equal(parseTrainCapture(result,train).options.length,0);
});

const task={key:trainResearchKey(train),leg:train,from:bcn.label,to:mad.label,date};
const cityCard={...alt,alternativeRoute:false,toDistanceKm:null};
test('city fallback uses original key but city endpoints and distinct dated search proof',()=>{
  const fallback=airportCityFallback(task);
  assert.equal(fallback.key,task.key);
  assert.equal(new URL(trainSearchUrl(fallback)).searchParams.get('arrivalPosTerm'),'Madrid, Spain');
  const parsed=parseTrainCapture(cap([cityCard]),fallback);
  assert.equal(parsed.key,task.key);assert.equal(parsed.options[0].cityFallback,true);
  assert.equal(parsed.options[0].stationMatch,false);assert.equal(parsed.options[0].toDistanceKm,null);
  assert.equal(parseTrainCapture(cap([cityCard]),task).options.length,0);
  assert.ok(automaticTrainSearchEvidence(cap([cityCard]),fallback,{openedUrl:trainSearchUrl(fallback)}));
  assert.equal(automaticTrainSearchEvidence(cap([cityCard]),fallback,{openedUrl:trainSearchUrl(task)}),null);
  assert.equal(automaticTrainSearchEvidence({...cap([cityCard]),departureDateText:'Tue, Jan 12'},fallback,{openedUrl:trainSearchUrl(fallback)}),null);
  const cache={[task.key]:{...parsed,selected:parsed.options[0]}};
  const out=resolveRailAlternatives(route,cache);
  assert.deepEqual(out.legs.map(l=>l.mode),['train','transfer','flight']);
  assert.equal(out.legs[1].omioDistanceKm,null);assert.equal(out.legs[1].to,'MAD');
  assert.equal(indicativeTrainQuote(cache,out.legs[0]).fareEur,19);
  assert.equal(estimateRoute(route,{},{},{},{trainCache:cache}).total,null);
  assert.equal(connectionWindows(out)[0].status,'transfer_unverified');
  assert.equal(resolveRailAlternatives(route,{}),route);
});
test('dual airport fallback clears airport IDs and inserts both transfers',()=>{
  const from={...bcn,id:'BCN',kind:'airport',label:'Barcelona El Prat Airport',omioPositionId:123};
  const to={...mad,omioPositionId:314957};
  const leg={...train,from:'BCN',fromKind:'airport',researchEndpoints:{from,to}};
  const t={...task,leg,key:trainResearchKey(leg)};
  const url=new URL(trainSearchUrl(t));
  assert.equal(url.searchParams.get('departurePosTerm'),'BCN Airport');
  assert.equal(url.searchParams.get('arrivalPosTerm'),'MAD Airport');
  assert.equal(url.searchParams.get('arrivalPos'),'314957');
  const fallback=airportCityFallback(t),fallbackUrl=new URL(trainSearchUrl(fallback));
  assert.equal(fallbackUrl.searchParams.has('departurePos'),false);assert.equal(fallbackUrl.searchParams.has('arrivalPos'),false);
  const p=parseTrainCapture(cap([cityCard]),fallback);
  const out=resolveRailAlternatives({legs:[leg]},{[t.key]:{...p,selected:p.options[0]}});
  assert.deepEqual(out.legs.map(l=>l.mode),['transfer','train','transfer']);
  assert.equal(out.legs[0].from,'BCN');assert.equal(out.legs[2].to,'MAD');
});
test('airport-first orchestration retries only once and does not retry success, review, stop or city-only',async()=>{
  for(const [result,stopped,expected] of [[{ok:true},false,1],[{ok:false},false,1],[{ok:false,retryCity:true},true,1],[{ok:false,retryCity:true},false,2]]){
    const calls=[];await runAirportFirstTrainSearch(task,{attempt:async t=>{calls.push(t);return result;},shouldStop:()=>stopped});
    assert.equal(calls.length,expected);if(expected===2)assert.equal(calls[1].fallbackFor,train);
  }
  const calls=[];await runAirportFirstTrainSearch(airportCityFallback(task),{attempt:async t=>{calls.push(t);return {ok:false,retryCity:true};}});assert.equal(calls.length,1);
});
