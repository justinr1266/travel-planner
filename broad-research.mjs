import {primaryStayLegIndices} from './stay-boundaries.mjs';
// Broad, user-triggered one-way search research. Search quotes are never
// promoted to checked fares; every amount here remains an estimate.
import {parseGoogleFlightsSearchResults,searchOptionMatchesLeg} from './google-flights-search.mjs';
import {matchingTicketsForRoute} from './roundtrip-tickets.mjs';
import {connectionWindows} from './connection-windows.mjs';
import {googleFlightsSearchUrl} from './search-links.mjs';
import {validDatedTransitResult,routeTransferQuoteKey} from './google-ground-routes.mjs';
import {indicativeTrainQuote,trainResearchKey} from './train-research.mjs';
import {trainJourneyMatch} from './train-endpoints.mjs';
import {durationMinutes,localMinute,railArrivalOffset,optimizeJourneyLayers} from './schedule-optimizer.mjs';
import {resolveRailAlternatives} from './resolved-rail-routes.mjs';
import {rankItineraryComparisons,normalizeTimeWeight} from './itinerary-recommendations.mjs';

// Deprecated: no universal train fare is applied.
export const TRAIN_ESTIMATE_EUR=null;
export const MAX_BROAD_OPTIONS=60;
export const CACHE_STALE_HOURS=24;
// Older card captures collapsed all different arrival dates into +1 day.
// Refresh affected searches rather than guessing the missing calendar date.
export function refreshLegacyFlightDates(cache){
  return Object.fromEntries(Object.entries(cache||{}).filter(([,record])=>
    record?.arrivalDateVersion===2||!record?.options?.some(o=>o.arrivalDayOffset===1||!Number.isInteger(o.arrivalDayOffset)||!o.duration)));
}
const ISO=/^\d{4}-\d{2}-\d{2}$/;
const IATA=/^[A-Z]{3}$/;
const DAY=86400000;

