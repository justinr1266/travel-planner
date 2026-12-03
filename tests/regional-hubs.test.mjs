import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {discoverRegionalHubs,regionalReservationLimit} from '../regional-hubs.mjs';
import {emptyFlightNetwork} from '../flight-network.mjs';
import {LOCATION_RECORDS} from '../location-resolver.mjs';
import {chooseDiverseRoutes} from '../route-quality.mjs';
import {generatePlannedRoutes} from '../route-engine.mjs';
import {expandHybridGround} from '../hybrid-ground.mjs';
import {researchTasks} from '../broad-research.mjs';
import {trainResearchTasks} from '../train-research.mjs';
import {RESEARCH_CANDIDATE_LIMIT} from '../research-planning.mjs';

const plan={origin:'BCN',preferred:'SPC',destination:'MAD',destination_search:'specified',
  depart_earliest:'2027-01-11',depart_latest:'2027-01-11',arrive_latest:'2027-01-18',
  priority:'balance',max_connections:1};
const hubs={outbound:['MAD','SVQ','BIO'],inbound:['SVQ']};
const legacyRecords=LOCATION_RECORDS.map(row=>row.slice(0,7));
const path=r=>[r.legs[0].from,...r.legs.map(l=>l.to)].join('|');
const generate=(p=plan,connectionCandidates=hubs)=>generatePlannedRoutes(p,{regionalDiscovery:true,connectionCandidates,network:emptyFlightNetwork,maxRoutes:RESEARCH_CANDIDATE_LIMIT});

test('regional geographic screening independently suggests both Tenerife airports and Gran Canaria',()=>{
  const candidates=discoverRegionalHubs('BCN','SPC');
  assert.deepEqual(candidates.map(h=>h.code),['TFN','TFS','LPA']);
  assert.ok(candidates.every(h=>h.feederKm>0&&h.detourKm>=0));
  assert.equal(discoverRegionalHubs('MAD','SPC')[0].code,'TFN');
});
test('regional paths work even without AI suggestions; arrival-first dates are preserved',()=>{
  const routes=generate(plan,null);
  const via=routes.find(r=>path(r)==='BCN|TFN|SPC|MAD');
  assert.ok(via);assert.equal(via.regionalHub.direction,'outbound');
  assert.deepEqual(via.legs.map(l=>l.date),['2027-01-11','2027-01-11','2027-01-18']);
  assert.equal(via.primaryStay.possibleNights,7);
  assert.ok(via.warnings.some(w=>/not verified/i.test(w)));
  assert.ok(routes.some(r=>path(r)==='BCN|SPC|TFN|MAD'));
});
test('regional candidates survive hybrid selection and enter the real provider queue within the existing route cap',()=>{
  const routes=expandHybridGround(plan,generate(),[],{maxRoutes:RESEARCH_CANDIDATE_LIMIT});
  assert.equal(routes.length,RESEARCH_CANDIDATE_LIMIT);
  assert.equal(path(routes[0]),'BCN|SPC|MAD');
  assert.ok(routes.some(r=>path(r)==='BCN|MAD|SPC|MAD'));
  for(const hub of ['TFN','TFS','LPA'])assert.ok(routes.some(r=>path(r)===`BCN|${hub}|SPC|MAD`));
  const keys=researchTasks(routes).map(t=>t.key);
  for(const hub of ['TFN','TFS','LPA']){
    assert.ok(keys.includes(`BCN|${hub}|2027-01-11|economy|EUR|1adult`));
    assert.ok(keys.includes(`${hub}|SPC|2027-01-11|economy|EUR|1adult`));
  }
  assert.equal(keys.filter(k=>k.startsWith('SPC|MAD|')).length,1);
  assert.ok(trainResearchTasks(routes).length>0);
  assert.ok(routes.some(r=>r.networkEvidence));
});
test('explicit zero connections blocks regional alternatives and duplicate AI paths stay unique',()=>{
  assert.deepEqual(generate({...plan,max_connections:0}).map(path),['BCN|SPC|MAD']);
  const routes=generate(plan,{outbound:['TFN','TFN','TFS','MAD'],inbound:['TFN']});
  assert.equal(routes.filter(r=>path(r)==='BCN|TFN|SPC|MAD').length,1);
  assert.equal(new Set(routes.map(path)).size,routes.length);
});
test('screening generalizes outside Spain and skips short journeys and missing coordinates',()=>{
  assert.ok(discoverRegionalHubs('HND','ISG',{records:legacyRecords}).some(h=>h.code==='MMY'));
  assert.ok(discoverRegionalHubs('LHR','BGO',{records:legacyRecords}).some(h=>h.code==='SVG'));
  assert.deepEqual(discoverRegionalHubs('BCN','PMI'),[]);
  assert.deepEqual(discoverRegionalHubs('MIL','SPC'),[]);
  assert.deepEqual(discoverRegionalHubs('BCN','SPC',{records:[]}),[]);
});
test('screening excludes metros, excessive detours, endpoints and missing data without collapsing physical airports',()=>{
  const records=[['AAA','Start','XX','Start Airport','airport',0,0],['BBB','Target','XX','Target Airport','airport',0,10],
    ['CCC','Hub','XX','Hub North Airport','airport',0,8],['DDD','Hub','XX','Hub South Airport','airport',0,8.5],
    ['EEE','Hub','XX','All airports','metro',0,8],['FFF','Detour','XX','Detour Airport','airport',0,14],
    ['GGG','No coordinates','XX','Unknown','airport',null,null]];
  const codes=discoverRegionalHubs('AAA','BBB',{records}).map(h=>h.code);
  assert.deepEqual(new Set(codes),new Set(['CCC','DDD']));
});
test('production route generation explicitly enables regional discovery within the same candidate cap',()=>{
  const panel=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  assert.match(panel,/connectionCandidates:hubs,regionalDiscovery:true,maxRoutes:RESEARCH_CANDIDATE_LIMIT/);
});


