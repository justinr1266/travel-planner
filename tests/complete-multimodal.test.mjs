import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePlannedRoutes} from '../route-engine.mjs';
import {expandHybridGround} from '../hybrid-ground.mjs';
import {buildResearchTasks} from '../research-priority.mjs';
import {estimateRoute,compareBroadRoutes,researchKey} from '../broad-research.mjs';
import {trainResearchKey} from '../train-research.mjs';
import {primaryStayLegIndices} from '../stay-boundaries.mjs';
import {comparisonRouteNodes,comparisonTitle} from '../comparison-view.mjs';
import {itineraryText} from '../demo-polish.mjs';
import {connectionWindows} from '../connection-windows.mjs';
import {itineraryBookingLinks} from '../booking-links.mjs';

// Synthetic fares and journey clocks, not a live provider timetable.
const records=[['LHR','London','GB','Heathrow','airport',51.47,-.45],['AMS','Amsterdam','NL','Schiphol','airport',52.31,4.77],['CDG','Paris','FR','Charles de Gaulle','airport',49.01,2.55]];
const plan={origin:'LHR',preferred:'AMS',destination:'CDG',depart_earliest:'2027-03-10',depart_latest:'2027-03-10',arrive_latest:'2027-03-17',priority:'balance',max_connections:0,intendedCities:{origin:'London',preferred:'Amsterdam',destination:'Paris'}};
const edges=[{mode:'train',fromAirport:'LHR',toAirport:'AMS',source:'Fixture'},{mode:'train',fromAirport:'AMS',toAirport:'CDG',source:'Fixture'}];
const opts={records,land:{LHR:1,AMS:2,CDG:2},maxRoutes:4,maxNearby:0};
const generate=p=>expandHybridGround(p,generatePlannedRoutes(p,{records}),edges,opts);
const routes=generate(plan),mode=r=>r.legs.map(l=>l.mode).join('+');
const byMode=m=>routes.find(r=>mode(r)===m);
const flight=byMode('flight+flight'),rail=byMode('train+train');
const now=new Date().toISOString();
const f=(l,departureClock,arrivalClock,estimatedEur)=>({from:l.from,to:l.to,date:l.date,departureClock,arrivalClock,estimatedEur,arrivalDayOffset:0,duration:'2h',stops:0});
const airCache=Object.fromEntries(flight.legs.map((l,i)=>[researchKey(l),{capturedAt:now,options:[f(l,i?'17:00':'07:00',i?'19:00':'09:00',90)]}]));
const t=(fromStation,toStation,departureClock,arrivalClock,fareEur,duration)=>({fromStation,toStation,departureClock,arrivalClock,fareEur,duration,operator:'Fixture'});
const first=t('London St Pancras','Amsterdam Centraal','08:00','12:00',35,'4h');
const second=t('Amsterdam Zuid','Paris Gare du Nord','18:00','21:00',30,'3h');
const record=(...options)=>({quoteStatus:'indicative',capturedAt:now,selected:options[0],options,searchEvidence:{source:'dated_link_and_visible_day'}});
const trainCache={[trainResearchKey(rail.legs[0])]:record(first),[trainResearchKey(rail.legs[1])]:record(second)};
const estimate=(r,cache=trainCache,extra={})=>estimateRoute(r,airCache,{}, {},{trainCache:cache,goal:'balance',timeWeight:50,assumeLocalTransfers:true,...extra});

