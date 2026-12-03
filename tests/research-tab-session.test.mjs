import test from 'node:test';
import assert from 'node:assert/strict';
import {createResearchTabSession} from '../research-tab-session.mjs';
import {openFlightResearchTab} from '../research-tab-mode.mjs';
function mockTabs(){
 let next=10;const items=new Map([[1,{id:1}]]),removed=[],listeners=new Set();
 const emit=(id,change)=>listeners.forEach(fn=>fn(id,change));
 return {items,removed,listeners,emit,onUpdated:{addListener:fn=>listeners.add(fn),removeListener:fn=>listeners.delete(fn)},
  create:async options=>{const tab={id:next++,...options};items.set(tab.id,tab);return tab;},
  update:async(id,options)=>{if(!items.has(id))throw Error('closed');const tab={...items.get(id),...options};items.set(id,tab);emit(id,{status:'loading'});return tab;},
  get:async id=>{if(!items.has(id))throw Error('closed');return items.get(id);},
  remove:async id=>{removed.push(id);items.delete(id);}};
}
test('batch retires failed tabs before the next search and closes completed owned tabs',async()=>{
 const tabs=mockTabs(),session=createResearchTabSession(tabs);
 const flight=await openFlightResearchTab(session.tabs,'https://example.com/a');
 await session.record({ok:true,tabId:flight.id});
 const reused=await openFlightResearchTab(session.tabs,'https://example.com/b',{reuseTabId:flight.id});
 assert.equal(reused.id,flight.id);await session.record({ok:true,tabId:flight.id});
 const review=await session.tabs.create({url:'https://www.omio.com/review'});const failure=await session.record({ok:false,tabId:review.id,error:"timeout"});
 assert.equal(failure.tabId,null);assert.equal(failure.error,"timeout");assert.ok(!tabs.items.has(review.id));
 const empty=await session.tabs.create({url:'https://www.omio.com/none'});await session.record({ok:true,unavailable:true,tabId:empty.id});
 await session.record({ok:true,tabId:1});
 await session.close();assert.deepEqual(tabs.removed,[review.id,flight.id,empty.id]);assert.ok(tabs.items.has(1));assert.ok(!tabs.items.has(review.id));assert.equal(tabs.listeners.size,0);
});
test('repurposed and interrupted tabs stay open, stale ownership is not reused',async()=>{
 const tabs=mockTabs(),session=createResearchTabSession(tabs);
 const tab=await session.tabs.create({url:'https://example.com/a'});await session.record({ok:true,tabId:tab.id});
 tabs.emit(tab.id,{status:'loading'});
 const fresh=await openFlightResearchTab(session.tabs,'https://example.com/b',{reuseTabId:tab.id});assert.notEqual(fresh.id,tab.id);
 await session.record({ok:true,tabId:fresh.id});await session.tabs.update(fresh.id,{url:'https://example.com/c'});
 await session.close();assert.deepEqual(tabs.removed,[]);
});

test('repeated failed provider tasks do not accumulate automated tabs, and user repurposing is preserved',async()=>{
 const tabs=mockTabs(),session=createResearchTabSession(tabs);
 const train=await session.tabs.create({url:'https://www.omio.com/app/search/train'});
 for(let i=0;i<5;i++){
  const flight=await session.tabs.create({url:'https://www.google.com/travel/flights?tfs='+i});
  assert.equal(tabs.items.size,3); // existing user tab + two automated tabs
  const failed=await session.record({ok:false,tabId:flight.id,error:'timeout'});assert.equal(failed.tabId,null);assert.equal(tabs.items.size,2);
 }
 await tabs.update(train.id,{url:'https://example.com/user'});tabs.emit(train.id,{url:'https://example.com/user'});
 await session.record({ok:false,tabId:train.id});await session.close();assert.ok(tabs.items.has(train.id));assert.ok(tabs.items.has(1));
});

test('initial blank document during automated navigation does not forfeit ownership',async()=>{
  const tabs=mockTabs(),session=createResearchTabSession(tabs);
  const orig=tabs.create;tabs.create=async options=>{const tab=await orig({...options,url:'about:blank',pendingUrl:options.url});return tab;};
  const tab=await session.tabs.create({url:'https://www.omio.com/links/example'});
  tabs.emit(tab.id,{url:'about:blank'});
  const result=await session.record({ok:false,tabId:tab.id,error:'timeout'});
  assert.equal(result.error,'timeout');assert.ok(!tabs.items.has(tab.id));await session.close();
});
test('failed tab cleanup reports why an unverified tab was left alone',async()=>{
  const tabs=mockTabs(),session=createResearchTabSession(tabs);
  const tab=await session.tabs.create({url:'https://www.omio.com/links/example'});
  await tabs.update(tab.id,{url:'https://example.com/user'});tabs.emit(tab.id,{url:'https://example.com/user'});
  const result=await session.record({ok:false,tabId:tab.id,error:'timeout'});
  assert.match(result.error,/cleanup did not close/);assert.ok(tabs.items.has(tab.id));await session.close();
});

test('cleanup without URL permission confirms the same captured provider document; never closes a replacement',async()=>{
 const tabs=mockTabs();const original=tabs.get;tabs.get=async id=>{await original(id);return {id,status:'complete'};};
 let doc='observed';tabs.sendMessage=async()=>({ok:true,documentId:doc,sourceUrl:'https://www.omio.com/app/results/train'});
 const session=createResearchTabSession(tabs);const first=await session.tabs.create({url:'https://www.omio.com/links/a'});
 await session.tabs.sendMessage(first.id,{type:'routewise:capture-train-results'});
 const result=await session.record({ok:false,tabId:first.id,error:'review'});assert.equal(result.error,'review');assert.ok(!tabs.items.has(first.id));
 const second=await session.tabs.create({url:'https://www.omio.com/links/b'});await session.tabs.sendMessage(second.id,{type:'routewise:capture-train-results'});
 doc='replacement';const fail=await session.record({ok:false,tabId:second.id,error:'review'});assert.match(fail.error,/cleanup did not close/);assert.ok(tabs.items.has(second.id));await session.close();assert.ok(tabs.items.has(second.id));
});
