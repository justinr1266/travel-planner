// City-level rail discovery: the airport catalog is a geographic proxy, not
// the traveler's physical starting point. GTFS is corridor evidence only.
import {LOCATION_RECORDS,countryName,fold,baseMunicipality,sameMetroArea} from './location-resolver.mjs';
import {airportLandmass} from './airport-landmass.mjs';
import {legKey} from './core.mjs';
import {chooseDiverseRoutes} from './route-quality.mjs';
import {expandRoutesWithGround} from './ground-routes.mjs';

export function distanceKm(a,b){
  if(![a?.[5],a?.[6],b?.[5],b?.[6]].every(Number.isFinite))return Infinity;
  const rad=x=>x*Math.PI/180;
  const dlat=rad(b[5]-a[5]),dlon=rad(b[6]-a[6]);
  const h=Math.sin(dlat/2)**2+Math.cos(rad(a[5]))*Math.cos(rad(b[5]))*Math.sin(dlon/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,h)));
}
export function geographicStatus(a,b,land=airportLandmass){
  if(!a||!b||!Object.hasOwn(land,a[0])||!Object.hasOwn(land,b[0]))return 'unknown';
  return land[a[0]]===land[b[0]]?'same_landmass':'water_crossing';
}
function cityName(row){return baseMunicipality(row);}
function cityEndpoint(row,intendedCity){
  const city=intendedCity||cityName(row),country=row[2];
  if(!city||!country)return null;
  return {kind:'city',id:`city:${country}:${encodeURIComponent(fold(city))}`,label:city,
    searchName:`${city}, ${countryName(country)}`,city,country,airportCode:row[0]};
}
function airportEndpoint(row){
  return {kind:'airport',id:row[0],label:row[3],searchName:`${row[3]}, ${countryName(row[2])}`,
    city:cityName(row),country:row[2],airportCode:row[0]};
}
function leg(from,to,mode,date,extra={}){
  const out={from:from.id,to:to.id,fromLabel:from.label,toLabel:to.label,fromKind:from.kind,toKind:to.kind,
    mode,date,verifiedSchedule:false,...extra};
  out.key=legKey(out);return out;
}
function signature(route){return route.legs.map(l=>l.key||legKey(l)).join('~');}
function cityRoute(base,i,edge,records,{viaFlight=null,directTripCorridor=false}={}){
  const byCode=records instanceof Map?records:new Map(records.map(r=>[r[0],r]));
  const a=byCode.get(edge.fromAirport),b=byCode.get(edge.toAirport);
  if(!a||!b)return null;
  // Do not replace a required flight airport with a city-level rail leg.
  const locks=base.lockedAirports||{};
  if((i===0&&locks.origin)||edge.fromAirport===locks.preferred||edge.toAirport===locks.preferred||
    (!viaFlight&&i===base.legs.length-1&&locks.destination))return null;
  const cityA=cityEndpoint(a,base.intendedCities?.[a[0]]),cityB=cityEndpoint(b,base.intendedCities?.[b[0]]);
  if(!cityA||!cityB||cityA.id===cityB.id)return null;
  const current=base.legs[i],before=base.legs[i-1],after=viaFlight||base.legs[i+1];
  const airportA=airportEndpoint(a),airportB=airportEndpoint(b);
  const from=cityA,to=cityB;
  // The city itinerary does not claim a station, transfer, or complete airport
  // journey. Transfers are separate and unpriced until actually researched.
  const segment=[];
  const transfer=(x,y,date)=>leg(x,y,'transfer',date,{evidence:'transfer_needed',verificationNote:'Actual station/local transfer and duration are unresolved; verify separately.'});
  const stay=base.primaryStay?.destination;
  const atStayFrom=edge.fromAirport===stay,atStayTo=edge.toAirport===stay;
  if(before?.to===edge.fromAirport&&!atStayFrom&&from.kind==='city')segment.push(transfer(airportA,cityA,before.date));
  segment.push(leg(from,to,'train',current.date,{evidence:'rail_search_pending',researchEndpoints:{from,to},
    corridorEvidence:edge.kind,directTripCorridor,sourceName:edge.source||'',sourceUrl:edge.sourceUrl||''}));
  if(after?.from===edge.toAirport&&!atStayTo&&to.kind==='city')segment.push(transfer(cityB,airportB,after.date));
  const legs=[...base.legs.slice(0,i),...segment,...(viaFlight?[viaFlight]:[]),...base.legs.slice(i+1)];
  const places={...base.places};for(const l of legs){if(l.fromLabel)places[l.from]=l.fromLabel;if(l.toLabel)places[l.to]=l.toLabel;}
  // A rail substitution invalidates the original all-flight pattern evidence.
  const {flightNetworkEvidence: _flightEvidence,...baseWithoutFlightEvidence}=base;
  return {...baseWithoutFlightEvidence,id:`hybrid-${base.id}-${i}-${edge.fromAirport}-${edge.toAirport}-city`,
    cityStay:atStayFrom||atStayTo||!!base.cityStay,
    name:`${base.name} · rail search ${from.label}–${to.label}`,
    details:'Unresearched rail possibility; Omio must identify the actual stations, times and fare.',legs,places,
    networkEvidence:{kind:edge.kind,dateVerified:false,corridorDated:!!edge.dateVerified,
      groundKey:`rail|${cityA.id}|${cityB.id}`,toAirport:edge.toAirport,directTripCorridor,
      source:edge.source||'Geographic screening',sourceUrl:edge.sourceUrl||'',attribution:edge.attribution||''},
    warnings:[...(base.warnings||[]),'Rail candidate is not a verified journey. Actual stations and times must be researched.',
      'Any separate airport transfer remains unpriced and unverified; confirm the actual station and local transfer.']};
}

