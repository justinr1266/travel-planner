// A single scheduler owns reservations, provider budgets, and priority updates.
// Parallel mode permits at most one in-flight search per provider; sequential
// mode preserves the previous priority order and exact no-options exclusions.
import {buildResearchTasks,rankResearchTasks} from './research-priority.mjs';
import {adaptiveDeferrals} from './adaptive-research.mjs';
import {searchBudget} from './research-planning.mjs';

export async function runMultimodalResearchQueue({getContext,importTask,isCached,budget,adaptive=false,parallel=false,shouldStop=()=>false,onProgress=()=>{},now=()=>performance.now()}){
  const limit=searchBudget(budget),attempted=new Set(),active=new Map(),speculativeRailAttempted=new Set();
  const batchStarted=now();
  const report={attempted:{flight:0,train:0},imported:{flight:0,train:0},unavailable:0,failures:[],decisions:[],stopped:false,paused:false,remaining:{flight:0,train:0},deferred:[],adaptiveStopped:false,elapsedMs:0};
  const reuse={flight:{reuseTabId:null},train:{reuseTabId:null,reuseDocumentId:null}};
  const pending=()=>{
    const context=getContext();
    const tasks=buildResearchTasks(context.routes);
    const deferred=adaptiveDeferrals({...context,tasks,isCached,attempted,enabled:adaptive});
    // Bound speculative feeder exploration on the first pass only, once a
    // usable itinerary exists. This is a research budget, not no-service
    // evidence. A shared direct/evidenced corridor is never speculative.
    const hasUsable=context.comparisons?.some(r=>r.complete&&r.conflicts===0&&r.uncheckedConnections===0&&(!r.deadline||r.deadline.status==='meets')&&Number.isFinite(r.total)&&r.total>0&&Number.isFinite(r.destinationHours)&&r.destinationHours>0);
    if(adaptive&&hasUsable&&speculativeRailAttempted.size>=2){
      for(const task of tasks)if(task.railConfidence==='speculative'&&!isCached(task)&&!attempted.has(task.key)&&!deferred.some(d=>d.key===task.key)){
        deferred.push({key:task.key,mode:task.mode,routeIds:task.routeIds,policy:'speculative-rail-budget',reason:'First-pass speculative rail budget reached; a usable itinerary exists. Continue research to check this corridor.'});
      }
    }
    const deferredKeys=new Set(deferred.map(t=>t.key));
    const ranked=rankResearchTasks({...context,tasks,isCached,attempted,allowed:t=>!deferredKeys.has(t.key)&&report.attempted[t.mode]<limit});
    return {tasks,deferred,deferredKeys,ranked};
  };
  const publish=()=>{
    const {tasks,deferred,ranked}=pending();
    report.deferred=deferred;
    report.remaining={flight:0,train:0};
    for(const t of tasks)if(!isCached(t))report.remaining[t.mode]++;
    report.planned=Object.fromEntries(['flight','train'].map(mode=>[mode,report.attempted[mode]+Math.min(limit-report.attempted[mode],ranked.filter(t=>t.mode===mode).length)]));
    report.elapsedMs=Math.max(0,now()-batchStarted);
    const activeTasks=[...active.values()].map(entry=>entry.task);
    onProgress({...report,attempted:{...report.attempted},imported:{...report.imported},remaining:{...report.remaining},planned:{...report.planned},decisions:report.decisions.map(d=>({...d})),failures:[...report.failures],deferred:[...report.deferred],activeTasks,current:activeTasks[0]||null});
  };
  const dispatch=(next,ranked)=>{
    // Reserve synchronously before starting any async work; neither provider
    // may duplicate a key or take another slot while an import is running.
    attempted.add(next.key);report.attempted[next.mode]++;
    if(next.railConfidence==='speculative')speculativeRailAttempted.add(next.key);
    const started=now();
    const decision={key:next.key,mode:next.mode,score:next.score,factors:next.factors,reason:next.reason,routeIds:next.routeIds,bestRouteId:next.bestRouteId,outcome:'running',startedOffsetMs:Math.max(0,started-batchStarted)};
    report.decisions.push(decision);
    const otherMode=next.mode==='flight'?'train':'flight';
    const options={...reuse[next.mode],reuseDocumentId:reuse[next.mode].reuseDocumentId??null,otherProviderPending:active.has(otherMode)||ranked.some(t=>t.mode===otherMode)};
    const promise=Promise.resolve().then(async()=>{
      let result;
      try{result=await importTask(next,options);}
      catch(error){result={ok:false,error:String(error?.message||error)};}
      decision.elapsedMs=Math.max(0,now()-started);
      if(result?.timing)decision.timing={...result.timing};
      if(Number.isFinite(result?.options))decision.options=result.options;
      if(result?.ok){
        if(result.unavailable){report.unavailable++;decision.outcome='no-options';}
        else{report.imported[next.mode]++;decision.outcome='imported';}
        if(next.mode==='flight'&&Number.isInteger(result.tabId))reuse.flight.reuseTabId=result.tabId;
        if(next.mode==='train')reuse.train={reuseTabId:result.tabId??null,reuseDocumentId:result.documentId??null};
      }else{
        decision.outcome='needs-review';decision.error=String(result?.error||'Import unavailable');
        report.failures.push({task:next,error:decision.error,tabId:Number.isInteger(result?.tabId)?result.tabId:null});
        if(next.mode==='flight')reuse.flight.reuseTabId=null;
        // Do not reuse a failed tab; the review entry can reopen its search.
        // A failed search is attempted only once per batch and stays uncached.
        if(next.mode==='train')reuse.train={reuseTabId:null,reuseDocumentId:null};
      }
      active.delete(next.mode);
      publish();
    });
    active.set(next.mode,{task:next,promise});
    publish();
  };
  try{
    while(true){
      if(!shouldStop()&&!report.paused){
        const {ranked}=pending();
        const next=(!parallel&&active.size)?null:ranked.find(t=>!active.has(t.mode));
        if(next){dispatch(next,ranked);continue;}
      }
      if(!active.size)break;
      await Promise.race([...active.values()].map(entry=>entry.promise));
    }
  }finally{
    // If a progress callback or scheduler throws, don't release the UI locks
    // until any outstanding provider work has finished.
    await Promise.allSettled([...active.values()].map(entry=>entry.promise));
  }
  report.stopped=Boolean(shouldStop());
  if(!report.stopped&&!report.paused){
    const {tasks,deferredKeys}=pending();
    const uncached=tasks.filter(t=>!isCached(t));
    report.adaptiveStopped=uncached.length>0&&uncached.every(t=>deferredKeys.has(t.key));
  }
  publish();
  return report;
}
