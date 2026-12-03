import {trainJourneyMatch,fallbackJourneyMatch,cityOnlyRetryEndpointEvidence,omioCityName} from './train-endpoints.mjs';
import {fold,countryName} from './location-resolver.mjs';
import {isOmioHomepage} from './train-import-readiness.mjs';
// Trainline/Omio research is a user-reviewed browser workflow, not a rail API.
// A captured search result is indicative until the traveler confirms its fare.
const ISO=/^\d{4}-\d{2}-\d{2}$/;
const EURO=/(?:€\s*(\d{1,5}(?:[., ]\d{3})*(?:[.,]\d{1,2})?)|\bEUR\s*(\d{1,5}(?:[., ]\d{3})*(?:[.,]\d{1,2})?)|(?<![\d:])(\d{1,5}(?:[., ]\d{3})*(?:[.,]\d{1,2})?)\s*€)/gi;
const MAX_PRICE=5000;

function normalizedStation(value){return String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ');}
export function trainResearchKey(leg){
  if(leg?.mode!=='train'||!ISO.test(leg.date||''))return null;
  if(leg.researchEndpoints){
    const {from,to}=leg.researchEndpoints;
    if(!from?.id||!to?.id||from.id===to.id||!from.searchName||!to.searchName)return null;
    return `train-location|${from.id}|${to.id}|${leg.date}`;
  }
  const from=normalizedStation(leg.fromLabel||leg.from),to=normalizedStation(leg.toLabel||leg.to);
  if(!from||!to||from.toLowerCase()===to.toLowerCase())return null;
  return `train|${from.toLocaleLowerCase('en')}|${to.toLocaleLowerCase('en')}|${leg.date}`;
}
export function trainResearchTasks(routes){
  const found=new Map();
  for(const route of Array.isArray(routes)?routes:[]){
    const seen=new Set();
    for(const leg of route.legs||[]){
      const key=trainResearchKey(leg);
      if(!key||seen.has(key))continue;
      seen.add(key);
      if(!found.has(key))found.set(key,{key,leg:{...leg},from:normalizedStation(leg.fromLabel||leg.from),
        to:normalizedStation(leg.toLabel||leg.to),date:leg.date,routeCount:0});
      found.get(key).routeCount++;
    }
  }
  return [...found.values()];
}

// Official Omio affiliate documentation specifies the departurePosTerm,
// arrivalPosTerm and departureDate query parameters for its search-link format.
// The traveler must still verify the resulting site's date, stops and mode.
// Provider-facing municipality normalization.
// Keep these separate from airport identities, labels and cache keys.
function omioSearchTerm(endpoint,fallback,{cityOnly=false}={}){
  if(endpoint?.kind==='airport' && /^[A-Z]{3}$/.test(endpoint.airportCode||''))return `${endpoint.airportCode} Airport`;
  if(endpoint?.kind==='city' && endpoint.city){
    const city=omioCityName(endpoint);
    if(endpoint.country==='US'||cityOnly)return normalizedStation(city);
    if(city!==endpoint.city)return normalizedStation(`${city}, ${countryName(endpoint.country)}`);
  }
  return normalizedStation(endpoint?.searchName||fallback);
}
export function trainSearchUrl(task,{cityOnly=false}={}){
  const leg=task?.leg||task;
  if(!trainResearchKey(leg))throw new Error('Choose a dated train segment.');
  const url=new URL('https://www.omio.com/links/626fa8a9-f982-43d0-ace9-9a13f6b14612');
  url.searchParams.set('departurePosTerm',omioSearchTerm(leg.researchEndpoints?.from,leg.fromLabel||leg.from,{cityOnly}));
  url.searchParams.set('arrivalPosTerm',omioSearchTerm(leg.researchEndpoints?.to,leg.toLabel||leg.to,{cityOnly}));
  for(const [side,param] of [['from','departurePos'],['to','arrivalPos']]){
    const id=leg.researchEndpoints?.[side]?.omioPositionId;
    if(Number.isSafeInteger(id)&&id>0)url.searchParams.set(param,String(id));
  }
  url.searchParams.set('departureDate',leg.date);
  url.searchParams.set('travelMode','TRAIN');
  url.searchParams.set('currency','EUR');
  return url.toString();
}

// Retry only when stripping a city qualifier actually changes the link. Exact
// station/airport identities and provider position IDs are never weakened.
export function trainCityOnlyRetryUrl(task){
  const primary=trainSearchUrl(task),retry=trainSearchUrl(task,{cityOnly:true});
  return primary===retry?null:retry;
}

export function parseEuroAmount(value){
  const input=String(value||'').replace(/[\u00a0\u202f]/g,' ').trim().replace(/\s/g,'');
  if(!/^[\d.,]+$/.test(input))return null;
  const comma=input.lastIndexOf(','),dot=input.lastIndexOf('.');
  let normalized=input;
  if(comma>=0&&dot>=0){
    const sep=comma>dot?',':'.';
    normalized=input.replace(new RegExp(`[^\\d${sep==='.'?'\\.':','}]`,'g'),'').replace(sep,'.');
  } else if(comma>=0){
    normalized=/,\d{1,2}$/.test(input)?input.replace(',','.'):input.replaceAll(',','');
  } else if(dot>=0 && !/\.\d{1,2}$/.test(input)){
    normalized=input.replaceAll('.','');
  }
  const n=Number(normalized);
  return Number.isFinite(n)&&n>0&&n<=MAX_PRICE?Math.round(n*100)/100:null;
}
function amounts(text){
  EURO.lastIndex=0;
  const out=[];
  for(const match of text.matchAll(EURO)){
    const n=parseEuroAmount(match[1]||match[2]||match[3]);
    if(n!==null)out.push(n);
  }
  return out;
}
function clock(text){return text.match(/(?:^|\D)([01]\d|2[0-3]):([0-5]\d)(?=\D|$)/)?.slice(1,3).join(':')||'';}
// Omio times use 12-hour AM/PM markup. Normalize them before saving, so
// 5:45 PM never becomes a bogus 05:45 arrival.
function providerClock(value){
  const match=String(value||'').match(/(?:^|\D)(\d{1,2}):([0-5]\d)\s*(AM|PM)?\b/i);
  if(!match)return '';
  let hour=Number(match[1]);
  if(match[3]){
    if(hour<1||hour>12)return '';
    hour=hour%12+(match[3].toUpperCase()==='PM'?12:0);
  }else if(hour>23)return '';
  return `${String(hour).padStart(2,'0')}:${match[2]}`;
}
function safeSource(url){
  try{
    const parsed=new URL(url);
    if(parsed.protocol!=='https:'||!['www.omio.com','omio.com','www.thetrainline.com','thetrainline.com'].includes(parsed.hostname))return '';
    return parsed.toString().slice(0,2048);
  }catch{return '';}
}
// Explicit non-rail metadata is disqualifying; an unrecognized/missing
// mode is not proof of a bus. Existing train-filter/date checks still apply.
export function explicitNonRailMode(journey){
  return /^(?:bus(?:es)?|coach(?:es)?|flights?|air|plane|ferry|car|taxi|mixed|multimodal)$/i.test(String(journey?.transportMode||'').trim());
}
function diagnosticField(value,max=75){return String(value||'').replace(/\s+/g,' ').trim().slice(0,max)||'(missing)';}
export function describeTrainCapture(capture,task){
  const leg=task?.leg||task;
  const rows=Array.isArray(capture?.observedCards)?capture.observedCards:Array.isArray(capture?.journeys)?capture.journeys:[];
  const counts={stations:0,price:0,times:0,mode:0,matching:0};
  for(const row of rows.slice(0,80)){
    if(!row||typeof row!=='object')continue;
    const match=task.fallbackFor?fallbackJourneyMatch(row,task.fallbackFor):trainJourneyMatch(row,leg);
    const stations=Boolean(match&&(!match.partial||capture.cardSource==='omio_result_cards'));
    const price=amounts(String(row.priceText||'')).length>0;
    const times=Boolean(providerClock(row.departureText)&&providerClock(row.arrivalText));
    const mode=!explicitNonRailMode(row)&&!explicitNonRailMode({transportMode:capture.activeMode});
    if(!stations)counts.stations++;if(!price)counts.price++;if(!times)counts.times++;if(!mode)counts.mode++;
    if(stations&&price&&times&&mode)counts.matching++;
  }
  const sample=[...new Set(rows.slice(0,8).map(r=>`${diagnosticField(r?.fromStation)} → ${diagnosticField(r?.toStation)} | ${diagnosticField(r?.departureText,24)}–${diagnosticField(r?.arrivalText,24)} | ${diagnosticField(r?.priceText,24)}${r?.transportMode?' | '+diagnosticField(r.transportMode,24):''}`))].slice(0,3);
  return `Observed ${capture?.visibleCardCount??rows.length} card(s), sampled ${Math.min(rows.length,80)}; layout ${diagnosticField(capture?.cardSource,40)}; mode ${diagnosticField(capture?.activeMode,20)}; date ${diagnosticField(capture?.departureDateText,40)}; ${counts.matching} usable; rejection counts (may overlap): station ${counts.stations}, EUR fare ${counts.price}, times ${counts.times}, non-rail ${counts.mode}${sample.length?'; sample: '+sample.join(' / '):''}`;
}
export function parseTrainCapture(capture,task){
  if(!trainResearchKey(task?.leg||task))throw new Error('Not a train search.');
  const sourceUrl=safeSource(capture?.sourceUrl);
  if(!sourceUrl)throw new Error('Import a train result from Omio or Trainline.');
  const options=[],seen=new Set();
  const journeys=Array.isArray(capture?.journeys)?capture.journeys:[];
  let excludedStationMismatch=0;
  if(journeys.length){
    const leg=task?.leg||task;
    for(const journey of journeys.slice(0,120)){
      if(!journey||typeof journey!=='object'||explicitNonRailMode(journey)||explicitNonRailMode({transportMode:capture.activeMode}))continue;
      // Never use a fare for Valencia Joaquin Sorolla to price Valencia Nord.
      const match=task.fallbackFor?fallbackJourneyMatch(journey,task.fallbackFor):trainJourneyMatch(journey,leg);
      if(!match||(match.partial&&capture.cardSource!=='omio_result_cards')){
        excludedStationMismatch++;
        continue;
      }
      const fares=amounts(String(journey.priceText||''));
      // Only the explicit card price is trusted; do not read ads or other text.
      if(!fares.length)continue;
      const fareEur=fares[0];
      const departureClock=providerClock(journey.departureText);
      const arrivalClock=providerClock(journey.arrivalText);
      if(!departureClock||!arrivalClock)continue;
      const operator=String(journey.provider||'').slice(0,100);
      const fromStation=match.from.label.slice(0,160);
      const toStation=match.to.label.slice(0,160);
      const duration=String(journey.durationText||'').slice(0,60);
      const changes=String(journey.changesText||'').slice(0,80);
      const key=`${operator}|${fareEur}|${departureClock}|${arrivalClock}|${fromStation}|${toStation}`;
      if(seen.has(key))continue;
      seen.add(key);
      options.push({fareEur,departureClock,arrivalClock,operator,fromStation,toStation,
        duration,changes,stationMatch:!match.partial,endpointMatch:true,
        ...(match.partial?{alternativeRoute:!task.fallbackFor,cityFallback:!!task.fallbackFor,fromDistanceKm:match.from.distanceKm,toDistanceKm:match.to.distanceKm,
          transferRequired:true}:{}),
        snippet:`${operator} · ${departureClock} ${fromStation} → ${arrivalClock} ${toStation} · ${duration} · ${changes} · €${fareEur}`.slice(0,340)});
      if(options.length>=80)break;
    }
  }else if(!(task?.leg||task)?.researchEndpoints){
    const texts=Array.isArray(capture?.cards)?capture.cards:[];
    // Legacy/unstructured snippets are available for manual review but are
    // never considered proof of an exact station match.
    for(const snippet of texts){
      const text=String(snippet||'').slice(0,1700);
      if(text.length<3||!/(€|\bEUR\b)/i.test(text)||/<(?:div|span|section)\b/i.test(text))continue;
      const fares=amounts(text);
      const times=[...text.matchAll(/(?:^|\D)((?:[01]\d|2[0-3]):[0-5]\d)(?=\D|$)/g)].map(m=>m[1]);
      const fareEur=fares.length?Math.min(...fares):null;
      if(fareEur===null)continue;
      const departureClock=times[0]||clock(text),arrivalClock=times[1]||'';
      const key=`${fareEur}|${departureClock}|${arrivalClock}`;
      if(seen.has(key))continue;
      seen.add(key);
      options.push({fareEur,departureClock,arrivalClock,stationMatch:false,snippet:text.slice(0,340)});
      if(options.length>=40)break;
    }
  }
  return {key:trainResearchKey(task.fallbackFor||task.leg||task),sourceUrl,options:options.sort((a,b)=>a.fareEur-b.fareEur),
    journeyCardsSeen:journeys.length,excludedStationMismatch,
    capturedAt:new Date().toISOString(),quoteStatus:'indicative'};
}

// A machine-imported price may be cached *only* when the final page retains
// the precise origin, destination and date of the link RouteWise opened.
// If Omio redirects and drops those fields, require traveler review instead.
export function captureMatchesTrainSearch(capture,task,{openedUrl=''}={}){
  try{
    const expected=new URL(expectedTrainSearchUrl(task,openedUrl));
    const actual=new URL(capture?.sourceUrl);
    // Omio's affiliate /links/ URL can redirect to a different results path.
    // Accept a redirect ONLY if the final HTTPS URL still proves the exact
    // stations, date and train filter. Redirects that lose any field still
    // require user review; do not infer the date from the opened tab.
    if(actual.protocol!=='https:' ||
       actual.hostname.replace(/^www\./,'')!==expected.hostname.replace(/^www\./,''))return false;
    return ['departurePosTerm','arrivalPosTerm','departureDate','travelMode',...['departurePos','arrivalPos'].filter(field=>expected.searchParams.has(field)||actual.searchParams.has(field))].every(field=>
      Boolean(actual.searchParams.get(field)) &&
      actual.searchParams.get(field)===expected.searchParams.get(field));
  }catch{return false;}
}

// Only the exact alternate URL generated for this task may change evidence
// matching. The original task, date, endpoints and cache key stay unchanged.
function expectedTrainSearchUrl(task,openedUrl){
  const primary=trainSearchUrl(task),retry=trainCityOnlyRetryUrl(task);
  return retry && openedUrl===retry?retry:primary;
}

// A redirect can remove Omio's dated search parameters while retaining the
// correct search. This is deliberately *indicative-only*: RouteWise initiated
// the exact dated link, and the page's selected weekday/month/day agrees.
// The year is inherited from the requested link, NOT independently proven.
// Do not apply this provenance rule to manually pasted captures or other tabs.
export function automaticTrainSearchEvidence(capture,task,{openedUrl=''}={}) {
  if(explicitNonRailMode({transportMode:capture?.activeMode}))return null;
  let expected,actual;
  try {
    expected=new URL(expectedTrainSearchUrl(task,openedUrl));
    actual=new URL(capture?.sourceUrl);
  } catch {return null;}
  if(actual.protocol!=='https:' ||
     !['omio.com','www.omio.com'].includes(actual.hostname)||isOmioHomepage(actual.href))return null;
  const expectedDate=(task?.leg||task)?.date;
  const date=new Date(`${expectedDate}T12:00:00Z`);
  if(Number.isNaN(date.getTime()) || date.toISOString().slice(0,10)!==expectedDate)return null;
  const dayText=new Intl.DateTimeFormat('en-US',{
    weekday:'short',month:'short',day:'numeric',timeZone:'UTC'
  }).format(date);
  const visibleDate=String(capture?.departureDateText||'').trim().replace(/\s+/g,' ');
  // If Omio explicitly displays a conflicting date, never trust the link alone.
  if(visibleDate && visibleDate!==dayText &&
     visibleDate!==`${dayText}, ${date.getUTCFullYear()}`)return null;
  // A redirect must not silently change any still-visible search parameters.
  for(const field of ['departurePosTerm','arrivalPosTerm','departurePos','arrivalPos','travelMode']) {
    const shown=actual.searchParams.get(field);
    if(shown!==null && shown!==expected.searchParams.get(field))return null;
  }
  for(const field of ['departureDate','date','departure_date','outboundDate']) {
    const shown=actual.searchParams.get(field);
    if(shown!==null && shown!==expectedDate)return null;
  }
  const endpoints=(task?.leg||task)?.researchEndpoints;
  if(endpoints){
    if(!Array.isArray(capture?.journeys)||capture.cardSource!=='omio_result_cards')return null;
    const options=parseTrainCapture(capture,task).options;
    if(!options.length)return null;
    if(expected.toString()!==trainSearchUrl(task) && !options.every(option=>
      cityOnlyRetryEndpointEvidence(endpoints.from,option.fromStation)&&cityOnlyRetryEndpointEvidence(endpoints.to,option.toStation)))return null;
  }
  if(captureMatchesTrainSearch(capture,task,{openedUrl}))
    return {source:'dated_url',requestedDate:expectedDate,yearIndependentlyVerified:true};
  // The initial URL comes from chrome.tabs.create in RouteWise, not the site.
  if(openedUrl!==expected.toString() || !visibleDate ||
     !Array.isArray(capture?.journeys) || capture.cardSource!=='omio_result_cards')return null;
  // Require an exact endpoint match or a labeled partial airport journey,
  // never an arbitrary nearby-city fare or page headline.
  if(!parseTrainCapture(capture,task).options.some(item=>(item.stationMatch||item.endpointMatch) &&
      item.departureClock && item.arrivalClock))return null;
  return {source:'dated_link_and_visible_day',requestedDate:expectedDate,
    visibleDate,yearIndependentlyVerified:visibleDate.includes(String(date.getUTCFullYear()))};
}

// Explicit empty is provider-scoped: Omio found no train for this exact
// search, NOT proof that rail service does not exist. No fare is fabricated.
export function automaticTrainEmptyEvidence(capture,task,{openedUrl=''}={}){
  if(explicitNonRailMode({transportMode:capture?.activeMode})||capture?.cardSource!=='omio_explicit_empty'||capture.explicitEmpty!==true||capture.pageBusy||capture.journeys?.length||!capture.documentId)return null;
  let actual,expected;
  try{expected=new URL(expectedTrainSearchUrl(task,openedUrl));actual=new URL(capture.sourceUrl);}catch{return null;}
  if(openedUrl!==expected.toString()||actual.protocol!=='https:'||!['omio.com','www.omio.com'].includes(actual.hostname)||isOmioHomepage(actual.href))return null;
  if(actual.searchParams.get('travelMode')!=='TRAIN'&&!/\/train\/?$/i.test(actual.pathname))return null;
  for(const field of ['departurePosTerm','arrivalPosTerm','departurePos','arrivalPos','travelMode']){
    const shown=actual.searchParams.get(field);if(shown!==null&&shown!==expected.searchParams.get(field))return null;
  }
  const leg=task?.leg||task,date=leg?.date,ends=leg?.researchEndpoints;
  if(!ends||ends.from?.kind!=='city'||ends.to?.kind!=='city'||!ISO.test(date||''))return null;
  for(const field of ['departureDate','date','departure_date','outboundDate']){const shown=actual.searchParams.get(field);if(shown!==null&&shown!==date)return null;}
  const day=new Date(`${date}T12:00:00Z`);if(!Number.isFinite(+day)||day.toISOString().slice(0,10)!==date)return null;
  const short=new Intl.DateTimeFormat('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'}).format(day);
  const full=`${short}, ${day.getUTCFullYear()}`;
  const labels=(capture.visibleSearchLabels||[]).map(v=>String(v).trim().replace(/\s+/g,' '));
  const visibleDate=String(capture.departureDateText||'').trim();
  if(visibleDate?![short,full].includes(visibleDate):!labels.some(v=>[short,full].includes(v)))return null;
  // Require both country-qualified city labels, or an exact retained URL
  // plus both bare labels. This avoids treating an ambiguous redirect as empty.
  const exact=captureMatchesTrainSearch(capture,task,{openedUrl});
  const matchIndex=e=>labels.findIndex(label=>fold(label)===fold(`${omioCityName(e)}, ${countryName(e.country)}`)||(exact&&fold(label)===fold(omioCityName(e))));
  const fromIndex=matchIndex(ends.from),toIndex=matchIndex(ends.to);
  if(fromIndex<0||toIndex<=fromIndex)return null;
  return {source:'omio_exact_no_trains',requestedDate:date,yearIndependentlyVerified:exact||visibleDate===full||labels.includes(full)};
}
export function hasNoTrainsResult(key,cache={}){return Boolean(key&&cache[key]?.status==='no_trains'&&cache[key]?.searchEvidence?.source==='omio_exact_no_trains');}
export function excludeUnavailableTrainRoutes(routes=[],cache={}){return routes.filter(route=>!(route.legs||[]).some(leg=>hasNoTrainsResult(trainResearchKey(leg),cache)));}

