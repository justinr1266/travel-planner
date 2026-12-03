import {matchesTrainJourney} from './train-endpoints.mjs';
// Omio is a client-rendered page. A complete Chrome tab does not mean its
// journey cards have settled, so sample the actual visible cards repeatedly.
// This helper has no browser dependencies and can be tested with simulated loads.
const DEFAULT_TIMEOUT_MS=90000;
const DEFAULT_POLL_MS=250;
const DEFAULT_SETTLE_MS=1000;
const DEFAULT_REVIEW_SETTLE_MS=8000;

// Keep unrelated Omio results from indefinitely restarting a valid train's
// stabilization timer. Compare all exact-station cards, not just the cheapest.
export function matchingTrainJourneys(snapshot,task){
  if(!task || !Array.isArray(snapshot?.journeys))return [];
  return snapshot.journeys.filter(journey=>matchesTrainJourney(journey,task));
}

// An affiliate link that resolves to the root rather than a results page
// has not proved service availability. Give transient navigation time to finish.
export function isOmioHomepage(value){
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&['omio.com','www.omio.com'].includes(url.hostname)&&url.pathname==='/';
  }catch{return false;}
}
export function trainResultFingerprint(snapshot,task=null,{allowPartial=false}={}) {
  if (!snapshot?.ok) return null;
  const complete=snapshot.readyState==='complete'&&snapshot.tabComplete===true;
  if(!complete && !(allowPartial&&['interactive','complete'].includes(snapshot.readyState)&&snapshot.cardSource==='omio_result_cards'))return null;
  if (snapshot.pageBusy) return null;
  const url=String(snapshot.sourceUrl||'');
  if (!/^https:\/\/(?:www\.)?(?:omio\.com|thetrainline\.com)\//i.test(url)||isOmioHomepage(url)) return null;
  if (snapshot.cardSource === 'omio_result_cards' && Array.isArray(snapshot.journeys) && snapshot.journeys.length) {
    // If we have exact-station matches, ignore unrelated results whose prices
    // or order can change independently while this train's fares are stable.
    // Keep every matching card (including cheaper late arrivals), not just one.
    const matching=task?matchingTrainJourneys(snapshot,task):[];
    const observed=matching.length?matching:snapshot.journeys;
    const normalized=observed.map(j=>[
      j.fromStation,j.toStation,j.departureText,j.arrivalText,
      j.priceText,j.provider,j.durationText,j.changesText,j.alternativeRoute,j.fromDistanceKm,j.toDistanceKm,j.transportMode
    ]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return JSON.stringify([url,snapshot.documentId||'', 'omio',String(snapshot.departureDateText||''),normalized]);
  }
  // Fully loaded pages with actual station labels but no eligible EUR card
  // may still be diagnosable. Use the longer review window, never the fast
  // path or no-service exclusion. Ignore bare loading skeletons.
  if(complete&&snapshot.cardSource==='omio_result_cards'&&snapshot.observedCards?.some(j=>j.fromStation&&j.toStation&&(j.priceText||j.departureText||j.arrivalText))){
    const rows=snapshot.observedCards.map(j=>[j.fromStation,j.toStation,j.departureText,j.arrivalText,j.priceText,j.transportMode]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return JSON.stringify([url,snapshot.documentId||'','omio_review',snapshot.departureDateText||'',rows]);
  }
  // Non-Omio structured cards are for review only, never automatic caching.
  if (snapshot.cardSource === 'journey_elements' && Array.isArray(snapshot.cards) && snapshot.cards.length) {
    return JSON.stringify([url,'review',snapshot.cards]);
  }
  return null;
}

export async function waitForStableTrainResults({
  read, sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),
  now=()=>Date.now(), onProgress=()=>{}, shouldStop=()=>false,
  timeoutMs=DEFAULT_TIMEOUT_MS, pollMs=DEFAULT_POLL_MS,
  settleMs, standard=false, reviewSettleMs=settleMs??DEFAULT_REVIEW_SETTLE_MS,
  stableReads=5, task=null, canFastSettle=null, canSettleEmpty=null
}={}) {
  if (typeof read !== 'function') throw new Error('A train page reader is required.');
  const fastSettleMs=settleMs??(standard?2000:DEFAULT_SETTLE_MS);
  const started=now();
  let previous=null, stableSince=0, repeated=0, attempts=0;
  let lastReadable=null,lastObserved=null,homepageSince=null,homepageReads=0,firstResultsAt=null,firstCardsAt=null;
  let emptySignature=null,emptySince=0,emptyReads=0,modeSignature=null,modeSince=0,modeReads=0;
  while (now()-started < timeoutMs) {
    if (shouldStop()) return {status:'stopped',attempts};
    let snapshot=null;
    try {snapshot=await read();} catch { /* Navigation and SPA hydration can interrupt messaging. */ }
    attempts++;
    if(snapshot?.ok&&snapshot.cardSource==='omio_result_cards'&&snapshot.observedCards?.length)lastObserved=snapshot;
    if(snapshot?.ok&&snapshot.readyState==='complete'&&snapshot.tabComplete===true&&!snapshot.pageBusy&&isOmioHomepage(snapshot.sourceUrl)){
      if(homepageSince===null)homepageSince=now();
      homepageReads++;
      if(homepageReads>=stableReads&&now()-homepageSince>=reviewSettleMs)
        return {status:'homepage_redirect',attempts,documentId:snapshot.documentId};
    }else{homepageSince=null;homepageReads=0;}
    const wrongMode=snapshot?.ok&&snapshot.tabComplete===true&&!snapshot.pageBusy&&snapshot.documentId&&['flight','bus'].includes(snapshot.activeMode);
    if(wrongMode){
      const sig=JSON.stringify([snapshot.documentId,snapshot.sourceUrl,snapshot.activeMode]);
      if(sig!==modeSignature){modeSignature=sig;modeSince=now();modeReads=1;}else modeReads++;
      if(modeReads>=stableReads&&now()-modeSince>=Math.max(2000,fastSettleMs))return {status:'mode_review',capture:snapshot,attempts,timing:{finalStableMs:now()-modeSince,samples:attempts}};
      previous=null;repeated=0;await sleep(pollMs);continue;
    }else{modeSignature=null;modeReads=0;}
    const empty=Boolean(canSettleEmpty&&snapshot?.ok&&snapshot.readyState==='complete'&&snapshot.tabComplete===true&&!snapshot.pageBusy&&snapshot.documentId&&snapshot.cardSource==='omio_explicit_empty'&&snapshot.explicitEmpty===true&&!snapshot.journeys?.length);
    if(empty){
      const verified=Boolean(canSettleEmpty(snapshot));
      const sig=JSON.stringify([snapshot.documentId,snapshot.sourceUrl,snapshot.departureDateText,verified]);
      if(sig!==emptySignature){emptySignature=sig;emptySince=now();emptyReads=1;}else emptyReads++;
      if(emptyReads>=stableReads&&now()-emptySince>=(verified?Math.max(2000,fastSettleMs):Math.max(2000,reviewSettleMs)))return {status:verified?'unavailable':'empty_review',capture:snapshot,attempts,timing:{finalStableMs:now()-emptySince,samples:attempts}};
    }else{emptySignature=null;emptyReads=0;}
    if(snapshot?.ok&&snapshot.cardSource==='omio_result_cards' &&snapshot.journeys?.length)firstCardsAt??=now();
    const matching=Boolean(task&&snapshot?.cardSource==='omio_result_cards'&&matchingTrainJourneys(snapshot,task).length);
    const evidence=matching&&(!canFastSettle||canFastSettle(snapshot));
    // Only fully validated matching structured cards may settle before the
    // whole page loads. Standard and ambiguous/manual results keep old gates.
    const signature=trainResultFingerprint(snapshot,task,{allowPartial:!standard&&Boolean(canFastSettle)&&evidence});
    if(signature && snapshot?.ok && snapshot.cardSource==='omio_result_cards' && snapshot.journeys?.length)
      lastReadable=snapshot;
    if (signature) {
      if(firstResultsAt===null)firstResultsAt=now();
      if (signature===previous) repeated++;
      else {previous=signature;stableSince=now();repeated=1;}
      // Only use the fast window for matching structured fares. Ambiguous
      // captures keep the previous review window; the panel can also require
      // date/price/time evidence before enabling the fast path.
      const fast=evidence;
      const requiredSettleMs=fast?fastSettleMs:reviewSettleMs;
      if (repeated>=stableReads && now()-stableSince>=requiredSettleMs) {
        return {status:snapshot.cardSource==='omio_result_cards'&&!snapshot.journeys?.length?'review':'ready',capture:snapshot,attempts,timing:{...(firstCardsAt===null?{}:{firstCardsMs:firstCardsAt-started}),firstResultsMs:firstResultsAt-started,observationMs:now()-firstResultsAt,finalStableMs:now()-stableSince,samples:attempts}};
      }
    } else {
      // A redirect, a loading document, or absent result cards starts over.
      previous=null;stableSince=0;repeated=0;
    }
    onProgress({elapsedMs:now()-started,attempts,settling:Boolean(signature),repeated,
      journeysSeen:snapshot?.journeys?.length||0,
      matchingSeen:matchingTrainJourneys(snapshot,task).length});
    await sleep(pollMs);
  }
  // Never silently discard captured cards because ads or unrelated routes
  // kept changing. The UI can offer them for human review (not auto-cache).
  return lastReadable
    ? {status:'review',capture:lastReadable,attempts}
    : {status:'timeout',attempts,capture:lastObserved};
}
