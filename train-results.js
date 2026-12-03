// Read only visible journey-card details on a user-opened rail-search page.
// No booking, payment, account access, or remote API calls.
(() => {
  const allowed=new Set(['omio.com','www.omio.com','thetrainline.com','www.thetrainline.com']);
  if(!allowed.has(location.hostname))return;
  // A full document navigation creates a different identity, even if Omio
  // redirects both searches to the same generic results URL.
  const documentId=globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random()}`;
  function visible(element){return Boolean(element && element.getClientRects().length);}
  function text(element){return String(element?.innerText||element?.textContent||'').trim().replace(/\s+/g,' ');}
  function field(card,name){return text(card.querySelector(`[data-e2e="${name}"]`));}
  function station(card,name){
    const element=card.querySelector(`[data-e2e="${name}"]`);
    const raw=text(element);
    // Keep the distance attached to the departure/arrival container only.
    // Do not assign a card-wide distance to either endpoint by guessing.
    const match=raw.match(/\s*\+\s*(\d+(?:[.,]\d+)?)\s*km\s*$/i);
    return {label:match?raw.slice(0,match.index).trim():raw,
      distanceKm:match?Number(match[1].replace(',','.')):null};
  }
  function modeName(value){
    const m=String(value||'').trim().match(/^(train|bus|flight)(?:s|es)?$/i);
    return m?m[1].toLowerCase():'';
  }
  function visibleControls(){return [...document.querySelectorAll('button,[role="tab"],[role="button"],a')].filter(visible);}
  function modeControls(controls=visibleControls()){
    return controls.map(node=>({node,mode:modeName(text(node).match(/^(Trains|Buses|Flights)(?:\s*(?:[-–—]|(?:€|EUR)\s*[\d,.]+(?:\s*·\s*[\dhm ]+)?))?$/i)?.[1]),selected:node.getAttribute?.('aria-selected')==='true'||node.getAttribute?.('aria-pressed')==='true'||['true','page'].includes(node.getAttribute?.('aria-current'))||node.getAttribute?.('data-state')==='active'})).filter(item=>item.mode);
  }
  function activeMode(){
    const controls=visibleControls();
    const selected=[...new Set(modeControls(controls).filter(item=>item.selected).map(item=>item.mode))];
    if(selected.length===1)return selected[0];
    // An airport-specific filter is visible only on the flight-results UI.
    if(controls.some(node=>/^(?:Departure|Arrival) Airports?$/i.test(text(node))))return 'flight';
    try{const url=new URL(location.href);return modeName(url.pathname.match(/\/(train|bus|flight)(?:s|es)?\/?$/i)?.[1])||modeName(url.searchParams.get('travelMode'));}catch{return '';}
  }
  function switchToTrain(){
    // Only a uniquely identified visible train control; no arbitrary clicks.
    if(!['flight','bus'].includes(activeMode()))return false;
    const controls=modeControls().filter(item=>item.mode==='train');
    if(controls.length!==1||typeof controls[0].node.click!=='function')return false;
    controls[0].node.click();return true;
  }
  function readOmioCards(mode){
    if(!['omio.com','www.omio.com'].includes(location.hostname))return null;
    const elements=[...document.querySelectorAll('[data-e2e="resultCellWrapper"]')].filter(visible);
    if(!elements.length)return null;
    const journeys=[],observedCards=[];
    for(const element of elements){
      if(journeys.length>=80)break;
      const priceText=field(element,'price');
      const from=station(element,'departurePosition'),to=station(element,'arrivalPosition');
      const fromStation=from.label,toStation=to.label;
      const alternativeRoute=/\balternative route\b/i.test(text(element));
      const departureText=field(element,'departureTime');
      const arrivalText=field(element,'arrivalTime');
      const providerElement=element.querySelector('img[data-e2e="provider"]');
      const provider=String(providerElement?.getAttribute('alt')||'').trim().slice(0,100);
      // Only explicit card transport metadata is evidence of another mode.
      const transportMode=String(element.getAttribute?.('data-travel-mode')||element.getAttribute?.('data-transport-mode')||mode||'').slice(0,40);
      const card={
        fromStation:fromStation.slice(0,160),toStation:toStation.slice(0,160),
        departureText:departureText.slice(0,40),arrivalText:arrivalText.slice(0,40),
        priceText:priceText.slice(0,60),provider,
        transportMode,alternativeRoute,fromDistanceKm:from.distanceKm,toDistanceKm:to.distanceKm,
        durationText:field(element,'duration').slice(0,60),
        changesText:field(element,'numberOfChanges').slice(0,80)
      };
      if(observedCards.length<80)observedCards.push(card);
      if(/(€|\bEUR\b)/i.test(priceText)&&fromStation&&toStation&&departureText&&arrivalText)journeys.push(card);
    }
    // This is Omio's visible, currently selected date, not the original URL.
    // It usually reads e.g. "Mon, Jan 11" and omits the year.
    const departureDateText=text(document.querySelector('[data-e2e="buttonDepartureDateText"]'));
    // Honor explicit loading state on a visible journey or its result container.
    // This is supplemental evidence; Omio may not expose every loading state.
    const pageBusy=elements.some(element=>Boolean(element.closest?.('[aria-busy="true"]')));
    return {journeys,observedCards,visibleCardCount:elements.length,cards:[],cardSource:'omio_result_cards',pageBusy,departureDateText:departureDateText.slice(0,80)};
  }
  function readOmioEmpty(){
    if(!['omio.com','www.omio.com'].includes(location.hostname))return null;
    if([...document.querySelectorAll('[data-e2e="resultCellWrapper"]')].some(visible))return null;
    const lines=String(document.body?.innerText||'').split('\n').map(v=>v.trim().replace(/\s+/g,' ')).filter(Boolean);
    if(!lines.some(v=>/^no trains found$/i.test(v)))return null;
    // Capture visible search labels (including input values), not inferred
    // endpoints from the opened URL. The panel independently checks them.
    const labels=[...lines.slice(0,80),...[...document.querySelectorAll('input,button,[role="button"]')].filter(visible).map(e=>String(e.value||text(e)).trim())].filter(Boolean).slice(0,200);
    const departureDateText=text(document.querySelector('[data-e2e="buttonDepartureDateText"]'));
    const pageBusy=[...document.querySelectorAll('[aria-busy="true"],[role="progressbar"]')].some(visible);
    return {cardSource:'omio_explicit_empty',journeys:[],cards:[],explicitEmpty:true,pageBusy,departureDateText,visibleSearchLabels:labels};
  }
  function readFallbackCards(){
    const selectors=['[data-testid*="journey"]','[data-testid*="Journey"]','[data-testid*="trip"]',
      '[data-test*="journey"]','[class*="JourneyCard"]','[class*="journey-card"]','article','[role="listitem"]'];
    const collected=[],seen=new Set();
    for(const element of document.querySelectorAll(selectors.join(','))){
      if(!visible(element))continue;
      const snippet=String(element.innerText||'').trim().slice(0,1700);
      if(snippet.length<5||snippet.length>1650||!/(€|\bEUR\b)/i.test(snippet))continue;
      if(seen.has(snippet))continue;
      seen.add(snippet);collected.push(snippet);
      if(collected.length===55)break;
    }
    if(collected.length)return {cards:collected,cardSource:'journey_elements'};
    // Unstructured fallback is for manual review only; never auto-cache prices.
    const lines=String(document.body?.innerText||'').split('\n').map(x=>x.trim()).filter(Boolean);
    for(let i=0;i<lines.length&&collected.length<40;i++){
      if(!/(€|\bEUR\b)/i.test(lines[i]))continue;
      const snippet=lines.slice(Math.max(0,i-4),Math.min(lines.length,i+4)).join(' · ').slice(0,400);
      if(!seen.has(snippet)){seen.add(snippet);collected.push(snippet);}
    }
    return {cards:collected,cardSource:'text_fallback'};
  }
  chrome.runtime.onMessage.addListener((message,_sender,sendResponse)=>{
    if(message?.type==='routewise:train-document-id'||message?.type==='routewise:provider-document-id'){sendResponse({ok:true,documentId,sourceUrl:location.href});return;}
    if(message?.type==='routewise:select-train-mode'){sendResponse({ok:true,documentId,switched:message.documentId===documentId&&switchToTrain()});return;}
    if(message?.type!=='routewise:capture-train-results')return;
    const mode=activeMode();
    sendResponse({ok:true,documentId,sourceUrl:location.href,title:document.title,
      readyState:document.readyState,activeMode:mode,
      ...(readOmioCards(mode)||readOmioEmpty()||readFallbackCards()),capturedAt:new Date().toISOString()});
  });
})();
