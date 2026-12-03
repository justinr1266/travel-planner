import test from 'node:test';
import assert from 'node:assert/strict';
import {findExplicitPreferred,findExplicitEndpoints,reviewedTripLocations} from '../location-resolver.mjs';
import {normalizeTripWithDiagnostics,DEMO_PLAN} from '../trip-parser.mjs';
import {protectReviewedTrip} from '../trip-consistency.mjs';
import {reviewedCityScopes} from '../metro-airports.mjs';
import {generatePlannedRoutes} from '../route-engine.mjs';
import {expandHybridGround} from '../hybrid-ground.mjs';
import {matchesTrainEndpoint,omioCityName} from '../train-endpoints.mjs';
import {createFlightNetwork} from '../flight-network.mjs';
const records=[
 ['AAA','Alpha','US','Alpha International Airport','airport',40,-75,'large_airport','Alpha','ALP'],
 ['BBB','Adjacent','US','Adjacent International Airport','airport',41,-75,'large_airport','Beta','BET'],
 ['BBC','Beta','US','Beta Gateway Airport','airport',40.8,-75,'large_airport','Beta','BET'],
 ['CCC','Gamma, County','US','Gamma Airport','airport',42,-75,'large_airport','Gamma','GAM'],
 ['CCD','Other','US','Other Airport','airport',42.2,-75,'medium_airport','Gamma','GAM']];
const network=createFlightNetwork({airports:records.map((r,i)=>[r[0],r[2],i===1?100:50,i===1?20:10,50,3]),routes:[['AAA','BBB',120],['BBB','CCC',120],['AAA','BBC',110],['BBC','CCC',130]]});
const opts={records,network};
const prompt='Leave Alpha on March 10, spend as much time as possible in Beta, and arrive in Gamma by March 17.';
const plan={origin:'AAA',preferred:'BBB',destination:'CCC',depart_earliest:'2027-03-10',depart_latest:'2027-03-10',arrive_latest:'2027-03-17',destination_search:'specified',priority:'balance'};
test('exact traveler airport prompt overrides a different Tokyo gateway regardless of synced airport ranking',()=>{
 const text='I want to fly specifically from LAX on March 10, 2027, spend as much time as possible in Tokyo using Haneda Airport (HND), and arrive at Honolulu (HNL) by March 17. Find the best balance between cost and time.';
 const parsed=normalizeTripWithDiagnostics(text,{...DEMO_PLAN,origin:'LAX',preferred:'NRT',destination:'NPE',requested_regions:[],alternate_stops:[]},{referenceDate:'2026-12-02'}).plan;
 assert.deepEqual([parsed.origin,parsed.preferred,parsed.destination],['LAX','HND','HNL']);
 assert.deepEqual(reviewedTripLocations(text,parsed).lockedAirports,{origin:'LAX',destination:'HNL',preferred:'HND'});
 assert.equal(reviewedTripLocations(text,parsed).intendedCities.preferred,'Tokyo');
 assert.deepEqual(reviewedCityScopes(text,parsed),[]);
});
test('local explicit airport qualifier locks the intended airport but does not consume a via or avoidance clause',()=>{
 assert.equal(findExplicitPreferred('Spend as much time as possible in Beta using Beta Gateway Airport (BBC).',opts).code,'BBC');
 // use a recognized preference phrase; arbitrary via/avoid language must not change it
 assert.equal(findExplicitPreferred('Spend as much time as possible in Beta via BBC.',opts).code,'BBB');
 assert.equal(findExplicitPreferred('Spend as much time as possible in Beta and avoid BBC.',opts).code,'BBB');
 assert.equal(findExplicitPreferred('Spend as much time as possible in Beta using Beta Gateway Airport.',opts).code,'BBC');
 assert.equal(findExplicitEndpoints('Leave Alpha and arrive in Gamma using Other Airport (CCD).',opts).destination,'CCD');
});
test('review protects explicit airport endpoints but allows reviewed city-level airport changes',()=>{
 const text='Leave AAA, stay in Beta using Beta Gateway Airport (BBC), and arrive at CCC.';
 const form={origin:'CCC',preferred:'BBB',destination:'CCD',destinationSearch:'specified',request:text};
 const {trip}=protectReviewedTrip(form,{parsedPlan:plan,parsedRequest:text,records});
 assert.deepEqual([trip.origin,trip.preferred,trip.destination],['AAA','BBC','CCC']);
});
test('intended city survives alternative gateways and drives rail search terms without changing flight keys',()=>{
 const intent=reviewedTripLocations(prompt,plan,opts);
 assert.deepEqual(intent.intendedCities,{origin:'Alpha',destination:'Gamma',preferred:'Beta'});
 const p={...plan,...intent};
 const routes=generatePlannedRoutes(p,{...opts,cityScopes:['preferred'],maxRoutes:15});
 assert.equal(routes[0].intendedCities.BBB,'Beta');
 assert.equal(routes[0].places.BBB,'Beta');
 const alt=routes.find(r=>r.airportAlternative?.to==='BBC');
 assert.equal(alt.intendedCities.BBC,'Beta');
 assert.equal(alt.primaryStay.destination,'BBC');
 assert.equal(alt.legs[0].to,'BBC');
 const ground=expandHybridGround(p,routes,[{mode:'train',fromAirport:'BBB',toAirport:'CCC'}],{...opts,maxRoutes:15,land:{},maxNearby:0});
 const rail=ground.flatMap(r=>r.legs).find(l=>l.mode==='train');
 assert.ok(rail);
 assert.equal(rail.researchEndpoints.from.city,'Beta');
 assert.equal(rail.researchEndpoints.to.city,'Gamma');
 assert.equal(rail.researchEndpoints.from.airportCode,'BBB');
});
test('explicit airport locks prevent metro substitutions and rail replacement of required airports',()=>{
 const locked={...plan,lockedAirports:{origin:'AAA',preferred:'BBB',destination:'CCC'}};
 const flights=generatePlannedRoutes(locked,{...opts,cityScopes:['origin','preferred','destination'],maxRoutes:15});
 assert.equal(flights.length,1);
 const edges=[{mode:'train',fromAirport:'AAA',toAirport:'BBB'},{mode:'train',fromAirport:'BBB',toAirport:'CCC'}];
 const ground=expandHybridGround(locked,flights,edges,{...opts,maxRoutes:15,land:{AAA:1,BBB:1,CCC:1,CCD:1},maxNearby:0});
 assert.ok(ground.every(r=>r.legs.every(l=>l.mode==='flight')));
});
test('qualified rail labels use base municipality and matching parenthesized geographic qualifiers',()=>{
 const nice={kind:'city',city:'Nice, Alpes-Maritimes',country:'FR'};
 const frankfurt={kind:'city',city:'Frankfurt am Main',country:'DE'};
 assert.equal(omioCityName(nice),'Nice');
 assert.equal(matchesTrainEndpoint('Nice Ville',nice),true);
 assert.equal(matchesTrainEndpoint('Frankfurt (Main) Hbf',frankfurt),true);
 assert.equal(matchesTrainEndpoint('Frankfurt (Oder) Hbf',frankfurt),false);
 assert.equal(matchesTrainEndpoint('Frankfurt (Main) Hbf',{kind:'city',city:'Frankfurt (Oder)',country:'DE'}),false);
 assert.equal(matchesTrainEndpoint('Cleveland Amtrak, Cleveland, OH',{kind:'city',city:'Akron',country:'US'}),false);
 assert.equal(matchesTrainEndpoint('Nagoya Station',{kind:'city',city:'Tokoname',country:'JP'}),false);
});
