import {sameExactGoogleFlightsSearch} from './google-flights-search.mjs';
const AUTO_STABLE_MS=750;
const STANDARD_STABLE_MS=2000;
const AUTO_EMPTY_STABLE_MS=1600;
// Use elapsed time, not poll count, so faster polling cannot accidentally
// make an incomplete result set or a transient empty page ready sooner.
export function flightReadiness({standard=false,onReady=()=>{}}={}) {
  let signature = null, since = null, emptySince = null, reads=0;
  return (records, explicitEmpty, now, coverage=null) => {
    if (!records.length && explicitEmpty) {
      emptySince ??= now;
    } else emptySince = null;
    const priced = records.some(record => Number.isFinite(record.price));
    // The normalized opening tag contains every field used by the parser.
    // Ignore changes to raw accessibility prose and card display order, not
    // changes to price, timing, route, fare scope, or the set of journeys.
    const nextSignature = priced ? JSON.stringify([coverage,records.map(record =>
      record.snapshot.match(/^<li\b[^>]*>/i)?.[0]||record.snapshot).sort()]) : null;
    if (nextSignature === null || nextSignature !== signature) {
      signature = nextSignature;
      since = nextSignature === null ? null : now;
      reads=nextSignature===null?0:1;
    } else if (nextSignature!==null) reads++;
    if (emptySince !== null && now - emptySince >= AUTO_EMPTY_STABLE_MS) return 'empty';
    // Give partially priced or unknown-arrival captures the slower window.
    const complete=records.every(record=>Number.isFinite(record.price)&&!record.snapshot.includes('data-routewise-arrival-offset="unknown"'));
    const thinOrPartial=coverage!==null&&(records.length<=2||coverage.rejected>0);
    const stableMs=standard||!complete||thinOrPartial?STANDARD_STABLE_MS:AUTO_STABLE_MS;
    if (since !== null && now - since >= stableMs && reads>=4) {
      onReady(now-since);
      return 'priced';
    }
    return 'waiting';
  };
}

// The caller is the visible extension panel. Every read is a single message
// to the provider content script; navigation and result timers are independent.
export async function waitForFlightResults({read,expectedUrl,standard=false,
  now=()=>performance.now(),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),
  pollMs=250,navigationTimeoutMs=32000,resultTimeoutMs=30000}={}) {
  const started=now();
  let firstDocumentAt=null,firstResultsAt=null,documentId=null,samples=0,finalStableMs=null,lastCoverage=null;
  const reset=()=>flightReadiness({standard,onReady:ms=>{finalStableMs=ms;}});
  let readiness=reset();
  while(now() < (firstDocumentAt===null?started+navigationTimeoutMs:firstDocumentAt+resultTimeoutMs)) {
    let snapshot;
    try {snapshot=await read();}
    catch(error){if(/No tab with id/i.test(error?.message||''))return {ok:false,error:'Google Flights tab was closed before import finished.'};}
    const t=now();
    if(snapshot?.ok&&snapshot.documentId&&sameExactGoogleFlightsSearch(snapshot.sourceUrl,expectedUrl)&&Array.isArray(snapshot.records)){
      firstDocumentAt??=t;
      if(documentId!==snapshot.documentId){readiness=reset();documentId=snapshot.documentId;}
      samples++;
      if(snapshot.records.some(record=>Number.isFinite(record.price)))firstResultsAt??=t;
      const coverage=Number.isInteger(snapshot.observedCards)&&Number.isInteger(snapshot.rejectedCards)?
        {observed:snapshot.observedCards,rejected:snapshot.rejectedCards}:null;
      lastCoverage=coverage;
      const ready=readiness(snapshot.records,snapshot.explicitEmpty===true,t,coverage);
      const timing={documentWaitMs:firstDocumentAt-started,firstResultsMs:firstResultsAt===null?null:firstResultsAt-firstDocumentAt,
        observationMs:firstResultsAt===null?null:t-firstResultsAt,finalStableMs,samples,
        ...(coverage?{observedCards:coverage.observed,rejectedCards:coverage.rejected,capturedCards:snapshot.records.length}:{})};
      if(ready==='empty')return {ok:true,unavailable:true,evidence:'explicit_no_matching_options',sourceUrl:snapshot.sourceUrl,timing};
      if(ready==='priced'&&snapshot.capture?.text&&sameExactGoogleFlightsSearch(snapshot.capture.sourceUrl,expectedUrl))
        return {ok:true,capture:snapshot.capture,timing};
    }else{
      // A failed read or different document cannot accumulate stability.
      readiness=reset();documentId=null;
      if(snapshot&&!snapshot.ok&&!snapshot.retry)return {ok:false,error:snapshot.error||'Flight snapshot failed'};
    }
    await sleep(pollMs);
  }
  return {ok:false,error:firstDocumentAt===null?'Google Flights did not become available.':'No stable priced flight cards appeared within 30 seconds.'+(lastCoverage?` Observed ${lastCoverage.observed} flight-shaped cards; ${lastCoverage.rejected} could not be parsed.`:'')};
}