export function checkedTrainQuote(capture,task,{confirmation=false,optionIndex=0}={}){
  if(!confirmation)throw new Error('Confirm the same train stations, one-way date, currency, passenger and ticket conditions.');
  const parsed=parseTrainCapture(capture,task);
  const option=parsed.options[optionIndex];
  if(!option)throw new Error('No EUR-priced train journey card was captured. Paste or manually record a checked fare instead.');
  return {...parsed,selected:{...option},options:parsed.options};
}

export function indicativeTrainQuote(cache,leg){
  const record=cache?.[trainResearchKey(leg)];
  const item=record?.selected;
  return record?.quoteStatus==='indicative' && Number.isFinite(item?.fareEur)&&item.fareEur>0
    ? {fareEur:item.fareEur,sourceUrl:record.sourceUrl,capturedAt:record.capturedAt,
      departureClock:item.departureClock||'',arrivalClock:item.arrivalClock||'',
      fromStation:item.fromStation||'',toStation:item.toStation||'',duration:item.duration||'',changes:item.changes||'',operator:item.operator||'',
      ...((item.alternativeRoute===true||item.cityFallback===true)?{alternativeRoute:item.alternativeRoute===true,cityFallback:item.cityFallback===true,transferRequired:true,fromDistanceKm:item.fromDistanceKm??null,toDistanceKm:item.toDistanceKm??null}:{})}:null;
}

// Explicit airport searches remain available for legacy itineraries, but
// automated research must not open those searches. Regenerate to get city legs.
export function automaticTrainResearchTasks(tasks){
  return tasks.filter(task=>!['from','to'].some(side=>task.leg?.researchEndpoints?.[side]?.kind==='airport'));
}