export function researchKey(leg){
  if(leg?.mode!=='flight'||!IATA.test(leg.from||'')||!IATA.test(leg.to||'')||
    leg.from===leg.to||!ISO.test(leg.date||''))return null;
  return [leg.from,leg.to,leg.date,'economy','EUR','1adult'].join('|');
}
export function researchTasks(routes=[]){
  const found=new Map();
  for(const route of routes){
    const used=new Set();
    for(const leg of route?.legs||[]){
      const key=researchKey(leg);
      if(!key)continue;
      if(!found.has(key))found.set(key,{key,leg:{from:leg.from,to:leg.to,date:leg.date,mode:'flight'},routeCount:0});
      if(!used.has(key)){found.get(key).routeCount++;used.add(key);}
    }
  }
  return [...found.values()];
}
// The exact search RouteWise opened is an explicit one-way context. Avoid
// relying on a label Google Flights may omit; never trust arbitrary page URLs.
export function captureFromOpenedOneWaySearch(capture,task){
  try{
    const source=new URL(capture?.sourceUrl||'');
    const expected=new URL(googleFlightsSearchUrl(task?.leg));
    return source.origin==='https://www.google.com' &&
      source.pathname===expected.pathname &&
      Boolean(source.searchParams.get('tfs')) &&
      source.searchParams.get('tfs')===expected.searchParams.get('tfs') &&
      source.searchParams.get('curr')==='EUR';
  }catch{return false;}
}
export function captureBroadSearch(capture,task,{confirmOneWay=false,now=new Date().toISOString()}={}){
  if(!capture?.text||!task?.leg||!researchKey(task.leg))throw new Error('Choose a valid one-way research task and import Google Flights results.');
  const parsed=parseGoogleFlightsSearchResults(capture.text);
  if(!parsed?.options?.length)throw new Error('No supported flight cards in this capture.');
  const matching=parsed.options.filter(option=>searchOptionMatchesLeg(option,task.leg));
  if(!matching.length){
    const seen=[...new Set(parsed.options.map(o=>`${o.from||'?'} → ${o.to||'?'} (${o.dateISO||o.dateLabel||o.monthDay||'date missing'})`))].slice(0,5);
    throw new Error(`The imported results do not match the selected airports and travel date. Expected ${task.leg.from} → ${task.leg.to} (${task.leg.date}); observed ${seen.join(', ')||'none'}.`);
  }
  const badScope=matching.some(option=>option.priceScope==='round_trip_search_quote');
  if(badScope)throw new Error('This is a round-trip search. Open the one-way research link before importing estimates.');
  // Unknown price context requires an explicit user assertion, never inference
  // from the existence of a matching leg or the price itself.
  if(matching.some(option=>option.priceScope!=='one_way_search_quote')&&!confirmOneWay && !captureFromOpenedOneWaySearch(capture,task))
    throw new Error('Confirm that this is a ONE-WAY Google Flights search before using unlabeled prices.');
  const seen=new Set(),options=[];
  for(const o of matching){
    if(!Number.isFinite(o.displayedPriceEur)||o.displayedPriceEur<0)continue;
    const unique=[o.carrier,o.departureClock,o.arrivalClock,o.arrivalDayOffset,o.stops,o.displayedPriceEur].join('|');
    if(seen.has(unique))continue;
    seen.add(unique);
    options.push({from:o.from,to:o.to,date:task.leg.date,departureClock:o.departureClock,
      arrivalClock:o.arrivalClock,arrivalDayOffset:o.arrivalDayOffset,carrier:o.carrier,
      stops:o.stops,via:o.via||[],duration:o.duration||'',estimatedEur:o.displayedPriceEur,
      priceScope:'one_way_indicative'});
    if(options.length>=MAX_BROAD_OPTIONS)break;
  }
  if(!options.length)throw new Error('Matching flights did not contain usable EUR prices.');
  return {key:task.key,leg:{...task.leg},options,sourceUrl:String(capture.sourceUrl||'').slice(0,2048),
    capturedAt:now,quoteStatus:'indicative',arrivalDateVersion:2,resultCount:matching.length};
}
// Preserve the provider capture time, not the later parsing/persistence time.
// The automated caller owns the save and must await it before acknowledging success.
export async function saveOpenedFlightCapture(capture,task,cache,persist){
  if(!captureFromOpenedOneWaySearch(capture,task))
    throw new Error('Captured cards did not match this one-way search and date.');
  if(typeof capture.capturedAt!=='string'||!Number.isFinite(Date.parse(capture.capturedAt)))
    throw new Error('The capture is missing a valid capture timestamp.');
  const record=captureBroadSearch(capture,task,{now:capture.capturedAt});
  const previous=cache[task.key];
  cache[task.key]=record;
  try{await persist();}
  catch(error){
    if(cache[task.key]===record){
      if(previous===undefined)delete cache[task.key];
      else cache[task.key]=previous;
    }
    throw error;
  }
  return record;
}
export function researchAge(record,now=Date.now()){
  const age=now-Date.parse(record?.capturedAt||'');
  return !Number.isFinite(age)||age<0||age>CACHE_STALE_HOURS*3600000?'stale':'fresh';
}
function roundEur(amount){return Math.round(amount*100)/100;}
function acceptByGroundWindow(route,legIndex,option,window){
  if(!window)return {allowed:true,check:'not_needed'};
  if(!window.earliestDepartureLocal)return {allowed:true,check:'ground_arrival_missing'};
  // Only compare wall clocks when ground ends at the SAME named airport,
  // the ground timetable provides an IANA zone, and the flight is local there.
  // In other cases leave the connection unverified instead of false certainty.
  const ground=route.legs[window.groundLegIndex];
  const flight=route.legs[legIndex];
  if(ground.to!==flight.from || !window.timezone?.includes('/'))
    return {allowed:true,check:'timezone_or_transfer_unverified'};
  const flightStamp=`${flight.date} ${option.departureClock}`;
  return flightStamp>=window.earliestDepartureLocal
    ? {allowed:true,check:'meets_buffer'}:{allowed:false,check:'below_buffer'};
}
// Independently ticketed flight legs need their own airport connection window.
// Two hours is a conservative preliminary minimum, not a booking guarantee.
const FLIGHT_TRANSFER_MINUTES=120;
function acceptByPreviousFlight(previous,leg,option){
  if(previous?.leg?.mode!=='flight'||previous.leg.to!==leg.from || !previous.option)
    return {allowed:true,check:'previous_flight_time_unverified'};
  const arrival=arrivalMinute(previous);
  const departure=localMinute(leg.date,option.departureClock);
  const gap=arrival===null||departure===null?null:departure-arrival;
  if(gap===null)return {allowed:true,check:'previous_flight_time_unverified'};
  // A multi-day stay between independent flights is not a connection.
  if(gap>=24*60)return {allowed:true,check:'separate_days'};
  if(gap<FLIGHT_TRANSFER_MINUTES)return {allowed:false,check:'short_flight_connection'};
  return {allowed:true,check:'flight_connection_meets_planning_buffer'};
}
// Estimate compatible captured combinations for each route.
// The station-to-airport buffer is a preliminary planning screen, never
// evidence of actual local transit availability, duration or fare.
function cityRail(leg){return leg?.mode==='train'&&leg.researchEndpoints?.from?.kind==='city'&&leg.researchEndpoints?.to?.kind==='city';}
// Demo-only flat allowance for a generated local city/station-airport link.
// Not provider data, and never persisted as a checked fare.
export const ASSUMED_LOCAL_TRANSFER_EUR=10;
function eligibleLocalTransfer(leg){
  return leg?.mode==='transfer'&&leg.evidence==='transfer_needed'&&
    ((leg.fromKind==='airport'&&['city','station'].includes(leg.toKind))||
     (leg.toKind==='airport'&&['city','station'].includes(leg.fromKind)))&&
    (!Number.isFinite(leg.omioDistanceKm)||leg.omioDistanceKm<=30);
}
function transferPrice(leg,offer,quote,assumeLocalTransfers){
  if(offer&&Number.isFinite(offer.fare))return {kind:'verified',costEur:offer.fare+(offer.bagFee||0)+(offer.transferCost||0),option:null};
  if(validDatedTransitResult(leg,quote))return {kind:'google_transit_estimate',costEur:quote.fare.amount,option:null};
  if(assumeLocalTransfers&&eligibleLocalTransfer(leg))return {kind:'assumed_transfer_estimate',costEur:ASSUMED_LOCAL_TRANSFER_EUR,option:null};
  return {kind:'missing',costEur:null,option:null};
}
function connectionCheck(previous,node,route,bufferMinutes,windows,assumeLocalTransfers){
  if(!previous)return {conflict:false,unchecked:false};
  const a=previous.leg,b=node.leg;
  const between=route.legs.slice(previous.index+1,node.index);
  const transfer=between.length>0&&between.every(l=>l.mode==='transfer');
  const connectedTransfer=transfer&&between[0].from===route.legs[previous.index].to&&between.at(-1).to===route.legs[node.index].from&&between.every((l,i)=>i===0||between[i-1].to===l.from);
  const stay=primaryStayLegIndices(route);
  if(route.cityStay&&previous.index===stay.arrivalIndex&&node.index===stay.departureIndex&&!between.length){
    // A destination stay is not a through-connection. Compare the arrival
    // and departure in the destination's local clock, not an airport buffer.
    const arrival=arrivalMinute(previous),departure=localMinute(b.date,node.option?.departureClock);
    const unknown=arrival===null||departure===null;
    if(unknown)return {conflict:false,unchecked:true,unknownTiming:true};
    const gap=departure-arrival;
    // A short visit may still require a real terminal change. Preserve a
    // preliminary connection buffer and uncertainty; never certify a zero-
    // minute station/airport change. Longer stays are not through-connections.
    const minimum=a.mode==='train'&&b.mode==='train'&&a.to===b.from?30:b.mode==='flight'?bufferMinutes:120;
    return {conflict:gap<minimum,unchecked:gap<1440,unknownTiming:false};
  }
  const nearDays=Date.parse(b.date+'T00:00:00Z')-Date.parse(a.date+'T00:00:00Z')<=2*DAY;
  if(a.mode==='flight'&&b.mode==='flight'&&a.to===b.from&&nearDays){
    if(!node.option)return {conflict:false,unchecked:true};
    const result=acceptByPreviousFlight(previous,b,node.option);
    return {conflict:!result.allowed,unchecked:result.check==='previous_flight_time_unverified'};
  }
  const railToAir=cityRail(a)&&b.mode==='flight'&&a.researchEndpoints.to.airportCode===b.from&&connectedTransfer;
  const airToRail=a.mode==='flight'&&cityRail(b)&&b.researchEndpoints.from.airportCode===a.to&&connectedTransfer;
  if(railToAir||airToRail){
    // Endpoints have the same local city/airport clock, so no cross-zone
    // comparison is needed. Unknown arrival dates/times are not guessed.
    const offset=railToAir?railArrivalOffset(previous.option):previous.option?.arrivalDayOffset;
    const arrival=offset==null?null:localMinute(a.date,previous.option?.arrivalClock,offset);
    const departure=localMinute(b.date,node.option?.departureClock);
    const gap=arrival===null||departure===null?null:departure-arrival;
    const conflict=gap!==null&&gap<(railToAir?bufferMinutes:120);
    // A passed planning buffer is comparable for demo ranking, but is still
    // an unchecked transfer. Do not relax the existing timing requirement.
    const provisional=assumeLocalTransfers&&between.length===1&&eligibleLocalTransfer(between[0])&&gap!==null&&!conflict;
    return {conflict,unchecked:true,unknownTiming:gap===null,provisionalTransfer:provisional};
  }
  if(['train','bus','ferry'].includes(a.mode)&&b.mode==='flight'){
    const window=windows.get(node.index);
    const result=node.option?acceptByGroundWindow(route,node.index,node.option,window):{allowed:true,check:'ground_arrival_missing'};
    return {conflict:!result.allowed,unchecked:!['meets_buffer','not_needed'].includes(result.check)};
  }
  // Same-station train connections can be screened without an airport buffer.
  if(a.mode==='train'&&b.mode==='train'&&a.to===b.from&&!transfer){
    const offset=railArrivalOffset(previous.option);
    const arrival=offset===null?null:localMinute(a.date,previous.option?.arrivalClock,offset);
    const departure=localMinute(b.date,node.option?.departureClock);
    return {conflict:arrival!==null&&departure!==null&&departure-arrival<30,unchecked:true,unknownTiming:arrival===null||departure===null};
  }
  if(transfer||a.mode==='flight'&&b.mode==='train'&&nearDays)return {conflict:false,unchecked:true};
  return {conflict:false,unchecked:false};
}
function arrivalMinute(node){
  const o=node.option;
  const offset=node.leg.mode==='train'?railArrivalOffset(o):o?.arrivalDayOffset;
  return Number.isInteger(offset)&&offset>=0?localMinute(node.leg.date,o?.arrivalClock,offset):null;
}
function deadlineCheck(node,date,rule,hasTrailingTransfer){
  if(!ISO.test(date||''))return null;
  const minute=arrivalMinute(node);
  const arrivalDate=minute===null?null:new Date(minute*60000).toISOString().slice(0,10);
  const conflict=arrivalDate&&(arrivalDate>date||rule==='fixed'&&!hasTrailingTransfer&&arrivalDate<date);
  return {date,rule,arrivalDate,status:conflict?'conflict':!arrivalDate||hasTrailingTransfer?'unknown':'meets'};
}
function estimateAlternatives(candidate,cache={},offers={},tickets={}, {bufferMinutes=180,groundTimes={},groundQuotes={},trainCache={},goal='lowest_cost',timeWeight=50,arrivalDeadline=null,arrivalRule=null,assumeLocalTransfers=false}={}){
  const route=resolveRailAlternatives(candidate,trainCache);
  const ticketByLeg=new Map();
  for(const match of matchingTicketsForRoute(route,tickets)){
    ticketByLeg.set(match.outboundIndex,{ticket:match.ticket,charge:true});
    ticketByLeg.set(match.returnIndex,{ticket:match.ticket,charge:false});
  }
  const baseTrains=(candidate.legs||[]).filter(l=>l.mode==='train');
  const trainKeys=baseTrains.map(trainResearchKey);
  const layers=[];let trainIndex=0;
  for(const [index,leg] of route.legs.entries()){
    if(leg.mode==='transfer')continue;
    const node=(kind,costEur,option=null,extra={})=>({leg,index,kind,costEur,option,...extra});
    const shared=ticketByLeg.get(index),offer=offers?.[leg.key];
    const base=leg.mode==='train'?baseTrains[trainIndex++]:null;
    if(shared){layers.push([node('verified_roundtrip',shared.charge?shared.ticket.totalEur:0,null,{ticketId:shared.ticket.id,charge:shared.charge})]);continue;}
    if(offer&&Number.isFinite(offer.fare)){layers.push([node('verified',offer.fare+(offer.bagFee||0)+(offer.transferCost||0))]);continue;}
    if(leg.mode==='flight'){
      const record=cache[researchKey(leg)];
      const options=(record?.options||[]).filter(o=>Number.isFinite(o.estimatedEur)&&o.estimatedEur>=0);
      layers.push(options.length?options.map(o=>node('flight_estimate',o.estimatedEur,o,{cacheAge:researchAge(record)})):[node('missing',null)]);continue;
    }
    if(leg.mode==='train'){
      const key=trainResearchKey(leg),record=trainCache[key],quote=indicativeTrainQuote(trainCache,leg);
      if(!quote){layers.push([node('missing',null)]);continue;}
      const make=(q,projected=leg,raw=null)=>({...node('train_estimate',q.fareEur,q,{cacheAge:researchAge(record),railChoice:raw,railKey:key}),leg:projected});
      let nodes=[make(quote)];
      // Keep explicitly selected/manual trains and legacy airport projections
      // fixed. Only automatically researched city pairs may switch stations.
      if(cityRail(base)&&!base.resolvedOmioCity&&!base.resolvedOmioAlternative&&record.searchEvidence&&!record.manualSelection&&trainKeys.filter(k=>k===key).length===1){
        const alternatives=[];
        const uniqueOptions=[...new Map([record.selected,...(record.options||[])].filter(Boolean).map(o=>[JSON.stringify(o),o])).values()];
        for(const raw of uniqueOptions){
          if(!raw||!Number.isFinite(raw.fareEur)||raw.fareEur<=0||!trainJourneyMatch(raw,base))continue;
          const override={...trainCache,[key]:{...record,selected:raw}};
          const variant=resolveRailAlternatives(candidate,override);
          const projected=variant.legs.filter(l=>l.mode==='train').find(l=>trainResearchKey(l)===key);
          if(!projected)continue;
          const q=indicativeTrainQuote(override,projected);
          if(!q)continue;
          const at=variant.legs.indexOf(projected);
          const related=[projected,variant.legs[at-1],variant.legs[at+1]].filter(l=>l&&(l===projected||l.mode==='transfer'));
          const pinned=related.some(l=>offers[l.key]||groundTimes[l.key]||groundQuotes[routeTransferQuoteKey(variant,l)]);
          const checked=offers[projected.key];
          const entry=make(q,projected,raw);
          // Account for recorded local fares when alternative station choices
          // change them. Attribute a transfer to the preceding train if there
          // is one, otherwise to the following train; never charge it twice.
          const transfers=related.filter(l=>l.mode==='transfer'&&(l!==variant.legs[at-1]||variant.legs[at-2]?.mode!=='train'));
          entry.extraCost=0;entry.extraMissing=0;
          for(const local of transfers){
            const saved=offers[local.key],localQuote=groundQuotes[routeTransferQuoteKey(variant,local)];
            const price=transferPrice(local,saved,localQuote,assumeLocalTransfers);
            if(price.costEur===null)entry.extraMissing++;
            else entry.extraCost+=price.costEur;
          }
          alternatives.push({...entry,pinned,...(checked&&Number.isFinite(checked.fare)?{kind:'verified',costEur:checked.fare+(checked.bagFee||0)+(checked.transferCost||0),option:null}: {})});
        }
        if(alternatives.length)nodes=alternatives.some(n=>n.pinned)?alternatives.filter(n=>n.pinned):alternatives;
      }
      layers.push(nodes);continue;
    }
    layers.push([node('missing',null)]);
  }
  const windows=new Map(connectionWindows(route,{}, {bufferMinutes,groundTimes}).map(w=>[w.flightLegIndex,w]));
  const {arrivalIndex,departureIndex}=primaryStayLegIndices(route);
  const preferenceAware=(goal==='more_time_at_preferred'||goal==='balance'&&normalizeTimeWeight(timeWeight)>0)&&
    arrivalIndex>=0&&departureIndex>=0&&route.legs[arrivalIndex].mode!=='transfer'&&route.legs[departureIndex].mode!=='transfer';
  const stayContribution=preferenceAware?node=>{
    if(node.index===arrivalIndex){const a=arrivalMinute(node);return a===null?null:-a;}
    if(node.index===departureIndex)return localMinute(node.leg.date,node.option?.departureClock);
    return 0;
  }:null;
  const finalIndex=layers.at(-1)?.[0]?.index;
  const deadlineDate=arrivalDeadline||candidate.arrivalDeadline||(candidate.arrivalRule?candidate.legs.at(-1)?.date:null);
  const rule=arrivalRule||candidate.arrivalRule||'by';
  const search=optimizeJourneyLayers(layers,(prev,next)=>{
    const assessment=connectionCheck(prev,next,route,bufferMinutes,windows,assumeLocalTransfers);
    if(next.index!==finalIndex)return assessment;
    const deadline=deadlineCheck(next,deadlineDate,rule,finalIndex!==route.legs.length-1);
    return deadline?{...assessment,deadline,conflict:assessment.conflict||deadline.status==='conflict',unchecked:assessment.unchecked||deadline.status==='unknown',provisionalTransfer:assessment.provisionalTransfer&&deadline.status==='meets'}:assessment;
  },{stayContribution});
  const materialize=optimized=>{
    const pickedCache={...trainCache};
    for(const item of optimized.path)if(item.railChoice)pickedCache[item.railKey]={...trainCache[item.railKey],selected:item.railChoice};
    const finalRoute=resolveRailAlternatives(candidate,pickedCache);
    let total=0,missing=0,estimatedCount=0,verifiedCount=0,trainCount=0,observedDurationMinutes=0,unknownDurations=0;
    let pathIndex=0;
    const selected=finalRoute.legs.map(leg=>{
      let item;
      if(leg.mode==='transfer'){
        const offer=offers?.[leg.key],quote=groundQuotes[routeTransferQuoteKey(finalRoute,leg)];
        item=transferPrice(leg,offer,quote,assumeLocalTransfers);
      }else item=optimized.path[pathIndex++]||{kind:'missing',costEur:null,option:null};
      if(leg.mode==='train')trainCount++;
      if(item.costEur===null)missing++;else{
        total+=item.costEur;
        if(item.kind==='verified'||item.kind==='verified_roundtrip'&&item.charge)verifiedCount++;
        else if(item.kind.endsWith('_estimate'))estimatedCount++;
      }
      if(leg.mode==='flight'){const minutes=durationMinutes(item.option?.duration);if(minutes!==null)observedDurationMinutes+=minutes;else unknownDurations++;}
      const {railChoice,railKey,pinned,index,charge,extraCost,extraMissing,...display}=item;
      return {...display,leg};
    });
    // Use the same selected arrival and departure for both ranking and the
    // detailed stay display. Do not substitute a later visit for an unpriced leg.
    let destinationHours=null,destinationStay=null;
    if(finalRoute.primaryStay?.destination){
      const {arrivalIndex,departureIndex}=primaryStayLegIndices(finalRoute);
      const arrival=selected[arrivalIndex];
      const leaving=selected[departureIndex];
      if(arrival?.option?.arrivalClock&&leaving?.option?.departureClock){
        const a=arrivalMinute(arrival);
        const b=localMinute(leaving.leg.date,leaving.option.departureClock);
        if(a!==null&&b!==null&&b>=a){
          destinationHours=Math.round((b-a)/6)/10;
          const arrivalDate=new Date(a*60000).toISOString().slice(0,10);
          const departureDate=new Date(b*60000).toISOString().slice(0,10);
          destinationStay={arrivalDate,departureDate,arrivalClock:arrival.option.arrivalClock,
            departureClock:leaving.option.departureClock,nights:Math.floor(b/1440)-Math.floor(a/1440),minutes:b-a};
        }
      }
    }
    return {route:finalRoute,routeId:finalRoute.id,total:missing?null:roundEur(total),known:roundEur(total),missing,
      trainCount,estimatedCount,verifiedCount,conflicts:optimized.conflicts,uncheckedConnections:optimized.unchecked,provisionalTransferChecks:optimized.provisionalTransferChecks||0,destinationHours,destinationStay,observedDurationMinutes,unknownDurations,selected,
      optimization:{...search.stats,finalistCount:search.frontier.length},deadline:optimized.deadline,complete:missing===0&&optimized.conflicts===0};
  };
  return (search.frontier.length?search.frontier:[search]).map(materialize);
}
export function estimateRoute(candidate,cache={},offers={},tickets={},opts={}){
  const rows=estimateAlternatives(candidate,cache,offers,tickets,opts);
  return rankItineraryComparisons(rows,opts.goal||'lowest_cost',{timeWeight:opts.timeWeight})[0];
}
export function compareBroadRoutes(routes,cache={},offers={},tickets={},opts={}){
  // Rank all non-dominated captured combinations against the same cost and
  // stay references, then retain one selected combination per route. Do not
  // normalize each route independently (that would change the trade-off).
  if(['balance','more_time_at_preferred'].includes(opts.goal)){
    const all=routes.flatMap((candidate,index)=>estimateAlternatives(candidate,cache,offers,tickets,opts).map(row=>({...row,candidateIndex:index})));
    const ranked=rankItineraryComparisons(all,opts.goal,{timeWeight:opts.timeWeight});
    const refs=new Map();
    for(const row of ranked){const ref=row.assessment.bestValue?.reference;if(ref&&!refs.has(ref.tier))refs.set(ref.tier,ref);}
    const seen=new Set();
    return ranked.filter(row=>{if(seen.has(row.candidateIndex))return false;seen.add(row.candidateIndex);return true;}).map(row=>{
      const {candidateIndex,assessment,...rest}=row;
      return {...rest,originalIndex:candidateIndex,bestValueReference:refs.get(assessment.tier)};
    });
  }
  return routes.map((candidate,index)=>{return {...estimateRoute(candidate,cache,offers,tickets,opts),originalIndex:index};})
    .sort((a,b)=>{
      if(a.complete!==b.complete)return a.complete?-1:1;
      if(a.conflicts!==b.conflicts)return a.conflicts-b.conflicts;
      if(a.complete&&b.complete){
        if(a.total!==b.total)return a.total-b.total;
      }else if(a.missing!==b.missing)return a.missing-b.missing;
      return a.originalIndex-b.originalIndex;
    });
}