// Prioritize existing flight corridors, then GTFS-evidenced new hubs, then a
// bounded set of nearby airports. A same-landmass result is NOT proof of service.
export function discoverRailPairs(plan,flightRoutes,gtfsEdges=[],{records=LOCATION_RECORDS,land=airportLandmass,maxKm=1000,maxNearby=4}={}){
  const byCode=new Map(records.map(r=>[r[0],r]));
  const pairs=new Map(),key=(a,b)=>`${a}|${b}`;
  const add=e=>{
    const a=byCode.get(e.fromAirport),b=byCode.get(e.toAirport);
    if(!a||!b||sameMetroArea(a,b)||cityEndpoint(a)?.id===cityEndpoint(b)?.id)return;
    const k=key(e.fromAirport,e.toAirport),old=pairs.get(k);
    if(!old||e.kind==='gtfs_corridor'&&old.kind!=='gtfs_corridor')pairs.set(k,e);
  };
  for(const edge of gtfsEdges||[])if(edge.mode==='train')add({...edge,kind:'gtfs_corridor'});
  const plausible=(a,b)=>!sameMetroArea(a,b)&&geographicStatus(a,b,land)==='same_landmass'&&distanceKm(a,b)<=maxKm;
  for(const r of flightRoutes)for(const l of r.legs||[]){
    if(l.mode!=='flight')continue;
    const a=byCode.get(l.from),b=byCode.get(l.to);
    if(plausible(a,b))add({fromAirport:l.from,toAirport:l.to,kind:'geographic_plausibility'});
  }
  if(plan.max_connections!==0&&plan.origin&&plan.preferred){
    const a=byCode.get(plan.origin),target=byCode.get(plan.preferred);
    const candidates=records.filter(b=>b[4]==='airport'&&![plan.origin,plan.preferred].includes(b[0])&&
      plausible(a,b)&&distanceKm(a,b)>=80&&!pairs.has(key(plan.origin,b[0])))
      .sort((x,y)=>{
        // Heuristic only: avoid large detours and favor directory names that
        // suggest international airports. Actual flights still require research.
        const score=b=>distanceKm(a,b)+.6*distanceKm(b,target)-(/international/i.test(b[3])?120:0);
        return score(x)-score(y)||x[0].localeCompare(y[0]);
      });
    const cities=new Set();
    for(const b of candidates){const c=cityEndpoint(b)?.id;if(!c||cities.has(c))continue;
      cities.add(c);add({fromAirport:plan.origin,toAirport:b[0],kind:'geographic_plausibility'});
      if(cities.size>=maxNearby)break;
    }
  }
  return [...pairs.values()];
}
export function expandHybridGround(plan,flightRoutes,gtfsEdges=[],opts={}){
  if(!flightRoutes?.length)return [];
  const {records=LOCATION_RECORDS,maxRoutes=5,bufferMinutes=180}=opts;
  const byCode=new Map(records.map(r=>[r[0],r]));
  const candidates=[],seen=new Set(flightRoutes.map(signature));
  function push(r){if(!r)return;const s=signature(r);if(!seen.has(s)){seen.add(s);candidates.push(r);}}
  // Preserve existing non-rail GTFS behavior until those importers are built.
  for(const r of expandRoutesWithGround(plan,flightRoutes,gtfsEdges.filter(e=>e.mode!=='train'),{maxRoutes,bufferMinutes}))if(r.networkEvidence){
    const locks=r.lockedAirports||{};
    if(locks.origin&&(r.legs[0].from!==locks.origin||r.legs[0].mode!=='flight'))continue;
    if(locks.destination&&(r.legs.at(-1).to!==locks.destination||r.legs.at(-1).mode!=='flight'))continue;
    if(locks.preferred&&(!r.legs.some(l=>l.to===locks.preferred&&l.mode==='flight')||!r.legs.some(l=>l.from===locks.preferred&&l.mode==='flight')))continue;
    push(r);
  }
  const pairs=discoverRailPairs(plan,flightRoutes,gtfsEdges,opts);
  // Complete the four direct mode combinations using the same two city-pair
  // searches. No extra provider tasks, airport combinations or speculative hubs.
  const direct=flightRoutes.find(r=>r.legs.length===2&&r.legs.every(l=>l.mode==='flight')&&r.primaryStay?.destination===r.legs[0].to&&r.legs[0].to===r.legs[1].from);
  if(direct){
    const edges=direct.legs.map(l=>pairs.find(e=>e.fromAirport===l.from&&e.toAirport===l.to));
    if(edges.every(Boolean)){
      const variants=edges.map((e,i)=>cityRoute(direct,i,e,byCode,{directTripCorridor:true}));
      if(variants.every(r=>r&&r.legs.length===2)){
        const outbound=variants[0].legs[0],inbound=variants[1].legs[1];
        const evidence=variants.map(r=>r.networkEvidence);
        const {flightNetworkEvidence:_unused,...base}=direct;
        const both={...base,id:`rail-both-${direct.id}`,name:`${direct.name} · train both ways`,cityStay:true,
          legs:[outbound,inbound],places:{...variants[0].places,...variants[1].places},
          details:'Two independently researched city rail journeys; actual stations, schedules and fares require verification.',
          networkEvidence:{kind:evidence.every(e=>e.kind==='gtfs_corridor')?'gtfs_corridor':'geographic_plausibility',dateVerified:false,
            directTripCorridor:true,completeDirectModes:true,groundKey:evidence.map(e=>e.groundKey).join('~'),corridors:evidence},
          warnings:[...base.warnings||[],'Rail fares are indicative; destination terminal-to-city travel is not included.']};
        for(const r of variants)push({...r,networkEvidence:{...r.networkEvidence,completeDirectModes:true}});
        push(both);
      }
    }
  }
  for(const edge of pairs){
    for(const base of flightRoutes){
      for(let i=0;i<base.legs.length;i++){
        const l=base.legs[i];if(l.mode!=='flight'||l.from!==edge.fromAirport||l.to!==edge.toAirport)continue;
        const directTripCorridor=base.legs.length===2;
        push(cityRoute(base,i,edge,byCode,{directTripCorridor}));
      }
      const first=base.legs[0];
      if(plan.max_connections===0||first?.mode!=='flight'||first.from!==plan.origin||first.to!==plan.preferred||edge.fromAirport!==plan.origin||[plan.origin,plan.preferred].includes(edge.toAirport))continue;
      const hub=byCode.get(edge.toAirport),vac=byCode.get(first.to);if(!hub||!vac)continue;
      const viaFlight=leg(airportEndpoint(hub),airportEndpoint(vac),'flight',first.date);
      push(cityRoute(base,0,edge,byCode,{viaFlight}));
    }
    if(candidates.length>=70)break;
  }
  return chooseDiverseRoutes(flightRoutes,candidates,{maxRoutes,final:plan.destination,bufferMinutes});
}
