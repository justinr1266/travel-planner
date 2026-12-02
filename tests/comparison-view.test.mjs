import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {visibleComparisonLimit,readableStay,comparisonRouteNodes,comparisonTitle,itinerarySelectionState} from '../comparison-view.mjs';
const cities={BCN:'Barcelona',MAD:'Madrid',SPC:'La Palma',TFN:'Tenerife North',TFS:'Tenerife South'};
const city=code=>cities[code]||code;
const route={name:'Visit La Palma',primaryStay:{destination:'SPC'},legs:[{from:'BCN',to:'TFN',mode:'flight'},{from:'TFN',to:'SPC',mode:'flight'},{from:'SPC',to:'MAD',mode:'flight'}]};
test('live shortlist has three but final, paused and restored comparisons have five',()=>{
  for(const phase of ['building','running'])assert.equal(visibleComparisonLimit(true,phase),3);
  for(const phase of ['complete','idle','paused','error'])assert.equal(visibleComparisonLimit(true,phase),5);
  assert.equal(visibleComparisonLimit(false,'running'),5);
});
test('duration is exact to displayed minute rather than rounding nights',()=>{
  assert.equal(readableStay(158*60+35),'6d 14h 35m');
  assert.equal(readableStay(60),'1h');assert.equal(readableStay(0),'0m');assert.equal(readableStay(null),'');
});
test('regional route titles and nodes distinguish different airports',()=>{
  assert.equal(comparisonTitle(route,city),'Via Tenerife North (TFN)');
  assert.equal(comparisonTitle({...route,legs:route.legs.map(l=>({...l,from:l.from==='TFN'?'TFS':l.from,to:l.to==='TFN'?'TFS':l.to}))},city),'Via Tenerife South (TFS)');
  assert.deepEqual(comparisonRouteNodes(route,city).map(n=>[n.code,n.mode,n.preferred]),[['BCN',null,false],['TFN','flight',false],['SPC','flight',true],['MAD','flight',false]]);
});
test('rail and airport transfer remain distinct actual terminals',()=>{
  const rail={...route,legs:[{from:'sants',fromLabel:'Barcelona Sants',to:'atocha',toLabel:'Madrid Atocha',mode:'train'},{from:'atocha',to:'MAD',toKind:'airport',mode:'transfer'},{from:'MAD',to:'SPC',mode:'flight'},{from:'SPC',to:'MAD',mode:'flight'}]};
  assert.deepEqual(comparisonRouteNodes(rail,city).map(n=>[n.label,n.mode]),[['Barcelona Sants',null],['Madrid Atocha','train'],['Madrid','transfer'],['La Palma','flight'],['Madrid','flight']]);
  assert.equal(comparisonTitle(rail,city),'Via Madrid Atocha');
});
test('final phase rerenders ranked cards and keeps selection in the existing route renderer',()=>{
  const js=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  assert.match(js,/renderDashboardProgress\(report,true\)/);
  assert.match(js,/workflowRunning=false;workflowStopRequested=false;[\s\S]*?render\(\);\n  }\n}\nasync function startRouteSearch/);
  assert.match(js,/data-choose-route/);assert.match(js,/selectedComparisonId=choose.dataset.chooseRoute;render\(\)/);
  assert.match(js,/const selection=selectionState\(comparison\)/);
  assert.match(js,/if\(!selectionState\(row\).allowed\)\{render\(\);return;\}/);
  assert.match(js,/const displayed=displayedComparisons\(ranked\)/);
});

test('completed itineraries remain selectable after unrelated failures or a stopped batch',()=>{
  const complete={route,selected:route.legs.map(()=>({costEur:45,kind:'flight_estimate'})),known:135,conflicts:0,deadline:{status:'meets'}};
  for(const phase of ['complete','idle','paused','error']){
    assert.equal(itinerarySelectionState(complete,{phase}).allowed,true);
    assert.equal(itinerarySelectionState(complete,{phase,running:true}).allowed,false);
  }
  for(const phase of ['building','running'])assert.equal(itinerarySelectionState(complete,{phase}).allowed,false);
  const incomplete={...complete,selected:[...complete.selected.slice(0,2),{costEur:null}]};
  assert.match(itinerarySelectionState(incomplete,{phase:'paused'}).reason,/fares.*missing/);
  assert.equal(itinerarySelectionState({...complete,conflicts:1},{phase:'complete'}).allowed,false);
  assert.equal(itinerarySelectionState({...complete,deadline:{status:'conflict'}},{phase:'error'}).allowed,false);
  assert.equal(itinerarySelectionState(null,{phase:'complete'}).allowed,false);
});
