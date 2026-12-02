import test from 'node:test';
import assert from 'node:assert/strict';
import {openTrainResearchTab,readTrainResearchTab} from '../train-tab-research.mjs';
const url='https://www.omio.com/links/test';
function mockTabs({documentId='old',status='complete',pendingUrl,closed=false}={}){
  const calls=[];
  const tabs={
    async get(id){if(closed)throw Error('closed');return {id,status,pendingUrl};},
    async sendMessage(id,message){calls.push([message.type,id]);return {ok:true,documentId,journeys:[{fare:19}]};},
    async update(id,options){calls.push(['update',id,options]);return {id};},
    async create(options){calls.push(['create',options]);return {id:99};}
  };
  return {tabs,calls};
}
test('reuse only the known successfully imported document in the same tab',async()=>{
  const {tabs,calls}=mockTabs();
  assert.deepEqual(await openTrainResearchTab(tabs,url,{reuseTabId:7,reuseDocumentId:'old'}),{tab:{id:7},previousDocumentId:'old'});
  assert.deepEqual(calls,[['routewise:train-document-id',7],['update',7,{url,active:true}]]);
});
test('closed, manually navigated, or loading tabs are not overwritten',async()=>{
  for(const state of [{closed:true},{documentId:'different'},{pendingUrl:url}]){
    const {tabs,calls}=mockTabs(state);
    assert.equal((await openTrainResearchTab(tabs,url,{reuseTabId:7,reuseDocumentId:'old'})).tab.id,99);
    assert.ok(!calls.some(c=>c[0]==='update'));
  }
});
test('old or unidentifiable page cannot be accepted during reused-tab navigation',async()=>{
  for(const state of [{documentId:'old'},{documentId:null},{status:'loading'},{pendingUrl:url}]){
    assert.equal(await readTrainResearchTab(mockTabs(state).tabs,7,'old'),null);
  }
  const fresh=await readTrainResearchTab(mockTabs({documentId:'new'}).tabs,7,'old');
  assert.equal(fresh.documentId,'new');assert.equal(fresh.tabComplete,true);
});
test('first search creates a fresh tab, independent of manually opened provider pages',async()=>{
  const {tabs,calls}=mockTabs();
  assert.deepEqual(await openTrainResearchTab(tabs,url),{tab:{id:99},previousDocumentId:null});
  assert.deepEqual(calls,[['create',{url,active:true}]]);
});
test('background train navigation preserves document validation and never requests activation',async()=>{
  const {tabs,calls}=mockTabs();
  assert.equal((await openTrainResearchTab(tabs,url,{active:false,reuseTabId:7,reuseDocumentId:'old'})).previousDocumentId,'old');
  assert.deepEqual(calls.at(-1),['update',7,{url,active:false}]);
  const fallback=mockTabs({documentId:'different'});
  await openTrainResearchTab(fallback.tabs,url,{active:false,reuseTabId:7,reuseDocumentId:'old'});
  assert.deepEqual(fallback.calls.at(-1),['create',{url,active:false}]);
  const first=mockTabs();await openTrainResearchTab(first.tabs,url,{active:false});
  assert.deepEqual(first.calls,[['create',{url,active:false}]]);
});

test('partial reads still reject stale documents and pending navigation',async()=>{
  const partial={allowPartial:true};
  for(const state of [{documentId:'old',status:'loading'},{documentId:null,status:'loading'},{documentId:'new',pendingUrl:url}]){
    assert.equal(await readTrainResearchTab(mockTabs(state).tabs,7,'old',partial),null);
  }
  const fresh=await readTrainResearchTab(mockTabs({documentId:'new',status:'loading'}).tabs,7,'old',partial);
  assert.equal(fresh.documentId,'new');assert.equal(fresh.tabComplete,false);
});
test('a verified document captured before full page load is reusable',async()=>{
  const {tabs,calls}=mockTabs({status:'loading'});
  assert.equal((await openTrainResearchTab(tabs,url,{reuseTabId:7,reuseDocumentId:'old'})).tab.id,7);
  assert.equal(calls.at(-1)[0],'update');
});
