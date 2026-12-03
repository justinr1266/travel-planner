import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFlightNetwork} from '../scripts/sync-flight-network.mjs';
import {createFlightNetwork,discoverNetworkHubs,emptyFlightNetwork} from '../flight-network.mjs';
import {resolveLocation,findExplicitEndpoints,findExplicitPreferred,cityAirportChoiceNotice} from '../location-resolver.mjs';
import {generatePlannedRoutes} from '../route-engine.mjs';
import {candidateQuality,chooseDiverseRoutes} from '../route-quality.mjs';
const records=[['AAA','Origin','AA','Origin airport','airport',0,0],['BBB','Stay','BB','Stay domestic airport','airport',0,10,'large_airport'],['CCC','Stay','BB','Stay gateway airport','airport',0,10.2,'medium_airport'],['DDD','Hub','CC','Hub airport','airport',0,5],['EEE','Final','DD','Final airport','airport',0,20],['FFF','Another','CC','Another airport','airport',0,15],['GGG','Reverse','CC','Reverse airport','airport',0,5],['HHH','Far','CC','Far airport','airport',0,80]];
const dates='2026-11-30';
const airportCSV='iata,country_code,city,nonstop_destinations,countries_served,weekly_departures,airlines,as_of\n'+records.map(r=>`${r[0]},${r[2]},"${r[1]}, region",${r[0]==='CCC'?'70,30,200,15':r[0]==='BBB'?'80,1,600,20':'12,5,60,4'},${dates}`).join('\n');
const routeCSV='from_iata,to_iata,distance_km,as_of\n'+[['AAA','DDD',555],['DDD','CCC',580],['CCC','FFF',540],['FFF','EEE',555],['GGG','AAA',555],['GGG','CCC',580],['AAA','HHH',9000],['HHH','CCC',7800]].map(r=>[...r,dates].join(',')).join('\n');
const opts={minAirports:1,minRoutes:1};
const data=buildFlightNetwork(airportCSV,routeCSV,opts),network=createFlightNetwork(data);
const plan={origin:'AAA',preferred:'CCC',destination:'EEE',destination_search:'specified',depart_earliest:'2027-01-11',depart_latest:'2027-01-11',arrive_latest:'2027-01-18',priority:'balance',max_connections:1};
const path=r=>[r.legs[0].from,...r.legs.map(l=>l.to)].join('|');
test('CSV importer retains only documented counts, directional links, dates and attribution',()=>{
 assert.equal(data.airports.length,8);assert.equal(data.routes.length,8);assert.deepEqual(data.airports.find(r=>r[0]==='CCC'),['CCC','BB',70,30,200,15]);assert.equal(data.meta.source,'WhatFliesWhere');assert.deepEqual(data.meta.routeDates,[dates]);
 assert.throws(()=>buildFlightNetwork(airportCSV,routeCSV),/incomplete/);
 assert.throws(()=>buildFlightNetwork(airportCSV,routeCSV.replace('AAA,DDD','ZZZ,DDD'),opts),/Invalid or duplicate route/);
 assert.throws(()=>buildFlightNetwork(airportCSV,routeCSV.replace('555',''),opts),/Invalid or duplicate route/);
 assert.throws(()=>buildFlightNetwork(airportCSV.replace('70,30,200','70,30,no'),routeCSV,opts),/Invalid count/);
});
test('network statistics improve all city resolution paths without overriding an explicitly named airport',()=>{
 const options={records,network};
 assert.equal(resolveLocation('Stay',options).code,'CCC');
 assert.equal(resolveLocation('BBB',options).code,'BBB');
 assert.equal(resolveLocation('Stay domestic airport',options).code,'BBB');
 assert.equal(findExplicitEndpoints('Arrive in Stay',options).destination,'CCC');
 assert.equal(findExplicitPreferred('Spend as much time as possible in Stay',options).code,'CCC');
 assert.equal(findExplicitEndpoints('Arrive in Stay (BBB)',options).destination,'BBB');
 assert.equal(cityAirportChoiceNotice('Arrive in Stay','CCC',options),null);
 assert.equal(resolveLocation('Stay',{records}).code,'BBB');
});
test('partial coverage and mismatched country preserve a review notice',()=>{
 const partial=createFlightNetwork({...data,airports:data.airports.filter(r=>r[0]!=='BBB')});
 assert.match(cityAirportChoiceNotice('Arrive in Stay','CCC',{records,network:partial}),/Multiple airports/);
 assert.equal(network.stats(['CCC','Stay','ZZ','Airport','airport']),null);
});
test('graph intersects directed edges, uses actual inbound direction and rejects excessive detours',()=>{
 assert.deepEqual(discoverNetworkHubs('AAA','CCC',{records,network}).map(h=>h.code),['DDD']);
 assert.deepEqual(discoverNetworkHubs('CCC','EEE',{records,network}).map(h=>h.code),['FFF']);
 assert.deepEqual(discoverNetworkHubs('CCC','AAA',{records,network}),[]);
 assert.deepEqual(discoverNetworkHubs('AAA','CCC',{records,network:emptyFlightNetwork}),[]);
});
test('graph routes join same candidate pipeline, dedupe AI suggestions and retain unsupported fallback routes',()=>{
 const routes=generatePlannedRoutes(plan,{records,network,regionalDiscovery:true,maxRoutes:15,connectionCandidates:{outbound:['DDD','GGG'],inbound:[]}});
 assert.equal(path(routes[0]),'AAA|CCC|EEE');
 const out=routes.find(r=>path(r)==='AAA|DDD|CCC|EEE'),back=routes.find(r=>path(r)==='AAA|CCC|FFF|EEE');
 assert.ok(out&&back);assert.equal(routes.filter(r=>path(r)===path(out)).length,1);
 assert.deepEqual(out.flightNetworkEvidence.connections,[{from:'AAA',via:'DDD',to:'CCC'}]);assert.equal(out.flightNetworkEvidence.dateVerified,false);
 const unsupported=routes.find(r=>path(r)==='AAA|GGG|CCC|EEE');assert.ok(unsupported);assert.equal(unsupported.flightNetworkEvidence,undefined);
 assert.ok(candidateQuality(out)>candidateQuality(unsupported));
 assert.ok(routes.length<=15);assert.equal(generatePlannedRoutes({...plan,max_connections:0},{records,network,regionalDiscovery:true}).length,1);
 assert.equal(generatePlannedRoutes(plan,{records,network,regionalDiscovery:true,maxRoutes:1}).length,1);
 const ground={...routes[0],id:'ground',networkEvidence:{groundKey:'rail',dateVerified:true}};
 assert.ok(chooseDiverseRoutes(routes,[ground],{maxRoutes:3}).some(r=>r.flightNetworkEvidence));
});
