// Offline hypotheses for regional feeder flights, not a flight network.
import {LOCATION_RECORDS} from './location-resolver.mjs';
import {airportLandmass} from './airport-landmass.mjs';

export function airportDistanceKm(a,b){
  if(![a?.[5],a?.[6],b?.[5],b?.[6]].every(Number.isFinite))return Infinity;
  const rad=x=>x*Math.PI/180;
  const h=Math.sin(rad(b[5]-a[5])/2)**2+Math.cos(rad(a[5]))*Math.cos(rad(b[5]))*Math.sin(rad(b[6]-a[6])/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,h)));
}
const sizeRank=row=>({small_airport:1,medium_airport:2,large_airport:3}[row?.[7]]??0);
const priorityRank={high:2,moderate:1,low:0};

// Size is an airport-directory classification, NOT passenger volume or proof
// of scheduled nonstop service. Missing land polygons are unknown, not islands.
// Prefer a gateway at least as substantial as the destination. Without size
// metadata, the old directory can still suggest geographically plausible hubs,
// but long mainland-to-mainland detours get no automatic regional reservation.
export function regionalPriority({hubSize,targetSize,direct,feeder,detour,sameCountry,sharedLandmass,separateLandmass,targetLandmassAirports=0}){
  if(hubSize&&targetSize&&hubSize<targetSize)return 'low';
  const efficient=feeder<=420&&detour<=180;
  if(targetSize===3){
    return hubSize===3&&efficient&&(separateLandmass||(direct<1500&&sameCountry&&!sharedLandmass))?'moderate':'low';
  }
  if(targetSize&&hubSize){
    if(hubSize>targetSize&&efficient)return 'high';
    return hubSize>=2&&efficient?'moderate':'low';
  }
  // The legacy catalogue has no size field. Treat unknown size neutrally,
  // not as small or large. A short, efficient same-country feeder with no
  // known shared landmass is a useful exploratory hypothesis, not proof.
  if(direct>=1500&&(sharedLandmass||targetLandmassAirports>=10))
    return hubSize===3&&efficient&&!sharedLandmass?'moderate':'low';
  if(hubSize===1)return 'low';
  if(sameCountry&&!sharedLandmass&&feeder<=300&&detour<=180)return 'high';
  return efficient?'moderate':'low';
}

export function discoverRegionalHubs(remote,preferred,{records=LOCATION_RECORDS,limit=3,landmass=airportLandmass}={}){
  const byCode=new Map(records.map(row=>[row[0],row]));
  const start=byCode.get(remote),target=byCode.get(preferred);
  const direct=airportDistanceKm(start,target);
  const targetLandmass=landmass[preferred];
  const targetLandmassAirports=targetLandmass==null?0:Object.values(landmass).filter(id=>id===targetLandmass).length;
  if(!Number.isFinite(direct)||direct<350||limit<=0)return [];
  return records.filter(row=>row[4]==='airport'&&row[0]!==remote&&row[0]!==preferred)
    .map(row=>{
      const feeder=airportDistanceKm(row,target),trunk=airportDistanceKm(start,row);
      const detour=Math.max(0,trunk+feeder-direct);
      const hubSize=sizeRank(row),targetSize=sizeRank(target);
      const a=landmass[row[0]],b=landmass[preferred];
      const knownLandmass=a!=null&&b!=null;
      const sameCountry=row[2]===target[2];
      const priority=regionalPriority({hubSize,targetSize,direct,feeder,detour,sameCountry,
        sharedLandmass:knownLandmass&&a===b,separateLandmass:knownLandmass&&a!==b,targetLandmassAirports});
      return {code:row[0],feederKm:feeder,detourKm:detour,trunkKm:trunk,
        hubSize:row[7]??null,targetSize:target[7]??null,priority,
        score:detour+.25*feeder+4*Math.max(0,120-feeder)+(sameCountry?0:50)+(hubSize===1?100:hubSize===2?15:0)+(b!=null&&!knownLandmass?30:0)};
    })
    // Low-priority regional guesses aren't generated automatically, but an AI
    // or traveler can still propose the same airport through the usual paths.
    .filter(h=>h.priority!=='low'&&h.feederKm>=50&&h.feederKm<=Math.min(500,direct*.55)&&h.trunkKm>=200&&h.detourKm<=Math.min(300,direct*.2))
    .sort((a,b)=>priorityRank[b.priority]-priorityRank[a.priority]||a.score-b.score||a.code.localeCompare(b.code))
    .slice(0,limit);
}

export function regionalReservationLimit(routes,maxRoutes){
  const candidates=routes.filter(r=>!r.networkEvidence&&r.regionalHub);
  const high=candidates.filter(r=>r.regionalHub.priority==='high').length;
  const moderate=candidates.filter(r=>r.regionalHub.priority==='moderate').length;
  return Math.min(4,Math.floor(maxRoutes/3),high+Math.min(2,moderate));
}