test('four direct mode combinations fit the existing cap with just four unique provider searches',()=>{
 assert.deepEqual(new Set(routes.map(mode)),new Set(['flight+flight','train+flight','flight+train','train+train']));
 assert.equal(routes.length,4);
 const tasks=buildResearchTasks(routes);
 assert.equal(tasks.length,4);assert.equal(tasks.filter(t=>t.mode==='train').length,2);
 assert.ok(tasks.every(t=>t.routeIds.length===2));
 assert.ok(tasks.filter(t=>t.mode==='train').every(t=>t.railConfidence==='priority'));
 assert.ok(routes.every(r=>r.legs.length===2));
});
test('both rail legs project distinct real stations and calculate the same intended city stay',()=>{
 const row=estimate(rail);
 assert.equal(row.total,65);assert.equal(row.complete,true);assert.equal(row.conflicts,0);assert.equal(row.uncheckedConnections,0);
 assert.equal(row.destinationStay.minutes,7*1440+6*60);assert.equal(row.destinationStay.nights,7);
 assert.equal(row.route.legs[0].toLabel,'Amsterdam Centraal');assert.equal(row.route.legs[1].fromLabel,'Amsterdam Zuid');
 assert.notEqual(row.route.legs[0].to,row.route.legs[1].from);
 assert.deepEqual(primaryStayLegIndices(row.route),{arrivalIndex:0,departureIndex:1});
 assert.deepEqual(itineraryBookingLinks(row).links.map(l=>l.mode),['train','train']);
 const city=code=>({LHR:'London',AMS:'Amsterdam',CDG:'Paris'}[code]||code);
 assert.equal(comparisonTitle(row.route,city),'To Amsterdam');
 assert.equal(comparisonRouteNodes(row.route,city)[1].label,'Amsterdam');
 assert.equal(comparisonRouteNodes(row.route,city)[1].preferred,true);
 assert.match(itineraryText(row,city),/Stay in Amsterdam: 7d 6h/);
});
test('mixed direct modes have no artificial airport transfer at the vacation stay',()=>{
 const outbound=estimate(byMode('train+flight')),inbound=estimate(byMode('flight+train'));
 assert.equal(outbound.total,125);assert.equal(inbound.total,120);
 assert.equal(outbound.destinationStay.minutes,7*1440+5*60);
 assert.equal(inbound.destinationStay.minutes,7*1440+9*60);
 assert.equal(outbound.uncheckedConnections,0);assert.equal(inbound.uncheckedConnections,0);
 assert.deepEqual(connectionWindows(outbound.route),[]);
 const ranked=compareBroadRoutes(routes,airCache,{}, {},{trainCache,goal:'balance',timeWeight:50,assumeLocalTransfers:true});
 assert.equal(ranked[0].routeId,rail.id);
});
test('rail schedule choices respond to preference weights and leave the original quote cache intact',()=>{
 const earlier=t('London St Pancras','Amsterdam Centraal','06:00','10:00',50,'4h');
 const cache={...trainCache,[trainResearchKey(rail.legs[0])]:record(first,earlier)};
 const cheap=estimate(rail,cache,{timeWeight:0}),long=estimate(rail,cache,{timeWeight:100});
 assert.equal(cheap.total,65);assert.equal(long.total,80);
 assert.equal(long.destinationStay.minutes-cheap.destinationStay.minutes,120);
 assert.equal(cache[trainResearchKey(rail.legs[0])].selected,first);
});
test('uncertain rail day and impossible departure are not treated as verified stays',()=>{
 const unknown={...first,duration:'3h'};
 const result=estimate(rail,{...trainCache,[trainResearchKey(rail.legs[0])]:record(unknown)});
 assert.equal(result.destinationStay,null);assert.ok(result.uncheckedConnections>0);
 const sameDay={...rail,legs:[rail.legs[0],{...rail.legs[1],date:rail.legs[0].date}]};
 const impossible=t('Amsterdam Zuid','Paris Gare du Nord','10:00','13:00',30,'3h');
 const invalid=estimate(sameDay,{...trainCache,[trainResearchKey(sameDay.legs[1])]:record(impossible)});
 assert.ok(invalid.conflicts>0);assert.equal(invalid.complete,false);
});
test('late final rail and missing rail prices cannot be selected as a complete itinerary',()=>{
 const overnight=t('Amsterdam Zuid','Paris Gare du Nord','23:00','02:00',30,'3h');
 const late=estimate(rail,{...trainCache,[trainResearchKey(rail.legs[1])]:record(overnight)});
 assert.equal(late.deadline.status,'conflict');assert.equal(late.complete,false);
 const incomplete=estimate(rail,{[trainResearchKey(rail.legs[0])]:record(first)});
 assert.equal(incomplete.total,null);assert.equal(incomplete.complete,false);
});
test('explicit airport locks prevent replacing the corresponding journey, even with two published corridors',()=>{
 for(const [field,code] of [['origin','LHR'],['preferred','AMS'],['destination','CDG']]){
   const locked=generate({...plan,lockedAirports:{[field]:code}});
   assert.ok(!locked.some(r=>mode(r)==='train+train'));
   if(field==='preferred')assert.ok(locked.every(r=>mode(r)==='flight+flight'));
   if(field==='origin')assert.ok(locked.every(r=>r.legs[0].mode==='flight'));
   if(field==='destination')assert.ok(locked.every(r=>r.legs.at(-1).mode==='flight'));
 }
});

test('short stays across different terminals retain preliminary timing checks',()=>{
 const sameDay={...rail,legs:[rail.legs[0],{...rail.legs[1],date:rail.legs[0].date}]};
 const run=departure=>estimate(sameDay,{...trainCache,[trainResearchKey(sameDay.legs[1])]:record(t('Amsterdam Zuid','Paris Gare du Nord',departure,departure==='12:30'?'15:30':'18:00',30,'3h'))});
 assert.ok(run('12:30').conflicts>0);
 const plausible=run('15:00');assert.equal(plausible.conflicts,0);assert.ok(plausible.uncheckedConnections>0);
});
