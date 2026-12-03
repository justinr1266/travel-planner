import {primaryStayLegIndices} from './stay-boundaries.mjs';
import {itineraryPriceDisplay} from './itinerary-display.mjs';
// A provider failure outside this itinerary cannot invalidate its own fares.
// Never allow selection while research is changing the candidate set.
export function itinerarySelectionState(row,{phase,running=false}={}){
  if(running||!['complete','idle','paused','error'].includes(phase))return {allowed:false,reason:''};
  if(!row)return {allowed:false,reason:''};
  const summary=itineraryPriceDisplay(row);
  if(summary.conflict)return {allowed:false,reason:'Resolve the connection conflict before selecting this itinerary.'};
  if(row.deadline?.status==='conflict')return {allowed:false,reason:'This itinerary does not meet the final arrival requirement.'};
  if(!summary.complete)return {allowed:false,reason:'Some fares for this itinerary are still missing.'};
  return {allowed:true,reason:''};
}
// Presentation only: retain every selected leg, including local transfers.
export function visibleComparisonLimit(dashboard,phase,limit=5){
  return dashboard&&['building','running'].includes(phase)?3:limit;
}
export function readableStay(minutes){
  if(!Number.isFinite(minutes)||minutes<0)return '';
  const m=Math.floor(minutes),d=Math.floor(m/1440),h=Math.floor(m%1440/60),r=m%60;
  return [d?`${d}d`:null,h?`${h}h`:null,r?`${r}m`:null].filter(Boolean).join(' ')||'0m';
}
export function comparisonRouteNodes(route,airportName){
  const legs=route.legs||[];
  if(!legs.length)return [];
  const node=(leg,side)=>{
    const code=leg[side],kind=leg[`${side}Kind`];
    const airport=kind==='airport'||leg.mode==='flight';
    const label=airport?airportName(code):leg[`${side}Label`]||route.places?.[code]||code;
    return {code:airport?code:null,label:label||code,preferred:code===route.primaryStay?.destination};
  };
  const {arrivalIndex}=primaryStayLegIndices(route);
  return [{...node(legs[0],'from'),mode:null},...legs.map((leg,i)=>{
    const out={...node(leg,'to'),mode:leg.mode};
    if(route.cityStay&&i===arrivalIndex){out.preferred=true;out.label=airportName(route.primaryStay.destination);}
    return out;
  })];
}
export function comparisonTitle(route,airportName){
  const legs=route.legs||[],destination=route.primaryStay?.destination;
  if(route.manual||!destination||!legs.length)return route.name;
  const {arrivalIndex:first,departureIndex:last}=primaryStayLegIndices(route);
  if(first<0||last<0)return route.name;
  const connection=(list)=>list.filter(l=>l.mode!=='transfer').map(l=>{
    const code=l.to;
    return l.mode==='flight'?`${airportName(code)} (${code})`:l.toLabel||route.places?.[code]||code;
  });
  const outbound=connection(legs.slice(0,first)),inbound=connection(legs.slice(last,-1));
  if(!outbound.length&&!inbound.length)return route.airportAlternative&&!route.networkEvidence
    ? `To ${airportName(destination)} · ${route.airportAlternative.to} airport` : `To ${airportName(destination)}`;
  return [outbound.length?`Via ${outbound.join(', ')}`:null,inbound.length?`Return via ${inbound.join(', ')}`:null].filter(Boolean).join(' · ');
}
