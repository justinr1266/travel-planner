// A reversible search-efficiency heuristic, NOT a mathematical fare bound.
// Provider quotes are indicative, not booking guarantees. Balance deferral
// requires both price and stay evidence, never price alone.
import {researchAge,researchKey} from './broad-research.mjs';
import {localMinute} from './schedule-optimizer.mjs';
import {normalizeTimeWeight} from './itinerary-recommendations.mjs';

export const ADAPTIVE_POLICY=Object.freeze({minimumAlternatives:3,relativeMargin:.20,absoluteMarginEur:50,stayMarginHours:1});
const priced=s=>Number.isFinite(s?.costEur)&&s.costEur>=0;
const freshEstimate=s=>priced(s)&&['flight_estimate','train_estimate'].includes(s.kind)&&s.cacheAge==='fresh';

// Optimistic within the already captured options: pair the earliest arrival
// with the latest departure, even if no full compatible itinerary exists.
// Only known, fresh flight boundaries are used; unresolved ground station
// projections, stale prices and unknown clocks cannot establish this bound.
export function capturedStayCeiling(route,flightCache={},now=Date.now()){
  const dest=route.primaryStay?.destination;
  if(!dest)return null;
  const legs=route.legs||[],i=legs.findIndex(l=>l.to===dest);
  const arrival=legs[i],departure=i<0?null:legs.slice(i+1).find(l=>l.from===dest);
  if(arrival?.mode!=='flight'||departure?.mode!=='flight')return null;
  const options=leg=>{
    const record=flightCache[researchKey(leg)];
    return record&&researchAge(record,now)==='fresh'?(record.options||[]):[];
  };
  const a=options(arrival),b=options(departure);
  if(!a.length||!b.length)return null;
  const arrivals=a.map(o=>Number.isInteger(o.arrivalDayOffset)&&o.arrivalDayOffset>=0?localMinute(arrival.date,o.arrivalClock,o.arrivalDayOffset):null);
  const departures=b.map(o=>localMinute(departure.date,o.departureClock));
  if([...arrivals,...departures].some(v=>v===null))return null;
  const hours=(Math.max(...departures)-Math.min(...arrivals))/60;
  return Number.isFinite(hours)&&hours>=0?hours:null;
}

export function adaptiveDeferrals({routes=[],comparisons=[],tasks=[],goal,timeWeight,flightCache={},isCached=()=>false,attempted=new Set(),enabled=false,now=Date.now()}={}){
  const weight=normalizeTimeWeight(timeWeight);
  const costOnly=goal==='lowest_cost'||goal==='balance'&&weight===0;
  const balanced=goal==='balance'&&weight>0&&weight<100;
  if(!enabled||!costOnly&&!balanced)return [];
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
    if(route.id===baseline?.id||route.id===railBaseline?.id||route.airportAlternative)continue;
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
    if(!known||subtotal<=threshold)continue;
    if(costOnly){expensive.set(route.id,{subtotal,benchmark,threshold});continue;}
    // Require three distinct complete peers for the SAME stay destination,
    // each better in both dimensions by a margin. No weighted score is used:
    // its normalization changes as new options are discovered.
    const ceiling=capturedStayCeiling(route,flightCache,now);
    if(ceiling===null)continue;
    const peers=benchmarks.filter(r=>r.deadline?.status!=='unknown'&&r.deadline?.status!=='conflict'&&
      (r.route||routes.find(x=>x.id===r.routeId))?.primaryStay?.destination===route.primaryStay?.destination&&
      Number.isFinite(r.destinationHours)&&r.destinationHours>=ceiling+ADAPTIVE_POLICY.stayMarginHours&&
      subtotal>r.total+Math.max(ADAPTIVE_POLICY.absoluteMarginEur,r.total*ADAPTIVE_POLICY.relativeMargin));
    if(peers.length<ADAPTIVE_POLICY.minimumAlternatives)continue;
    const peer=peers[ADAPTIVE_POLICY.minimumAlternatives-1];
    expensive.set(route.id,{subtotal,benchmark:peer.total,threshold:peer.total+Math.max(ADAPTIVE_POLICY.absoluteMarginEur,peer.total*ADAPTIVE_POLICY.relativeMargin),ceiling,peerStay:Math.min(...peers.slice(0,ADAPTIVE_POLICY.minimumAlternatives).map(r=>r.destinationHours))});
  }
  // Shared work remains eligible if even one dependent candidate is promising
  // or lacks sufficient evidence. No route or cache record is removed.
  return tasks.filter(t=>!isCached(t)&&!attempted.has(t.key)&&t.routeIds?.length&&t.routeIds.every(id=>expensive.has(id)))
    .map(t=>{
      const evidence=t.routeIds.map(id=>expensive.get(id));
      const weakest=evidence.reduce((a,b)=>a.subtotal-a.threshold<=b.subtotal-b.threshold?a:b);
      return {key:t.key,mode:t.mode,routeIds:[...t.routeIds],benchmark:weakest.benchmark,threshold:weakest.threshold,
        minimumCapturedAirfare:weakest.subtotal,policy:costOnly?'cost':'balance',
        ...(balanced?{maximumCapturedStayHours:Math.max(...evidence.map(e=>e.ceiling)),routeEvidence:t.routeIds.map((id,i)=>({routeId:id,...evidence[i]}))}:{}),
        reason:costOnly?'Captured airfare alone exceeds the third-cheapest complete estimate plus margin':'Every dependent candidate is beaten on cost and optimistic captured stay by three complete alternatives'};
    });
}
