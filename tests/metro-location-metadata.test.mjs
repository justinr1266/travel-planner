import test from 'node:test';
import assert from 'node:assert/strict';
import {LOCATION_RECORDS,resolveLocation,findExplicitEndpoints,findExplicitPreferred,sameMetroArea,enrichAirportRecords} from '../location-resolver.mjs';
import {normalizeTripWithDiagnostics,DEMO_PLAN} from '../trip-parser.mjs';
import {createFlightNetwork} from '../flight-network.mjs';
import {reviewedCityScopes,discoverMetroAlternatives} from '../metro-airports.mjs';
import {buildMetroData} from '../scripts/sync-metro-airports.mjs';
const select=codes=>LOCATION_RECORDS.filter(r=>codes.includes(r[0]));
const networkFor=(records,primary)=>createFlightNetwork({airports:records.map(r=>[r[0],r[2],primary.includes(r[0])?100:30,primary.includes(r[0])?30:5,40,3]),routes:[]});
test('qualified Honolulu municipality corrects a model-selected unrelated airport',()=>{
 const prompt='I want to leave Los Angeles on March 10, 2027, spend as much time as possible in Tokyo, and arrive in Honolulu by March 17.';
 assert.equal(resolveLocation('Honolulu').code,'HNL');
 assert.equal(findExplicitEndpoints(prompt).destination,'HNL');
 const {plan}=normalizeTripWithDiagnostics(prompt,{...DEMO_PLAN,origin:'LAX',preferred:'HND',destination:'NPE',requested_regions:[],alternate_stops:[]},{referenceDate:'2026-12-02'});
 assert.equal(plan.destination,'HNL');
 // Tokyo is a city-level request; either major airport may rank first
 // after the live flight-network and metro metadata have been synced.
 assert.ok(['HND','NRT'].includes(plan.preferred));
 assert.equal(plan.preferred,findExplicitPreferred(prompt).code);
 const lockedPrompt=prompt.replace('in Tokyo,','in Tokyo (HND),');
 const locked=normalizeTripWithDiagnostics(lockedPrompt,{...DEMO_PLAN,origin:'LAX',preferred:'NRT',destination:'NPE',requested_regions:[],alternate_stops:[]},{referenceDate:'2026-12-02'});
 assert.equal(locked.plan.destination,'HNL');
 assert.equal(locked.plan.preferred,'HND');
});
test('qualified Paris and Buenos Aires municipalities share city-level airport choices',()=>{
 const records=select(['LHR','AMS','CDG','ORY','AEP','EZE','GIG','SCL']);
 const network=networkFor(records,['CDG','EZE']);
 const opts={records,network};
 assert.equal(resolveLocation('Paris',opts).code,'CDG');
 assert.equal(resolveLocation('Buenos Aires',opts).code,'EZE');
 assert.equal(resolveLocation('ORY',opts).code,'ORY');
 assert.equal(resolveLocation('AEP',opts).code,'AEP');
 assert.equal(discoverMetroAlternatives({origin:'LHR',preferred:'AMS',destination:'CDG'},['destination'],opts)[0].to,'ORY');
 assert.equal(discoverMetroAlternatives({origin:'EZE',preferred:'GIG',destination:'SCL'},['origin'],opts)[0].to,'AEP');
});
const base=[['AAA','Alpha','US','Alpha Gateway Airport','airport',40,-75],['AAB','Adjacent','US','Adjacent Airport','airport',40.2,-75],['AAC','Neighbor','US','Neighbor Airport','airport',40.1,-75],['AAD','Faraway','US','Far Airport','airport',45,-75],['AAE','Foreign','CA','Foreign Airport','airport',40.2,-75],['BBB','Beta','US','Beta Airport','airport',35,-80],['CCC','Gamma','US','Gamma Airport','airport',30,-85]];
const source={licence:'CC0-1.0',generated:'2026-11-04',airports:base.map(r=>({iata:r[0],country:r[2],latitude:r[5],longitude:r[6],served_city:['AAA','AAB','AAD','AAE'].includes(r[0])?'Alpha':r[1],city_code:['AAA','AAB','AAD','AAE'].includes(r[0])?'ALP':null,size:'large',scheduled_flights:'yes'}))};
test('metro metadata joins only matching codes, countries and coordinates without altering airport identity',()=>{
 const bad=structuredClone(source);bad.airports[1].longitude=0;bad.airports[2].country='CA';bad.airports[3].scheduled_flights='no';
 const data=buildMetroData(bad,base,{minCoverage:.5});
 assert.deepEqual(data.airports.map(r=>r[0]),['AAA','AAE','BBB','CCC']);
 assert.throws(()=>buildMetroData(bad,base),/too few/);
 assert.throws(()=>buildMetroData({...source,licence:'unknown'},base),/licence/);
 const records=enrichAirportRecords(base,buildMetroData(source,base));
 assert.deepEqual(records[1].slice(0,7),base[1]);
 assert.equal(records[1][8],'Alpha');
 assert.equal(records[1][9],'ALP');
 assert.equal(records[1][7],'large_airport');
});
test('served-city and metropolitan code enable cross-municipality alternatives but proximity alone does not',()=>{
 const records=enrichAirportRecords(base,buildMetroData(source,base));
 const network=networkFor(records,['AAA','BBB','CCC']);const opts={records,network};
 const plan={origin:'AAA',preferred:'BBB',destination:'CCC'};
 assert.equal(sameMetroArea(records[0],records[1]),true);
 assert.equal(sameMetroArea(records[0],records[2]),false);
 assert.equal(sameMetroArea(records[0],records[3]),false);
 assert.equal(sameMetroArea(records[0],records[4]),false);
 const prompt='Leave Alpha, spend as much time as possible in Beta, arrive in Gamma.';
 assert.ok(reviewedCityScopes(prompt,plan,opts).includes('origin'));
 assert.equal(discoverMetroAlternatives(plan,['origin'],opts)[0].to,'AAB');
 assert.equal(resolveLocation('ALP',opts).code,'AAA');
 assert.equal(findExplicitEndpoints('Leave Alpha (AAB)',opts).origin,'AAB');
 assert.equal(findExplicitPreferred('Spend as much time as possible in Alpha AAB',opts).code,'AAB');
 assert.ok(!reviewedCityScopes(prompt+' Avoid AAB.',plan,opts).includes('origin'));
 assert.ok(!reviewedCityScopes(prompt.replace('Alpha','Alpha (AAA)'),plan,opts).includes('origin'));
});
test('cross-municipality grouping can use city codes without matching city names',()=>{
 const records=enrichAirportRecords(base,buildMetroData(source,base));
 const renamed=[...records[1]];renamed[8]='Adjacent';
 assert.equal(sameMetroArea(records[0],renamed),true);
 renamed[9]=null;
 assert.equal(sameMetroArea(records[0],renamed),false);
});
