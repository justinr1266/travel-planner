// A general-purpose, offline lookup based on an airport directory, not country rules.
import { AIRPORT_RECORDS, AIRPORT_CATALOG_META } from './airport-catalog.mjs';
import { flightNetwork, emptyFlightNetwork } from './flight-network.mjs';
import { METRO_AIRPORT_DATA } from './metro-airport-data.mjs';

export const catalogMetadata = AIRPORT_CATALOG_META;
// Keep the original municipality and airport identity intact. Extra fields
// are positive served-city evidence only, not interchangeable stations.
export function enrichAirportRecords(records,data){
  const index=new Map((data?.airports||[]).map(r=>[r[0],r]));
  return records.map(r=>{
    const m=index.get(r[0]);
    if(r[4]!=='airport'||!m||m[1]!==r[2]||![r[5],r[6],m[5],m[6]].every(Number.isFinite)||airportDistanceKm(r,[null,null,null,null,null,m[5],m[6]])>25)return r;
    return [...r.slice(0,7),r[7]||m[4]||null,m[2]||null,m[3]||null];
  });
}
export const LOCATION_RECORDS = enrichAirportRecords(AIRPORT_RECORDS,METRO_AIRPORT_DATA);
export function airportDistanceKm(a,b){
  if(![a?.[5],a?.[6],b?.[5],b?.[6]].every(Number.isFinite))return Infinity;
  const rad=x=>x*Math.PI/180;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,Math.sin(rad(b[5]-a[5])/2)**2+Math.cos(rad(a[5]))*Math.cos(rad(b[5]))*Math.sin(rad(b[6]-a[6])/2)**2)));
}
export function baseMunicipality(row){return String(row?.[1]||'').split(/[, (]*\(|,/)[0].trim();}
function metroNames(row){return [fold(baseMunicipality(row)),fold(row?.[8])].filter(Boolean);}
export function sameMetroArea(a,b){
  return a?.[4]==='airport'&&b?.[4]==='airport'&&a[2]===b[2]&&
    (a[9]&&a[9]===b[9]||metroNames(a).some(n=>metroNames(b).includes(n)))&&
    (fold(a[1])===fold(b[1])||airportDistanceKm(a,b)<=100);
}
export function fold(text) {
  return String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/[^a-z0-9]+/g,' ').trim();
}
const names = new Intl.DisplayNames(['en'],{type:'region'});
export function countryName(code) {
  try {return names.of(code);} catch {return code;}
}
export function countryCode(name, records=LOCATION_RECORDS) {
  const match = fold(name);
  if (!match) return null;
  for (const code of new Set(records.map(r=>r[2]))) {
    if (fold(code)===match || fold(countryName(code))===match) return code;
  }
  return null;
}
// City aliases are indexed separately from airport codes/names. Prefer a
// metro record, then known airport size; use the name as a fallback only.
// Airport size is evidence from the directory. The international-name
// heuristic is only a fallback, not a passenger-volume or service ranking.
function airportSize(row) {
  return {large_airport:30,medium_airport:20,small_airport:10}[row[7]]??null;
}
function fallbackCityRank(row) {
  if(row[4]==='metro') return 100;
  return (airportSize(row)??15)+(/\binternational\b/i.test(row[3]||'')?2:0);
}
// Prefer a published international gateway (countries, then destinations,
// then departures). Counts are not passenger volumes. Explicit airport codes
// and metro records retain precedence. Missing stats never prove no service.
function defaultNetwork(records){return records===LOCATION_RECORDS?flightNetwork:emptyFlightNetwork;}
function compareActivity(a,b){return b.countries-a.countries||b.destinations-a.destinations||b.departures-a.departures||b.airlines-a.airlines;}
export function compareCityAirports(a,b,network=flightNetwork){
  if(a[4]==='metro'||b[4]==='metro')return fallbackCityRank(b)-fallbackCityRank(a);
  const x=network.stats(a),y=network.stats(b);
  if(x&&y)return compareActivity(x,y)||fallbackCityRank(b)-fallbackCityRank(a);
  // Prefer known active service over an unmeasured airport, but keep the
  // ambiguity notice when coverage is incomplete.
  if(x&&(x.countries>0||x.departures>0||x.destinations>0||x.airlines>0))return -1;
  if(y&&(y.countries>0||y.departures>0||y.destinations>0||y.airlines>0))return 1;
  return fallbackCityRank(b)-fallbackCityRank(a);
}
// The trip review exposes ambiguity rather than asserting a city has a
// known primary airport when the directory cannot establish that.
export function cityAirportChoiceNotice(text,code,{records=LOCATION_RECORDS,network=defaultNetwork(records)}={}) {
  const selected=records.find(row=>row[0]===code);
  if(!selected||selected[4]!=='airport')return null;
  const candidates=records.filter(row=>sameMetroArea(row,selected));
  if(candidates.length<2)return null;
  const request=` ${fold(text)} `;
  if(request.includes(` ${fold(code)} `)||request.includes(` ${fold(selected[3])} `))return null;
  const measured=candidates.every(row=>network.stats(row));
  if(measured){
    const byActivity=[...candidates].sort((a,b)=>compareActivity(network.stats(a),network.stats(b)));
    if(byActivity[0][0]===code&&compareActivity(network.stats(byActivity[0]),network.stats(byActivity[1]))<0)return null;
  }
  const ranked=candidates.filter(row=>airportSize(row)!==null).sort((a,b)=>airportSize(b)-airportSize(a));
  if(!candidates.some(row=>network.stats(row))&&ranked.length===candidates.length&&airportSize(ranked[0])>airportSize(ranked[1])&&ranked[0][0]===code)return null;
  return `Multiple airports serve ${selected[8]||baseMunicipality(selected)} (${candidates.map(row=>row[0]).sort().join(', ')}). Check the selected airport (${code}); available data does not establish a unique preferred gateway.`;
}
function cityAliases(row) {
  const city=fold(row[1]);
  const out=[city,...metroNames(row),fold(row[9])].filter(Boolean);
  for(const name of [...out])if(name.length>3&&!name.endsWith(' city'))out.push(name+' city');
  // Common colloquial aliases that cannot be inferred from a municipality.
  if(city==='new york' && row[2]==='US') out.push('nyc');
  return [...new Set(out)];
}
// Preserve existing cross-country disambiguation; airport size is only a
// comparison between airports serving the same city in the same country.
function bestCity(rows,network){
  if(!rows.length)return undefined;
  return rows.filter(row=>row[2]===rows[0][2]).sort((a,b)=>compareCityAirports(a,b,network)||a[0].localeCompare(b[0]))[0];
}
export function airportDirectory(records=LOCATION_RECORDS) {
  return Object.fromEntries(records.map(([code,city,country,label])=>[code,label||city]));
}
// Resolve by real IATA code, municipality, or airport label. Country disambiguates
// same-name cities. Do not use a model's asserted airport code without matching data.
export function resolveLocation(query,{country=null,records=LOCATION_RECORDS,network=defaultNetwork(records)}={}) {
  const requested = fold(query);
  if (!requested || String(query).length>120) return null;
  const countryFilter = country ? countryCode(country,records) : null;
  const matches = records.filter(r=>!countryFilter || r[2]===countryFilter);
  const byCode = matches.find(r=>fold(r[0])===requested);
  const byCity = matches.filter(r=>cityAliases(r).includes(requested));
  const byName = matches.filter(r=>fold(r[3])===requested);
  const byAirportPrefix = matches.filter(r=>fold(r[3]).startsWith(requested+' '));
  const candidate = byCode || byName[0] || bestCity(byCity,network) || bestCity(byAirportPrefix,network);
  if (!candidate) return null;
  return {code:candidate[0],city:candidate[1],country:candidate[2],label:candidate[3],kind:candidate[4]};
}
// When Groq supplies a real airport code, distinguish an airport merely
// existing in the directory from that airport being grounded in the request.
// This intentionally uses the user's wording, not a list of favorite places.
export function locationMentionedInText(text, code, {records=LOCATION_RECORDS}={}) {
  const place=records.find(r=>r[0]===code);
  if(!place) return null;
  const haystack=` ${fold(text)} `;
  const label=String(place[3]||'');
  const shortLabel=label.replace(/\s+(?:(?:international|regional|city|municipal)\s+)?(?:airport|aeropuerto|aerodrome|airfield)\s*$/i,'');
  const names=[place[0],place[1],label,shortLabel,...cityAliases(place)];
  for(const name of names) {
    const normalized=fold(name);
    if(normalized.length<3 || normalized==='airport') continue;
    if(haystack.includes(` ${normalized} `)) return name;
  }
  return null;
}

export function resolveSuggestedDestination(item,{region='',records=LOCATION_RECORDS}={}) {
  if (!item || typeof item.city!=='string' || typeof item.country!=='string') return null;
  const regionCode=countryCode(region,records);
  const declaredCountry=countryCode(item.country,records);
  if (!declaredCountry || (regionCode && declaredCountry!==regionCode)) return null;
  let found=resolveLocation(item.city,{country:item.country,records});
  if (!found && typeof item.code==='string') {
    const fromCode=resolveLocation(item.code,{country:item.country,records});
    // The directory verifies the airport and country. If the suggested city
    // name differs from the airport municipality, prefer directory metadata.
    if (fromCode) found=fromCode;
  }
  if (!found) return null;
  return {code:found.code,city:found.city,country:countryName(found.country),airportName:found.label,verifiedCode:true};
}

// Primary-destination evidence must come from the traveler's words. Groq may
// return an unrelated *real* airport, which passing directory validation alone
// cannot catch. This small, cached alias index resolves only locations explicitly
// following destination phrases (not arbitrary airport names elsewhere in text).
const preferredAliases=new WeakMap();
function preferredIndex(records) {
  const cached=preferredAliases.get(records);
  if(cached) return cached;
  const aliases=new Map();
  const add=(name,row,rank)=>{
    const key=fold(name);
    if(!key) return;
    const entries=aliases.get(key)||[];
    if(!entries.some(entry=>entry.row===row && entry.rank===rank)) entries.push({row,rank});
    aliases.set(key,entries);
  };
  for(const row of records) {
    add(row[0],row,150); // exact IATA code
    add(row[1],row,110); // municipality
    for(const alias of cityAliases(row)) if(alias!==fold(row[1])) add(alias,row,110);
    add(row[3],row,140); // exact airport name
    // "La Palma" should match "La Palma Airport" without a country-specific
    // list. Generic airport suffixes also work for arbitrary other places.
    const shortName=String(row[3]||'').replace(/\s+(?:(?:international|regional|city|municipal)\s+)?(?:airport|aeropuerto|aerodrome|airfield)\s*$/i,'');
    if(shortName!==row[3]) add(shortName,row,130);
  }
  preferredAliases.set(records,aliases);
  return aliases;
}

const PRIMARY_PATTERNS=Object.freeze([
  {rank:118,pattern:/\b(?:maximi[sz](?:e|ing)|optimi[sz](?:e|ing))\s+(?:(?:my|our|the)\s+)?time\s+(?:in|on|at)\s+/gi},
  {rank:120,pattern:/\b(?:primary|main|vacation)\s+destination\s*(?:(?:is|:|of)\s*)?/gi},
  {rank:115,pattern:/\b(?:spend(?:ing)?|stay(?:ing)?)\s+(?:(?:as\s+much|the\s+most|most|maximum|more)\s+time\s+(?:as\s+possible\s+)?)?(?:in|on|at)\s+/gi},
  {rank:105,pattern:/\b(?:preferably|especially|ideally)\s+(?:in\s+|on\s+)?/gi},
  {rank:100,pattern:/\b(?:want|wish|plan|hope|like)\s+to\s+(?:go|travel|fly)\s+to\s+/gi},
  {rank:100,pattern:/\b(?:want|wish|plan|hope|like)\s+to\s+(?:visit|explore|see)\s+/gi},
  {rank:100,pattern:/\b(?:trip|vacation|holiday|weekend|break)\s+(?:to|in|on|at)\s+/gi},
  {rank:98,pattern:/\b(?:head(?:ed|ing)?|off)\s+to\s+/gi},
  {rank:95,pattern:/\b(?:spend(?:ing)?|stay(?:ing)?)\s+(?:a\s+)?(?:few\s+)?(?:days?|weeks?|nights?)\s+(?:in|on|at)\s+/gi},
  {rank:90,pattern:/\b(?:go(?:ing)?|travel(?:ing|ling)?|fly(?:ing)?)\s+to\s+/gi},
  {rank:85,pattern:/\b(?:visit(?:ing)?|explor(?:e|ing)|vacation(?:ing)?)\s+(?:(?:in|on|at)\s+)?/gi}
]);

function adjacentAirportCode(prefix,wordCount,records){
  const tokens=[...prefix.matchAll(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu)];
  const end=tokens[wordCount-1];
  if(!end)return null;
  const tail=prefix.slice(end.index+end[0].length);
  const parenthesized=tail.match(/^\s*\(([A-Za-z]{3})\)/)?.[1]?.toUpperCase();
  if(parenthesized)return records.find(row=>row[0]===parenthesized)||null;
  const bare=tail.match(/^\s+([A-Z]{3})\b/)?.[1];
  // An unparenthesized code must identify the same named city; an ordinary
  // uppercase word elsewhere in a sentence must not change the endpoint.
  const city=fold(tokens.slice(0,wordCount).map(t=>t[0]).join(' '));
  if(bare){const row=records.find(row=>row[0]===bare&&cityAliases(row).includes(city));if(row)return row;}
  // A positive, local airport qualifier belongs to the preceding city, not
  // another endpoint later in the request. Require a verified airport code
  // or an airport name, and never interpret 'avoid' as a positive lock.
  const qualifier=tail.match(/^\s+(?:using|specifically(?:\s+(?:using|at))?|at)\s+(?:the\s+)?([^,;.!?]{1,85})/i)?.[1];
  if(!qualifier)return null;
  const code=qualifier.match(/^([A-Z]{3})\b|^([\p{L}\p{N} .’'()-]{1,65}?)\s*\(([A-Za-z]{3})\)/u);
  const explicitCode=code?.[1]||code?.[3]?.toUpperCase();
  if(explicitCode){
    const row=records.find(r=>r[0]===explicitCode&&r[4]==='airport');
    if(row&&cityAliases(row).includes(city))return row;
    // A city may be absent from the served-city metadata; a named airport
    // plus its code still provides explicit positive evidence.
    if(row&&code?.[2]&&fold(code[2]).includes('airport')){
      const words=fold(code[2]).split(' ').filter(w=>!['airport','international','regional','city','municipal'].includes(w));
      const label=` ${fold(row[3])} `;
      if(words.length&&words.every(w=>label.includes(` ${w} `)))return row;
    }
  }
  const name=fold(qualifier);
  const exact=records.find(r=>r[4]==='airport'&&cityAliases(r).includes(city)&&name===fold(r[3]));
  if(exact)return exact;
  // Match a distinctive named airport such as 'Haneda Airport' against
  // the full airport label, without selecting a generic 'city airport'.
  if(!/ airport$/.test(name))return null;
  const distinctive=name.replace(/ airport$/,'').replace(/ international$/,'');
  if(distinctive.length<4||distinctive===city)return null;
  const candidates=records.filter(r=>r[4]==='airport'&&cityAliases(r).includes(city)&&` ${fold(r[3])} `.includes(` ${distinctive} `));
  return candidates.length===1?candidates[0]:null;
}
function preferredAfter(text,index,preferredCountry,records,network) {
  // Match the LONGEST complete location prefix after a destination phrase.
  // A generic request such as "visit any island" cannot invent an airport.
  const prefix=String(text).slice(0,130).split(/[,;.!?\n]/,1)[0].trimStart();
  const words=(prefix.match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu)||[]).slice(0,9);
  for(let n=words.length;n>=1;n--) {
    const value=words.slice(0,n).join(' ');
    const matches=index.get(fold(value));
    if(!matches) continue;
    const sorted=[...matches].sort((a,b)=>
      (b.rank+(preferredCountry&&b.row[2]===preferredCountry?25:0))-
      (a.rank+(preferredCountry&&a.row[2]===preferredCountry?25:0)) ||
      (a.row[2]===b.row[2]?compareCityAirports(a.row,b.row,network):0) || a.row[0].localeCompare(b.row[0]));
    const explicit=adjacentAirportCode(prefix,n,records);
    const row=explicit||sorted[0].row;
    return {code:row[0],name:value,country:row[2],cityScoped:!explicit&&isCityWording(value,row),intendedCity:matchedCityName(value,sorted[0].row)};
  }
  return null;
}

export function findExplicitPreferred(text,{records=LOCATION_RECORDS,country=null,network=defaultNetwork(records)}={}) {
  const request=String(text??'');
  const index=preferredIndex(records);
  const preferredCountry=country ? countryCode(country,records) : null;
  const found=[];
  for(const {pattern,rank} of PRIMARY_PATTERNS) {
    const matcher=new RegExp(pattern.source,pattern.flags);
    for(const match of request.matchAll(matcher)) {
      const name=preferredAfter(request.slice(match.index+match[0].length),index,preferredCountry,records,network);
      if(name) found.push({...name,rank,offset:match.index,
        evidence:request.slice(match.index,match.index+match[0].length)+name.name});
    }
  }
  // Clear prioritization: "primary destination" and time-spent phrases beat
  // incidental references to places the traveler may connect through.
  found.sort((a,b)=>b.rank-a.rank || a.offset-b.offset);
  return found[0]||null;
}

// Identify city names from the text FOLLOWING travel phrases, rather than
// compiling and evaluating a regex for every airport/city in the directory.
// The old approach was O(number of airports x regex compilation) per request.
const ENDPOINT_PATTERNS = Object.freeze({
  both: /\b(?:start(?:ing)?|leav(?:e|ing))\s+and\s+(?:end(?:ing)?|return(?:ing)?)\s+(?:in|at|from|to)\s+/gi,
  origin: /\b(?:start(?:ing)?|leav(?:e|ing)|depart(?:ing)?|from)\s+(?:(?:in|at|from)\s+)?/gi,
  destination: /\b(?:end(?:ing)?|finish(?:ing)?|arriv(?:e|ing)|return(?:ing)?|get\s+back|be\s+back)\s+(?:(?:in|at|to)\s+)?/gi
});

// Cache name lookups once per directory. This also avoids scanning every record
// for each candidate word prefix. WeakMap allows test directories to be freed.
const endpointAliases=new WeakMap();
function endpointIndex(records,network){
  const cacheable=network===defaultNetwork(records);
  const cached=cacheable&&endpointAliases.get(records);
  if(cached) return cached;
  const aliases=new Map();
  const ranked=new Map();
  for(const row of records){
    for(const [value,rank] of [[row[0],4],[row[3],3],[row[1],2],...cityAliases(row).filter(v=>v!==fold(row[1])).map(v=>[v,2])]){
      const key=fold(value);
      const previous=ranked.get(key);
      if(key && (!previous||rank>previous.rank||(rank===previous.rank&&row[2]===previous.row[2]&&compareCityAirports(row,previous.row,network)<0))) {
        aliases.set(key,row[0]);ranked.set(key,{rank,row});
      }
    }
  }
  if(cacheable)endpointAliases.set(records,aliases);
  return aliases;
}

function isCityWording(value,row){
  const name=fold(value);
  return cityAliases(row).includes(name)&&name!==fold(row[0])&&name!==fold(row[3]);
}
function matchedCityName(value,row){
  if(!row||!isCityWording(value,row))return null;
  const key=fold(value);
  // Prefer the actual named city over the airport's physical municipality.
  return [row[8],baseMunicipality(row),row[1]].find(name=>name&&fold(name)===key)||value;
}
// Only current, verified request evidence can label a reviewed trip city.
export function reviewedTripLocations(text,plan,{records=LOCATION_RECORDS,network=defaultNetwork(records)}={}){
  const endpoints=findExplicitEndpoints(text,{records,network,details:true});
  const a=records.find(r=>r[0]===plan.origin),b=records.find(r=>r[0]===plan.destination);
  const preferred=findExplicitPreferred(text,{records,network,country:a&&b&&a[2]===b[2]?a[2]:null});
  const intendedCities={},lockedAirports={};
  for(const [field,hit] of Object.entries({...endpoints,preferred})){
    if(!hit)continue;
    const row=records.find(r=>r[0]===plan[field]),named=records.find(r=>r[0]===hit.code);
    if(!row||!named)continue;
    if(hit.intendedCity&&(row[0]===named[0]||(hit.cityScoped&&sameMetroArea(row,named))))intendedCities[field]=hit.intendedCity;
    if(!hit.cityScoped&&row[4]==='airport'&&row[0]===named[0])lockedAirports[field]=row[0];
  }
  return {intendedCities,lockedAirports};
}
export function reviewedTripCities(text,plan,opts){return reviewedTripLocations(text,plan,opts).intendedCities;}
function leadingLocation(text, records,network) {
  // A maximum of eight leading words is ample for normal city/airport names.
  // Do not search beyond punctuation: this avoids mistaking unrelated cities
  // later in the description for the value of an endpoint phrase.
  const prefix=String(text).slice(0,110).split(/[,;.!?\n]/,1)[0].trimStart();
  const words=(prefix.match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu)||[]).slice(0,8);
  const index=endpointIndex(records,network);
  for(let n=words.length;n>=1;n--){
    const found=index.get(fold(words.slice(0,n).join(' ')));
    if(found){
      const explicit=adjacentAirportCode(prefix,n,records);
      const row=explicit||records.find(r=>r[0]===found);
      const name=words.slice(0,n).join(' ');
      return {code:row[0],name,country:row[2],cityScoped:!explicit&&isCityWording(name,row),intendedCity:matchedCityName(name,records.find(r=>r[0]===found))};
    }
  }
  return null;
}

function firstEndpoint(text,pattern,records,network){
  // RegExp objects have a mutable lastIndex; create a fresh matcher per call.
  const matcher=new RegExp(pattern.source,pattern.flags);
  for(const match of text.matchAll(matcher)) {
    const code=leadingLocation(text.slice(match.index+match[0].length),records,network);
    if(code) return code;
  }
  return null;
}

export function findExplicitEndpoints(text,{records=LOCATION_RECORDS,network=defaultNetwork(records),details=false}={}) {
  const request=String(text??'');
  const both=firstEndpoint(request,ENDPOINT_PATTERNS.both,records,network);
  const origin=both||firstEndpoint(request,ENDPOINT_PATTERNS.origin,records,network);
  const destination=both||firstEndpoint(request,ENDPOINT_PATTERNS.destination,records,network);
  return details?{origin,destination}:{origin:origin?.code||null,destination:destination?.code||null};
}
