import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateRoute,researchKey,compareBroadRoutes} from '../broad-research.mjs';
import {trainResearchKey} from '../train-research.mjs';
import {shortlistJourneys,optimizeJourneyLayers,railArrivalOffset} from '../schedule-optimizer.mjs';
import {legKey} from '../core.mjs';
const date='2027-01-11';
const leg=(mode,from,to,extra={})=>{const l={mode,from,to,date,...extra};return {...l,key:legKey(l)};};
const flight=(from,to,extra)=>leg('flight',from,to,extra);
const f=(l,dep,arr,price,offset=0)=>({from:l.from,to:l.to,date:l.date,departureClock:dep,arrivalClock:arr,arrivalDayOffset:offset,estimatedEur:price,duration:'2 hr',stops:0});
const record=options=>({capturedAt:new Date().toISOString(),options});
const airCache=(...pairs)=>Object.fromEntries(pairs.map(([l,options])=>[researchKey(l),record(options)]));
const city=(city,airportCode)=>({kind:'city',id:`city:ES:${city.toLowerCase()}`,city,label:city,country:'ES',airportCode,searchName:`${city}, Spain`});
const bcn=city('Barcelona','BCN'),mad=city('Madrid','MAD');
const rail=leg('train',bcn.id,mad.id,{fromLabel:bcn.label,toLabel:mad.label,researchEndpoints:{from:bcn,to:mad}});
const transfer=leg('transfer',mad.id,'MAD');
const onward=flight('MAD','SPC');
const trainOption=(dep,arr,price,toStation='Madrid Atocha',duration='3h')=>({departureClock:dep,arrivalClock:arr,fareEur:price,fromStation:'Barcelona Sants',toStation,duration,operator:'Test',endpointMatch:true,stationMatch:true});
const railCache=(options,extra={})=>({[trainResearchKey(rail)]:{...record(options),selected:options[0],quoteStatus:'indicative',searchEvidence:{source:'dated_link_and_visible_day'},...extra}});
const route=(...legs)=>({id:'route',legs,places:{}});

