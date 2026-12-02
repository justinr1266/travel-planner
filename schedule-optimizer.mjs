// A layered shortest-path search over captured options. No Cartesian product
// is materialized. Only options with identical connection-relevant schedules
// and terminals are collapsed; an expensive earlier arrival can be essential.
const CLOCK=/^([01]\d|2[0-3]):[0-5]\d$/;
export function localMinute(day,clock,offset=0){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day||'')||!CLOCK.test(clock||'')||!Number.isInteger(offset))return null;
  const stamp=Date.parse(`${day}T${clock}:00Z`);
  return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===day?stamp/60000+offset*1440:null;
}
export function durationMinutes(text){
  const days=Number(String(text||'').match(/(\d+)\s*d(?:ay)?s?/i)?.[1]||0);
  const h=Number(String(text||'').match(/(\d+)\s*h(?:r|our)?s?/i)?.[1]||0);
  const m=Number(String(text||'').match(/(\d+)\s*m(?:in(?:ute)?s?)?/i)?.[1]||0);
  return days*1440+h*60+m||null;
}
// Rail cards lack an explicit arrival date. Infer a day only if the displayed
// elapsed duration exactly supports it; ambiguous/cross-zone cards stay unchecked.
export function railArrivalOffset(option){
  if(Number.isInteger(option?.arrivalDayOffset)&&option.arrivalDayOffset>=0&&option.arrivalDayOffset<=2)return option.arrivalDayOffset;
  const dep=localMinute('2027-01-01',option?.departureClock),arr=localMinute('2027-01-01',option?.arrivalClock);
  const duration=durationMinutes(option?.duration);
  if(dep===null||arr===null||duration===null)return null;
  const days=(duration-(arr-dep))/1440;
  return Number.isInteger(days)&&days>=0&&days<=2?days:null;
}
export function shortlistJourneys(nodes){
  const found=new Map();
  for(const node of nodes){
    // Do not collapse fixed/checked/missing entries or different station pairs.
    const o=node.option;
    const key=o?JSON.stringify([node.leg.from,node.leg.to,o.departureClock,o.arrivalClock,
      o.arrivalDayOffset??null,node.leg.mode==='train'?railArrivalOffset(o):null]):node;
    const prev=found.get(key);
    const missing=(node.extraMissing??0)-(prev?.extraMissing??0);
    const cost=(node.costEur+(node.extraCost??0))-((prev?.costEur??0)+(prev?.extraCost??0));
    if(!prev||missing<0||missing===0&&(cost<0||cost===0&&
      (o?.stops??0)<(prev.option?.stops??0)))found.set(key,node);
  }
  return [...found.values()];
}
// Future connections depend on the last journey. Keep a conflict fallback
// for display when no compatible path exists.
const safety=(a,b)=>a.conflicts-b.conflicts||a.missing-b.missing||a.unchecked-b.unchecked||a.unknownTiming-b.unknownTiming;
const compare=(a,b)=>safety(a,b)||a.cost-b.cost;
// At the same ending journey, all future transitions are identical. Preserve
// cost/stay tradeoffs, separating unknown stays so missing clocks never become
// zero hours. A later missing clock can erase the stay objective: keep the
// cheapest known prefix as well (it is necessarily on the frontier).
function keepFrontier(states,next){
  if(states.length&&safety(next,states[0])>0)return states;
  if(states.length&&safety(next,states[0])<0)states=[];
  const dominates=(a,b)=>a.stayUnknown===b.stayUnknown&&a.cost<=b.cost&&
    (a.stayUnknown||a.stayMinutes>=b.stayMinutes);
  if(states.some(s=>dominates(s,next)))return states;
  return [...states.filter(s=>!dominates(next,s)),next];
}
export function optimizeJourneyLayers(layers,check,{stayContribution=null}={}){
  let states=[{path:[],cost:0,missing:0,conflicts:0,unchecked:0,provisionalTransferChecks:0,unknownTiming:0,stayMinutes:0,stayUnknown:false}];
  let transitions=0,retained=0;
  for(const raw of layers){
    const nodes=shortlistJourneys(raw);retained+=nodes.length;
    const best=new Map();
    for(const state of states){
      for(const node of nodes){
        transitions++;
        const assessment=check(state.path.at(-1),node);
        const chosen=assessment.conflict?{...node,kind:'connection_conflict',costEur:null,option:null}:node;
        const contribution=stayContribution?stayContribution(chosen):0;
        const next={path:[...state.path,chosen],cost:state.cost+(chosen.costEur??0)+(node.extraCost??0),
          missing:state.missing+(chosen.costEur===null?1:0)+(node.extraMissing??0),conflicts:state.conflicts+(assessment.conflict?1:0),
          unchecked:state.unchecked+(assessment.unchecked?1:0),provisionalTransferChecks:state.provisionalTransferChecks+(assessment.provisionalTransfer?1:0),unknownTiming:state.unknownTiming+(assessment.unknownTiming?1:0),
          stayMinutes:state.stayMinutes+(contribution??0),stayUnknown:state.stayUnknown||contribution===null,
          deadline:assessment.deadline??state.deadline};
        // A blocked node has unknown onward times, so keep that state separate.
        const key=assessment.conflict?'blocked':node;
        const existing=best.get(key)||[];
        if(stayContribution)best.set(key,keepFrontier(existing,next));
        else if(!existing.length||compare(next,existing[0])<0)best.set(key,[next]);
      }
    }
    states=[...best.values()].flat();
  }
  states.sort(compare);
  const stats={capturedOptions:layers.reduce((n,l)=>n+l.length,0),retainedOptions:retained,transitions};
  const frontier=stayContribution?states.reduce(keepFrontier,[]):states.slice(0,1);
  return {...(states[0]||{path:[],cost:0,missing:0,conflicts:0,unchecked:0,unknownTiming:0}),stats,frontier};
}
