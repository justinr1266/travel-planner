// Match the research target, not a predetermined GTFS station. Explicit
// station searches keep the previous strict behavior. A nearby station
// can be a partial journey, never proof of reaching the airport.
import {fold,LOCATION_RECORDS,countryName} from './location-resolver.mjs';
const cityCountries=new Map();
for(const row of LOCATION_RECORDS){const city=fold(String(row[1]||'').replace(/\s*\([^)]*\)\s*$/,''));if(!city)continue;
  if(!cityCountries.has(city))cityCountries.set(city,new Set());cityCountries.get(city).add(row[2]);}
export function matchesTrainEndpoint(value,endpoint,legacyLabel){
  const label=fold(value);if(!label)return false;
  if(!endpoint){const old=v=>String(v||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();return old(value)===old(legacyLabel);}
  const city=fold(endpoint.city),country=fold(countryName(endpoint.country));
  if(endpoint.kind==='city'){
    if(!city)return false;
    // Match a full city token at the beginning/end or in parentheses, not
    // substrings such as York versus New York. Ambiguous worldwide city names
    // need country evidence on the card rather than automatic guessing.
    const parts=String(value||'').split(',').map(fold).filter(Boolean);
    const usStates=/^(?:al|ak|az|ar|ca|co|ct|de|dc|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy)$/;
    // Omio US cards can use 'Penn Station, New York, NY'. Match the
    // city field exactly, only with an explicit US postal-state suffix.
    const usStation=endpoint.country==='US'&&parts.length>=3&&usStates.test(parts.at(-1));
    const cityMatch=usStation?parts.at(-2)===city:label===city||label.startsWith(city+' ')||label.endsWith(' '+city);
    if(!cityMatch)return false;
    // A distinct station label plus the country-qualified opened search is
    // sufficient for an indicative quote, but an ambiguous bare city is not.
    if((cityCountries.get(city)?.size||0)>1 && (label===city||label===city+' station') && !(country&&label.endsWith(' '+country)))return false;
    for(const other of cityCountries.get(city)||[]){
      const otherName=fold(countryName(other));
      if(other!==endpoint.country&&otherName&&label.endsWith(' '+otherName))return false;
    }
    return !/(?:^| )(airport|aeropuerto|aeroport|flughafen)(?: |$)/.test(label);
  }
  if(endpoint.kind==='airport'){
    const expected=fold(endpoint.label),iata=fold(endpoint.airportCode);
    if(label===iata||label===expected||label===expected+' '+country)return true;
    // Accept distinctive airport-name suffixes, e.g. Madrid Barajas Airport
    // versus Adolfo Suarez Madrid Barajas Airport, not just Madrid Airport.
    const stripCountry=country&&label.endsWith(' '+country)?label.slice(0,-country.length-1):label;
    return stripCountry.split(' ').length>=3 && /\b(airport|aeropuerto|aeroport|flughafen)\b/.test(stripCountry) &&
      expected.endsWith(' '+stripCountry) && stripCountry!==city+' airport';
  }
  return false;
}
// Only explicitly marked, endpoint-specific nearby alternatives may be used.
// A distance is a provider observation, not a road distance or a transfer time.
export function trainJourneyMatch(journey,task){
  const leg=task?.leg||task;
  const endpoints=leg?.researchEndpoints;
  const alternativeRoute=journey?.alternativeRoute===true;
  const resolve=side=>{
    const endpoint=endpoints?.[side];
    const raw=String(journey?.[side+'Station']||'').trim();
    const marker=raw.match(/\s*\+\s*(\d+(?:[.,]\d+)?)\s*km\s*$/i);
    const distance=journey?.[side+'DistanceKm']??(marker?Number(marker[1].replace(',','.')):null);
    const label=marker?raw.slice(0,marker.index).trim():raw;
    if(distance!==null){
      if(!alternativeRoute||endpoint?.kind!=='airport'||typeof distance!=='number'||!Number.isFinite(distance)||distance<0||distance>100||
        (marker&&Number(marker[1].replace(',','.'))!==distance))return null;
      if(matchesTrainEndpoint(label,endpoint))return null;
      if(!matchesTrainEndpoint(label,{...endpoint,kind:'city'}))return null;
      return {label,distanceKm:distance,transferRequired:true};
    }
    return matchesTrainEndpoint(label,endpoint,leg?.[side+'Label']||leg?.[side])?{label,distanceKm:null,transferRequired:false}:null;
  };
  const from=resolve('from'),to=resolve('to');
  if(!from||!to)return null;
  const partial=from.transferRequired||to.transferRequired;
  // An unexplained alternative badge is not evidence of either endpoint.
  if(alternativeRoute&&!partial)return null;
  return {from,to,partial};
}
export function matchesTrainJourney(journey,task){return Boolean(trainJourneyMatch(journey,task));}

// When a qualified non-US city search is retried without its country, a
// station name alone no longer proves which country an ambiguous city is in.
// Leave such results for review unless the station label or position ID
// retains country-specific evidence.
export function cityOnlyRetryEndpointEvidence(endpoint,label){
  if(endpoint?.kind!=='city'||endpoint.country==='US'||endpoint.omioPositionId)return true;
  const city=fold(endpoint.city),country=fold(countryName(endpoint.country));
  if((cityCountries.get(city)?.size||0)<=1)return true;
  return Boolean(country&&fold(label).endsWith(' '+country));
}

// A fallback is a distinct city search, not an airport fare. Preserve the
// original target for projection of the unpriced airport transfer.
export function airportCityFallback(task){
  const leg=task?.leg||task,ends=leg?.researchEndpoints;
  if(!ends||!['from','to'].some(side=>ends[side]?.kind==='airport'))return null;
  const city=e=>e.kind==='airport'?{...e,kind:'city',id:`city:${e.country}:${encodeURIComponent(fold(e.city))}`,label:e.city,searchName:`${e.city}, ${countryName(e.country)}`,omioPositionId:undefined}:e;
  const from=city(ends.from),to=city(ends.to);
  if(!from.city||!to.city||from.id===to.id)return null;
  return {...task,leg:{...leg,from:from.id,to:to.id,fromKind:from.kind,toKind:to.kind,fromLabel:from.label,toLabel:to.label,researchEndpoints:{from,to}},from:from.label,to:to.label,fallbackFor:leg};
}
export function fallbackJourneyMatch(journey,original){
  const fallback=airportCityFallback(original);
  if(!fallback)return null;
  const match=trainJourneyMatch(journey,fallback);
  if(!match||match.partial)return null;
  for(const side of ['from','to'])if(original.researchEndpoints[side].kind==='airport')match[side].transferRequired=true;
  return {...match,partial:true};
}
