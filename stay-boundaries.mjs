// An airport code is the stable trip-city identity, not necessarily the
// physical terminal of a city-level train. Match only validated endpoints,
// never arbitrary station text or a similarly named nearby city.
export function primaryStayLegIndices(route){
  const dest=route?.primaryStay?.destination,legs=route?.legs||[];
  if(!dest)return {arrivalIndex:-1,departureIndex:-1};
  const matches=(leg,side)=>leg.mode!=='transfer'&&(leg[side]===dest||
    (route.cityStay&&leg.mode==='train'&&leg.researchEndpoints?.[side]?.kind==='city'&&leg.researchEndpoints[side].airportCode===dest));
  const arrivalIndex=legs.findIndex(l=>matches(l,'to'));
  const departureIndex=arrivalIndex<0?-1:legs.findIndex((l,i)=>i>arrivalIndex&&matches(l,'from'));
  return {arrivalIndex,departureIndex};
}
