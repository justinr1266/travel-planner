import {primaryStayLegIndices} from './stay-boundaries.mjs';
import {findExplicitPreferred,findExplicitEndpoints} from './location-resolver.mjs';
import {itineraryPriceDisplay,legPriceDisplay,journeyTiming,sameAirportConnectionMinutes,compactCityLabel,displayClock} from './itinerary-display.mjs';
import {readableStay} from './comparison-view.mjs';

export const MULTI_STAY_MARKER='Unsupported: multiple mandatory destination stays';
export const MULTI_STAY_MESSAGE='Waypoint currently supports one required vacation destination per trip. Plan each required stay as a separate trip, or revise your description to choose one primary destination. Optional connections are supported.';
// Conservative fallback for repeated explicit stay clauses. The AI marker also
// catches phrasing outside this narrow pattern; optional alternatives are not stays.
export function unsupportedTripMessage(request,plan){
  const clauses=String(request||'').split(/[,;\n]|\bthen\b|\band\b(?=\s+(?:spend|stay)\b)/i);
  const mandatory=clauses.filter(s=>/\b(?:spend|stay)\b/i.test(s)&&/\b(?:in|at|on)\b/i.test(s)&&! /\b(?:optional(?:ly)?|maybe|if possible|either|or)\b/i.test(s));
  if(mandatory.length>=2)return MULTI_STAY_MESSAGE;
  if(plan?.hard_constraints?.some(s=>s.toLowerCase().startsWith(MULTI_STAY_MARKER.toLowerCase()))){
    // Only suppress the marker for a simple explicit single-stay construction.
    // Keep the model warning for any other wording, or additional stay clauses.
    const text=String(request||'');
    const endpoints=findExplicitEndpoints(text),preferred=findExplicitPreferred(text);
    const single=/\bmaximi[sz](?:e|ing)\s+(?:(?:my|our|the)\s+)?time\s+(?:in|on|at)\s+[^,;]+?\s+before\s+(?:ending|arriving|returning|finishing)\s+(?:in|at|to)\s+/i.test(text);
    const stayWords=text.match(/\b(?:spend(?:ing)?|stay(?:ing)?|visit(?:ing)?|nights?|days?\s+in|maximi[sz](?:e|ing))\b/gi)||[];
    if(single&&stayWords.length===1&&endpoints.origin&&endpoints.destination&&preferred&&preferred.code!==endpoints.origin&&preferred.code!==endpoints.destination)return null;
    return MULTI_STAY_MESSAGE;
  }
  return null;
}
const money=n=>new Intl.NumberFormat('en-IE',{style:'currency',currency:'EUR'}).format(n);
export function itineraryText(row,city=code=>code){
  const route=row.route,summary=itineraryPriceDisplay(row),stay=row.destinationStay;
  const lines=['WAYPOINT | Travel itinerary',`${summary.label}: ${summary.amount===null?'Unavailable':money(summary.amount)+(summary.missing?' + unpriced legs':'')}`,''];
  const label=(leg,side)=>{const code=leg[side],name=compactCityLabel(leg[side+'Label']||route.places?.[code]||city(code));return name===code?code:`${name} (${code})`;};
  route.legs.forEach((leg,i)=>{
    const item=row.selected?.[i],timing=journeyTiming(leg,item),gap=sameAirportConnectionMinutes(row.selected?.[i-1],item,route.primaryStay?.destination);
    if(stay&&i===primaryStayLegIndices(route).departureIndex)lines.push(`Stay in ${compactCityLabel(route.intendedCities?.[route.primaryStay.destination]||city(route.primaryStay.destination))}: ${readableStay(stay.minutes)} | ${stay.nights} calendar nights | ${stay.arrivalDate} to ${stay.departureDate}`,'');
    if(gap!==null)lines.push(`${readableStay(gap)} between flights; check connection protection.`);
    lines.push(`${i+1}. ${leg.date} | ${leg.mode[0].toUpperCase()+leg.mode.slice(1)}${timing.carrier?' | '+timing.carrier:''}`,
      `${label(leg,'from')} → ${label(leg,'to')}`,
      timing.departure&&timing.arrival?`${displayClock(timing.departure)} → ${displayClock(timing.arrival)}${timing.arrivalOffset?` (+${timing.arrivalOffset}d)`:timing.arrivalOffset===null?' (arrival date unconfirmed)':''} | local times`:'Schedule to confirm',
      item?.kind==='verified_roundtrip'&&!item.charge?'Included in linked round-trip fare':Number.isFinite(item?.costEur)?`${money(item.costEur)} | ${legPriceDisplay(item).label}`:'Fare to confirm','');
  });
  if(route.cityStay)lines.push('Destination terminal-to-city travel time and fare not included.');
  if(row.conflicts)lines.push('Known connection conflict: resolve before booking.');
  if(row.deadline?.status==='conflict')lines.push('Final arrival violates the requested deadline.');
  if(row.uncheckedConnections)lines.push('Connections need checking.');
  if(row.assessment?.assumedTransfers)lines.push('Includes assumed local transfer fares; verify timing and cost.');
  if(row.deadline?.status==='unknown')lines.push('Final arrival date needs checking.');
  if(row.assessment?.stale)lines.push('Some quotes may be stale.');
  lines.push('Prices are not guaranteed booking offers. Check baggage, seller terms, and connection protection before booking.');
  return lines.join('\n');
}
export function interpretationErrorMessage(error){
  if(error?.name==='TimeoutError'||error?.name==='AbortError')return 'Trip interpretation timed out. Try again, or enter your trip details manually.';
  if(error instanceof TypeError)return 'Cannot reach the local Waypoint service. Start npm run server and try again, or enter your trip details manually.';
  return `Could not interpret your trip. ${error?.message||'Try again or enter the trip details manually.'}`;
}
