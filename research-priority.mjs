// Research priority is not itinerary quality. Missing fares remain unknown;
// indicative subtotals are only a soft ordering signal, never a pruning bound.
import {researchTasks,researchKey} from './broad-research.mjs';
import {trainResearchTasks,trainResearchKey,automaticTrainResearchTasks} from './train-research.mjs';

export const RESEARCH_WEIGHTS=Object.freeze({improvement:40,completion:30,baseline:20,dependencies:10});
const clamp=n=>Math.max(0,Math.min(1,n));
const lexical=(a,b)=>a<b?-1:a>b?1:0;

export function buildResearchTasks(routes){
  const tasks=[...researchTasks(routes).map(t=>({...t,mode:'flight'})),
    ...automaticTrainResearchTasks(trainResearchTasks(routes)).map(t=>({...t,mode:'train'}))];
  const byKey=new Map(tasks.map(t=>[t.key,{...t,routeIds:[]}]));
  for(const route of routes){
    const keys=new Set((route.legs||[]).map(l=>researchKey(l)||trainResearchKey(l)).filter(Boolean));
    for(const key of keys)byKey.get(key)?.routeIds.push(route.id);
  }
  for(const task of byKey.values())if(task.mode==='train'){
    const legs=routes.filter(r=>task.routeIds.includes(r.id)).flatMap(r=>r.legs.filter(l=>trainResearchKey(l)===task.key));
    if(legs.some(l=>l.corridorEvidence==='gtfs_corridor'||l.directTripCorridor))task.railConfidence='priority';
    else if(legs.length&&legs.every(l=>l.corridorEvidence==='geographic_plausibility'&&!l.directTripCorridor))task.railConfidence='speculative';
  }
  return [...byKey.values()];
}

export function rankResearchTasks({routes,tasks=buildResearchTasks(routes),comparisons=[],isCached=()=>false,attempted=new Set(),allowed=()=>true}){
  const pending=tasks.filter(t=>!isCached(t));
  const eligible=pending.filter(t=>!attempted.has(t.key)&&allowed(t));
  // First generated all-flight pattern is the existing planner's baseline.
  // If there are no flights, use the first rail-only pattern instead.
  const baseline=routes.find(r=>r.legs.length&&r.legs.every(l=>l.mode==='flight'))||
    routes.find(r=>r.legs.some(l=>l.mode==='train')&&r.legs.every(l=>l.mode==='train'||l.mode==='transfer'));
  const rows=new Map(comparisons.map(r=>[r.routeId,r]));
  const routeById=new Map(routes.map(r=>[r.id,r]));
  const benchmark=Math.min(...comparisons.filter(r=>r.complete&&Number.isFinite(r.total)&&r.total>0).map(r=>r.total));
  const remaining=new Map();
  for(const t of pending)for(const id of t.routeIds)remaining.set(id,(remaining.get(id)||0)+1);
  return eligible.map(task=>{
    const base=task.routeIds.includes(baseline?.id);
    // Score each dependent itinerary independently; never combine the best
    // cost from one route with the completion score from another.
    const dependencies=Math.min(1,task.routeIds.length/4);
    const candidates=task.routeIds.map(id=>{
      const row=rows.get(id);
      const completion=1/Math.max(1,remaining.get(id)||1);
      let improvement=.5; // neutral until a useful comparison exists
      if(Number.isFinite(benchmark)&&Number.isFinite(row?.known)&&row.selected?.some(s=>Number.isFinite(s.costEur))){
        improvement=clamp((benchmark-row.known)/(.4*benchmark));
        // Unknown costs and conflicts make this only an optimistic signal.
        if(!row.complete)improvement=Math.min(.85,improvement);
        if(row.conflicts)improvement*=.5;
      }
      const factors={improvement,completion,baseline:Number(id===baseline?.id),dependencies};
      const candidate=routeById.get(id);
      // Small positive-only ordering signal. A published corridor or flight
      // network path is not a dated schedule, and missing evidence is neutral.
      // Protect direct alternate airports as an inexpensive baseline check.
      const evidence=Number(Boolean(candidate?.airportAlternative||candidate?.flightNetworkEvidence?.connections?.length||candidate?.networkEvidence?.kind==='gtfs_corridor'));
      const score=Object.entries(factors).reduce((sum,[key,value])=>sum+value*RESEARCH_WEIGHTS[key],0)*.95+5*evidence;
      factors.evidence=evidence;
      return {id,score,factors};
    }).sort((a,b)=>b.score-a.score||lexical(a.id,b.id));
    const best=candidates[0];
    return {...task,baseline:base,score:best?.score||0,factors:best?.factors||{},bestRouteId:best?.id,
      reason:base?'Establish baseline':task.railConfidence==='priority'?'Direct or published rail corridor':best?.factors.completion===1?'Complete remaining provider research':'Compare alternative routes'};
  }).sort((a,b)=>Number(b.baseline)-Number(a.baseline)||Number(b.railConfidence==='priority')-Number(a.railConfidence==='priority')||b.score-a.score||lexical(a.key,b.key));
}
