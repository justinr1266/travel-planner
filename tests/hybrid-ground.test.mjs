import test from 'node:test';
import assert from 'node:assert/strict';
import {LOCATION_RECORDS} from '../location-resolver.mjs';
import {airportLandmass} from '../airport-landmass.mjs';
import {distanceKm,geographicStatus,discoverRailPairs,expandHybridGround} from '../hybrid-ground.mjs';
import {generatePlannedRoutes} from '../route-engine.mjs';
import {trainResearchKey,trainSearchUrl,trainResearchTasks,parseTrainCapture,automaticTrainSearchEvidence,indicativeTrainQuote} from '../train-research.mjs';
import {resolveRailAlternatives} from '../resolved-rail-routes.mjs';
import {legKey} from '../core.mjs';
import {matchingTrainJourneys} from '../train-import-readiness.mjs';
import {connectionWindows} from '../connection-windows.mjs';
import {estimateRoute} from '../broad-research.mjs';
const row=code=>LOCATION_RECORDS.find(r=>r[0]===code);
const plan={origin:'BCN',preferred:'SPC',destination:'MAD',depart_earliest:'2027-01-11',depart_latest:'2027-01-11',arrive_latest:'2027-01-18',priority:'more_time_at_preferred',max_connections:1};
const flights=generatePlannedRoutes(plan,{connectionCandidates:{outbound:[{code:'MAD',city:'Madrid',country:'Spain'}],inbound:[]}});
const gtfs=[{mode:'train',fromAirport:'BCN',toAirport:'MAD',fromStop:{id:'sants',name:'Barcelona Sants'},toStop:{id:'atocha',name:'Madrid Atocha'},dateVerified:true,source:'Renfe'},
{mode:'train',fromAirport:'BCN',toAirport:'ILD',fromStop:{id:'sants',name:'Barcelona Sants'},toStop:{id:'lleida',name:'Lleida-Pirineus'},source:'Renfe'}];
const routes=expandHybridGround(plan,flights,gtfs);
const cityRoute=routes.find(r=>r.networkEvidence?.toAirport==='MAD');
const train=cityRoute.legs.find(l=>l.mode==='train');
// Explicit legacy airport search fixture, never produced by the new generator.
const mad={kind:'airport',id:'MAD',label:row('MAD')[3],city:'Madrid',country:'ES',searchName:'Madrid Barajas Airport, Spain',airportCode:'MAD'};
const directTrain={...train,to:'MAD',toKind:'airport',toLabel:mad.label,researchEndpoints:{from:train.researchEndpoints.from,to:mad},airportTargeted:true};
const journey=(to='Madrid Atocha',fare='€19',from='Barcelona Sants')=>({fromStation:from,toStation:to,departureText:'5:40 AM',arrivalText:'8:57 AM',priceText:fare,provider:'Renfe',durationText:'3h 17m',changesText:'Direct'});
const capture=(journeys=[journey()])=>({sourceUrl:'https://www.omio.com/app/search-frontend/results/train',departureDateText:'Mon, Jan 11',cardSource:'omio_result_cards',journeys});

