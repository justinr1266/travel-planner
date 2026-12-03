import {FLIGHT_NETWORK_DATA} from './flight-network-data.mjs';

// Counts and directed links are schedule-derived hints, never date-specific
// availability, fare quotes, or proof of a feasible same-day connection.
export function createFlightNetwork(data=FLIGHT_NETWORK_DATA){
  const airports=new Map((data.airports||[]).map(row=>[row[0],{country:row[1],destinations:row[2],countries:row[3],departures:row[4],airlines:row[5]}]));
  const outgoing=new Map(),incoming=new Map();
  for(const [from,to,km] of data.routes||[]){
    if(!outgoing.has(from))outgoing.set(from,new Map());
    if(!incoming.has(to))incoming.set(to,new Set());
    outgoing.get(from).set(to,km);incoming.get(to).add(from);
  }
  return {meta:data.meta||null,airports,outgoing,incoming,
    stats(row){const s=airports.get(row?.[0]);return row?.[4]==='airport'&&s?.country===row[2]?s:null;},
    has(from,to){return outgoing.get(from)?.has(to)===true;}};
}
export const flightNetwork=createFlightNetwork();
export const emptyFlightNetwork=createFlightNetwork({airports:[],routes:[]});

// A small bounded list of actual published one-stop patterns. Preserve the
// direction of both edges; use distance to avoid wildly circuitous proposals.
// The data has no route-level frequency or fares, so do not infer either.
export function discoverNetworkHubs(from,to,{network=flightNetwork,records,limit=2}={}){
  if(from===to||limit<=0)return [];
  const byCode=new Map((records||[]).map(r=>[r[0],r]));
  if(!network.stats(byCode.get(from))||!network.stats(byCode.get(to)))return [];
  const first=network.outgoing.get(from),second=network.incoming.get(to);
  if(!first||!second)return [];
  const a=byCode.get(from),b=byCode.get(to);
  const rad=x=>x*Math.PI/180;
  const direct=([a[5],a[6],b[5],b[6]].every(Number.isFinite))?6371*2*Math.asin(Math.sqrt(Math.min(1,Math.sin(rad(b[5]-a[5])/2)**2+Math.cos(rad(a[5]))*Math.cos(rad(b[5]))*Math.sin(rad(b[6]-a[6])/2)**2))):null;
  return [...first].filter(([hub])=>hub!==from&&hub!==to&&second.has(hub)&&network.stats(byCode.get(hub)))
    .map(([code,firstKm])=>{const secondKm=network.outgoing.get(code).get(to),totalKm=firstKm+secondKm;
      const stats=network.stats(byCode.get(code));return {code,totalKm,detourKm:direct===null?null:Math.max(0,totalKm-direct),destinations:stats.destinations};})
    .filter(h=>direct===null||h.totalKm<=direct+Math.max(400,direct*.65))
    .sort((a,b)=>a.totalKm-b.totalKm||b.destinations-a.destinations||a.code.localeCompare(b.code)).slice(0,limit);
}
