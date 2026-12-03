import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGtfsNetwork,discoverGroundEdges} from '../gtfs-network.mjs';
import {discoverGroundNetwork} from '../server.mjs';
import {generatePlannedRoutes} from '../route-engine.mjs';
import {expandHybridGround,discoverRailPairs} from '../hybrid-ground.mjs';
import {buildResearchTasks,rankResearchTasks} from '../research-priority.mjs';
import {runMultimodalResearchQueue} from '../multimodal-research-queue.mjs';
import {trainResearchKey} from '../train-research.mjs';
import {researchKey} from '../broad-research.mjs';

// Synthetic GTFS trip patterns; not a claim about an actual operator timetable.
const records=[
 ['LHR','London','GB','Heathrow Airport','airport',51.47,-.45,'large_airport','London','LON'],
 ['LCY','London','GB','London City Airport','airport',51.50,.05,'medium_airport','London','LON'],
 ['AMS','Amsterdam','NL','Schiphol Airport','airport',52.31,4.77,'large_airport','Amsterdam','AMS'],
 ['CDG','Paris (Roissy-en-France)','FR','Charles de Gaulle Airport','airport',49.01,2.55,'large_airport','Paris','PAR'],
 ['ORY','Paris (Orly)','FR','Orly Airport','airport',48.72,2.38,'large_airport','Paris','PAR']
];
const land={LHR:'britain',LCY:'britain',AMS:'continent',CDG:'continent',ORY:'continent'};
const plan={origin:'LHR',preferred:'AMS',destination:'CDG',depart_earliest:'2027-03-10',depart_latest:'2027-03-10',arrive_latest:'2027-03-17',priority:'balance',max_connections:1,intendedCities:{origin:'London',preferred:'Amsterdam',destination:'Paris'}};
const files={
 'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nL,London St Pancras,51.53,-0.125\nA,Amsterdam Centraal,52.379,4.900\nP,Paris Nord,48.88,2.36\n',
 'routes.txt':'route_id,route_type\nR,2\n',
 'trips.txt':'route_id,service_id,trip_id\nR,DAY,T1\nR,DAY,T2\n',
 'stop_times.txt':'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,L,1\nT1,12:00:00,12:00:00,A,2\nT2,10:00:00,10:00:00,A,1\nT2,13:00:00,13:00:00,P,2\n',
 'calendar.txt':'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nDAY,1,1,1,1,1,1,1,20261201,20270301\n'
};
const built=buildGtfsNetwork(files,{source:'Fixture operator'});
const snapshot={version:1,feeds:[{id:'fixture',source:built.source,calendar:built.calendar,validFrom:built.validFrom,validTo:built.validTo}],edges:built.edges.map(e=>({...e,feedId:'fixture'}))};
const flightRoutes=generatePlannedRoutes(plan,{records});
const request={origin:'LHR',preferred:'AMS',final:'CDG',records,flightLegs:flightRoutes[0].legs,date:'2027-03-10'};

