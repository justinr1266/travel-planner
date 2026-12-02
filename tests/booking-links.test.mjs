import test from 'node:test';
import assert from 'node:assert/strict';
import {itineraryBookingLinks,openItineraryBookingLinks} from '../booking-links.mjs';
const leg=(from,to,date,mode='flight')=>({from,to,date,mode});
const route={legs:[leg('BCN','LPA','2027-01-11'),leg('LPA','SPC','2027-01-11'),leg('SPC','MAD','2027-01-18')]};
test('only selected itinerary searches open, with original dates and no purchases',async()=>{
 const row={route,selected:route.legs.map(leg=>({leg,kind:'flight_estimate'}))};
 const {links,unavailable}=itineraryBookingLinks(row);assert.equal(links.length,3);assert.equal(new Set(links.map(l=>l.url)).size,3);assert.deepEqual(unavailable,[]);assert.ok(links.every(l=>l.url.startsWith('https://www.google.com/travel/flights')));
 const opened=[];const result=await openItineraryBookingLinks({create:async options=>{opened.push(options);if(opened.length===2)throw Error('blocked');}},row);
 assert.equal(result.opened,2);assert.equal(result.failed,1);assert.ok(opened.every(o=>o.active===false));
});
test('rail and transfer links remain distinct; linked round trip uses one search',()=>{
 const legs=[leg('MAD','SPC','2027-01-11'),leg('SPC','MAD','2027-01-18'),{...leg('MAD','Atocha','2027-01-18','transfer'),fromLabel:'Madrid airport',toLabel:'Madrid Atocha'},{...leg('Atocha','Barcelona','2027-01-18','train'),fromLabel:'Madrid Atocha',toLabel:'Barcelona Sants'}];
 const row={route:{legs},selected:legs.map((leg,i)=>({leg,kind:i<2?'verified_roundtrip':'train_estimate',ticketId:i<2?'linked':undefined}))};
 const {links,unavailable}=itineraryBookingLinks(row);assert.deepEqual(unavailable,[]);assert.equal(links.length,3);assert.equal(links[0].provider,'Google Flights round trip');assert.equal(links[1].mode,'transfer');assert.equal(links[2].provider,'Omio');assert.match(links[2].url,/departureDate=2027-01-18/);
});