test('geography is a local screening signal: mainland Barcelona/Madrid, water-separated Britain, unknown island coverage',()=>{
  assert.equal(geographicStatus(row('BCN'),row('MAD')),'same_landmass');
  assert.equal(geographicStatus(row('LHR'),row('CDG')),'water_crossing');
  assert.equal(geographicStatus(row('MAD'),row('SPC')),'unknown');
  assert.ok(distanceKm(row('BCN'),row('MAD'))>450&&distanceKm(row('BCN'),row('MAD'))<550);
  assert.ok(Object.keys(airportLandmass).length>3000);
});
test('geography produces existing corridor and bounded nearby alternatives even without a GTFS feed',()=>{
  const pairs=discoverRailPairs(plan,flights,[],{maxNearby:2});
  assert.ok(pairs.some(e=>e.fromAirport==='BCN'&&e.toAirport==='MAD'&&e.kind==='geographic_plausibility'));
  assert.ok(pairs.length<=3);
  assert.ok(!pairs.some(e=>e.fromAirport==='SPC'||e.toAirport==='SPC'));
  assert.ok(expandHybridGround(plan,flights,[]).some(r=>r.networkEvidence?.kind==='geographic_plausibility'));
});
test('GTFS is positive corridor evidence even if landmass is unknown or different',()=>{
  const p={...plan,origin:'LHR',preferred:'CDG',destination:'MAD'};
  const f=generatePlannedRoutes(p);
  const edge={mode:'train',fromAirport:'LHR',toAirport:'CDG',dateVerified:true};
  assert.ok(discoverRailPairs(p,f,[edge]).some(e=>e.fromAirport==='LHR'&&e.toAirport==='CDG'&&e.kind==='gtfs_corridor'));
});
test('city-only generation uses one rail candidate, no fictitious origin transfer, and original final date',()=>{
  assert.equal(routes.filter(r=>r.networkEvidence?.toAirport==='MAD').length,1);
  assert.ok(routes.flatMap(r=>r.legs).filter(l=>l.mode==='train').every(l=>l.researchEndpoints.from.kind==='city'&&l.researchEndpoints.to.kind==='city'));
  assert.deepEqual(cityRoute.legs.map(l=>l.mode),['train','transfer','flight','flight']);
  assert.equal(train.fromKind,'city');assert.equal(train.toKind,'city');
  assert.equal(train.fromLabel,'Barcelona');assert.equal(train.toLabel,'Madrid');
  assert.equal(cityRoute.legs[1].from,train.to);assert.equal(cityRoute.legs[1].to,'MAD');
  assert.equal(cityRoute.legs.at(-1).date,'2027-01-18');
  assert.equal(cityRoute.networkEvidence.dateVerified,false);assert.equal(cityRoute.networkEvidence.corridorDated,true);
  assert.equal(train.verifiedSchedule,false);assert.equal(train.departureLocal,undefined);
  assert.ok(routes.some(r=>r.legs.every(l=>l.mode==='flight')));
});
test('country-qualified city searches deduplicate, exact station and airport cache keys stay distinct',()=>{
  const url=new URL(trainSearchUrl(train));
  assert.equal(url.searchParams.get('departurePosTerm'),'Barcelona, Spain');
  assert.equal(url.searchParams.get('arrivalPosTerm'),'Madrid, Spain');
  assert.equal(url.searchParams.get('travelMode'),'TRAIN');
  assert.equal(url.searchParams.get('departureDate'),'2027-01-11');
  const second={...train,researchEndpoints:{...train.researchEndpoints,to:{...train.researchEndpoints.to,airportCode:'OTHER'}}};
  assert.equal(trainResearchTasks([{legs:[train]},{legs:[second]}])[0].routeCount,2);
  assert.notEqual(trainResearchKey(train),trainResearchKey(directTrain));
  assert.notEqual(trainResearchKey(train),trainResearchKey({...train,researchEndpoints:undefined,fromLabel:'Barcelona Sants',toLabel:'Madrid Atocha'}));
});
test('city results allow different real stations but exclude different cities and airport arrivals',()=>{
  const snapshot=capture([journey(),journey('Madrid Chamartín','€29'),journey('Valencia Nord','€5'),journey('Madrid Barajas Airport','€4'),journey('Madrid Atocha','€1','Barcelona Venezuela')]);
  const parsed=parseTrainCapture(snapshot,train);
  assert.deepEqual(parsed.options.map(o=>o.fareEur),[19,29]);
  assert.equal(matchingTrainJourneys(snapshot,train).length,2);
  assert.equal(parsed.options[0].fromStation,'Barcelona Sants');assert.equal(parsed.options[0].toStation,'Madrid Atocha');
  assert.equal(automaticTrainSearchEvidence(snapshot,train,{openedUrl:trainSearchUrl(train)})?.yearIndependentlyVerified,false);
  assert.equal(automaticTrainSearchEvidence({...snapshot,departureDateText:'Tue, Jan 12'},train,{openedUrl:trainSearchUrl(train)}),null);
});
test('airport-targeted search cannot consume an ordinary station fare or the city-search cache',()=>{
  assert.ok(directTrain.airportTargeted);
  assert.equal(directTrain.toKind,'airport');assert.equal(directTrain.to,'MAD');
  assert.equal(parseTrainCapture(capture(),directTrain).options.length,0);
  assert.equal(automaticTrainSearchEvidence(capture(),directTrain,{openedUrl:trainSearchUrl(directTrain)}),null);
  const parsed=parseTrainCapture(capture([journey('Madrid Barajas Airport','€25')]),directTrain);
  assert.equal(parsed.options[0].fareEur,25);
  const cityQuote={quoteStatus:'indicative',selected:parseTrainCapture(capture(),train).options[0]};
  const cache={[trainResearchKey(train)]:cityQuote};
  assert.equal(indicativeTrainQuote(cache,directTrain),null);
  assert.equal(indicativeTrainQuote(cache,train).toStation,'Madrid Atocha');
  const row=estimateRoute(cityRoute,{},{},{},{trainCache:cache});
  assert.equal(row.selected[0].costEur,19);assert.equal(row.selected[1].kind,'missing');
  assert.ok(row.uncheckedConnections>0);
});
test('a city-station arrival time does not certify airport connection even if user enters a train arrival',()=>{
  const window=connectionWindows(cityRoute,{}, {groundTimes:{[train.key]:{arrivalDate:'2027-01-11',arrivalClock:'08:57',arrivalTimezone:'Europe/Madrid'}}})[0];
  assert.equal(window.status,'transfer_unverified');assert.equal(window.earliestDepartureLocal,null);
});
test('new city research requires structured endpoints; wrong mode/date and unstructured snippets cannot auto-cache',()=>{
  const cap=capture();
  assert.equal(parseTrainCapture({...cap,journeys:[],cards:['Barcelona Sants Madrid Atocha €1 08:00 10:00']},train).options.length,0);
  assert.equal(automaticTrainSearchEvidence({...cap,sourceUrl:cap.sourceUrl+'?travelMode=BUS'},train,{openedUrl:trainSearchUrl(train)}),null);
  assert.equal(automaticTrainSearchEvidence(cap,train,{openedUrl:trainSearchUrl(directTrain)}),null);
});
test('zero connection limit blocks adding speculative new flight hubs',()=>{
  const p={...plan,max_connections:0};const f=generatePlannedRoutes(p);
  assert.equal(expandHybridGround(p,f,gtfs).length,1);
});