test('global cheapest flight combination beats greedy first-leg choice',()=>{
  const a=flight('BCN','MAD'),b=onward;
  const cache=airCache([a,[f(a,'12:00','13:30',20),f(a,'07:00','08:30',45)]],[b,[f(b,'11:00','13:00',30),f(b,'17:00','19:00',100)]]);
  const row=estimateRoute(route(a,b),cache);
  assert.equal(row.total,75);assert.equal(row.selected[0].option.departureClock,'07:00');assert.equal(row.selected[1].option.departureClock,'11:00');
});
test('city rail and flight are jointly chosen and projected; transfers remain unpriced and unchecked',()=>{
  const options=[trainOption('11:00','14:00',19),trainOption('06:30','09:30',45,'Madrid Chamartin')];
  const trains=railCache(options),cache=airCache([onward,[f(onward,'12:30','14:30',30),f(onward,'19:00','21:00',110)]]);
  const row=estimateRoute(route(rail,transfer,onward),cache,{}, {},{trainCache:trains});
  assert.equal(row.known,75);assert.equal(row.total,null);assert.equal(row.conflicts,0);assert.equal(row.uncheckedConnections,1);
  assert.equal(row.selected[0].option.departureClock,'06:30');assert.equal(row.selected[0].leg.toLabel,'Madrid Chamartin');
  assert.equal(row.route.legs[1].from,row.route.legs[0].to);assert.equal(row.route.legs[2].from,'MAD');
  assert.equal(trains[trainResearchKey(rail)].selected,options[0]);
});
test('same rail cache can select different trains for different route connections',()=>{
  const early=onward,late=flight('MAD','LHR');
  const options=[trainOption('11:00','14:00',19),trainOption('06:30','09:30',45)];
  const cache=airCache([early,[f(early,'12:30','14:30',30)]],[late,[f(late,'20:00','22:00',40)]]);
  const rows=compareBroadRoutes([{...route(rail,transfer,early),id:'early'},{...route(rail,transfer,late),id:'late'}],cache,{}, {},{trainCache:railCache(options)});
  assert.equal(rows.find(r=>r.routeId==='early').selected[0].costEur,45);
  assert.equal(rows.find(r=>r.routeId==='late').selected[0].costEur,19);
});
test('flight-to-train screen uses arrival day, not departure day',()=>{
  const incoming=flight('LHR','BCN',{date:'2027-01-10'}),local=leg('transfer','BCN',bcn.id);
  const options=[trainOption('05:00','08:00',10),trainOption('09:00','12:00',30)];
  const cache=airCache([incoming,[f(incoming,'22:00','04:30',20,1)]]);
  const row=estimateRoute(route(incoming,local,rail),cache,{}, {},{trainCache:railCache(options)});
  assert.equal(row.known,50);assert.equal(row.selected[2].option.departureClock,'09:00');assert.equal(row.uncheckedConnections,1);
});
test('overnight rail arrival inferred only from compatible duration evidence',()=>{
  assert.equal(railArrivalOffset(trainOption('22:00','01:00',30)),1);
  assert.equal(railArrivalOffset(trainOption('22:00','01:00',30,'Madrid Atocha','')),null);
  const next=flight('MAD','SPC',{date:'2027-01-12'}),t=leg('transfer',mad.id,'MAD',{date:'2027-01-12'});
  const options=[trainOption('22:00','01:00',30)];
  const row=estimateRoute(route(rail,t,next),airCache([next,[f(next,'03:00','05:00',20),f(next,'04:30','06:30',50)]]),{}, {},{trainCache:railCache(options)});
  assert.equal(row.known,80);assert.equal(row.selected[2].option.departureClock,'04:30');
});
test('manual rail selection stays fixed rather than silently changing checked train',()=>{
  const options=[trainOption('11:00','14:00',19),trainOption('06:30','09:30',45)];
  const row=estimateRoute(route(rail,transfer,onward),airCache([onward,[f(onward,'12:30','14:30',30),f(onward,'19:00','21:00',110)]]),{}, {},{trainCache:railCache(options,{manualSelection:true})});
  assert.equal(row.known,129);assert.equal(row.selected[0].costEur,19);assert.equal(row.selected[2].option.departureClock,'19:00');
});
test('an unavailable connection is flagged rather than presented as a cheap complete combination',()=>{
  const options=[trainOption('11:00','14:00',19),trainOption('10:00','13:00',25)];
  const row=estimateRoute(route(rail,transfer,onward),airCache([onward,[f(onward,'12:30','14:30',30)]]),{}, {},{trainCache:railCache(options)});
  assert.equal(row.conflicts,1);assert.equal(row.complete,false);assert.equal(row.selected[2].kind,'connection_conflict');
});
test('shortlist drops schedule-identical expensive options, not distinct connection times',()=>{
  const make=(dep,arr,cost)=>({leg:onward,option:f(onward,dep,arr,cost),costEur:cost});
  assert.deepEqual(shortlistJourneys([make('08:00','10:00',60),make('08:00','10:00',30),make('07:00','09:00',90)]).map(n=>n.costEur),[30,90]);
});
test('layered optimization scales with adjacent option pairs instead of all permutations',()=>{
  const layers=Array.from({length:5},()=>Array.from({length:40},(_,i)=>({leg:onward,option:{departureClock:`${String(Math.floor(i/2)).padStart(2,'0')}:${i%2?'30':'00'}`,arrivalClock:'23:30'},costEur:i+1})));
  const result=optimizeJourneyLayers(layers,()=>({conflict:false,unchecked:false}));
  assert.equal(result.cost,5);assert.equal(result.stats.transitions,40+4*40*40);assert.equal(result.stats.retainedOptions,200);
});
test('a checked train at a nondefault station remains selected and its fare is not reassigned',()=>{
  const options=[trainOption('11:00','14:00',19),trainOption('06:30','09:30',45,'Madrid Chamartin')];
  const r=route(rail,transfer,onward),trains=railCache(options);
  const cache=airCache([onward,[f(onward,'12:30','14:30',30),f(onward,'19:00','21:00',110)]]);
  const first=estimateRoute(r,cache,{}, {},{trainCache:trains});
  const checkedKey=first.route.legs[0].key;
  const second=estimateRoute(r,cache,{[checkedKey]:{fare:48}}, {},{trainCache:trains});
  assert.equal(second.route.legs[0].key,checkedKey);assert.equal(second.selected[0].kind,'verified');assert.equal(second.selected[0].costEur,48);
  assert.equal(second.uncheckedConnections,1);
});
test('ambiguous rail arrival day is not treated as evidence of a compatible connection',()=>{
  const options=[trainOption('11:00','14:00',5,'Madrid Atocha',''),trainOption('06:30','09:30',45)];
  const row=estimateRoute(route(rail,transfer,onward),airCache([onward,[f(onward,'12:30','14:30',30)]]),{}, {},{trainCache:railCache(options)});
  assert.equal(row.selected[0].costEur,45);assert.equal(row.uncheckedConnections,1);
});

