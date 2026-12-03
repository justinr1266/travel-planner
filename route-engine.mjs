// Generic, data-driven candidate itineraries. NOT a timetable or live-fare search.
// The LLM suggests places, airport directory validates those places, this module
// builds the same simple itinerary patterns for any region/country.
import { legKey, parseISODate } from './core.mjs';
import { flightNetwork, emptyFlightNetwork, discoverNetworkHubs } from './flight-network.mjs';
import { discoverMetroAlternatives } from './metro-airports.mjs';
import { discoverRegionalHubs } from './regional-hubs.mjs';
import { LOCATION_RECORDS, resolveLocation, resolveSuggestedDestination, sameMetroArea } from './location-resolver.mjs';

const DAY=86400000;
function addDays(iso,number) {const d=parseISODate(iso);d.setUTCDate(d.getUTCDate()+number);return d.toISOString().slice(0,10);}
function daysBetween(a,b) {return Math.round((parseISODate(b)-parseISODate(a))/DAY);}

function itineraryDates(nodes,start,end,primary,goal) {
  const n=nodes.length-1,days=daysBetween(start,end);
  if(days<1)return null;
  const focus=nodes.indexOf(primary);
  if(['more_time_at_preferred','balance'].includes(goal) && focus>0 && focus<n)
    return Array.from({length:n},(_,i)=>i<focus?start:end);
  return Array.from({length:n},(_,i)=>addDays(start,n===1?0:Math.round(days*i/(n-1))));
}
export function potentialPrimaryStay(nodes,dates,primary) {
  const index=nodes.indexOf(primary);
  if(!primary || index<1 || index>=nodes.length-1)return null;
  return {destination:primary,arrivalDate:dates[index-1],departureDate:dates[index],
    possibleNights:daysBetween(dates[index-1],dates[index]),verified:false};
}