test('corridor lookup maps nearby metro station to reviewed gateway beyond rolling feed dates',()=>{
 assert.equal(discoverGroundEdges(snapshot,request).length,0);
 const edges=discoverGroundEdges(snapshot,{...request,corridorDiscovery:true,max:2});
 assert.deepEqual(new Set(edges.map(e=>`${e.fromAirport}|${e.toAirport}`)),new Set(['LHR|AMS','AMS|CDG']));
 assert.ok(edges.every(e=>e.dateVerified===false&&e.timetable.status==='unknown'&&e.source==='Fixture operator'));
});
test('server passes corridor mode and discovers cross-water rail, not an assumed service',async()=>{
 const result=await discoverGroundNetwork({origin:plan.origin,preferred:plan.preferred,destination:plan.destination,departureDate:plan.depart_earliest,flightLegs:flightRoutes[0].legs,corridorDiscovery:true},{records,loadNetwork:async()=>snapshot});
 const opts={records,land,maxRoutes:5};
 assert.ok(!discoverRailPairs(plan,flightRoutes,[],opts).some(e=>e.fromAirport==='LHR'&&e.toAirport==='AMS'));
 const routes=expandHybridGround(plan,flightRoutes,result.alternatives,opts);
 const tasks=buildResearchTasks(routes);
 for(const [from,to,date] of [['London','Amsterdam',plan.depart_earliest],['Amsterdam','Paris',plan.arrive_latest]]){
   const task=tasks.find(t=>t.mode==='train'&&t.leg.researchEndpoints.from.city===from&&t.leg.researchEndpoints.to.city===to);
   assert.ok(task,`${from} to ${to} not discovered`);assert.equal(task.leg.date,date);
   assert.equal(task.railConfidence,'priority');assert.equal(task.leg.verifiedSchedule,false);
 }
 const locked={...plan,lockedAirports:{origin:'LHR'}};
 const lockedRoutes=expandHybridGround(locked,generatePlannedRoutes(locked,{records}),result.alternatives,opts);
 assert.ok(lockedRoutes.every(r=>r.legs[0].mode==='flight'&&r.legs[0].from==='LHR'));
});
test('speculative same-metro hub is skipped, but a traveler-specified stop is retained',()=>{
 const options={records,connectionCandidates:{outbound:[{code:'LCY',city:'London',country:'United Kingdom'}],inbound:[{code:'ORY',city:'Paris',country:'France'}]}};
 const routes=generatePlannedRoutes(plan,options);
 assert.ok(!routes.some(r=>r.legs.some(l=>l.from==='LHR'&&l.to==='LCY'||l.from==='ORY'&&l.to==='CDG')));
 const requested=generatePlannedRoutes({...plan,alternate_stops:['LCY']},options);
 assert.ok(requested.some(r=>r.legs.some(l=>l.from==='LHR'&&l.to==='LCY')));
});
const date='2027-03-10';
const flight={mode:'flight',from:'AAA',to:'BBB',date};
const rail=(to,extra={})=>({mode:'train',fromLabel:'Alpha',toLabel:to,from:'Alpha',to,date,corridorEvidence:'geographic_plausibility',...extra});
const speculative=Array.from({length:5},(_,i)=>({id:`spec-${i}`,legs:[rail(`Town ${i}`)]}));
const priority=[{id:'direct-rail',legs:[rail('Destination',{directTripCorridor:true})]},{id:'gtfs-rail',legs:[rail('Published',{corridorEvidence:'gtfs_corridor'})]}];
const baseline={id:'base',legs:[flight]};
const routes=[baseline,...speculative,...priority,{id:'shared',legs:[rail('Town 4',{directTripCorridor:true})]}];
const good={routeId:'base',complete:true,conflicts:0,uncheckedConnections:0,total:200,destinationHours:100};
const taskKey=l=>trainResearchKey(l)||researchKey(l);

test('direct or published corridors outrank speculative rail including shared searches',()=>{
 const tasks=buildResearchTasks(routes);
 assert.equal(tasks.find(t=>t.key===taskKey(speculative[4].legs[0])).railConfidence,'priority');
 const ranked=rankResearchTasks({routes,tasks});
 assert.equal(ranked[0].key,taskKey(flight));
 assert.ok(ranked.slice(1,4).every(t=>t.railConfidence==='priority'));
});
test('first pass defers extra speculative rail only with usable itinerary and continuation runs all remaining',async()=>{
 const cached=new Set();const args={getContext:()=>({routes,comparisons:[good],goal:'balance',timeWeight:50}),isCached:t=>cached.has(t.key),importTask:async t=>{cached.add(t.key);return {ok:true};}};
 const first=await runMultimodalResearchQueue({...args,adaptive:true,parallel:true});
 assert.equal(first.deferred.length,2);assert.ok(first.deferred.every(t=>t.policy==='speculative-rail-budget'));
 assert.equal(first.decisions.filter(d=>d.mode==='train').length,5);
 assert.ok(priority.every(r=>cached.has(taskKey(r.legs[0]))));assert.ok(cached.has(taskKey(speculative[4].legs[0])));
 assert.equal(first.remaining.train,2);
 const next=await runMultimodalResearchQueue({...args,adaptive:false,parallel:true});
 assert.equal(next.attempted.train,2);assert.equal(next.remaining.train,0);
});
test('no complete usable itinerary means speculative rail remains eligible',async()=>{
 const cached=new Set();
 const result=await runMultimodalResearchQueue({getContext:()=>({routes,comparisons:[{...good,uncheckedConnections:1}]}),isCached:t=>cached.has(t.key),adaptive:true,parallel:true,importTask:async t=>{cached.add(t.key);return {ok:true};}});
 assert.equal(result.attempted.train,7);assert.equal(result.deferred.length,0);
});
