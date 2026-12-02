import {localMinute,railArrivalOffset} from './schedule-optimizer.mjs';
// Presentation facts from the exact optimized selection, never from a second
// independent choice of the cheapest cached journeys. Checked prices are not
// proof of booking, and complete prices do not imply validated connections.
export function itineraryPriceDisplay(row){
  const selected=row.selected||[];
  const priced=selected.filter(item=>Number.isFinite(item.costEur));
  const checked=priced.filter(item=>item.kind==='verified'||item.kind==='verified_roundtrip').length;
  const indicative=priced.filter(item=>item.kind?.endsWith('_estimate')).length;
  const totalLegs=row.route.legs.length;
  const missing=totalLegs-priced.length;
  return {totalLegs,priced:priced.length,checked,indicative,missing,
    amount:priced.length?row.known:null,
    complete:missing===0&&priced.length>0,
    conflict:Boolean(row.conflicts),
    label:missing?'Known subtotal':priced.some(item=>item.kind==='assumed_transfer_estimate')?'Total incl. assumed transfers':indicative?'Estimated total':'Recorded total'};
}
export function legPriceDisplay(item){
  if(item?.kind==='connection_conflict')return {label:'Connection conflict',tone:'conflict'};
  if(!Number.isFinite(item?.costEur))return {label:'Unpriced',tone:'missing'};
  if(item.kind==='verified_roundtrip')return {label:'Linked checked fare',tone:'checked'};
  if(item.kind==='verified')return {label:'Checked fare',tone:'checked'};
  return {label:item.kind==='assumed_transfer_estimate'?'Assumed local transfer fare':item.kind==='google_transit_estimate'?'Google transit estimate':'Indicative fare',tone:'indicative'};
}

// Display helpers consume the exact optimized option. Unknown clocks stay unknown.
export function journeyTiming(leg,item){
  const option=item?.option;
  const clock=value=>/^([01]\d|2[0-3]):[0-5]\d$/.test(value||'')?value:null;
  const departure=clock(option?.departureClock),arrival=clock(option?.arrivalClock);
  const offset=leg.mode==='train'?railArrivalOffset(option):option?.arrivalDayOffset;
  const arrivalOffset=Number.isInteger(offset)&&offset>=0?offset:null;
  return {departure,arrival,arrivalOffset,carrier:option?.carrier||option?.operator||'',
    stops:Number.isInteger(option?.stops)&&option.stops>=0?option.stops:null};
}
// Same-terminal connection only: the two clocks are in the same local zone.
// Do not describe a destination stay as a connection or infer missing dates.
export function sameAirportConnectionMinutes(previous,next,destination){
  const a=previous?.leg,b=next?.leg;
  if(a?.mode!=='flight'||b?.mode!=='flight'||a.to!==b.from||a.to===destination)return null;
  const first=journeyTiming(a,previous),second=journeyTiming(b,next);
  if(first.arrivalOffset===null)return null;
  const arrival=localMinute(a.date,first.arrival,first.arrivalOffset);
  const departure=localMinute(b.date,second.departure);
  if(arrival===null||departure===null||departure<arrival||departure-arrival>2*1440)return null;
  return departure-arrival;
}
// Keep the terminal code even when shortening a long island/city label.
export function compactCityLabel(value){
  const name=String(value||'').trim();
  const island=name.match(/(?:^|,\s*)([^,]+) Island$/i);
  return island?island[1].trim():name;
}

// Normal travelers need recovery controls only for genuinely unresolved legs.
// Developer tools remain available on demand, including for complete fares.
export function showJourneyTools({developer=false,price,connection,leg,pendingCapture=false}={}){
  return Boolean(developer||price?.tone==='missing'||price?.tone==='conflict'||
    (connection&&connection.status!=='meets_buffer')||leg?.mode==='transfer'||
    (pendingCapture&&leg?.mode==='flight'));
}
export function travelerItineraryWarnings(row){
  const a=row.assessment||{};
  const warnings=[];
  if(a.missing||!a.complete)warnings.push('Some fares are missing. The total is incomplete.');
  if(a.conflicts)warnings.push('A connection does not meet the planning requirements.');
  if(a.assumedTransfers)warnings.push('Local transfer fares are assumed. Confirm the actual fare and timing.');
  if(a.provisionalChecks)warnings.push('Airport transfer timing is preliminary. Confirm the actual connection.');
  if(a.unresolvedChecks)warnings.push('Some connections need timing checks.');
  if(a.stale)warnings.push('Some fares were captured more than 24 hours ago.');
  if(a.unknownDurations)warnings.push('Some flight durations are unknown.');
  if(a.trainCount)warnings.push('Confirm train fares with the operator.');
  return warnings;
}

// Display only: keep canonical 24-hour clocks in all research and calculations.
export function displayClock(value){
  const match=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(value||'');
  if(!match)return value||'';
  const hour=Number(match[1]);
  return `${hour%12||12}:${match[2]} ${hour<12?'am':'pm'}`;
}
export function displayLocalDateTime(value){
  return String(value||'').replace(/^(\d{4}-\d{2}-\d{2})[T ]([0-2]\d:[0-5]\d)$/,(original,date,clock)=>`${date} ${displayClock(clock)}`);
}
