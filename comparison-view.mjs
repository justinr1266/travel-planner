// Presentation only: retain every selected leg, including local transfers.
export function visibleComparisonLimit(dashboard,phase,limit=5){
  return dashboard&&['building','running'].includes(phase)?3:limit;
}
export function readableStay(minutes){
  if(!Number.isFinite(minutes)||minutes<0)return '';
  const m=Math.floor(minutes),d=Math.floor(m/1440),h=Math.floor(m%1440/60),r=m%60;
  return [d?`${d}d`:null,h?`${h}h`:null,r?`${r}m`:null].filter(Boolean).join(' ')||'0m';
}
export function comparisonRouteNodes(route,airportName){
  const legs=route.legs||[];
  if(!legs.length)return [];
  const node=(leg,side)=>{
    const code=leg[side],kind=leg[`${side}Kind`];
    const airport=kind==='airport'||leg.mode==='flight';
    const label=airport?airportName(code):leg[`${side}Label`]||route.places?.[code]||code;
    return {code:airport?code:null,label:label||code,preferred:code===route.primaryStay?.destination};
  };
  return [{...node(legs[0],'from'),mode:null},...legs.map(leg=>({...node(leg,'to'),mode:leg.mode}))];
}
export function comparisonTitle(route,airportName){
  const legs=route.legs||[],destination=route.primaryStay?.destination;
  if(route.manual||!destination||!legs.length)return route.name;
  const first=legs.findIndex(l=>l.to===destination),last=legs.findLastIndex(l=>l.from===destination);
  if(first<0||last<0)return route.name;
  const connection=(list)=>list.filter(l=>l.mode!=='transfer').map(l=>{
    const code=l.to;
    return l.mode==='flight'?`${airportName(code)} (${code})`:l.toLabel||route.places?.[code]||code;
  });
  const outbound=connection(legs.slice(0,first)),inbound=connection(legs.slice(last,-1));
  if(!outbound.length&&!inbound.length)return `To ${airportName(destination)}`;
  return [outbound.length?`Via ${outbound.join(', ')}`:null,inbound.length?`Return via ${inbound.join(', ')}`:null].filter(Boolean).join(' · ');
}
