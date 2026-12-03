import test from 'node:test';
import assert from 'node:assert/strict';
import {trainSearchUrl,trainCityOnlyRetryUrl,trainResearchKey,automaticTrainSearchEvidence,parseTrainCapture} from '../train-research.mjs';
import {retryTrainHomepage} from '../train-tab-research.mjs';
import {waitForStableTrainResults} from '../train-import-readiness.mjs';
const city=(name,country,countryName)=>({kind:'city',id:`city:${country}:${name.toLowerCase()}`,city:name,country,searchName:`${name}, ${countryName}`,label:name});
const leg=(from,to)=>({mode:'train',from:from.id,to:to.id,fromLabel:from.label,toLabel:to.label,date:'2027-01-26',researchEndpoints:{from,to}});
const ny=city('New York','US','United States'),bos=city('Boston','US','United States');
const bcn=city('Barcelona','ES','Spain'),mad=city('Madrid','ES','Spain');
const usa=leg(ny,bos),es=leg(bcn,mad);
const query=(url,key)=>new URL(url).searchParams.get(key);
const capture=(fromStation,toStation,sourceUrl='https://www.omio.com/app/search-frontend/results/sample/train',priceText='€22')=>({sourceUrl,departureDateText:'Tue, Jan 26',cardSource:'omio_result_cards',journeys:[{fromStation,toStation,priceText,departureText:'5:44 AM',arrivalText:'10:14 AM',provider:'Amtrak'}]});
test('US city URL matches manually tested terms without changing cache identity or EUR',()=>{
  const url=trainSearchUrl(usa);
  assert.equal(query(url,'departurePosTerm'),'New York');assert.equal(query(url,'arrivalPosTerm'),'Boston');
  assert.equal(query(url,'currency'),'EUR');assert.equal(query(url,'departureDate'),'2027-01-26');assert.equal(query(url,'travelMode'),'TRAIN');
  assert.equal(trainCityOnlyRetryUrl(usa),null);
  assert.equal(trainResearchKey(usa),'train-location|city:US:new york|city:US:boston|2027-01-26');
});
test('European qualified terms remain default; fallback removes only city qualifiers',()=>{
  const url=trainSearchUrl(es),retry=trainCityOnlyRetryUrl(es);
  assert.equal(query(url,'departurePosTerm'),'Barcelona, Spain');assert.equal(query(url,'arrivalPosTerm'),'Madrid, Spain');
  assert.equal(query(retry,'departurePosTerm'),'Barcelona');assert.equal(query(retry,'arrivalPosTerm'),'Madrid');
  for(const field of ['currency','departureDate','travelMode'])assert.equal(query(url,field),query(retry,field));
  const airport={kind:'airport',id:'MAD',airportCode:'MAD',city:'Madrid',country:'ES',searchName:'Madrid Barajas Airport, Spain',label:'Madrid Barajas Airport'};
  assert.equal(query(trainCityOnlyRetryUrl(leg(bcn,airport)),'arrivalPosTerm'),'MAD Airport');
  assert.equal(trainCityOnlyRetryUrl({mode:'train',fromLabel:'Barcelona Sants',toLabel:'Madrid Atocha',date:'2027-01-26'}),null);
});
test('US station labels match exact city component and EUR fares only',()=>{
  const cap=capture('Penn Station, New York, NY','Back Bay station, Boston, MA');
  assert.equal(parseTrainCapture(cap,usa).options[0].fareEur,22);
  assert.ok(automaticTrainSearchEvidence(cap,usa,{openedUrl:trainSearchUrl(usa)}));
  assert.equal(automaticTrainSearchEvidence({...cap,departureDateText:'Sun, Jan 10'},usa,{openedUrl:trainSearchUrl(usa)}),null);
  assert.equal(parseTrainCapture(capture('Penn Station, New York, NY','South Station, Providence, RI'),usa).options.length,0);
  assert.equal(parseTrainCapture(capture('New York station, Newark, NJ','South Station, Boston, MA'),usa).options.length,0);
  assert.equal(parseTrainCapture(capture('Penn Station, New York, NY','South Station, Boston, MA',cap.sourceUrl,'$22'),usa).options.length,0);
});
test('retry evidence must use the actual generated URL and preserve country/date safeguards',()=>{
  const retry=trainCityOnlyRetryUrl(es),cap=capture('Barcelona Sants, Spain','Madrid Atocha');
  assert.ok(automaticTrainSearchEvidence({...cap,sourceUrl:retry},es,{openedUrl:retry}));
  assert.equal(automaticTrainSearchEvidence({...cap,sourceUrl:retry},es,{openedUrl:trainSearchUrl(es)}),null);
  assert.equal(automaticTrainSearchEvidence({...cap,sourceUrl:retry},es,{openedUrl:retry.replace('2027-01-26','2027-01-27')}),null);
  assert.equal(automaticTrainSearchEvidence({...cap,departureDateText:'Wed, Jan 27'},es,{openedUrl:retry}),null);
  assert.equal(automaticTrainSearchEvidence(capture('Barcelona Sants','Madrid Atocha'),es,{openedUrl:retry}),null); // ambiguous city, country evidence absent
});
test('homepage retry uses the same unchanged document and never opens a new tab',async()=>{
  const retry=trainCityOnlyRetryUrl(es),calls=[];
  const tabs={get:async()=>({status:'complete',url:'https://www.omio.com/'}),sendMessage:async()=>({ok:true,documentId:'home'}),update:async(id,options)=>{calls.push([id,options]);return {id};}};
  assert.equal(await retryTrainHomepage(tabs,7,'home',retry),true);
  assert.deepEqual(calls,[[7,{url:retry,active:false}]]);
  assert.equal(await retryTrainHomepage(tabs,7,'old',retry),false);
  assert.equal(await retryTrainHomepage(tabs,7,'home',null),false);
  assert.equal(await retryTrainHomepage({...tabs,get:async()=>({status:'complete',url:'https://www.omio.com/app/search'})},7,'home',retry),false);
  assert.equal(calls.length,1);
});
test('stable homepage detection returns the document identity for guarded retry',async()=>{
  let t=0;
  const result=await waitForStableTrainResults({read:async()=>({ok:true,sourceUrl:'https://www.omio.com/',readyState:'complete',tabComplete:true,documentId:'home'}),now:()=>t,sleep:async ms=>{t+=ms;},pollMs:1000,settleMs:2000,stableReads:3,timeoutMs:5000});
  assert.equal(result.status,'homepage_redirect');assert.equal(result.documentId,'home');
});

test('slash-separated municipality labels normalize generically without altering keys',()=>{
 const pvd=city('Providence/Warwick','US','United States'),route=leg(pvd,bos);
 assert.equal(query(trainSearchUrl(route),'departurePosTerm'),'Providence');
 assert.ok(trainResearchKey(route).includes('providence/warwick'));
 const cap=capture('Providence Station, Providence, RI','South Station, Boston, MA');
 assert.equal(parseTrainCapture(cap,route).options.length,1);
});

test('generic slash municipality normalization keeps country and rejects other city results',()=>{
 const multi=city('Alpha/Beta','FR','France'),target=city('Gamma','FR','France'),route=leg(multi,target);
 assert.equal(query(trainSearchUrl(route),'departurePosTerm'),'Alpha, France');
 assert.equal(query(trainCityOnlyRetryUrl(route),'departurePosTerm'),'Alpha');
 assert.ok(trainResearchKey(route).includes('alpha/beta'));
 assert.equal(parseTrainCapture(capture('Beta, France','Gamma, France'),route).options.length,0);
 assert.equal(parseTrainCapture(capture('Alpha, France','Gamma, France'),route).options.length,1);
});