const returnFlight=flight('SPC','MAD',{date:'2027-01-18'});
const focused=(...legs)=>({...route(...legs),primaryStay:{destination:'SPC'},arrivalDeadline:'2027-01-18',arrivalRule:'by'});
test('Best Value keeps a more expensive early arrival across a shared return journey',()=>{
  const a=flight('BCN','SPC'),b=returnFlight;
  const r=focused(a,b);
  const cache=airCache([a,[f(a,'23:10','15:00',100,1),f(a,'07:00','09:00',110)]],[b,[f(b,'12:00','15:00',50)]]);
  const cost=estimateRoute(r,cache,{}, {},{goal:'lowest_cost'});
  const best=estimateRoute(r,cache,{}, {},{goal:'balance',timeWeight:50});
  const time=estimateRoute(r,cache,{}, {},{goal:'more_time_at_preferred'});
  assert.equal(cost.total,150);assert.equal(best.total,160);assert.equal(time.total,160);
  assert.equal(best.selected[0].option.departureClock,'07:00');
  assert.equal(best.destinationStay.minutes,7*1440+180);
  assert.equal(best.optimization.finalistCount,2);
  assert.equal(estimateRoute(r,cache,{}, {},{goal:'balance',timeWeight:0}).total,150);
});
test('Best Value can buy a later return and changes selections when weight changes',()=>{
  const a=flight('BCN','SPC'),b=returnFlight,r=focused(a,b);
  const cache=airCache([a,[f(a,'07:00','09:00',80)]],[b,[f(b,'05:00','08:00',20),f(b,'20:00','23:00',23)]]);
  assert.equal(estimateRoute(r,cache,{}, {},{goal:'balance',timeWeight:50}).total,103);
  assert.equal(estimateRoute(r,cache,{}, {},{goal:'balance',timeWeight:0}).total,100);
  assert.equal(estimateRoute(r,cache,{}, {},{goal:'balance',timeWeight:100}).destinationStay.departureClock,'20:00');
});
test('arrival deadline chooses a more expensive on-date flight over overnight arrival',()=>{
  const a=flight('BCN','SPC'),b=returnFlight,r=focused(a,b);
  const cache=airCache([a,[f(a,'07:00','09:00',80)]],[b,[f(b,'22:55','00:10',10,1),f(b,'14:00','17:00',50)]]);
  for(const goal of ['lowest_cost','balance','more_time_at_preferred']){
    const row=estimateRoute(r,cache,{}, {},{goal});
    assert.equal(row.total,130);assert.equal(row.deadline.status,'meets');assert.equal(row.conflicts,0);
  }
});
test('only late arrival is flagged rather than accepted, including fixed dates',()=>{
  const a=flight('BCN','SPC'),b=returnFlight,r=focused(a,b);
  const cache=airCache([a,[f(a,'07:00','09:00',80)]],[b,[f(b,'22:55','00:10',10,1)]]);
  const row=estimateRoute(r,cache,{}, {},{goal:'balance'});
  assert.equal(row.complete,false);assert.equal(row.conflicts,1);assert.equal(row.deadline.arrivalDate,'2027-01-19');assert.equal(row.deadline.status,'conflict');
  const early=flight('SPC','MAD',{date:'2027-01-17'});
  const earlyCache=airCache([a,[f(a,'07:00','09:00',80)]],[early,[f(early,'12:00','15:00',50)]]);
  assert.equal(estimateRoute(focused(a,early),earlyCache).deadline.status,'meets');
  assert.equal(estimateRoute({...focused(a,early),arrivalRule:'fixed'},earlyCache).deadline.status,'conflict');
});
test('missing final arrival offset is not proof of meeting deadline',()=>{
  const a=flight('BCN','SPC'),b=returnFlight;
  const unknown={...f(b,'12:00','15:00',50),arrivalDayOffset:null};
  const row=estimateRoute(focused(a,b),airCache([a,[f(a,'07:00','09:00',80)]],[b,[unknown]]));
  assert.equal(row.deadline.status,'unknown');assert.equal(row.uncheckedConnections,1);
});
test('shared references choose a different within-route tradeoff than route-local normalization',()=>{
  const a=flight('BCN','SPC'),b=returnFlight,c=flight('LHR','SPC');
  const r1={...focused(a,b),id:'expensive'},r2={...focused(c,b),id:'cheap'};
  // Expensive route's early arrival is not worth the upgrade under its own
  // cost normalization, but a cheaper competing route changes the reference.
  const cache=airCache([a,[f(a,'22:00','12:00',200,1),f(a,'07:00','09:00',350)]],[c,[f(c,'07:00','09:00',20)]],[b,[f(b,'12:00','15:00',30)]]);
  const local=estimateRoute(r1,cache,{}, {},{goal:'balance'});
  const rows=compareBroadRoutes([r1,r2],cache,{}, {},{goal:'balance'});
  assert.equal(local.total,230);
  const selected=rows.find(r=>r.routeId==='expensive');
  assert.equal(selected.total,380);
  assert.equal(selected.bestValueReference.minPrice,50);
  assert.equal(selected.bestValueReference,rows.find(r=>r.routeId==='cheap').bestValueReference);
});
test('mixed-mode Best Value selects the early train when its flight yields a longer preferred stay',()=>{
  const a=onward,b=returnFlight,r=focused(rail,transfer,a,b);
  const options=[trainOption('11:00','14:00',20),trainOption('06:30','09:30',25)];
  const cache=airCache([a,[f(a,'12:30','14:30',30),f(a,'19:00','21:00',25)]],[b,[f(b,'12:00','15:00',50)]]);
  // Price the shared actual station-to-airport transfer for the two alternatives.
  const trains=railCache(options);
  const initial=estimateRoute(r,cache,{}, {},{trainCache:trains});
  const local=initial.route.legs[1];
  const offers={[local.key]:{fare:5}};
  const cheap=estimateRoute(r,cache,offers,{}, {trainCache:trains,goal:'lowest_cost'});
  const long=estimateRoute(r,cache,offers,{}, {trainCache:trains,goal:'more_time_at_preferred'});
  assert.equal(cheap.selected[0].costEur,20);
  assert.equal(long.selected[0].costEur,25);
  assert.equal(long.selected[2].option.departureClock,'12:30');
  assert.ok(long.destinationHours>cheap.destinationHours);
  assert.equal(trains[trainResearchKey(rail)].selected,options[0]);
});

