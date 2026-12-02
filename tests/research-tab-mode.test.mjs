import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openFlightResearchTab,researchTabsActive,normalizeResearchTabMode} from '../research-tab-mode.mjs';
const url='https://www.google.com/travel/flights';
function mockTabs(closed=false){
  const calls=[];
  return {calls,tabs:{async update(id,options){calls.push(['update',id,options]);if(closed)throw Error('closed');return {id};},async create(options){calls.push(['create',options]);return {id:99};}}};
}
test('background default and explicit foreground preference',()=>{
  for(const mode of [undefined,null,'background','unknown'])assert.equal(researchTabsActive(mode),false);
  assert.equal(researchTabsActive('foreground'),true);
});
test('first and reused automated flight tabs stay inactive',async()=>{
  const {tabs,calls}=mockTabs();
  assert.deepEqual(await openFlightResearchTab(tabs,url,{active:false}),{id:99});
  assert.deepEqual(await openFlightResearchTab(tabs,url,{reuseTabId:99,active:false}),{id:99});
  assert.deepEqual(calls,[['create',{url,active:false}],['update',99,{url,active:false}]]);
});
test('closed tab fallback preserves background preference; manual defaults to foreground',async()=>{
  const {tabs,calls}=mockTabs(true);
  assert.deepEqual(await openFlightResearchTab(tabs,url,{reuseTabId:7,active:false}),{id:99});
  assert.deepEqual(calls,[['update',7,{url,active:false}],['create',{url,active:false}]]);
  const manual=mockTabs();await openFlightResearchTab(manual.tabs,url);
  await openFlightResearchTab(manual.tabs,url,{reuseTabId:99,active:true});
  assert.deepEqual(manual.calls,[['create',{url,active:true}],['update',99,{url,active:true}]]);
});
test('both batch entry points and unified queue honor saved tab mode; direct manual imports remain foreground',()=>{
  const panel=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  const html=readFileSync(new URL('../panel.html',import.meta.url),'utf8');
  assert.match(html,/id="researchTabMode"[\s\S]*?<option value="background" selected>/);
  assert.match(panel,/researchTabMode:'background'/);
  assert.match(panel,/openAndImportResearch\(task,\{\.\.\.options,tabSession,active:researchTabsActive\(trip.researchTabMode,'flight',\{otherProviderPending:false\}\)\}\)/);
  assert.match(panel,/openAndImportTrain\(task,\{reuseTabId,reuseDocumentId,tabSession,active:researchTabsActive\(trip.researchTabMode,'train',\{otherProviderPending:false\}\)\}\)/);
  assert.match(panel,/const tabOptions=\{\.\.\.options,tabSession,active:researchTabsActive\(trip.researchTabMode,task.mode,\{parallel,otherProviderPending:options.otherProviderPending\}\)\}/);
  assert.match(panel,/openAndImportResearch\(task,\{reuseTabId=null,active=true,tabSession=null\}/);
  assert.match(panel,/attemptTrainSearch\(task,\{reuseTabId=null,reuseDocumentId=null,active=true,tabSession=null\}/);
  assert.match(panel,/openedUrl,\{reuseTabId,reuseDocumentId,active\}/);
  assert.match(panel,/researchTabMode'\)\.disabled=importing/);
  assert.match(panel,/researchTabMode:trip.researchTabMode/);
  assert.match(panel,/researchTabMode'\)\.addEventListener\('change',async\(\)=>\{[\s\S]*?await persist\(\)/);
});

test('parallel foreground and train priority activate only rail while both have work',()=>{
  for(const mode of ['foreground','train']){
    assert.equal(researchTabsActive(mode,'train',{parallel:true}),true);
    assert.equal(researchTabsActive(mode,'flight',{parallel:true}),false);
    assert.equal(researchTabsActive(mode,'flight',{parallel:true,otherProviderPending:false}),true);
  }
  assert.equal(researchTabsActive('flight','train',{parallel:true}),false);
  assert.equal(researchTabsActive('flight','flight',{parallel:true}),true);
  assert.equal(researchTabsActive('background','train',{parallel:true,otherProviderPending:false}),false);
  assert.equal(researchTabsActive('foreground','flight',{parallel:false}),true);
  for(const mode of ['foreground','background','train','flight'])assert.equal(normalizeResearchTabMode(mode),mode);
});
test('execution settings persist, disable during research, and both active tasks are shown',()=>{
  const panel=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  const html=readFileSync(new URL('../panel.html',import.meta.url),'utf8');
  assert.match(html,/id="researchExecution"[\s\S]*?<option value="parallel" selected>/);
  assert.match(panel,/researchExecution:'parallel'/);
  assert.match(panel,/researchExecution:trip.researchExecution/);
  assert.match(panel,/researchExecution'\)\.disabled=importing/);
  assert.match(panel,/p.activeTasks.map/);
  assert.match(panel,/Batch wall time:/);
  assert.match(panel,/const persistSession = createSerialWriter/);
});
