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
