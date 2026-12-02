// Project the selected Omio journey onto the itinerary, not the saved
// candidate. Changing/clearing the quote restores the original search route.
import {legKey} from './core.mjs';
import {fold} from './location-resolver.mjs';
import {indicativeTrainQuote,trainResearchKey} from './train-research.mjs';
import {trainJourneyMatch,fallbackJourneyMatch} from './train-endpoints.mjs';

function station(endpoint,label){
  return {id:`station:omio:${endpoint.country}:${encodeURIComponent(fold(endpoint.city))}:${encodeURIComponent(fold(label))}`,label,kind:'station'};
}
function transfer(from,to,date,distance){
  const leg={from:from.id,to:to.id,fromLabel:from.label,toLabel:to.label,fromKind:from.kind,toKind:to.kind,
    mode:'transfer',date,evidence:'transfer_needed',verifiedSchedule:false,omioDistanceKm:distance,
    verificationNote:typeof distance==='number'?'Omio nearby-station distance only; transfer time and fare are not included. Date is a planning placeholder; check the actual arrival day, route and duration.':'City search fallback; airport transfer time and fare are unknown. Check the actual arrival day, route and duration.'};
  return {...leg,key:legKey(leg)};
}
export function resolveRailAlternatives(route,cache={}){
  let changed=false,partial=false;
  const places={...route.places},legs=[];
  let following=null;
  for(const base of route.legs||[]){
    const original=following&&base.mode==='transfer'&&base.from===following.city?{...base,from:following.station.id,fromLabel:following.station.label,fromKind:'station',key:legKey({...base,from:following.station.id})}:base;
    following=null;
    const endpoints=original.researchEndpoints;
    const quote=original.mode==='train'&&endpoints&&!original.resolvedOmioAlternative&&!original.resolvedOmioCity?indicativeTrainQuote(cache,original):null;
    const citySearch=endpoints?.from?.kind==='city'&&endpoints?.to?.kind==='city';
    const match=quote?.cityFallback?fallbackJourneyMatch(quote,original):quote&&(quote.alternativeRoute||citySearch)?trainJourneyMatch(quote,original):null;
    if(!match||(!match.partial&&!citySearch)){legs.push(original);continue;}
    const from=match.from.transferRequired||endpoints.from.kind==='city'?station(endpoints.from,match.from.label):endpoints.from;
    const to=match.to.transferRequired||endpoints.to.kind==='city'?station(endpoints.to,match.to.label):endpoints.to;
    const resolved={...original,from:from.id,to:to.id,fromKind:from.kind,toKind:to.kind,fromLabel:from.label,toLabel:to.label,
      evidence:match.partial?'omio_alternative':'omio_city',...(match.partial?{resolvedOmioAlternative:true}:{resolvedOmioCity:true}),verifiedSchedule:false};
    // Keep the original research identity, but never reuse a checked fare or
    // manually entered time for a different selected service/terminal.
    resolved.key=[legKey(resolved),trainResearchKey(original),quote.operator,quote.departureClock,quote.arrivalClock].map(encodeURIComponent).join('|');
    places[from.id]=from.label;places[to.id]=to.label;
    const previous=legs.at(-1);
    if(!match.from.transferRequired&&from.kind==='station'&&previous?.mode==='transfer'&&previous.to===original.from){
      const updated={...previous,to:from.id,toLabel:from.label,toKind:'station'};
      updated.key=legKey(updated);legs[legs.length-1]=updated;
    }
    if(!match.to.transferRequired&&to.kind==='station')following={city:original.to,station:to};
    if(match.from.transferRequired){legs.push(transfer(endpoints.from,from,original.date,match.from.distanceKm));places[endpoints.from.id]=endpoints.from.label;}
    legs.push(resolved);
    if(match.to.transferRequired){legs.push(transfer(to,endpoints.to,original.date,match.to.distanceKm));places[endpoints.to.id]=endpoints.to.label;}
    changed=true;partial||=match.partial;
  }
  return changed?{...route,places,legs,details:partial?'Omio nearby-station journey; separate airport transfer(s) required and not verified.':'Omio city search: selected station and fare are indicative; any airport transfers remain unverified.'}:route;
}
