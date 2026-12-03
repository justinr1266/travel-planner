import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {automaticTrainEmptyEvidence,trainSearchUrl,trainResearchKey,excludeUnavailableTrainRoutes,indicativeTrainQuote} from '../train-research.mjs';
import {waitForStableTrainResults} from '../train-import-readiness.mjs';
const city=(name,country,full)=>({kind:'city',id:`city:${country}:${name.toLowerCase()}`,city:name,country,searchName:`${name}, ${full}`,label:name});
const from=city('Bangkok','TH','Thailand'),to=city('Battambang','KH','Cambodia');
const leg={mode:'train',from:from.id,to:to.id,date:'2027-02-10',researchEndpoints:{from,to}};
const openedUrl=trainSearchUrl(leg);
const base={ok:true,documentId:'new',sourceUrl:'https://www.omio.com/app/search-frontend/results/train',readyState:'complete',tabComplete:true,cardSource:'omio_explicit_empty',journeys:[],explicitEmpty:true,pageBusy:false,departureDateText:'Wed, Feb 10',visibleSearchLabels:['Bangkok, Thailand','Battambang, Cambodia','Wed, Feb 10','No trains found']};
const evidence=cap=>automaticTrainEmptyEvidence(cap,leg,{openedUrl});
test('explicit Omio empty search requires exact visible endpoints, date and train mode',()=>{
 assert.equal(evidence(base)?.source,'omio_exact_no_trains');
 for(const changes of [{departureDateText:'Thu, Feb 11'},{visibleSearchLabels:['Battambang, Cambodia','Bangkok, Thailand']},{visibleSearchLabels:['Bangkok, Thailand','Phnom Penh, Cambodia']},{sourceUrl:'https://www.omio.com/'},{sourceUrl:'https://www.omio.com/app/search-frontend/results/bus'},{sourceUrl:base.sourceUrl+'?travelMode=BUS'},{sourceUrl:base.sourceUrl+'?departureDate=2027-02-11'},{explicitEmpty:false},{pageBusy:true},{journeys:[{}]},{documentId:null}])assert.equal(evidence({...base,...changes}),null,JSON.stringify(changes));
 assert.equal(automaticTrainEmptyEvidence(base,leg,{openedUrl:'https://www.omio.com/'}),null);
});
test('stable explicit no-options resolves promptly; interrupted evidence restarts the timer',async()=>{
 let t=0,n=0;
 const result=await waitForStableTrainResults({read:async()=>++n===3?null:base,canSettleEmpty:evidence,now:()=>t,sleep:async ms=>{t+=ms;},pollMs:500,timeoutMs:10000,stableReads:3});
 assert.equal(result.status,'unavailable');assert.ok(t>=3500&&t<10000);
 t=0;const invalid=await waitForStableTrainResults({read:async()=>({...base,departureDateText:'Thu, Feb 11'}),canSettleEmpty:evidence,now:()=>t,sleep:async ms=>{t+=ms;},pollMs:500,timeoutMs:3000});assert.equal(invalid.status,'timeout');
 t=0;const review=await waitForStableTrainResults({read:async()=>({...base,departureDateText:'Thu, Feb 11'}),canSettleEmpty:evidence,now:()=>t,sleep:async ms=>{t+=ms;},pollMs:500,timeoutMs:15000});assert.equal(review.status,'empty_review');assert.ok(t<10000);
});
test('no-options record never creates a zero fare and excludes only the exact dependent route',()=>{
 const key=trainResearchKey(leg),cache={[key]:{status:'no_trains',searchEvidence:evidence(base)}};
 const routes=[{id:'a',legs:[leg]},{id:'b',legs:[{...leg,date:'2027-02-11'}]},{id:'c',legs:[{mode:'flight',from:'BKK',to:'SGN',date:leg.date}]}];
 assert.deepEqual(excludeUnavailableTrainRoutes(routes,cache).map(r=>r.id),['b','c']);assert.equal(indicativeTrainQuote(cache,leg),null);
 assert.equal(excludeUnavailableTrainRoutes(routes,{}).length,3);
});
test('content script captures explicit empty visible page but not an unpriced result card',()=>{
 const src=readFileSync(new URL('../train-results.js',import.meta.url),'utf8');let callback,hasCard=false;
 const node=value=>({innerText:value,textContent:value,getClientRects:()=>[{}]});
 const card={...node('unpriced'),querySelector:()=>null,closest:()=>null};
 const document={readyState:'complete',title:'Omio',body:node('Bangkok, Thailand\nBattambang, Cambodia\nWed, Feb 10\nNo trains found'),querySelector:()=>node('Wed, Feb 10'),querySelectorAll:sel=>sel==='[data-e2e="resultCellWrapper"]'&&hasCard?[card]:[]};
 runInNewContext(src,{location:{hostname:'www.omio.com',href:base.sourceUrl},document,chrome:{runtime:{onMessage:{addListener:fn=>callback=fn}}}});
 let result;callback({type:'routewise:capture-train-results'},null,r=>result=r);assert.equal(result.explicitEmpty,true);assert.ok(evidence(result));
 hasCard=true;callback({type:'routewise:capture-train-results'},null,r=>result=r);assert.notEqual(result.explicitEmpty,true);assert.equal(result.visibleCardCount,1);assert.equal(result.observedCards.length,1);assert.equal(result.journeys.length,0);
});