const demoTransfer={...transfer,fromKind:'city',toKind:'airport',evidence:'transfer_needed'};
test('demo local fare makes a buffer-screened multimodal route competitive without verifying the transfer',()=>{
  const mixed={...route(rail,demoTransfer,onward),id:'mixed'};
  const direct=flight('BCN','SPC');
  const cache=airCache([onward,[f(onward,'12:30','14:30',30)]],[direct,[f(direct,'08:00','12:00',120)]]);
  const opts={trainCache:railCache([trainOption('06:30','09:30',45)]),assumeLocalTransfers:true,goal:'lowest_cost'};
  const row=estimateRoute(mixed,cache,{}, {},opts);
  assert.equal(row.total,85);
  assert.equal(row.selected[1].kind,'assumed_transfer_estimate');
  assert.equal(row.uncheckedConnections,1);
  assert.equal(row.assessment.tier,0);
  assert.match(row.assessment.label,/assumed transfers/);
  assert.match(row.assessment.flags.join(' '),/not researched/);
  const rows=compareBroadRoutes([mixed,{...route(direct),id:'direct'}],cache,{}, {},opts);
  assert.equal(rows[0].routeId,'mixed');
  assert.equal(estimateRoute(mixed,cache,{}, {},{...opts,assumeLocalTransfers:false}).total,null);
});
test('assumed local fare never overrides checked fare or prices a known long-distance transfer',()=>{
  const r=route(rail,demoTransfer,onward),cache=airCache([onward,[f(onward,'12:30','14:30',30)]]);
  const opts={trainCache:railCache([trainOption('06:30','09:30',45)]),assumeLocalTransfers:true};
  const first=estimateRoute(r,cache,{}, {},opts);
  const checked=estimateRoute(r,cache,{[first.route.legs[1].key]:{fare:22}}, {},opts);
  assert.equal(checked.total,97);assert.equal(checked.selected[1].kind,'verified');
  const distant=estimateRoute(route(rail,{...demoTransfer,omioDistanceKm:45},onward),cache,{}, {},opts);
  assert.equal(distant.total,null);assert.equal(distant.selected[1].kind,'missing');
});
test('demo price does not remove short-connection conflicts or unknown timing checks',()=>{
  const r=route(rail,demoTransfer,onward),cache=airCache([onward,[f(onward,'12:30','14:30',30)]]);
  const opts={trainCache:railCache([trainOption('11:00','14:00',19)]),assumeLocalTransfers:true};
  assert.equal(estimateRoute(r,cache,{}, {},opts).conflicts,1);
  const unknown=estimateRoute(r,cache,{}, {},{...opts,trainCache:railCache([trainOption('06:30','09:30',45,'Madrid Atocha','')])});
  assert.equal(unknown.assessment.tier,1);assert.equal(unknown.provisionalTransferChecks,0);
});