test('MAD uses the browser-tested IATA Airport search term without changing its identity or city search',()=>{
  const url=new URL(trainSearchUrl(directTrain));
  assert.equal(url.searchParams.get('departurePosTerm'),'Barcelona, Spain');
  assert.equal(url.searchParams.get('arrivalPosTerm'),'MAD Airport');
  assert.equal(url.searchParams.get('departureDate'),'2027-01-11');
  assert.equal(url.searchParams.get('travelMode'),'TRAIN');
  assert.equal(url.searchParams.get('currency'),'EUR');
  assert.equal(directTrain.researchEndpoints.to.id,'MAD');
  assert.equal(new URL(trainSearchUrl(train)).searchParams.get('arrivalPosTerm'),'Madrid, Spain');
  const reversed={...directTrain,researchEndpoints:{from:directTrain.researchEndpoints.to,to:directTrain.researchEndpoints.from}};
  assert.equal(new URL(trainSearchUrl(reversed)).searchParams.get('departurePosTerm'),'MAD Airport');
  assert.equal(automaticTrainSearchEvidence(capture([journey('Madrid Barajas Airport')]),directTrain,{openedUrl:trainSearchUrl(directTrain)})?.source,'dated_link_and_visible_day');
  assert.equal(automaticTrainSearchEvidence(capture([journey('Madrid Atocha +8 km')]),directTrain,{openedUrl:trainSearchUrl(directTrain)}),null);
});
test('homepage cannot be used as proof of the requested city or airport search',()=>{
  assert.equal(automaticTrainSearchEvidence({...capture(),sourceUrl:'https://www.omio.com/'},train,{openedUrl:trainSearchUrl(train)}),null);
});

test('city quote projects actual stations and keeps the airport transfer separate',()=>{
  const cache={[trainResearchKey(train)]:{quoteStatus:'indicative',selected:parseTrainCapture(capture(),train).options[0]}};
  const out=resolveRailAlternatives(cityRoute,cache);
  const [rail,transfer]=out.legs;
  assert.equal(rail.fromLabel,'Barcelona Sants');assert.equal(rail.toLabel,'Madrid Atocha');
  assert.equal(transfer.from,rail.to);assert.equal(transfer.to,'MAD');
  assert.equal(transfer.verifiedSchedule,false);assert.equal(trainResearchKey(rail),trainResearchKey(train));
  assert.notEqual(rail.key,train.key);assert.equal(resolveRailAlternatives(out,cache),out);
  assert.equal(resolveRailAlternatives(cityRoute,{}),cityRoute);
  assert.equal(connectionWindows(out)[0].status,'transfer_unverified');
});
test('a rail leg between two flights has separate transfers on both sides, even across dates',()=>{
  const date='2027-01-11';
  const legs=[{mode:'flight',from:'LHR',to:'BCN',date:'2027-01-10'},{mode:'flight',from:'BCN',to:'MAD',date},{mode:'flight',from:'MAD',to:'SPC',date}].map(l=>({...l,key:legKey(l)}));
  const base={id:'dual-transfer',name:'Dual transfer',legs,places:{}};
  const options=expandHybridGround({...plan,origin:'LHR'},[base],gtfs,{maxRoutes:10});
  const rail=options.find(r=>r.legs.some(l=>l.mode==='train'&&l.fromLabel==='Barcelona'&&l.toLabel==='Madrid'));
  assert.deepEqual(rail.legs.map(l=>l.mode),['flight','transfer','train','transfer','flight']);
  assert.equal(rail.legs[1].from,'BCN');assert.equal(rail.legs[3].to,'MAD');
  const trainLeg=rail.legs[2];
  const cache={[trainResearchKey(trainLeg)]:{quoteStatus:'indicative',selected:parseTrainCapture(capture(),trainLeg).options[0]}};
  const out=resolveRailAlternatives(rail,cache);
  assert.equal(out.legs[1].to,out.legs[2].from);assert.equal(out.legs[3].from,out.legs[2].to);
});
