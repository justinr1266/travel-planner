import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {RESEARCH_CANDIDATE_LIMIT,RECOMMENDATION_LIMIT,searchBudget,pendingResearchBatch} from '../research-planning.mjs';
import {generatePlannedRoutes} from '../route-engine.mjs';
import {expandHybridGround} from '../hybrid-ground.mjs';
import {researchTasks,compareBroadRoutes} from '../broad-research.mjs';
import {rankItineraryComparisons} from '../itinerary-recommendations.mjs';
import {trainResearchTasks} from '../train-research.mjs';
import {runFlightImportQueue} from '../research-queue.mjs';
import {runBestRouteWorkflow} from '../best-routes-workflow.mjs';

const plan={origin:'BCN',preferred:'SPC',destination:'MAD',destination_search:'specified',
  depart_earliest:'2027-01-11',depart_latest:'2027-01-11',arrive_latest:'2027-01-18',
  priority:'more_time_at_preferred',max_connections:1};
const hubs={outbound:['MAD','LPA','TFN','VLC'],inbound:['TFN','BCN','LPA','AGP']};
test('expanded pool contains more than five distinct flight and mixed candidates, without changing city rail endpoints',()=>{
  const flights=generatePlannedRoutes(plan,{maxRoutes:RESEARCH_CANDIDATE_LIMIT,connectionCandidates:hubs});
  assert.ok(flights.length>RECOMMENDATION_LIMIT);
  const routes=expandHybridGround(plan,flights,[],{maxRoutes:RESEARCH_CANDIDATE_LIMIT});
  assert.ok(routes.length>RECOMMENDATION_LIMIT && routes.length<=RESEARCH_CANDIDATE_LIMIT);
  assert.equal(new Set(routes.map(r=>r.id)).size,routes.length);
  assert.equal(routes[0].id,flights[0].id);
  const tasks=researchTasks(routes);
  assert.ok(tasks.some(t=>t.routeCount>1));
  assert.ok(tasks.length<routes.flatMap(r=>r.legs).filter(l=>l.mode==='flight').length);
  const trains=trainResearchTasks(routes);
  assert.ok(trains.length>0);
  assert.ok(trains.every(t=>t.leg.researchEndpoints.from.kind==='city'&&t.leg.researchEndpoints.to.kind==='city'));
});
test('a candidate outside the original five can become the best recommendation after research',()=>{
  const routes=['MAD','LPA','TFN','VLC','AGP','SPC'].map((to,i)=>({id:`r${i}`,name:to,
    legs:[{mode:'flight',from:'BCN',to,date:'2027-01-11',key:`BCN|${to}|2027-01-11|flight`}]}));
  const tasks=researchTasks(routes),cache={};
  for(const t of tasks.slice(0,5))cache[t.key]={capturedAt:new Date().toISOString(),options:[{departureClock:'09:00',arrivalClock:'11:00',estimatedEur:100,duration:'2 hr'}]};
  const rank=()=>rankItineraryComparisons(compareBroadRoutes(routes,cache),'lowest_cost').slice(0,RECOMMENDATION_LIMIT);
  assert.ok(!rank().some(r=>r.route.id==='r5'));
  const last=tasks.at(-1);cache[last.key]={capturedAt:new Date().toISOString(),options:[{departureClock:'09:00',arrivalClock:'11:00',estimatedEur:40,duration:'2 hr'}]};
  assert.equal(rank()[0].route.id,'r5');
  assert.equal(rank().length,5);
  assert.equal(researchTasks(routes).length,6);
});
test('batch budget excludes duplicates and caches, leaves deferred tasks intact',()=>{
  const tasks=Array.from({length:20},(_,i)=>({key:String(i)}));
  const cache=new Set(['0','1']);
  const batch=pendingResearchBatch([tasks[0],...tasks,tasks[19]],t=>cache.has(t.key),12);
  assert.equal(batch.pending,18);assert.equal(batch.tasks.length,12);assert.equal(batch.deferred,6);
  assert.deepEqual(batch.tasks.map(t=>t.key),tasks.slice(2,14).map(t=>t.key));
  assert.equal(searchBudget('invalid'),24);
  for(const t of batch.tasks)cache.add(t.key);
  const next=pendingResearchBatch(tasks,t=>cache.has(t.key),12);
  assert.equal(next.tasks.length,6);assert.equal(next.deferred,0);
});
test('flight queue respects the budget and a repeat continues without reimporting cached tasks',async()=>{
  const tasks=Array.from({length:20},(_,i)=>({key:String(i)})),cache=new Set(['0']);
  const calls=[];
  const run=()=>runFlightImportQueue(tasks,{maxSearches:12,isCached:t=>cache.has(t.key),importTask:async t=>{calls.push(t.key);cache.add(t.key);return {ok:true};}});
  const first=await run();assert.equal(first.imported,12);assert.equal(first.deferred,7);
  const second=await run();assert.equal(second.imported,7);assert.equal(second.deferred,0);
  assert.equal(new Set(calls).size,19);assert.equal(calls.length,19);
});
test('workflow does not label a budget-limited flight batch complete',async()=>{
  const result=await runBestRouteWorkflow({generateRoutes:async()=>true,getSearchCounts:()=>({all:20,pending:20}),
    importFlights:async()=>({imported:12,deferred:8,failures:[]})});
  assert.equal(result.status,'budget-limited');
});
test('panel researches the full pool and uses a separate display cap and budget',()=>{
  const js=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  const html=readFileSync(new URL('../panel.html',import.meta.url),'utf8');
  assert.match(js,/function broadTasks\(\)\{return researchTasks\(visibleBaseRoutes\(\)\);\}/);
  assert.match(js,/function trainTasks\(\)\{return trainResearchTasks\(visibleBaseRoutes\(\)\);\}/);
  assert.match(js,/maxRoutes:RESEARCH_CANDIDATE_LIMIT/);
  assert.match(js,/comparisons\.slice\(0,comparisonLimit\(\)\)/);
  assert.match(js,/const displayed=displayedComparisons\(ranked\)/);
  assert.match(js,/pendingResearchBatch\(automaticTrainResearchTasks\(trainTasks\(\)\)/);
  assert.match(html,/id="showAllRouteDetails"/);assert.match(html,/id="researchBudget"/);
});
