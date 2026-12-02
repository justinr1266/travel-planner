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
test('batch closes successful owned tabs, not existing tabs or review tabs',async()=>{
 const tabs=mockTabs(),session=createResearchTabSession(tabs);
 const flight=await openFlightResearchTab(session.tabs,'https://example.com/a');
 session.record({ok:true,tabId:flight.id});
 const reused=await openFlightResearchTab(session.tabs,'https://example.com/b',{reuseTabId:flight.id});
 assert.equal(reused.id,flight.id);session.record({ok:true,tabId:flight.id});
 const review=await session.tabs.create({url:'https://example.com/review'});session.record({ok:false,tabId:review.id});
 const empty=await session.tabs.create({url:'https://example.com/none'});session.record({ok:true,unavailable:true,tabId:empty.id});
 session.record({ok:true,tabId:1});
 await session.close();assert.deepEqual(tabs.removed,[flight.id,empty.id]);assert.ok(tabs.items.has(1));assert.ok(tabs.items.has(review.id));assert.equal(tabs.listeners.size,0);
});
test('repurposed and interrupted tabs stay open, stale ownership is not reused',async()=>{
 const tabs=mockTabs(),session=createResearchTabSession(tabs);
 const tab=await session.tabs.create({url:'https://example.com/a'});session.record({ok:true,tabId:tab.id});
 tabs.emit(tab.id,{status:'loading'});
 const fresh=await openFlightResearchTab(session.tabs,'https://example.com/b',{reuseTabId:tab.id});assert.notEqual(fresh.id,tab.id);
 session.record({ok:true,tabId:fresh.id});await session.tabs.update(fresh.id,{url:'https://example.com/c'});
 await session.close();assert.deepEqual(tabs.removed,[]);
});
