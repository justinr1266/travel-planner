import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {matchesTrainEndpoint} from '../train-endpoints.mjs';
import {parseTrainCapture,automaticTrainSearchEvidence,automaticTrainEmptyEvidence,trainSearchUrl} from '../train-research.mjs';
import {waitForStableTrainResults} from '../train-import-readiness.mjs';
const city=(name,country,nation)=>({kind:'city',id:`city:${country}:${name.toLowerCase()}`,city:name,country,searchName:`${name}, ${nation}`,label:name});
const from=city('Tokyo','JP','Japan'),to=city('Osaka','JP','Japan');
const leg={mode:'train',from:from.id,to:to.id,date:'2027-02-17',researchEndpoints:{from,to}};
const sourceUrl='https://www.omio.com/app/search-frontend/results/train';
const base={ok:true,documentId:'new',readyState:'complete',tabComplete:true,cardSource:'omio_result_cards',sourceUrl,activeMode:'train',departureDateText:'Wed, Feb 17',journeys:[{fromStation:'Tokyo Station',toStation:'Shin-Osaka Station',priceText:'€89',departureText:'6:00 AM',arrivalText:'8:22 AM',provider:'JR CENTRAL'}]};
test('compound city rail station names match without an alias table and keep date/country/exact-station restrictions',()=>{
 const parsed=parseTrainCapture(base,leg);assert.equal(parsed.options.length,1);assert.equal(parsed.options[0].fareEur,89);assert.equal(parsed.options[0].arrivalClock,'08:22');
 assert.ok(automaticTrainSearchEvidence(base,leg,{openedUrl:trainSearchUrl(leg)}));
 assert.equal(automaticTrainSearchEvidence({...base,departureDateText:'Thu, Feb 18'},leg,{openedUrl:trainSearchUrl(leg)}),null);
 assert.equal(matchesTrainEndpoint('New York Station',city('York','GB','United Kingdom')),false);
 assert.equal(matchesTrainEndpoint('Shin-Osaka Airport',to),false);
 assert.equal(matchesTrainEndpoint('Shin-Osaka Station', {kind:'station',label:'Osaka Station'}),false);
});
test('visible alternate mode prevents rail pricing even for matching city labels; never counts as no trains',()=>{
 for(const mode of ['flight','bus']){
  const wrong={...base,activeMode:mode};assert.equal(parseTrainCapture(wrong,leg).options.length,0);
  assert.equal(automaticTrainSearchEvidence(wrong,leg,{openedUrl:trainSearchUrl(leg)}),null);
  assert.equal(automaticTrainEmptyEvidence({...wrong,cardSource:'omio_explicit_empty',explicitEmpty:true,journeys:[],visibleSearchLabels:['Tokyo, Japan','Osaka, Japan','Wed, Feb 17']},leg,{openedUrl:trainSearchUrl(leg)}),null);
 }
});
test('stable alternate-mode capture returns a dedicated review state promptly',async()=>{
 let now=0;const wrong={...base,activeMode:'flight',sourceUrl:sourceUrl.replace('train','flights')};
 const result=await waitForStableTrainResults({read:async()=>wrong,now:()=>now,sleep:async ms=>{now+=ms},pollMs:500,stableReads:3,timeoutMs:10000});
 assert.equal(result.status,'mode_review');assert.ok(now>=2000&&now<5000);
});
test('Omio mode reader recognizes the airport filter and selects a unique visible train control only on its own document',()=>{
 const src=readFileSync(new URL('../train-results.js',import.meta.url),'utf8');let cb,clicks=0;
 const node=(value,attrs={})=>({innerText:value,textContent:value,getClientRects:()=>[{}],getAttribute:k=>attrs[k]||null,click:()=>{clicks++}});
 const train=node('Trains -'),flight=node('Flights €106 · 1h05m'),filter=node('Departure Airports');
 const controls=[train,flight,filter];
 const document={readyState:'complete',title:'Omio',body:node(''),querySelector:()=>null,querySelectorAll:sel=>sel==='button,[role="tab"],[role="button"],a'?controls:[]};
 runInNewContext(src,{URL,location:{hostname:'www.omio.com',href:'https://www.omio.com/app/results/flight'},document,chrome:{runtime:{onMessage:{addListener:fn=>cb=fn}}}});
 const send=message=>{let result;cb(message,null,r=>result=r);return result;};
 const capture=send({type:'routewise:capture-train-results'});assert.equal(capture.activeMode,'flight');
 assert.equal(send({type:'routewise:select-train-mode',documentId:'wrong'}).switched,false);
 assert.equal(send({type:'routewise:select-train-mode',documentId:capture.documentId}).switched,true);assert.equal(clicks,1);
 controls.push(node('Trains -'));assert.equal(send({type:'routewise:select-train-mode',documentId:capture.documentId}).switched,false);assert.equal(clicks,1);
});
test('three-letter airline names are not mistaken for airport codes',()=>{
 const src=readFileSync(new URL('../flights-overlay.js',import.meta.url),'utf8'),ctx={module:{exports:{}}};runInNewContext(src,ctx);
 for(const carrier of ['ANA','JAL','SAS']){
  const label=`Nonstop flight with ${carrier}. Leaves Haneda Airport at 6:00 AM on Wednesday, February 17 and arrives at Kansai Airport at 7:30 AM on Wednesday, February 17. Total duration 1 hr 30 min.`;
  const leaf=textContent=>({children:[],textContent,getAttribute:()=>''});
  const card={textContent:'Nonstop',querySelector:sel=>sel.includes('[role="link"]')?{getAttribute:()=>label}:null,querySelectorAll:sel=>sel==='div,span'||sel==='span,div'?[carrier,'HND','KIX','€89'].map(leaf):[]};
  const record=ctx.module.exports.cardRecord(card);assert.equal(record.from,'HND');assert.equal(record.to,'KIX');
 }
});