test('classification-aware screening favors larger gateways, not smaller nearby facilities',()=>{
  const records=[['AAA','Origin','XX','Origin','airport',0,0,'large_airport'],
    ['BBB','Target','XX','Target','airport',0,10,'medium_airport'],
    ['CCC','Tiny nearby','XX','Tiny','airport',0,8.6,'small_airport'],
    ['DDD','Gateway','XX','Gateway','airport',0,8,'large_airport'],
    ['EEE','Peer','XX','Peer','airport',0,8.5,'medium_airport']];
  const options=discoverRegionalHubs('AAA','BBB',{records,landmass:{}});
  assert.deepEqual(options.map(h=>[h.code,h.priority]),[['DDD','high'],['EEE','moderate']]);
  const major=records.map(r=>r[0]==='BBB'?[...r.slice(0,7),'large_airport']:r);
  assert.deepEqual(discoverRegionalHubs('AAA','BBB',{records:major,landmass:{AAA:1,BBB:1,CCC:1,DDD:1,EEE:1}}),[]);
});
test('known Canary Islands classifications preserve all three outbound candidates',()=>{
  // OurAirports facility data: GCLA medium; GCXO, GCTS, GCLP large.
  // Frozen fixture, not production overrides or a live flight network.
  const sizes={SPC:'medium_airport',TFN:'large_airport',TFS:'large_airport',LPA:'large_airport'};
  const records=legacyRecords.filter(r=>['BCN','MAD',...Object.keys(sizes)].includes(r[0]))
    .map(r=>[...r,sizes[r[0]]??'large_airport']);
  assert.deepEqual(discoverRegionalHubs('BCN','SPC',{records}).map(h=>[h.code,h.priority]),[['TFN','high'],['TFS','high'],['LPA','high']]);
  const routes=generatePlannedRoutes(plan,{regionalDiscovery:true,records,maxRoutes:15});
  assert.equal(regionalReservationLimit(routes,15),4);
});
test('reservation is adaptive, not a fixed quota and cannot exceed the route budget',()=>{
  const r=priority=>({regionalHub:{priority}});
  assert.equal(regionalReservationLimit([],15),0);
  assert.equal(regionalReservationLimit([r('low'),r('low')],15),0);
  assert.equal(regionalReservationLimit([r('moderate')],15),1);
  assert.equal(regionalReservationLimit(Array.from({length:4},()=>r('moderate')),15),2);
  assert.equal(regionalReservationLimit([r('high'),r('high'),r('high'),r('moderate')],15),4);
  assert.equal(regionalReservationLimit(Array.from({length:8},()=>r('high')),15),4);
  assert.equal(regionalReservationLimit(Array.from({length:4},()=>r('high')),5),1);
  assert.equal(regionalReservationLimit([{...r('high'),networkEvidence:{}}],15),0);
});
test('regional reservation prioritizes higher-confidence candidates',()=>{
  const flightRoutes=generate(plan,{outbound:['MAD','SVQ'],inbound:[]});
  const direct=flightRoutes[0], ordinary=flightRoutes.find(r=>!r.regionalHub&&r.legs.length===3);
  const regional=flightRoutes.filter(r=>r.regionalHub).map(r=>({...r,regionalHub:{...r.regionalHub,priority:'moderate'}}));
  const strong=regional.at(-1);strong.regionalHub.priority='high';
  const ground={...direct,id:'ground-reference',networkEvidence:{groundKey:'test',dateVerified:true}};
  const selected=chooseDiverseRoutes([direct,ordinary,...regional],[ground],{maxRoutes:6,final:'MAD'});
  assert.ok(selected.some(r=>r.id===strong.id));
  assert.equal(selected.length,6);
  assert.equal(selected[0].id,direct.id);
  assert.ok(selected.some(r=>r.id===ground.id));
});
test('legacy fallback does not force speculative regional detours around major long-haul destinations',()=>{
  for(const [a,b] of [['JFK','LHR'],['LAX','CDG'],['SFO','JFK'],['LAX','NRT']])
    assert.deepEqual(discoverRegionalHubs(a,b,{records:legacyRecords}),[],`${a} -> ${b}`);
  assert.equal(discoverRegionalHubs('BCN','SPC',{records:legacyRecords}).length,3);
});
test('regional screening is bounded and deterministic across diverse airport pairs',()=>{
  const pairs=[['BCN','SPC'],['MAD','SPC'],['HND','ISG'],['LHR','BGO'],['JFK','LHR'],['LAX','CDG'],['SFO','JFK'],['LAX','HNL'],['SYD','AKL'],['SIN','DPS'],['BKK','USM'],['YVR','YXY'],['MIA','SJU'],['SCL','IPC'],['EZE','USH'],['JNB','CPT'],['DXB','MLE'],['DEL','IXL'],['ATH','JTR'],['FCO','CTA'],['SFO','LAX'],['LAX','NRT'],['SEA','ANC'],['MEX','CUN']];
  for(const [a,b] of pairs){
    const opts={records:legacyRecords};
    const results=discoverRegionalHubs(a,b,opts);
    assert.ok(results.length<=3);
    assert.equal(new Set(results.map(r=>r.code)).size,results.length);
    assert.ok(results.every(r=>r.code!==a&&r.code!==b&&r.priority!=='low'&&r.feederKm<=500&&r.detourKm<=300));
    assert.deepEqual(results,discoverRegionalHubs(a,b,opts));
  }
});


test('equally strong regional reservations prefer fewer incremental leg searches',()=>{
  const flights=generate(plan,{outbound:['MAD'],inbound:[]});
  const direct=flights[0];
  const ordinary=generatePlannedRoutes(plan,{connectionCandidates:{outbound:['TFN'],inbound:['SVQ']},maxRoutes:15}).find(r=>r.legs.length===4);
  const regional=flights.filter(r=>r.regionalHub&&r.regionalHub.direction==='outbound');
  const expensive={...regional.find(r=>r.regionalHub.code==='TFS'),id:'more-new-legs',regionalHub:{priority:'high',score:1}};
  const cheap={...regional.find(r=>r.regionalHub.code==='TFN'),id:'shared-leg',regionalHub:{priority:'high',score:999}};
  const ground={...direct,id:'ground-reference',networkEvidence:{groundKey:'test',dateVerified:true}};
  const selected=chooseDiverseRoutes([direct,ordinary,expensive,cheap],[ground],{maxRoutes:4,final:'MAD'});
  assert.deepEqual(selected.map(r=>r.id),[direct.id,ordinary.id,ground.id,cheap.id]);
});
