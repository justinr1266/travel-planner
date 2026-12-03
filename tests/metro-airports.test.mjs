import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewedCityScopes,discoverMetroAlternatives} from '../metro-airports.mjs';
import {createFlightNetwork,emptyFlightNetwork} from '../flight-network.mjs';
import {LOCATION_RECORDS,findExplicitEndpoints} from '../location-resolver.mjs';
import {generatePlannedRoutes} from '../route-engine.mjs';
import {chooseDiverseRoutes} from '../route-quality.mjs';
import {researchTasks} from '../broad-research.mjs';
import {protectReviewedTrip} from '../trip-consistency.mjs';
const records=[
 ['AAA','Alpha','US','Alpha Main International Airport','airport',40,-75,'large_airport'],
 ['AAB','Alpha','US','Alpha Nearby Airport','airport',40.1,-75,'medium_airport'],
 ['AAC','Alpha','US','Alpha Other Airport','airport',40.15,-75,'medium_airport'],
 ['AAD','Alpha','CA','Foreign Airport','airport',40.1,-75,'large_airport'],
 ['AAE','Alpha','US','Far Airport','airport',45,-75,'large_airport'],
 ['AAF','Adjacent','US','Adjacent Airport','airport',40.1,-75,'large_airport'],
 ['AAG','Alpha','US','Unverified Airport','airport',40.1,-75],
 ['BBB','Beta','US','Beta Gateway Airport','airport',35,-80,'large_airport'],
 ['BBC','Beta','US','Beta Local Airport','airport',35.1,-80,'medium_airport'],
 ['CCC','Gamma','US','Gamma Main Airport','airport',30,-85,'large_airport'],
 ['CCD','Gamma','US','Gamma Other Airport','airport',30.1,-85,'medium_airport']];
