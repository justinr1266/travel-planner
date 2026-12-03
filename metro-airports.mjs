// City-level alternative airports are conservative: shared municipality or published served-city/metro evidence, same
// country, nearby coordinates, and published active-service or size evidence.
// Proximity alone cannot establish metropolitan membership. A missing edge
// never proves no flight exists. No airport/city-specific overrides.
import {LOCATION_RECORDS,fold,findExplicitEndpoints,findExplicitPreferred,compareCityAirports,sameMetroArea,baseMunicipality,airportDistanceKm} from './location-resolver.mjs';
import {flightNetwork,emptyFlightNetwork} from './flight-network.mjs';
const FIELDS=['origin','preferred','destination'];
export const MAX_METRO_DISTANCE_KM=100;
export const MAX_METRO_ALTERNATIVES=3;
function group(row,records){return records.filter(r=>sameMetroArea(r,row));}
function hasService(row,network){const s=network.stats(row);return s? s.departures>0||s.destinations>0||s.countries>0 : ['large_airport','medium_airport'].includes(row[7]);}
// Only expand fields grounded in a city phrase from the current interpreted
// request. Changed form values and airport-name/code requests remain fixed.
export function reviewedCityScopes(request,plan,{records=LOCATION_RECORDS,network=records===LOCATION_RECORDS?flightNetwork:emptyFlightNetwork}={}){
  const endpoints=findExplicitEndpoints(request,{records,network,details:true});
  const a=records.find(r=>r[0]===plan.origin),b=records.find(r=>r[0]===plan.destination);
  const preferred=findExplicitPreferred(request,{records,network,country:a&&b&&a[2]===b[2]?a[2]:null});
  const matches={...endpoints,preferred};
  const text=` ${fold(request)} `;
  const explicitCodes=new Set(String(request).match(/\b[A-Z]{3}\b/g)||[]);
  return FIELDS.filter(field=>{
    const hit=matches[field],row=records.find(r=>r[0]===plan[field]);
    if(!hit?.cityScoped||hit.code!==plan[field]||row?.[4]!=='airport')return false;
    // A named airport elsewhere (e.g. "only BKK" or "avoid DMK") is
    // enough reason not to broaden this city's endpoints automatically.
    return !group(row,records).some(r=>{
      const label=fold(r[3]);
      const short=fold(String(r[3]||'').replace(/\s+(?:(?:international|regional|city|municipal)\s+)?(?:airport|aeropuerto|aerodrome|airfield)\s*$/i,''));
      return explicitCodes.has(r[0])||(label&&label!==fold(r[1])&&text.includes(` ${label} `))||
        (short.length>=4&&short!==fold(r[1])&&text.includes(` ${short} `));
    });
  });
}
// At most one alternative per field. Direct published links to the adjacent
// trip endpoint(s) outrank generic traffic counts; missing links aren't exclusions.
export function discoverMetroAlternatives(plan,scopes,{records=LOCATION_RECORDS,network=records===LOCATION_RECORDS?flightNetwork:emptyFlightNetwork}={}){
  if(!plan.preferred)return [];
  const result=[];
  for(const field of FIELDS){
    if(!scopes?.includes(field))continue;
    const selected=records.find(r=>r[0]===plan[field]);
    if(selected?.[4]!=='airport')continue;
    const score=r=>Number(field!=='origin'&&network.has(field==='preferred'?plan.origin:plan.preferred,r[0]))+
      Number(field!=='destination'&&network.has(r[0],field==='preferred'?plan.destination:plan.preferred));
    const alt=group(selected,records).filter(r=>r[0]!==selected[0]&&!FIELDS.some(f=>f!==field&&plan[f]===r[0])&&airportDistanceKm(selected,r)<=MAX_METRO_DISTANCE_KM&&hasService(r,network))
      .sort((a,b)=>score(b)-score(a)||compareCityAirports(a,b,network)||airportDistanceKm(selected,a)-airportDistanceKm(selected,b)||a[0].localeCompare(b[0]))[0];
    if(alt)result.push({field,from:selected[0],to:alt[0],city:selected[8]||baseMunicipality(selected)});
  }
  return result.slice(0,MAX_METRO_ALTERNATIVES);
}
