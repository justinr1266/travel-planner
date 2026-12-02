import {googleFlightsRoundTripUrl} from './search-links.mjs';
import {trainSearchUrl} from './train-research.mjs';
import {transportSearch} from './transport-links.mjs';

// Use only the chosen itinerary's journeys. A linked, recorded round-trip
// fare gets one search; separate one-way fares stay separate.
export function itineraryBookingLinks(row){
  const links=[],seen=new Set(),handled=new Set(),unavailable=[];
  const legs=row.route.legs,selected=row.selected||[];
  for(let i=0;i<legs.length;i++){
    if(handled.has(i))continue;
    const leg=legs[i],choice=selected[i];
    try{
      let search;
      const returning=choice?.kind==='verified_roundtrip'&&choice.ticketId?selected.findIndex((other,j)=>j>i&&other.kind==='verified_roundtrip'&&other.ticketId===choice.ticketId&&legs[j].mode==='flight'&&legs[j].from===leg.to&&legs[j].to===leg.from):-1;
      if(leg.mode==='flight'&&returning>=0){
        search={url:googleFlightsRoundTripUrl(leg,legs[returning]),provider:'Google Flights round trip',datePreFilled:true};
        handled.add(returning);
      }else search=leg.mode==='train'?{url:trainSearchUrl(leg),provider:'Omio',datePreFilled:true}:transportSearch(leg);
      if(!seen.has(search.url)){seen.add(search.url);links.push({...search,mode:leg.mode});}
    }catch{unavailable.push(`${leg.from} → ${leg.to}`);}
  }
  return {links,unavailable};
}
export async function openItineraryBookingLinks(tabs,row){
  const {links,unavailable}=itineraryBookingLinks(row);
  let opened=0,failed=0;
  for(const link of links){
    try{await tabs.create({url:link.url,active:false});opened++;}catch{failed++;}
  }
  return {opened,failed,unavailable};
}