const data={airports:records.filter(r=>r[0]!=='AAG').map((r)=>[r[0],r[2],r[0]==='AAA'||r[0]==='BBB'||r[0]==='CCC'?100:r[0]==='AAC'?50:20,r[0]==='AAA'||r[0]==='BBB'||r[0]==='CCC'?20:2,50,3]),routes:[['AAB','BBB',700],['AAA','BBC',700],['BBC','CCC',700],['BBB','CCD',700]]};
const network=createFlightNetwork(data), opts={records,network};
const plan={origin:'AAA',preferred:'BBB',destination:'CCC',destination_search:'specified',depart_earliest:'2027-02-10',depart_latest:'2027-02-10',arrive_latest:'2027-02-17',priority:'balance',max_connections:0};
const prompt='Leave Alpha on February 10, spend as much time as possible in Beta, and arrive in Gamma by February 17.';
const path=r=>[r.legs[0].from,...r.legs.map(l=>l.to)].join('|');
test('city phrase scopes require matching reviewed locations; explicit codes and airport names stay fixed',()=>{
 assert.deepEqual(reviewedCityScopes(prompt,plan,opts),['origin','preferred','destination']);
 assert.deepEqual(reviewedCityScopes(prompt.replace('Alpha','Alpha (AAA)').replace('Beta','Beta Gateway Airport').replace('Gamma','CCC'),plan,opts),[]);
 assert.deepEqual(reviewedCityScopes(prompt.replace('Alpha','Alpha AAA'),plan,opts),['preferred','destination']);
 assert.deepEqual(reviewedCityScopes(prompt+' Avoid AAB.',plan,opts),['preferred','destination']);
 assert.deepEqual(reviewedCityScopes(prompt,{...plan,origin:'AAB'},opts),['preferred','destination']);
 assert.deepEqual(reviewedCityScopes('Find a vacation.',plan,opts),[]);
 assert.equal(findExplicitEndpoints('Leave Alpha AAB',opts).origin,'AAB');
});
test('same-city airport discovery requires nearby same-country evidence and favors directed service to the trip',()=>{
 assert.deepEqual(discoverMetroAlternatives(plan,['origin','preferred','destination'],opts).map(x=>x.to),['AAB','BBC','CCD']);
 const missing=createFlightNetwork({airports:data.airports.filter(r=>r[0]!=='AAB'),routes:[]});
 assert.equal(discoverMetroAlternatives(plan,['origin'],{records,network:missing})[0].to,'AAC');
 assert.ok(discoverMetroAlternatives(plan,['origin'],{records,network:emptyFlightNetwork}).every(x=>['AAB','AAC'].includes(x.to)));
 assert.deepEqual(discoverMetroAlternatives(plan,['origin'],{records:records.map(r=>r.slice(0,7)),network:emptyFlightNetwork}),[]);
});
test('bounded direct variants retain the baseline, fixed dates, consistent stay airports and shared research keys',()=>{
 const routes=generatePlannedRoutes(plan,{...opts,cityScopes:['origin','preferred','destination'],maxRoutes:15});
 assert.deepEqual(routes.map(path),['AAA|BBB|CCC','AAB|BBB|CCC','AAA|BBC|CCC','AAA|BBB|CCD']);
 assert.equal(routes[2].primaryStay.destination,'BBC');
 assert.ok(routes.every(r=>r.primaryStay.possibleNights===7&&r.legs.length===2&&r.legs[0].date===plan.depart_earliest&&r.legs[1].date===plan.arrive_latest));
 assert.equal(researchTasks(routes).length,6);
 assert.equal(generatePlannedRoutes(plan,{...opts,cityScopes:[],maxRoutes:15}).length,1);
 assert.equal(generatePlannedRoutes(plan,{...opts,cityScopes:['origin','preferred','destination'],maxRoutes:1}).length,1);
 const ground={...routes[0],id:'ground',networkEvidence:{groundKey:'rail',dateVerified:true}};
 const chosen=chooseDiverseRoutes(routes,[ground],{maxRoutes:5});
 assert.equal(chosen.filter(r=>r.airportAlternative).length,3);
 assert.equal(chosen[0].id,routes[0].id);
});
test('manual review may select a different airport in the same named city but cannot replace an explicitly specified airport',()=>{
 const form={origin:'AAA',preferred:'BBC',destination:'CCC',destinationSearch:'specified',request:prompt};
 assert.equal(protectReviewedTrip(form,{parsedPlan:plan,parsedRequest:prompt,records}).trip.preferred,'BBC');
 const explicit=prompt.replace('Beta','BBB');
 assert.equal(protectReviewedTrip({...form,request:explicit},{parsedPlan:plan,parsedRequest:explicit,records}).trip.preferred,'BBB');
});
test('real catalog municipalities support the Bangkok alternative with synthetic network counts, not hardcoded runtime rules',()=>{
 const records=LOCATION_RECORDS.filter(r=>['BKK','DMK','SGN','KIX','ITM','UKB'].includes(r[0]));
 const network=createFlightNetwork({airports:records.map(r=>[r[0],r[2],r[0]==='BKK'||r[0]==='KIX'?100:30,r[0]==='BKK'||r[0]==='KIX'?20:2,50,3]),routes:[['DMK','SGN',700]]});
 const plan={origin:'BKK',preferred:'SGN',destination:'KIX'};
 const prompt='Leave Bangkok, spend as much time as possible in Ho Chi Minh City, and arrive in Osaka.';
 const scopes=reviewedCityScopes(prompt,plan,{records,network});
 assert.ok(scopes.includes('origin'));
 assert.equal(discoverMetroAlternatives(plan,scopes,{records,network}).find(x=>x.field==='origin').to,'DMK');
 assert.ok(!discoverMetroAlternatives(plan,scopes,{records,network}).some(x=>x.to==='UKB'));
});

test('alternative direct route title exposes the actual alternative airport code',async()=>{
 const {comparisonTitle}=await import('../comparison-view.mjs');
 const routes=generatePlannedRoutes(plan,{...opts,cityScopes:['origin'],maxRoutes:15});
 const city=code=>records.find(r=>r[0]===code)[1];
 assert.equal(comparisonTitle(routes[0],city),'To Beta');
 assert.equal(comparisonTitle(routes[1],city),'To Beta · AAB airport');
});
