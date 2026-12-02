// A reversible search-efficiency heuristic, NOT a mathematical fare bound.
// Provider quotes are indicative, not booking guarantees. Until end-to-end
// schedule optimization exists, never defer on price for time/balance goals.
import {researchAge,researchKey} from './broad-research.mjs';

export const ADAPTIVE_POLICY=Object.freeze({minimumAlternatives:3,relativeMargin:.20,absoluteMarginEur:50});
const priced=s=>Number.isFinite(s?.costEur)&&s.costEur>=0;
const freshEstimate=s=>priced(s)&&['flight_estimate','train_estimate'].includes(s.kind)&&s.cacheAge==='fresh';

export function adaptiveDeferrals({routes=[],comparisons=[],tasks=[],goal,flightCache={},isCached=()=>false,attempted=new Set(),enabled=false,now=Date.now()}={}){
  if(!enabled||goal!=='lowest_cost')return [];
  const routeIds=new Set(routes.map(r=>r.id));
  // Require several distinct, completely priced alternatives with no reported timing issues.
  // Only fresh captured estimates qualify; manually selected offers/tickets and
  // unpriced transfers must not serve as an automatic benchmark.
  const byId=new Map(comparisons.filter(r=>routeIds.has(r.routeId)).map(r=>[r.routeId,r]));
  const signatures=new Set();
  const benchmarks=[...byId.values()].filter(r=>r.complete&&r.missing===0&&r.conflicts===0&&r.uncheckedConnections===0&&
    Number.isFinite(r.total)&&r.total>0&&r.selected?.length&&r.selected.every(freshEstimate))
    .sort((a,b)=>a.total-b.total).filter(r=>{
      const sig=JSON.stringify(r.selected.map(s=>[s.leg.mode,researchKey(s.leg)||s.leg.key||[s.leg.from,s.leg.to,s.leg.date]]));
      if(signatures.has(sig))return false;
      signatures.add(sig);return true;
    });
  if(benchmarks.length<ADAPTIVE_POLICY.minimumAlternatives)return [];
  const benchmark=benchmarks[ADAPTIVE_POLICY.minimumAlternatives-1].total;
  const threshold=benchmark+Math.max(ADAPTIVE_POLICY.absoluteMarginEur,benchmark*ADAPTIVE_POLICY.relativeMargin);
  // Preserve the primary air and rail baselines even if they look expensive.
  const baseline=routes.find(r=>r.legs?.length&&r.legs.every(l=>l.mode==='flight'));
  const railBaseline=routes.find(r=>r.legs?.some(l=>l.mode==='train')&&r.legs.every(l=>['train','transfer'].includes(l.mode)));
  const expensive=new Map();
  for(const route of routes){
    if(route.id===baseline?.id||route.id===railBaseline?.id)continue;
    const row=byId.get(route.id);
    if(!row||row.complete||row.conflicts!==0||!row.selected?.length)continue;
    // Do not use a selected, potentially schedule-constrained price as the
    // floor. Use the cheapest captured fresh one-way option for each known
    // flight, ignoring all other costs. Missing/stale/verified evidence cannot
    // justify deferral. This remains optimistic only WITHIN captured options.
    if(row.selected.some(s=>priced(s)&&!freshEstimate(s)))continue;
    let subtotal=0,known=0;
    for(const leg of route.legs||[]){
      const key=researchKey(leg),record=key&&flightCache[key];
      if(!record||researchAge(record,now)!=='fresh')continue;
      const prices=(record.options||[]).map(o=>o.estimatedEur).filter(p=>Number.isFinite(p)&&p>=0);
      if(!prices.length)continue;
      subtotal+=Math.min(...prices);known++;
    }
    if(known&&subtotal>threshold)expensive.set(route.id,subtotal);
  }
  // Shared work remains eligible if even one dependent candidate is promising
  // or lacks sufficient evidence. No route or cache record is removed.
  return tasks.filter(t=>!isCached(t)&&!attempted.has(t.key)&&t.routeIds?.length&&t.routeIds.every(id=>expensive.has(id)))
    .map(t=>({key:t.key,mode:t.mode,routeIds:[...t.routeIds],benchmark,threshold,
      minimumCapturedAirfare:Math.min(...t.routeIds.map(id=>expensive.get(id))),
      reason:'Captured airfare alone exceeds the third-cheapest complete estimate plus margin'}));
}