export function generatePlannedRoutes(plan,{maxRoutes=5,destinationCandidates=[],connectionCandidates=null,regionalDiscovery=false,cityScopes=[],records=LOCATION_RECORDS,network=records===LOCATION_RECORDS?flightNetwork:emptyFlightNetwork}={}) {
  if (!plan?.origin || !plan?.destination) throw new Error('Specify an origin and final destination.');
  if(!Number.isInteger(maxRoutes)||maxRoutes<1||maxRoutes>20)throw new Error('Invalid route limit.');
  const origin=resolveLocation(plan.origin,{records,network})?.code;
  const final=resolveLocation(plan.destination,{records,network})?.code;
  if(!origin || !final)throw new Error('Origin or final destination not in airport directory. Run npm run sync:airports or review location.');
  if(!plan.depart_earliest||!plan.depart_latest||!plan.arrive_latest)
    throw new Error('Specify a departure window and final arrival date.');
  if(plan.fixed_arrival && plan.arrive_earliest && plan.arrive_earliest!==plan.arrive_latest)
    throw new Error('Fixed arrival must have a single exact date.');
  if(daysBetween(plan.depart_earliest,plan.depart_latest)<0)throw new Error('Departure window is reversed.');
  if(daysBetween(plan.depart_earliest,plan.arrive_latest)<1)throw new Error('Final arrival must be later than departure.');
  const preferred=plan.preferred ? resolveLocation(plan.preferred,{records,network})?.code : null;
  if(plan.preferred && !preferred)throw new Error('Primary destination was not found in the airport directory.');
  // For region/open discovery, each validated candidate becomes the primary
  // destination. Apply the minimum nights to its computed stay, not to a
  // pre-selected location that does not exist yet.
  if(plan.min_nights_at_preferred != null && !preferred && plan.destination_search === 'specified')
    throw new Error('Minimum nights at primary destination requires a specific preferred destination.');
  if(preferred && [origin,final].includes(preferred))throw new Error('Primary destination must differ from trip endpoints.');
  // One route builder for every geography: a direct search pattern plus optional
  // connection proposals. Groq suggests hubs, the directory checks their codes,
  // and the same path constructor handles Barcelona, Sweden, or anywhere else.
  // These are airport PATH HYPOTHESES, not claims of operating flight service.
  const suggestions=[];
  if(preferred) {
    const name=plan.intendedCities?.preferred||resolveLocation(preferred,{records}).city;
    suggestions.push({code:preferred,name,outboundVia:[],inboundVia:[],source:'direct'});
    // Explicit optional intermediate stops from the traveler retain priority.
    // An outbound hub may equal the final city (BCN -> MAD -> SPC -> MAD).
    if(plan.max_connections!==0) for(const altName of plan.alternate_stops || []) {
      const alt=resolveLocation(altName,{records})?.code;
      if(alt && ![origin,preferred].includes(alt))
        suggestions.push({code:preferred,name,outboundVia:[alt],inboundVia:[],source:'traveler'});
    }
    // Preserve the primary direct pattern and add bounded same-city airport
    // variants. Keep one preferred airport consistently on both stay legs.
    for(const alt of discoverMetroAlternatives({...plan,origin,preferred,destination:final},cityScopes.filter(field=>!plan.lockedAirports?.[field]),{records,network})) {
      suggestions.push({code:alt.field==='preferred'?alt.to:preferred,name,outboundVia:[],inboundVia:[],source:'metro-airport',airportAlternative:alt,
        origin:alt.field==='origin'?alt.to:origin,final:alt.field==='destination'?alt.to:final});
    }
    if(plan.max_connections!==0 && regionalDiscovery) {
      // At most two published one-stop patterns per direction, sharing the
      // existing route cap with AI and geographic candidates.
      const out=discoverNetworkHubs(origin,preferred,{records,network,limit:2});
      const back=discoverNetworkHubs(preferred,final,{records,network,limit:2});
      for(let i=0;i<Math.max(out.length,back.length);i++){
        if(out[i])suggestions.push({code:preferred,name,outboundVia:[out[i].code],inboundVia:[],source:'flight-network'});
        if(back[i])suggestions.push({code:preferred,name,outboundVia:[],inboundVia:[back[i].code],source:'flight-network'});
      }
      const outbound=discoverRegionalHubs(origin,preferred,{records,limit:3});
      const inbound=discoverRegionalHubs(final,preferred,{records,limit:1});
      // Keep one option for the return direction even with a small generation cap.
      const addRegional=(hub,direction)=>suggestions.push({code:preferred,name,
        outboundVia:direction==='outbound'?[hub.code]:[],inboundVia:direction==='inbound'?[hub.code]:[],
        source:'regional',regionalHub:{...hub,direction}});
      if(outbound[0])addRegional(outbound[0],'outbound');
      if(inbound[0])addRegional(inbound[0],'inbound');
      for(const hub of outbound.slice(1))addRegional(hub,'outbound');
    }
    if(plan.max_connections!==0 && connectionCandidates) {
      // Only one proposed connection per direction until real schedules exist.
      // 'Max connections' is interpreted PER JOURNEY, not across the vacation.
      function checkedHubs(items,excluded) {
        const result=[],seen=new Set();
        for(const item of Array.isArray(items) ? items : []) {
          const code=(typeof item==='string' ? resolveLocation(item,{records}) :
            resolveSuggestedDestination(item,{records}))?.code;
          if(!code || resolveLocation(code,{records})?.kind==='metro' || excluded.includes(code) || seen.has(code)) continue;
          seen.add(code); result.push(code);
          if(result.length===4) break;
        }
        return result;
      }
      const outbound=checkedHubs(connectionCandidates.outbound,[origin,preferred]);
      const inbound=checkedHubs(connectionCandidates.inbound,[preferred,final]);
      // Present the most useful variety FIRST: direct, outbound via, return
      // via, both via, then alternate hubs. Deduplication below handles overlap.
      if(outbound[0]) suggestions.push({code:preferred,name,outboundVia:[outbound[0]],inboundVia:[],source:'ai'});
      if(inbound[0]) suggestions.push({code:preferred,name,outboundVia:[],inboundVia:[inbound[0]],source:'ai'});
      if(outbound[0] && inbound[0]) suggestions.push({code:preferred,name,outboundVia:[outbound[0]],inboundVia:[inbound[0]],source:'ai'});
      for(let i=1;i<Math.max(outbound.length,inbound.length);i++) {
        if(outbound[i]) suggestions.push({code:preferred,name,outboundVia:[outbound[i]],inboundVia:[],source:'ai'});
        if(inbound[i]) suggestions.push({code:preferred,name,outboundVia:[],inboundVia:[inbound[i]],source:'ai'});
      }
    }
  } else {
    for(const item of destinationCandidates) {
      const found=resolveSuggestedDestination(item,{region:(plan.requested_regions||[])[0]||'',records});
      if(!found||[origin,final].includes(found.code)) continue;
      suggestions.push({code:found.code,name:found.city,outboundVia:[],inboundVia:[],source:'discovery'});
    }
  }
  const goal=['lowest_cost','fastest','more_time_at_preferred','balance'].includes(plan.priority) ? plan.priority : 'balance';
  const departureDays=daysBetween(plan.depart_earliest,plan.depart_latest)+1;
  const routes=[],seen=new Set();
  const byCode=new Map(records.map(row=>[row[0],row]));
  for(const item of suggestions) {
    if(routes.length>=maxRoutes)break;
    const nodes=[item.origin||origin,...item.outboundVia,item.code,...item.inboundVia,item.final||final];
    if(nodes.some((code,i)=>i>0 && code===nodes[i-1]))continue;
    // Do not invent inter-airport flights within a known metro as speculative
    // connections. Explicit traveler stops and direct requests stay intact.
    if(['ai','regional','flight-network'].includes(item.source)&&nodes.some((code,i)=>i>0&&sameMetroArea(byCode.get(code),byCode.get(nodes[i-1]))))continue;
    const signature=nodes.join('|');if(seen.has(signature))continue;
    const departure=['more_time_at_preferred','balance'].includes(goal) ? plan.depart_earliest : addDays(plan.depart_earliest,routes.length%departureDays);
    const dates=itineraryDates(nodes,departure,plan.arrive_latest,item.code,goal);
    if(!dates)continue;
    const stay=potentialPrimaryStay(nodes,dates,item.code);
    if(plan.min_nights_at_preferred!=null && stay.possibleNights<plan.min_nights_at_preferred)continue;
    const legs=nodes.slice(1).map((to,index)=>{
      const leg={from:nodes[index],to,date:dates[index],mode:'flight'};
      leg.key=legKey(leg);return leg;
    });
    const warnings=['These flight legs are hypotheses, not verified flight services or prices. Train and ferry alternatives require a transport data source.'];
    if(item.outboundVia.length || item.inboundVia.length)
      warnings.push('Connection airports are suggestions only; check flight availability, layover length, terminal changes and booking protection.');
    if(legs.slice(1).some((leg,i)=>leg.date===legs[i].date))warnings.push('Same-day connections need timetable, minimum transfer time and missed-connection checks.');
    warnings.push('Primary-destination nights are optimistic date-only estimates, not verified arrival/departure times.');
    const cities=Object.fromEntries(nodes.map(code=>[code,resolveLocation(code,{records})?.city||code]));
    const intendedCities={};
    for(const [field,code] of [['origin',nodes[0]],['preferred',item.code],['destination',nodes.at(-1)]]){
      const label=plan.intendedCities?.[field];
      if(label){intendedCities[code]=label;cities[code]=label;}
    }
    // Record evidence for complete two-edge connection patterns, including
    // overlapping AI or geographic suggestions; never count missing edges
    // as a negative signal. Keep distinct from ground networkEvidence.
    const supportedConnections=regionalDiscovery?[...item.outboundVia.map(code=>({from:origin,via:code,to:item.code})),
      ...item.inboundVia.map(code=>({from:item.code,via:code,to:final}))].filter(({from,via,to})=>
      [from,via,to].every(code=>network.stats(byCode.get(code)))&&network.has(from,via)&&network.has(via,to)):[];
    routes.push({
      id:`generic-${routes.length+1}-${item.code.toLowerCase()}`,
      name:`Visit ${item.name}` + (item.outboundVia.length?` · outbound via ${cities[item.outboundVia[0]]}`:'') +
        (item.inboundVia.length?` · return via ${cities[item.inboundVia[0]]}`:'') + (item.airportAlternative?` · alternative ${item.airportAlternative.to} airport`:''),
      ...(item.airportAlternative?{airportAlternative:item.airportAlternative}:{}),
      ...(item.regionalHub?{regionalHub:item.regionalHub}:{}),
      ...(supportedConnections.length?{flightNetworkEvidence:{source:'WhatFliesWhere',asOf:network.meta?.routeDates||[],connections:supportedConnections,dateVerified:false}}:{}),
      details:item.source==='metro-airport' ? 'Nearby airport serving the same directory city; actual flight service and fares require research.' :
        item.source==='flight-network' ? 'Published nonstop network pattern; date-specific service, fares and connection feasibility require research.' :
        item.source==='regional' ? 'Geographically screened regional connection; flight service and fares require research.' :
        item.source==='ai' ? 'AI-proposed connection airport(s). Flight service and connections unverified.' :
        item.source==='traveler' ? 'Traveler-specified intermediate stop. Connections unverified.' :
        'Location-aware candidate only. Travel inventory and availability unverified.',
      legs,places:cities,intendedCities,lockedAirports:plan.lockedAirports||{},primaryStay:stay,warnings,objective:goal,
      arrivalRule:plan.fixed_arrival?'fixed':'by',arrivalDeadline:plan.arrive_latest
    });
    seen.add(signature);
  }
  if (!routes.length && !preferred && suggestions.length && plan.min_nights_at_preferred != null)
    throw new Error(`No candidate destinations allow at least ${plan.min_nights_at_preferred} tentative nights within these dates.`);
  if(!routes.length)throw new Error(preferred
    ? 'No route candidates fit the preferred destination and stay constraints.'
    : 'No validated destination candidates were supplied. Ask Groq for destinations and sync the worldwide airport directory if needed.');
  return routes;
}
