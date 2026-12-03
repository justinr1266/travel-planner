import {primaryStayLegIndices} from './stay-boundaries.mjs';
import { AIRPORTS, airportName, normalizedOffer } from './core.mjs';
import { LOCATION_RECORDS, reviewedTripLocations, fold, baseMunicipality } from './location-resolver.mjs';
import {rankItineraryComparisons,rankingExplanation,normalizeTimeWeight} from './itinerary-recommendations.mjs';
import {itineraryPriceDisplay,legPriceDisplay,journeyTiming,sameAirportConnectionMinutes,compactCityLabel,showJourneyTools,travelerItineraryWarnings,displayClock,displayLocalDateTime} from './itinerary-display.mjs';
import {PRICE_STORAGE_KEYS, persistableSession} from './price-test-mode.mjs';
import { generatePlannedRoutes } from './route-engine.mjs';
import { reviewedCityScopes } from './metro-airports.mjs';
import { validateTripPlan, normalizeTripWithDiagnostics } from './trip-parser.mjs';
import { applyPlanToForm, interpretedTripNotes, balancePreferences } from './plan-ui.mjs';
import { updateAirportSelect } from './airport-select.mjs';
import { itineraryText, interpretationErrorMessage } from './demo-polish.mjs';
import { protectReviewedTrip } from './trip-consistency.mjs';
import { googleFlightsRoundTripUrl, findRoundTripPairs } from './search-links.mjs';
import {TRAVEL_MODES, TERMINAL_KINDS, modeLabel, draftFromRoute, insertedTransfer, buildManualRoute, manualRouteForTrip} from './multimodal.mjs';
import {transportSearch} from './transport-links.mjs';
import {expandHybridGround} from './hybrid-ground.mjs';
import {connectionWindows,validatedFlightTime,validatedGroundTime} from './connection-windows.mjs';
import {connectionPanelData,connectionOverview} from './connection-view.mjs';
import {parseFlightSelection,buildReviewedFlight} from './flight-research.mjs';
import {parseGoogleFlightsSearchResults,searchOptionMatchesLeg,sameExactGoogleFlightsSearch} from './google-flights-search.mjs';
import {parseGoogleFlightsPage} from './google-flights-text.mjs';
import {roundTripQuoteChoices} from './roundtrip-quote-options.mjs';
import {researchTasks,researchKey,captureBroadSearch,captureFromOpenedOneWaySearch,saveOpenedFlightCapture,researchAge,refreshLegacyFlightDates,compareBroadRoutes,TRAIN_ESTIMATE_EUR} from './broad-research.mjs';
import {googleFlightsSearchUrl} from './search-links.mjs';
import {runFlightImportQueue} from './research-queue.mjs';
import {RESEARCH_CANDIDATE_LIMIT,RECOMMENDATION_LIMIT,searchBudget,pendingResearchBatch} from './research-planning.mjs';
import {runMultimodalResearchQueue} from './multimodal-research-queue.mjs';
import {buildResearchTasks} from './research-priority.mjs';
import {excludeUnavailableFlightRoutes,hasNoFlightsResult} from './flight-availability.mjs';
import {trainResearchTasks,trainResearchKey,trainSearchUrl,trainCityOnlyRetryUrl,parseTrainCapture,describeTrainCapture,checkedTrainQuote,automaticTrainSearchEvidence,automaticTrainEmptyEvidence,hasNoTrainsResult,excludeUnavailableTrainRoutes,indicativeTrainQuote,automaticTrainResearchTasks} from './train-research.mjs';
import {waitForFlightResults} from './flight-import-readiness.mjs';
import {waitForStableTrainResults} from './train-import-readiness.mjs';
import {createResearchTabSession} from './research-tab-session.mjs';
import {openItineraryBookingLinks} from './booking-links.mjs';
import {openTrainResearchTab,readTrainResearchTab,retryTrainHomepage} from './train-tab-research.mjs';
import {openFlightResearchTab,researchTabsActive,normalizeResearchTabMode} from './research-tab-mode.mjs';
import {createSerialWriter} from './serial-writer.mjs';
import {workspaceMode,dashboardUrl,withWorkspaceLock,launchDashboard} from './workspace-session.mjs';
import {providerProgress,dashboardBatchMessage} from './dashboard-progress.mjs';
import {visibleComparisonLimit,readableStay,comparisonRouteNodes,comparisonTitle,itinerarySelectionState} from './comparison-view.mjs';
import {suggestedTransferTime,localTransitTimeToISO,validDatedTransitResult,routeTransferQuoteKey} from './google-ground-routes.mjs';
import {ticketKey,pairedFlightLegs,pairContainingLeg,matchingTicketSelection,matchingTicketsForRoute,ticketsUsingLeg,replaceTicketsForPair,buildRoundTripTicket} from './roundtrip-tickets.mjs';

const $ = (id) => document.getElementById(id);
const view=workspaceMode(window.location.search);
let selectedComparisonId=null;
let workspaceOwned=false,workspaceReady=false,workspaceLaunching=false,releaseWorkspace=null;
function showWorkspaceNotice(title,message){
  $('planningMain').inert=true;$('planningMain').hidden=true;
  $('workspaceNoticeTitle').textContent=title;$('workspaceNoticeText').textContent=message;
  $('workspaceNotice').hidden=false;
}
function arrangeDashboard(){
  if(!view.dashboard)return;
  document.body.classList.add('dashboard-view','research-dashboard');
  document.body.dataset.researchPhase='idle';
  document.title='Waypoint | Live research';
  document.querySelector('.brand-caption').textContent='Live research';
  document.querySelector('.hero .eyebrow').textContent='YOUR TRIP, IN VIEW';
  document.querySelector('.hero h1').textContent='Finding your best routes';
  document.querySelector('.hero > p:not(.eyebrow)').textContent='Comparing real flight and train schedules, prices and connections.';
  const main=$('planningMain'),setup=$('tripSetup'),stage=$('researchStage');
  // Move the existing controls, not copies. Keep editing and recovery available
  // without turning the research view into a second planning form.
  setup.before($('tripSnapshot'),stage);
  stage.insertAdjacentHTML('afterbegin',`<div id="dashboardResearchProgress" class="dashboard-progress">
    <div class="dashboard-progress-heading"><h2 id="dashboardPhaseTitle">Ready to research</h2><span id="dashboardElapsed" class="muted"></span></div>
    <p id="dashboardPhaseMessage" class="helper" role="status" aria-live="polite">Your saved trip is ready.</p>
    <div class="provider-progress-grid">${[['flight','Flights'],['train','Trains']].map(([mode,label])=>`<div class="provider-progress"><div class="provider-progress-heading"><strong>${label}</strong><span id="${mode}ProgressCount">—</span></div><progress id="${mode}ProgressBar" aria-label="${label} search progress" max="1" value="0"></progress><small id="${mode}ProgressText">Waiting to start</small></div>`).join('')}</div>
    <p class="helper dashboard-progress-note">Progress reflects searches processed in this pass. Totals may change as routes are refined.</p>
  </div>`);
  const advanced=document.createElement('details');advanced.className='card dashboard-advanced';advanced.id='dashboardAdvanced';
  advanced.innerHTML='<summary>Trip settings &amp; research details</summary><div class="card-content"></div>';
  main.insertBefore(advanced,document.querySelector('footer'));
  const tools=advanced.lastElementChild;
  tools.append(setup,$('bagProfile'),$('researchMetrics'),$('workflowStatus'),...stage.querySelectorAll(':scope > details'),$('generationStatus'),$('connectionDiagnostics'),$('broadResearch'),document.querySelector('.data-tools'),$('status'));
  setup.open=false;
  document.querySelector('.step-nav').hidden=true;
  document.querySelector('.route-shortlist .broad-title').hidden=true;
  document.querySelector('#routeResults .eyebrow').textContent='LIVE COMPARISON';
  document.querySelector('#routeResults h2').textContent='Top routes';
  $('showAllRouteDetailsLabel').lastChild.textContent=' Show more routes';
  $('routeDetails').insertAdjacentHTML('afterbegin','<button type="button" id="backToComparisons" class="ghost" hidden>← Back to all routes</button>');
  $('backToComparisons').addEventListener('click',()=>{selectedComparisonId=null;render();});
  document.querySelector('.hero').insertAdjacentHTML('beforeend','<button type="button" id="newTrip" class="secondary">+ New trip</button>');
  $('newTrip').addEventListener('click',()=>resetTravelerTrip(true));
}
function dashboardPhase(phase,message=''){
  if(!view.dashboard)return;
  document.body.dataset.researchPhase=phase;
  if(phase==='building'||phase==='idle')selectedComparisonId=null;
  $('newTrip').disabled=phase==='building'||phase==='running';
  document.querySelector('#routeResults .eyebrow').textContent=phase==='complete'?'COMPARE YOUR ROUTES':'LIVE COMPARISON';
  document.querySelector('.hero > p:not(.eyebrow)').textContent=phase==='complete'?'Compare cost, destination time and connections.':'Comparing real flight and train schedules, prices and connections.';
  const title={idle:'Ready to research',building:'Discovering possible routes',running:'Researching flights and trains',complete:'Research finished',paused:'Research paused',error:'Research needs attention'}[phase];
  $('dashboardPhaseTitle').textContent=title;
  $('dashboardPhaseMessage').textContent=message;
  document.querySelector('.hero h1').textContent=phase==='complete'?'Your best routes':phase==='paused'||phase==='error'?'Your routes so far':phase==='idle'?'Where to next?':'Finding your best routes';
  if(phase==='error'){
    for(const mode of ['flight','train']){const bar=$(mode+'ProgressBar');if(!bar.hasAttribute('value')){bar.value=0;$(mode+'ProgressText').textContent='Not completed';}}
  }
  if(phase==='building'){
    $('dashboardElapsed').textContent='';
    for(const mode of ['flight','train']){
      $(mode+'ProgressBar').removeAttribute('value');
      $(mode+'ProgressCount').textContent='—';$(mode+'ProgressText').textContent='Preparing searches';
    }
  }
}
function renderDashboardProgress(report,final=false){
  if(!view.dashboard)return;
  $('dashboardElapsed').textContent=`${(report.elapsedMs/1000).toFixed(1)}s`;
  for(const mode of ['flight','train']){
    const {finished,total,review,active}=providerProgress(report,mode);
    const bar=$(mode+'ProgressBar');bar.max=total||1;bar.value=total?finished:1;
    $(mode+'ProgressCount').textContent=`${finished} / ${total}`;
    $(mode+'ProgressText').textContent=active?`${active.leg.fromLabel||active.leg.from} → ${active.leg.toLabel||active.leg.to}`:total===0?'No searches needed':finished===total?`Searches processed${review?` · ${review} need${review===1?'s':''} review`:''}`:review?`${review} need${review===1?'s':''} review`:final?'Searches remaining':'Waiting for next search';
  }
  if(final)dashboardPhase(report.paused||report.stopped?'paused':'complete',dashboardBatchMessage(report));
  else {
    const flight=providerProgress(report,'flight'),train=providerProgress(report,'train');
    const message=flight.total>0&&flight.finished===flight.total&&!flight.active&&train.active?'Flight searches processed. Train research is still running.':train.total>0&&train.finished===train.total&&!train.active&&flight.active?'Train searches processed. Flight research is still running.':'Live estimates update as results arrive.';
    dashboardPhase('running',workflowStopRequested?'Finishing active searches…':message);
  }
}
arrangeDashboard();
$('retryWorkspace').addEventListener('click',()=>window.location.reload());
$('focusWorkspace').addEventListener('click',async()=>{
  try{
    const {waypointWorkspaceTabId}=await chrome.storage.session.get('waypointWorkspaceTabId');
    if(!Number.isInteger(waypointWorkspaceTabId))throw new Error('No dashboard tab');
    const tab=await chrome.tabs.update(waypointWorkspaceTabId,{active:true});
    if(Number.isInteger(tab?.windowId))await chrome.windows.update(tab.windowId,{focused:true});
  }catch{window.location.reload();}
});
// Reset listener stays independent of flight and train import event handlers.
chrome.storage.onChanged.addListener((changes, area) => {
  if (!workspaceOwned || area !== 'local' || !changes.planningResetRequest?.newValue) return;
  window.location.reload();
});

const DEFAULT_TRIP = {
  origin:'', preferred:'', destination:'', requestedRegion:'', destinationSearch:'specified',
  startDate:'', endDate:'',
  goal:'balance', timeWeight:'50', arrivalRule:'by', connectionBuffer:'180', researchBudget:'24', researchTabMode:'background', researchCaptureMode:'fast', researchExecution:'parallel',
  request:''
};
const DEFAULT_BAG = {name:'Overhead backpack',length:55,width:35,depth:23,kg:8};
let trip = structuredClone(DEFAULT_TRIP);
let bag = structuredClone(DEFAULT_BAG);
let offers = {};
let roundTripTickets = {}; // One combined EUR booking covers two opposite flight legs
let flightTimes = {}; // Saved departure times without requiring a fare
let groundTimes = {}; // Ground arrivals from a user-checked timetable, without requiring a fare
let groundQuotes = {}; // Google transit responses are ephemeral; never stored in Chrome local storage.
const GOOGLE_ROUTES_ENABLED=false; // Temporary: never call billable Routes API.
let trainCache = {}; // User-checked, indicative rail-search quotes, not booked tickets.
let trainCapture = null;
let trainTaskKey = null;
let trainReviewTask = null;
let trainResearchTabId = null;
let researchReviewFailures=[];
let trainImportBusy = false;
let trainBatchBusy = false;
let trainBatchStop = false;
let groundLookupBusy = false;
let flightResearch = {}; // User-reviewed flight metadata, keyed to an exact flight leg
let broadCache = {}; // Indicative one-way Best-tab results, never checked fares
let unavailableFlights = {}; // User-confirmed or explicitly proved empty exact searches; import errors never count.
let priceTestMode = false; // Developer-only: discard prices across panel reloads and extension updates.
let activeResearchKey = null; // Explicit user-selected search task
let pendingFlightCapture = null; // Selection sent via explicit browser context-menu action
let importLegKey = null;
let ticketEditorPair = null;
let ticketEditorRaw = '';
let ticketEditorQuoteOptions = [];
let lastSavedTicketKeys = [];
let routes = [];
let manualRoutes = [];
let manualDraftRows = [];
let manualDraftId = null;
let currentKey = null;
let lastSavedFareKey = null; // Highlight the matching leg after a confirmed price update
let parsedPlan = null;
let parseWarnings = [];
let parseSource = '';
let parseDebug = null; // Local-only raw-vs-normalized diagnostics; never includes an API key.
let parsedRequest = ''; // AI constraints are valid only for the description that was interpreted.
let destinationCandidates = [];
let destinationCandidateKey = '';
let connectionCandidates = {outbound:[],inbound:[]};
let connectionCandidateKey = '';
let sessionCleared = false; // Suppress automatic route generation after a traveler reset.
let lastAiInterpretation = null; // Reuse the last successful same-day, identical prompt response.

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
let developerEventQueue = Promise.resolve();
function status(message) {
  $('status').textContent = message;
  if (!message) return;
  developerEventQueue = developerEventQueue.then(async () => {
    const { developerEvents = [] } = await chrome.storage.local.get('developerEvents');
    const entries = Array.isArray(developerEvents) ? developerEvents : [];
    await chrome.storage.local.set({ developerEvents: [...entries.slice(-49), {
      time: new Date().toISOString(), message: String(message).slice(0, 900)
    }] });
  }).catch(() => { /* Logging must never interrupt trip planning. */ });
}
function planFeedback(message){ $('planFeedback').textContent=message; status(message); }
function generationStatus(message) { $('generationStatus').textContent = message; status(message); }
function localDate() { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
function candidatePool() { return sessionCleared ? [] : [...routes, ...manualRoutes.filter(route=>manualRouteForTrip(route,trip))]; }
function visibleBaseRoutes() { return sessionCleared ? [] : excludeUnavailableTrainRoutes(excludeUnavailableFlightRoutes(candidatePool(),unavailableFlights),trainCache); }
function visibleRoutes() { return sessionCleared ? [] : rankedComparisons().map(row=>row.route); }
function candidateKey(t) {return JSON.stringify([t.origin,t.destination,t.requestedRegion,t.startDate,t.endDate,t.request]);}
function hubKey(t,maxConnections) {return JSON.stringify([t.origin,t.preferred,t.destination,t.startDate,t.endDate,t.request,maxConnections]);}
function placeName(code) { return visibleBaseRoutes().find(r=>r.places?.[code])?.places?.[code] || (/^[A-Z]{3}$/.test(code||'')?airportName(code):visibleRoutes().find(r=>r.places?.[code])?.places?.[code] || airportName(code)); }
function money(n) { return new Intl.NumberFormat('en-IE',{style:'currency',currency:'EUR'}).format(n); }
function dateDisplay(value) { return new Date(`${value}T00:00:00Z`).toLocaleDateString('en-GB',{month:'short',day:'numeric',timeZone:'UTC'}); }
function fillSelect(id, selected) {
  // Do not recreate thousands of airport <option>s every time AI details are
  // applied. The initial list is cached on the select element and reused.
  updateAirportSelect($(id), AIRPORTS, selected, { allowEmpty: id === 'preferred' || !selected });
  // After Start fresh, the origin and end selectors must not silently retain
  // airports from the old trip. Do not rebuild the airport list.
  if (!selected && !Array.from($(id).options).some(option => option.value === '')) {
    $(id).add(new Option('Choose an airport', ''), 0);
  }
  if (!selected) $(id).value = '';
}
function setForm() {
  Object.assign(trip,balancePreferences(trip));
  trip.researchTabMode=normalizeResearchTabMode(trip.researchTabMode);
  trip.researchExecution=trip.researchExecution==='sequential'?'sequential':'parallel';
  trip.researchCaptureMode=trip.researchCaptureMode==='standard'?'standard':'fast';
  for (const key of ['origin','preferred','destination']) fillSelect(key,trip[key]);
  for (const key of ['startDate','endDate','request','timeWeight','arrivalRule','connectionBuffer','researchBudget','researchTabMode','researchCaptureMode','researchExecution']) $(key).value = trip[key];
  updateBestValueControls();
  updateTripSnapshot();
  $('destinationSearch').value = trip.destinationSearch || 'specified';
  $('requestedRegion').value = trip.requestedRegion || '';
  $('bagName').value = bag.name;
  $('bagL').value = bag.length;
  $('bagW').value = bag.width;
  $('bagD').value = bag.depth;
  $('bagKg').value = bag.kg;
}
function updateTripSnapshot(){
  const flexibleEnd=parsedPlan && parsedRequest===$('request').value.trim() && $('startDate').value===parsedPlan.depart_earliest && parsedPlan.depart_latest>parsedPlan.depart_earliest ? parsedPlan.depart_latest : null;
  $('startDateLabel').textContent=flexibleEnd?'Earliest departure':'Departure date';
  $('departureWindowHint').hidden=!flexibleEnd;
  $('departureWindowHint').textContent=flexibleEnd?`Flexible until ${dateDisplay(flexibleEnd)} ${flexibleEnd.slice(0,4)}`:'';
  $('endDateLabel').textContent=$('arrivalRule').value==='fixed'?'Arrive on':'Arrive by';
  const locations=[['Start', $('origin').value, $('startDate').value],['Preferred stop', $('preferred').value, ''],['End', $('destination').value, $('endDate').value]];
  $('tripSnapshot').innerHTML=locations.map(([label,code,date])=>`<div><span>${label}</span><strong>${escapeHtml(code||'Not set')}</strong><small>${escapeHtml(code?airportName(code):'')}${date?' · '+escapeHtml(dateDisplay(date)):''}</small></div>`).join('');
}
document.querySelectorAll('.step-nav a[href="#tripSetup"],.step-nav a[href="#researchStage"]').forEach(link=>link.addEventListener('click',()=>{$('tripSetup').open=true;}));
for(const id of ['origin','preferred','destination','startDate','endDate','arrivalRule']) $(id).addEventListener('change',updateTripSnapshot);
function updateBestValueControls() {
  const weight=normalizeTimeWeight($('timeWeight').value);
  $('bestValueWeights').textContent=`${100-weight}% cost · ${weight}% destination time`;
  $('resultBestValueControls').hidden=false;
  $('resultTimeWeight').value=String(weight);
  $('resultBestValueWeights').textContent=$('bestValueWeights').textContent;
}
function getFormTrip() {
  const result = {};
  for (const key of Object.keys(DEFAULT_TRIP)) if(key!=='goal') result[key] = $(key).value;
  Object.assign(result,balancePreferences(result));
  return result;
}
function clearPriceImportSessionState() {
  offers = {};
  roundTripTickets = {};
  flightResearch = {};
  broadCache = {};
  trainCache = {};
  trainCapture = null; trainTaskKey = null; trainReviewTask = null; trainResearchTabId = null;
  setResearchReview([]);
  $('reviewTrainImport').hidden=true;if($('trainImport'))$('trainImport').hidden=true;
  flightTimes = {}; // Imported and manually checked flight times must not leak between tests.
  groundQuotes={}; // Transit estimates must not leak between price-import tests.
  pendingFlightCapture = null;
  lastSavedFareKey = null;
  lastSavedTicketKeys = [];
}
let priceTestResetInProgress = false;
// Start at the same point as a freshly generated trip, just before importing
// its first flight. Do not alter trip, route candidates, baggage or AI caches.
async function restartPriceImportTest() {
  if (!priceTestMode || priceTestResetInProgress) return;
  priceTestResetInProgress = true;
  try {
    const importing = () =>
      (typeof broadImportBusy !== 'undefined' && broadImportBusy) ||
      (typeof broadBatchRunning !== 'undefined' && broadBatchRunning) ||
      (typeof workflowRunning !== 'undefined' && workflowRunning) || trainBatchBusy || trainImportBusy;
    if (importing()) {
      // A completed in-flight import must not refill the cleared cache.
      if (typeof broadBatchCancelRequested !== 'undefined') broadBatchCancelRequested = true;
      if (workflowRunning) workflowStopRequested = true;
      if (trainBatchBusy || trainImportBusy) trainBatchStop = true;
      status('Stopping active research before restarting the price test...');
      for (let attempt = 0; importing() && attempt < 110; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      if (importing()) throw new Error('Research is still active. Retry the reset after it finishes.');
    }
    clearPriceImportSessionState();
    activeResearchKey = null;
    importLegKey = null;
    ticketEditorPair = null;
    ticketEditorRaw = '';
    ticketEditorQuoteOptions = [];
    currentKey = null;
    $('flightImport').hidden = true;
    $('ticketEditor').hidden = true;
    $('editor').hidden = true;
    $('broadCaptureArea').hidden = true;
    $('broadConfirmOneWay').checked = false;
    $('broadBatchProgress') && ($('broadBatchProgress').textContent = '');
    $('workflowStatus') && ($('workflowStatus').textContent = '');
    $('researchDecisionLog').textContent = '';
    $('priceSaveNotice').hidden = true;
    $('priceSaveNotice').textContent = '';
    $('broadCaptureStatus').textContent = '';
    // The extension is reset; open Google Flights tabs are left alone.
    await chrome.storage.local.remove(PRICE_STORAGE_KEYS);
    await chrome.storage.local.remove('trainCache');
    showCaptureNotice();
    render();
    const count = broadTasks().length;
    status(count
      ? `Price import test restarted. ${count} unique flight search(es) are ready to import from the first leg. No Groq request made.`
      : 'Price import test restarted. Generate candidate routes first; no Groq request was made by the reset.');
  } catch (error) {
    status(`Could not restart price import test: ${error.message}`);
  } finally {
    priceTestResetInProgress = false;
  }
}
async function persist() { return persistSession(); }
const persistSession = createSerialWriter(async () => {
  if(!workspaceOwned)throw new Error('This view no longer owns the planning workspace.');
  const session = {trip,bag,offers,roundTripTickets,flightTimes,groundTimes,flightResearch,broadCache,routes,manualRoutes,destinationCandidates,destinationCandidateKey,connectionCandidates,connectionCandidateKey,parsedPlan,parseWarnings,parseSource,parsedRequest,parseDebug,sessionCleared,lastAiInterpretation};
  await chrome.storage.local.set({...persistableSession(session, {priceTestMode}),unavailableFlights,...(priceTestMode?{}:{trainCache})});
  if(priceTestMode)await chrome.storage.local.remove('trainCache');
});
function showPlanPreview() {
  const target=$('parsedResult'), warnings=$('parsedWarnings');
  const matches=parsedPlan && parsedRequest===$('request').value.trim();
  if (!matches) {
    target.hidden=true; warnings.hidden=true;
    target.replaceChildren(); warnings.replaceChildren(); return;
  }
  const notes=interpretedTripNotes(parsedPlan,getFormTrip(),{
    formatDate:d=>`${dateDisplay(d)} ${d.slice(0,4)}`,
    locationLabel:code=>`${airportName(code)} (${code})`
  });
  const notices=[...new Set([...parseWarnings,...parsedPlan.questions.map(q=>`Question: ${q}`)])];
  if(parseSource==='sample') notices.unshift('Sample output — not AI-generated.');
  target.hidden=!notes.length;
  target.innerHTML=notes.length?`<details class="manual-import-tools"><summary>Other details from your request</summary><div class="manual-import-content"><ul>${notes.map(x=>`<li>${escapeHtml(x)}</li>`).join('')}</ul></div></details>`:'';
  warnings.hidden=!notices.length;
  warnings.innerHTML=notices.length?`<strong>Check before searching</strong><ul>${notices.map(x=>`<li>${escapeHtml(x)}</li>`).join('')}</ul>`:'';
}
// Interpretation fills the single existing review form. Do not reapply saved
// interpretations on startup: manual edits are authoritative until reinterpreted.
async function setParsedPlan(raw,source,sourceText=$('request').value.trim(),debug=null,serverWarnings=null) {
  if(sourceText!==$('request').value.trim()){
    planFeedback('Your trip description changed while interpreting. Interpret the updated text again.');
    return false;
  }
  if(workflowRunning||broadBatchRunning||broadImportBusy||trainBatchBusy||trainImportBusy||$('generate').disabled){
    planFeedback('Finish the current research before interpreting your trip again.');
    return false;
  }
  // Normalize again locally, preserving the raw diagnostics for developer review.
  if(source==='ai') {
    const local=normalizeTripWithDiagnostics(sourceText,raw,{referenceDate:debug?.referenceDate || localDate()});
    if(local.corrections.length) debug={...debug,clientCorrections:local.corrections};
    raw=local.plan;
  }
  const result=validateTripPlan(raw);
  parsedPlan=result.plan;
  parsedRequest=sourceText;
  parseWarnings=[...new Set([...result.warnings,...(Array.isArray(serverWarnings)?serverWarnings.filter(x=>typeof x==='string').slice(0,15):[])])];
  parseSource=source;
  parseDebug=debug;
  const applied=applyPlanToForm(parsedPlan,getFormTrip(),bag);
  const guarded=protectReviewedTrip(applied.trip,{parsedPlan,parsedRequest});
  trip=guarded.trip;
  bag=applied.bag;
  setForm();
  showPlanPreview();
  $('tripConstraints').open=true;
  const retained=applied.retained.length?` Kept previous values for: ${applied.retained.join(', ')}. Please verify.`:'';
  planFeedback(`Review your trip below, then select Find my best routes.${retained} ${guarded.notices.join(' ')} ${guarded.error||''}`.trim());
  await persist();
  return true;
}
const staleInterpretationNotice='Description changed. Interpret again to refill the trip form.';
$('request').addEventListener('input',()=>{
  updateTripSnapshot();
  showPlanPreview();
  if(parsedPlan && parsedRequest!==$('request').value.trim()) $('planFeedback').textContent=staleInterpretationNotice;
  else if($('planFeedback').textContent===staleInterpretationNotice) $('planFeedback').textContent='';
});
$('startDate').addEventListener('change',showPlanPreview);
$('interpret').addEventListener('click', async()=>{
  if(broadBatchRunning || broadImportBusy){planFeedback('Finish importing flight searches before changing your trip.');return;}
  if(workflowRunning||trainBatchBusy||trainImportBusy){planFeedback('Finish searching routes before changing your trip.');return;}
  const description = $('request').value.trim();
  if (!description) { planFeedback('Describe your trip first.'); return; }
  $('interpret').disabled = true;
  $('interpret').textContent = 'Interpreting…';
  planFeedback('Interpreting your trip…');
  try {
    const referenceDate=localDate();
    if (lastAiInterpretation?.request===description &&
        lastAiInterpretation.referenceDate===referenceDate && lastAiInterpretation.plan) {
      if(await setParsedPlan(lastAiInterpretation.plan,'ai',description,lastAiInterpretation.debug||null,lastAiInterpretation.warnings))
        planFeedback('Restored your earlier AI interpretation from this device (no Groq request). '+$('planFeedback').textContent);
      return;
    }
    const response = await fetch('http://127.0.0.1:8787/parse-trip', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ request:description, referenceDate }),
      signal: AbortSignal.timeout(35000)
    });
    let data;
    try { data = await response.json(); }
    catch { throw new Error('Local server returned an invalid response.'); }
    if (!response.ok) throw new Error(data.error || `Server error ${response.status}`);
    if(!await setParsedPlan(data.plan,'ai',description,data.debug || null,data.warnings))return;
    lastAiInterpretation={request:description,referenceDate,plan:data.plan,debug:data.debug||null,warnings:[...parseWarnings]};
    await persist();
  } catch(error) {
    planFeedback(interpretationErrorMessage(error));
    $('tripConstraints').open=true;
  } finally {
    $('interpret').disabled = false;
    $('interpret').textContent = 'Interpret my trip →';
  }
});
// The review form is authoritative for edited endpoints and dates. Reuse the AI's
// flexible window only while its starting date still matches the reviewed form.
function generationPlan(form) {
  const validParsed = parsedPlan && parsedRequest === form.request.trim();
  const usesOriginalStart = validParsed && form.startDate === parsedPlan.depart_earliest;
  return {
    ...(validParsed ? reviewedTripLocations(form.request,form) : {}),
    origin: form.origin,
    preferred: form.destinationSearch === 'open' ? null : (form.preferred || null),
    destination_search: form.destinationSearch || 'specified',
    destination: form.destination,
    requested_regions: form.requestedRegion ? [form.requestedRegion] : [],
    depart_earliest: form.startDate,
    depart_latest: usesOriginalStart ? (parsedPlan.depart_latest || form.startDate) : form.startDate,
    arrive_latest: form.endDate,
    arrive_earliest: form.arrivalRule === 'fixed' ? form.endDate : null,
    fixed_arrival: form.arrivalRule === 'fixed',
    priority: 'balance',
    min_nights_at_preferred: validParsed ? parsedPlan.min_nights_at_preferred : null,
    max_connections: validParsed ? parsedPlan.max_connections : null,
    alternate_stops: validParsed ? parsedPlan.alternate_stops : []
  };
}
function connectionCardHtml(window,leg) {
  const info=connectionPanelData(window);
  if(!info)return '';
  const saved=(Object.hasOwn(flightTimes,leg.key)?flightTimes[leg.key]:offers[leg.key])||{};
  const enteredClock=saved.departureClock||'';
  const enteredZone=saved.departureTimezone||'';
  // This is a suggested default only; users can override it for the actual airport.
  const zone=enteredZone||(window.timezone?.includes('/')?window.timezone:'');
  const shownDeparture=info.flightTime?`${displayLocalDateTime(info.flightTime)} (${info.departureTimezone})`:'Not entered';
  const savedGround=groundTimes[window.groundKey]||{};
  const day=savedGround.arrivalDate||window.groundArrivalLocal?.slice(0,10)||leg.date;
  const arrivalClock=savedGround.arrivalClock||window.groundArrivalLocal?.slice(11)||'';
  const arrivalZone=savedGround.arrivalTimezone||(window.timezone?.includes('/')?window.timezone:'');
  return `<section class="connection-check connection-${escapeHtml(info.tone)}" aria-label="Connection buffer check">
    <div class="connection-heading"><strong>Ground → flight connection</strong><span class="connection-state">${escapeHtml(info.title)}</span></div>
    <div class="connection-facts">
      <div><span>Ground arrival</span><strong>${escapeHtml(displayLocalDateTime(info.arrival))}</strong></div>
      <div><span>Planning buffer</span><strong>${escapeHtml(info.buffer)}</strong></div>
      <div><span>Earliest onward flight</span><strong>${escapeHtml(displayLocalDateTime(info.target))}</strong></div>
    </div>
    <p class="connection-info">${escapeHtml(info.detail)} ${escapeHtml(info.timezone||'Time zone not verified')}</p>
    <details class="ground-arrival-edit" ${window.status==='ground_time_needed'?'open':''}><summary>${window.groundTimeSource==='gtfs'?'Override published ground arrival':'Enter ground arrival time'} (optional)</summary>
      <form class="ground-arrival-form" data-ground-time-form="${escapeHtml(window.groundKey)}">
        <label>Date <input type="date" name="day" value="${escapeHtml(day||'')}" required /></label>
        <label>Time <input type="time" name="clock" value="${escapeHtml(arrivalClock)}" required /></label>
        <label>Time zone <input type="text" name="timezone" value="${escapeHtml(arrivalZone)}" placeholder="Europe/Madrid" required /></label>
        <button class="secondary" type="submit">Use ground arrival</button>
        ${savedGround.arrivalDate?`<button class="ghost" type="button" data-clear-ground-time="${escapeHtml(window.groundKey)}">Clear entered time</button>`:''}
      </form>
    </details>
    <form class="connection-time-form" data-flight-time-form="${escapeHtml(leg.key)}">
      <div><label>Flight departure <input type="time" name="clock" value="${escapeHtml(enteredClock)}" required /></label></div>
      <div><label>Airport time zone <input type="text" name="timezone" value="${escapeHtml(zone)}" placeholder="Europe/Madrid" required /></label></div>
      <button class="secondary" type="submit">Check time</button>
      ${enteredClock?`<button class="ghost" type="button" data-clear-flight-time="${escapeHtml(leg.key)}">Clear time</button>`:''}
    </form>
    ${info.flightTime?`<p class="connection-info">Entered flight: ${escapeHtml(shownDeparture)}</p>`:''}
  </section>`;
}
function comparisonLimit(){return visibleComparisonLimit(view.dashboard,document.body.dataset.researchPhase,RECOMMENDATION_LIMIT);}
function selectionState(row){return itinerarySelectionState(row,{phase:document.body.dataset.researchPhase,running:workflowRunning||broadBatchRunning||broadImportBusy||trainBatchBusy||trainImportBusy});}
function displayedComparisons(comparisons){
  const selected=view.dashboard&&selectedComparisonId?comparisons.find(row=>String(row.route.id)===selectedComparisonId):null;
  if(selected&&selectionState(selected).allowed)return [selected];
  if(selectedComparisonId)selectedComparisonId=null;
  return $('showAllRouteDetails').checked?comparisons:comparisons.slice(0,comparisonLimit());
}
const airportCities=new Map(LOCATION_RECORDS.map(([code,city])=>[code,city]));
const comparisonCity=code=>airportCities.get(code)||airportName(code);
const routeCity=(route,code)=>route.intendedCities?.[code]||comparisonCity(code);
const cityTransferNote=(route,code)=>{
  if(route.cityStay&&route.primaryStay?.destination===code)return 'Destination terminal-to-city travel time and fare not included.';
  const intended=route.intendedCities?.[code],row=LOCATION_RECORDS.find(r=>r[0]===code);
  return intended&&row&&fold(intended)!==fold(baseMunicipality(row)) ? 'Airport-to-city travel time and fare not included.' : '';
};
const MODE_SYMBOLS={flight:'✈',train:'<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M12 3v8M8 18l-2 3m10-3 2 3"/><circle cx="9" cy="14.5" r=".8"/><circle cx="15" cy="14.5" r=".8"/></svg>',transfer:'↔',bus:'▣',ferry:'≈',drive:'▣',walk:'⋯'};
function compactRoutePath(route){
  const nodes=comparisonRouteNodes(route,code=>routeCity(route,code));
  return `<div class="comparison-path">${nodes.map(node=>`${node.mode?`<span class="comparison-segment" aria-label="${escapeHtml(modeLabel(node.mode))}"><span aria-hidden="true">${MODE_SYMBOLS[node.mode]||'→'}</span><small>${escapeHtml(modeLabel(node.mode))}</small></span>`:''}<span class="comparison-stop${node.preferred?' preferred-stop':''}">${node.code?`<strong>${escapeHtml(node.code)}</strong>`:''}<span class="comparison-city">${escapeHtml(node.label)}</span></span>`).join('')}</div>`;
}
function render() {
  const comparisons=rankedComparisons();
  const allRoutes=comparisons.map(row=>row.route);
  const details=displayedComparisons(comparisons);
  $('showAllRouteDetailsLabel').hidden=Boolean(selectedComparisonId)||allRoutes.length<=comparisonLimit();
  if(view.dashboard){
    $('backToComparisons').hidden=!selectedComparisonId;
    document.body.classList.toggle('itinerary-selected',Boolean(selectedComparisonId));
    document.body.classList.toggle('new-trip-empty',sessionCleared&&allRoutes.length===0);
    if($('newTrip'))$('newTrip').disabled=workflowRunning||broadBatchRunning||broadImportBusy||trainBatchBusy||trainImportBusy;
    document.querySelector('#routeResults h2').textContent=selectedComparisonId?'Your selected itinerary':$('showAllRouteDetails').checked?'All routes':document.body.dataset.researchPhase==='complete'?`Your top ${Math.min(comparisonLimit(),allRoutes.length)} routes`:'Top routes';
  }
  $('bufferSummary').textContent=connectionOverview(details.map(x=>x.route),offers,{bufferMinutes:Number(trip.connectionBuffer)||180,flightTimes,groundTimes});
  $('routeCount').textContent = `${details.length} of ${allRoutes.length}`;
  renderBroadResearch(comparisons);
  renderTrainResearch();
  const developerDetails=$('showDeveloperRouteDetails').checked;
  const openRoutes=new Set([...$('routes').querySelectorAll('details.route[open]')].map(el=>el.dataset.routeId));
  const openJourneyTools=new Set([...$('routes').querySelectorAll('details.journey-tools[open]')].map(el=>JSON.stringify([el.closest('details.route')?.dataset.routeId,el.dataset.journeyTools])));
  const openDiagnostics=new Set([...$('routes').querySelectorAll('details.route-diagnostics[open]')].map(el=>el.closest('details.route')?.dataset.routeId));
  $('routes').innerHTML = details.map((comparison,i) => {
    const {route}=comparison;
    const summary=itineraryPriceDisplay(comparison);
    const roundTripPairs = new Map(findRoundTripPairs(route.legs).map(pair => [pair.outboundIndex, pair.returnIndex]));
    const totalLabel = summary.amount===null ? '—' : `${money(summary.amount)}${summary.missing?'+':''}`;
    const ticketCount=matchingTicketsForRoute(route,roundTripTickets).length;
    const ticketSuffix=ticketCount?` · ${ticketCount} linked round-trip ticket${ticketCount===1?'':'s'} (counted once)`:'';
    const totalSub = summary.amount===null?'No fare available':(summary.missing?'Known subtotal':summary.label);
    const coverage=`${summary.priced}/${summary.totalLegs} legs priced · ${summary.indicative} indicative · ${summary.checked} checked${comparison.assessment.assumedTransfers?` · ${comparison.assessment.assumedTransfers} assumed local transfer(s)` : ''}${summary.missing?` · ${summary.missing} unpriced/blocked`:''}${ticketSuffix}`;
    const stay = route.primaryStay;
    const selectedStay=comparison.destinationStay;
    const stayText = stay ? `<p class="stay-note">${escapeHtml(placeName(stay.destination))} · ${selectedStay?`${selectedStay.nights} calendar night(s) · approx. ${Math.floor(selectedStay.minutes/60)}h ${selectedStay.minutes%60}m (${escapeHtml(selectedStay.arrivalDate)} ${escapeHtml(displayClock(selectedStay.arrivalClock))}–${escapeHtml(selectedStay.departureDate)} ${escapeHtml(displayClock(selectedStay.departureClock))}, selected local times; transfers excluded)`:`up to ${stay.possibleNights} planned calendar nights (${escapeHtml(stay.arrivalDate)}–${escapeHtml(stay.departureDate)}); selected stay times unavailable`}</p>` : '';
    const windows=connectionWindows(route,offers,{bufferMinutes:Number(trip.connectionBuffer)||180,flightTimes,groundTimes});
    const windowsByFlight=new Map(windows.map(window=>[window.flightLegIndex,window]));
    const routeTickets=matchingTicketsForRoute(route,roundTripTickets);
    const ticketByIndex=new Map(routeTickets.flatMap(match=>[[match.outboundIndex,{...match,position:'outbound'}],[match.returnIndex,{...match,position:'return'}]]));
    const routeDescription=route.networkEvidence
      ? route.legs.some(l=>l.resolvedOmioAlternative)?'Omio nearby-station journey · airport transfer unresolved':route.legs.some(l=>l.resolvedOmioCity)?'Omio city search · indicative train journey':route.networkEvidence.kind==='gtfs_corridor'?'GTFS corridor · rail service not yet researched':route.networkEvidence.kind==='geographic_plausibility'?'Geographic candidate · rail service not yet researched':`GTFS ${route.networkEvidence.dateVerified?'scheduled ground time':'route pattern'}`
      :route.manual?'Custom multimodal route':route.flightNetworkEvidence?'Published flight connection pattern · WhatFliesWhere (date-specific service unverified)':route.legs.length===2?'Basic flight route':'Connecting flight pattern';
    const legs = route.legs.map((leg, legIndex) => {
      const offer = offers[leg.key];
      const ticketMatch=ticketByIndex.get(legIndex);
      const shared=ticketMatch?.ticket;
      const localQuote = groundQuotes[routeTransferQuoteKey(route,leg)];
      const googleFare = GOOGLE_ROUTES_ENABLED && validDatedTransitResult(leg,localQuote) ? localQuote.fare.amount : null;
      const transferIndex = legIndex;
      const timeHint = suggestedTransferTime(route,transferIndex);
      const transferWidget=GOOGLE_ROUTES_ENABLED && leg.mode==='transfer' ? `<details class="ground-research"><summary>Research local transit with Google Maps</summary>
        <form data-google-ground="${escapeHtml(leg.key)}" data-google-ground-route="${escapeHtml(route.id)}">
          <label>Time to plan for <input name="localTime" type="datetime-local" value="${escapeHtml(timeHint?.localTime||'')}" required /></label>
          <label>Time zone <input name="timeZone" value="${escapeHtml(timeHint?.timeZone||'')}" placeholder="Europe/Madrid" required /></label>
          <label>Search for <select name="timeKind"><option value="departure" ${timeHint?.timeKind==='departure'?'selected':''}>Depart at</option><option value="arrival" ${timeHint?.timeKind==='arrival'?'selected':''}>Arrive by</option></select></label>
          <p class="helper">${escapeHtml(timeHint?.note||'')}. Google may not provide the fare.</p>
          <button class="secondary" type="submit">Find transit options</button>
        </form>
        ${localQuote ? `<p class="helper">© Google Maps · ${localQuote.found?`Duration: ${localQuote.routes[0]?.durationMinutes??'?'} min · ${localQuote.fare?`${escapeHtml(localQuote.fare.currencyCode)} ${localQuote.fare.amount.toFixed(2)} (estimate)`:'Fare unavailable'}`:'No transit route returned'}${googleFare===null?' · Not included in trip total':''}. Check the actual stop and date.</p>
        ${localQuote.routes?.[0]?.transit?.length ? `<p class="helper">${localQuote.routes[0].transit.map(step=>`${escapeHtml(step.line||step.mode)}: ${escapeHtml(step.from)} → ${escapeHtml(step.to)}`).join(' · ')}</p>`:''}
        <a class="link" target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/dir/?api=1&amp;origin=${encodeURIComponent(leg.fromKind==='airport'?airportName(leg.from):(leg.fromLabel||leg.from))}&amp;destination=${encodeURIComponent(leg.toKind==='airport'?airportName(leg.to):(leg.toLabel||leg.to))}&amp;travelmode=transit">Review in Google Maps ↗</a>
        ${localQuote.fare?.currencyCode==='EUR' && !localQuote.acceptedForComparison && localQuote.requestedDate===leg.date ? `<button class="secondary" type="button" data-accept-ground="${escapeHtml(leg.key)}" data-accept-ground-route="${escapeHtml(route.id)}">Use this estimated fare in comparison</button>`:''}`:''}
      </details>` : '';
      const chosen=comparison.selected[legIndex];
      const price=legPriceDisplay(chosen);
      const cost=price.tone==='conflict'?`<span class="tag leg-price-conflict">${price.label}</span>`:
        shared ? `<div class="journey-fare">${ticketMatch.position==='outbound'?money(shared.totalEur):'Included'}<small>Linked round-trip ticket</small></div>`
        :price.tone==='missing'?`<span class="tag">${price.label}</span>`:
        `<div class="journey-fare">${money(chosen.costEur)}${chosen.kind==='assumed_transfer_estimate'?'<small>Estimated transfer</small>':chosen.kind==='google_transit_estimate'?'<small>Transit estimate</small>':price.tone==='checked'?'<small>Recorded fare</small>':''}</div>`;
      const trainHint=chosen?.kind==='train_estimate'?chosen.option:null;
      const timing=journeyTiming(leg,chosen);
      const endpoint=side=>{
        const code=leg[side],isAirport=leg.mode==='flight'||leg[`${side}Kind`]==='airport';
        const name=isAirport?compactCityLabel(routeCity(route,code)):leg[`${side}Label`]||route.places?.[code]||placeName(code);
        return `${escapeHtml(name)}${isAirport?` <span class="journey-code">${escapeHtml(code)}</span>`:''}`;
      };
      const scheduled=timing.departure&&timing.arrival?`<div class="journey-clock">${escapeHtml(displayClock(timing.departure))} <span>→</span> ${escapeHtml(displayClock(timing.arrival))}${timing.arrivalOffset?` <small>+${timing.arrivalOffset}d</small>`:timing.arrivalOffset===null?'<small>Arrival date unconfirmed</small>':''}</div>`:
        leg.evidence==='gtfs_scheduled'?`<div class="journey-clock">${escapeHtml(leg.departureLocal)} → ${escapeHtml(leg.arrivalLocal)}</div>`:
        leg.mode==='transfer'?'<div class="journey-clock journey-unknown">Transfer time to confirm</div>':`<div class="journey-clock journey-unknown">${offer?.departureClock?`Departs ${escapeHtml(displayClock(offer.departureClock))} · arrival unconfirmed`:'Schedule to confirm'}</div>`;
      const carrierNote=[timing.carrier,timing.stops===0?'Nonstop':timing.stops>0?`${timing.stops} stop${timing.stops===1?'':'s'}`:''].filter(Boolean).join(' · ');
      const stayBreak=selectedStay&&stay&&legIndex===primaryStayLegIndices(route).departureIndex?`<div class="journey-stay"><span aria-hidden="true">☀</span><div><strong>${escapeHtml(readableStay(selectedStay.minutes))} in ${escapeHtml(compactCityLabel(routeCity(route,stay.destination)))}</strong><small>${dateDisplay(selectedStay.arrivalDate)} – ${dateDisplay(selectedStay.departureDate)} · ${selectedStay.nights} calendar night${selectedStay.nights===1?'':'s'}${cityTransferNote(route,stay.destination)?` · ${escapeHtml(cityTransferNote(route,stay.destination))}`:''}</small></div></div>`:'';
      const gap=sameAirportConnectionMinutes(comparison.selected[legIndex-1],chosen,stay?.destination);
      const gapNote=gap===null?'':`<div class="journey-gap">${escapeHtml(readableStay(gap))} between flights · check connection protection</div>`;
      const research=flightResearch[leg.key];
      const sourceUrl=shared?.sourceUrl || offer?.source || research?.sourceUrl || '';
      const source=sourceUrl ? `<a class="link" target="_blank" rel="noopener noreferrer" href="${escapeHtml(sourceUrl)}">Reviewed source ↗</a>` : '';
      const researchNote=leg.mode==='flight'&&research?.reviewedByUser
        ? `<div class="import-source-note">User-reviewed${research.carrier?` · ${escapeHtml(research.carrier)}`:''}${research.flightNumber?` ${escapeHtml(research.flightNumber)}`:''}${research.stops!==null?` · ${research.stops} stop(s)`:''}${research.departureClock?` · departs ${escapeHtml(displayClock(research.departureClock))}`:''}${research.arrivalClock?` · arrives ${escapeHtml(displayClock(research.arrivalClock))}${research.arrivalDayOffset?` (+${research.arrivalDayOffset}d)`:''}`:''}</div>`:'';
      const returnIndex = roundTripPairs.get(legIndex);
      const roundTripButton = returnIndex === undefined ? '' :
        `<button class="secondary" data-roundtrip-route="${escapeHtml(route.id)}" data-roundtrip-index="${legIndex}" title="Search ${escapeHtml(leg.from)} to ${escapeHtml(leg.to)} on ${escapeHtml(leg.date)} and return ${escapeHtml(route.legs[returnIndex].date)}">Round trip ↗</button>`;
      const ticketButton=returnIndex===undefined?'':`<button class="secondary" data-price-roundtrip-route="${escapeHtml(route.id)}" data-price-roundtrip-index="${legIndex}">${shared?'Edit linked ticket €':'Price as round trip €'}</button>`;
      const returnNote = returnIndex === undefined ? '' : `<div class="leg-meta">Return: ${dateDisplay(route.legs[returnIndex].date)} · ${escapeHtml(airportName(leg.to))} → ${escapeHtml(airportName(leg.from))}</div>`;
      const trainQuoteNote=trainHint?`<div class="leg-meta">${trainHint.fromStation&&trainHint.fromStation!==(route.places?.[leg.from]||placeName(leg.from))?`${escapeHtml(trainHint.fromStation)} `:''}${escapeHtml(displayClock(trainHint.departureClock))} → ${trainHint.toStation&&trainHint.toStation!==(route.places?.[leg.to]||placeName(leg.to))?`${escapeHtml(trainHint.toStation)} `:''}${escapeHtml(displayClock(trainHint.arrivalClock))}${trainHint.operator?` · ${escapeHtml(trainHint.operator)}`:''}${trainHint.transferRequired?' · airport transfer not included':''}</div>`:'';
      const flightTimeNote=leg.mode==='flight' && !windowsByFlight.has(legIndex) && offer?.departureClock
        ? `<div class="leg-meta">Saved departure: ${escapeHtml(displayClock(offer.departureClock))} (${escapeHtml(offer.departureTimezone||'time zone unspecified')})</div>`:'';
      const check=windowsByFlight.get(legIndex);
      const toolsVisible=showJourneyTools({developer:developerDetails,price,connection:check,leg,pendingCapture:Boolean(pendingFlightCapture?.text)});
      return `${stayBreak}${gapNote}<div class="leg journey-leg${lastSavedFareKey===leg.key||lastSavedTicketKeys.includes(leg.key)?' leg-updated':''}" data-leg-key="${escapeHtml(leg.key)}">
        <div class="journey-icon" aria-hidden="true">${MODE_SYMBOLS[leg.mode]||'→'}</div>
        <div class="journey-main"><div class="journey-meta">${dateDisplay(leg.date)} · ${escapeHtml(modeLabel(leg.mode))}${carrierNote?` · ${escapeHtml(carrierNote)}`:''}</div><div class="journey-title">${endpoint('from')} <span class="journey-arrow">→</span> ${endpoint('to')}</div>${scheduled}${leg.mode==='train'&&trainHint?.transferRequired?'<div class="journey-meta">Airport transfer not included</div>':''}
          ${leg.mode==='transfer'?'<div class="journey-meta">Local connection · check timing and fare</div>':''}</div>
        <div class="journey-actions">${cost}<button class="secondary journey-search" data-search="${escapeHtml(leg.key)}">${leg.mode==='flight'?'Find flight':leg.mode==='transfer'?'Directions':`Find ${escapeHtml(leg.mode)}`} ↗</button></div>
        ${toolsVisible?`<details class="journey-tools" data-journey-tools="${escapeHtml(leg.key)}" ${openJourneyTools.has(JSON.stringify([String(route.id),leg.key]))?'open':''}><summary>${developerDetails?'Fare &amp; connection tools':price.tone==='missing'?'Complete fare':check&&check.status!=='meets_buffer'?'Check connection':leg.mode==='transfer'?'Check transfer':'Review journey'}</summary><div class="journey-tools-content">
          ${check?connectionCardHtml(check,leg):''}${leg.evidence==='omio_alternative'?'<p class="helper">Omio nearby-station option (indicative).</p>':leg.evidence==='rail_search_pending'?'<p class="helper">Station discovery / schedule unverified.</p>':leg.evidence==='gtfs_scheduled'?`<p class="helper">GTFS scheduled ground leg · ${escapeHtml(leg.scheduleTimezone||'feed-local')}</p>`:leg.evidence==='gtfs_trip_pattern'?'<p class="helper">GTFS trip pattern (date unverified).</p>':''}${Number.isFinite(leg.omioDistanceKm)?`<p class="helper">Omio reports +${escapeHtml(leg.omioDistanceKm)} km from requested airport · transfer date/time and fare not verified.</p>`:''}${returnNote}${flightTimeNote}${trainQuoteNote}${shared?`<p class="helper">${escapeHtml(shared.seller)} · covers ${escapeHtml(shared.outbound.date)} and ${escapeHtml(shared.returning.date)}</p>`:''}${researchNote}${source}
          <div class="journey-tool-buttons">${roundTripButton}${ticketButton}
          ${leg.mode==='flight'?`<button class="ghost" data-import-flight="${escapeHtml(leg.key)}">Import flight</button>`:''}
          ${leg.mode==='train'?`<button class="ghost" data-import-train="${escapeHtml(leg.key)}">Import train</button>`:''}
          <button class="ghost" data-edit="${escapeHtml(leg.key)}">${shared?'Edit linked ticket':offer?'Edit fare':'Enter fare'}</button></div>${transferWidget}</div></details>`:''}</div>`;
    }).join('');
    const dests = [route.legs[0].from,...route.legs.map(l=>l.to)].map(code=>route.places?.[code]||placeName(code)).join(' → ');
    const assessment=comparison.assessment;
    const modeText=route.legs.every(l=>l.mode==='train')?'Rail':route.legs.some(l=>l.mode==='train')&&route.legs.some(l=>l.mode==='flight')?'Flight + rail':route.legs.every(l=>l.mode==='flight')?'Flights':'Mixed transport';
    const stayShort=selectedStay?`${selectedStay.nights} nights · ${Math.floor(selectedStay.minutes/60)}h ${selectedStay.minutes%60}m at ${placeName(stay.destination)}`:stay?`${stay.possibleNights} planned nights · timing unverified`:'Destination stay not specified';
    const chips=route.legs.map(l=>`<span class="route-segment"><span class="segment-mode">${escapeHtml(modeLabel(l.mode))}</span><span aria-hidden="true">→</span><span>${escapeHtml(l.toKind==='airport'||l.mode==='flight'?l.to:l.toLabel||route.places?.[l.to]||l.to)}</span></span>`).join('');
    const flag=summary.conflict?'Connection conflict':comparison.deadline?.status==='conflict'?'Arrival deadline conflict':comparison.uncheckedConnections?'Connections need checking':summary.missing?'Incomplete estimate':comparison.deadline?.status==='unknown'?'Arrival date needs checking':'No known planning-buffer conflict';
    const flags=assessment.flags.filter(Boolean);
    const travelerWarnings=travelerItineraryWarnings(comparison);
    const compact=view.dashboard;
    const actualRank=comparisons.indexOf(comparison)+1;
    const displayTitle=compact?comparisonTitle(route,code=>routeCity(route,code)):route.name;
    const displayStay=compact&&selectedStay&&stay?`${readableStay(selectedStay.minutes)} at ${compactCityLabel(routeCity(route,stay.destination))} · ${selectedStay.nights} calendar night${selectedStay.nights===1?'':'s'}`:stayShort;
    const warning=compact&&flag==='No known planning-buffer conflict'?'':flag;
    const cityTransferWarning=[...new Set([...Object.keys(route.intendedCities||{}),...(route.cityStay&&stay?[stay.destination]:[])].map(code=>cityTransferNote(route,code)).filter(Boolean))].join(' ');
    const warningText=[warning,cityTransferWarning,assessment.assumedTransfers?(compact?'Estimated airport transfer':'assumed transfers'):'',assessment.stale?'Stale quotes':''].filter(Boolean).join(' · ');
    const selectedActions=compact&&selectedComparisonId===String(route.id)?`<div class="selected-itinerary-actions"><div class="selected-action-buttons"><button class="secondary" type="button" data-copy-itinerary="${escapeHtml(route.id)}">Copy travel plan</button><button class="primary" type="button" data-book-itinerary="${escapeHtml(route.id)}">Book now ↗</button></div><p class="helper">Opens provider searches and transfer directions. Confirm the selected times, fares and ticket conditions before booking.</p><p class="helper" role="status" data-book-feedback></p><p class="helper" role="status" data-copy-feedback></p><textarea class="copy-fallback" aria-label="Travel plan to copy manually" readonly hidden></textarea></div>`:'';
    const selection=selectionState(comparison);
    const selectionButton=compact&&!selectedComparisonId?(selection.allowed?`<button class="primary choose-itinerary" type="button" data-choose-route="${escapeHtml(route.id)}">Choose this itinerary</button>`:selection.reason?`<p class="helper">${escapeHtml(selection.reason)}</p>`:''):'';
    return `<details class="route ${summary.complete&&!summary.indicative&&!summary.conflict?'route-complete':''}" data-route-id="${escapeHtml(route.id)}" ${openRoutes.has(String(route.id))||selectedComparisonId===String(route.id)?'open':''}>
      <summary class="route-summary"><div class="route-head"><div class="route-title-block"><span class="route-kicker">${selectedComparisonId?'Selected itinerary':actualRank===1?'01 · Top ranked':String(actualRank).padStart(2,'0')} · ${escapeHtml(modeText)}</span><h3>${escapeHtml(displayTitle)}</h3></div><div class="route-cost">${totalLabel}<small>${totalSub}</small></div></div>
      ${compact?compactRoutePath(route):`<div class="route-path"><span>${escapeHtml(route.legs[0].fromKind==='airport'||route.legs[0].mode==='flight'?route.legs[0].from:route.legs[0].fromLabel||route.places?.[route.legs[0].from]||route.legs[0].from)}</span>${chips}</div>`}
      <div class="route-stay-short">${escapeHtml(displayStay)}</div><div class="route-summary-footer"><span>${escapeHtml(warningText)}</span><span class="expand-label">View itinerary</span></div></summary>
      <div class="route-body">${comparison.deadline?.status==='conflict'?`<p class="stay-note">Final arrival ${escapeHtml(comparison.deadline.arrivalDate)} violates ${escapeHtml(comparison.deadline.rule==='fixed'?'required arrival date':'arrival deadline')} ${escapeHtml(comparison.deadline.date)}.</p>`:comparison.deadline?.status==='unknown'?`<p class="stay-note">Final arrival date needs checking against ${escapeHtml(comparison.deadline.date)}.</p>`:''}<div class="journey-timeline">${legs}</div>
      <div class="itinerary-notes">${travelerWarnings.length?`<ul>${travelerWarnings.map(note=>`<li>${escapeHtml(note)}</li>`).join('')}</ul>`:''}<p>Prices are estimates. Confirm fares, baggage fees and connection arrangements before booking.</p></div>
      ${developerDetails?`<details class="manual-import-tools route-diagnostics" ${openDiagnostics.has(String(route.id))?'open':''}><summary>Optimization &amp; fare details</summary><div class="manual-import-content"><p class="helper">${escapeHtml(routeDescription)}</p><div class="route-dest">${escapeHtml(dests)}</div><p class="route-coverage">${escapeHtml(coverage)}${comparison.selected.some(s=>s.cacheAge==='stale')?' · Some quotes are over 24 hours old':''}</p>${stayText}<p class="helper">${escapeHtml(rankingExplanation(trip.goal,assessment))}</p>${flags.length?`<ul class="helper">${flags.map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul>`:''}${comparison.observedDurationMinutes?`<p class="helper">Captured flight journey duration: ${Math.floor(comparison.observedDurationMinutes/60)}h ${comparison.observedDurationMinutes%60}m${comparison.unknownDurations?` · ${comparison.unknownDurations} unknown duration(s)`:''} (includes provider layovers; excludes waits between separately researched legs and local transfers)</p>`:''}${comparison.optimization?`<p class="helper">Joint schedule search: ${comparison.optimization.retainedOptions} distinct journey choices (${comparison.optimization.capturedOptions} input choices) · ${comparison.optimization.transitions} connection checks · ${comparison.optimization.finalistCount??1} retained schedule finalist(s). Airport transfer buffers are preliminary.</p>`:''}
      ${route.legs.some(l=>l.researchEndpoints)?'<p class="helper">Rail search endpoints are unresolved; create a custom route with actual stations after researching.</p>':`<button class="secondary route-copy" data-copy-route="${escapeHtml(route.id)}">${route.manual?'Edit multimodal route':'Make multimodal copy'}</button>`}
      ${route.networkEvidence?.sourceUrl?`<a class="link" target="_blank" rel="noopener noreferrer" href="${escapeHtml(route.networkEvidence.sourceUrl)}">GTFS source ↗</a>`:''}${route.networkEvidence?.attribution?`<p class="helper">${escapeHtml(route.networkEvidence.attribution)}</p>`:''}${route.manual?`<button class="danger route-copy" data-remove-manual="${escapeHtml(route.id)}">Remove</button>`:''}</div></details>`:''}${selectionButton}${selectedActions}</div></details>`;
  }).join('')||'<p class="empty-routes">Your recommendations will appear here after route discovery.</p>';
}
// Independent rail research workflow. Prices from result cards remain indicative
// until a traveler confirms the exact one-way itinerary and ticket conditions.
function trainTasks(){return trainResearchTasks(visibleBaseRoutes());}
function trainPanel(){
  let panel=$('trainResearch');
  if(panel)return panel;
  panel=document.createElement('details');
  panel.id='trainResearch';panel.className='card broad-research';
  panel.innerHTML='<summary>Advanced · Train searches and retries</summary><div class="research-detail-content" id="trainSearchList"></div>';
  $('broadResearch').insertAdjacentElement('afterend',panel);
  panel.addEventListener('click',async event=>{
    if(event.target.closest('#trainImportAll')){await importAllTrains();return;}
    if(event.target.closest('#trainBatchStop')){trainBatchStop=true;status('Stopping train research; the current search will not be saved.');return;}
    if(workflowRunning||broadBatchRunning||broadImportBusy||trainBatchBusy||trainImportBusy)return;
    const open=event.target.closest('[data-train-open]');
    const capture=event.target.closest('[data-train-capture]');
    const clear=event.target.closest('[data-train-clear]');
    const restore=event.target.closest('[data-train-restore]');
    if(restore){delete trainCache[restore.dataset.trainRestore];await persist();render();status('Train exclusion removed. Research this search again.');return;}
    if(open){const task=trainTasks().find(t=>t.key===open.dataset.trainOpen);if(task)await openAndImportTrain(task);}
    if(capture){const task=trainTasks().find(t=>t.key===capture.dataset.trainCapture);if(task)openTrainImport(task.key);}
    if(clear){delete trainCache[clear.dataset.trainClear];await persist();render();status('Indicative train quote cleared.');}
  });
  return panel;
}
function trainEditor(){
  let editor=$('trainImport');
  if(editor)return editor;
  editor=document.createElement('section');
  editor.id='trainImport';editor.className='card offer-editor';editor.hidden=true;
  editor.innerHTML=`<div class="editor-title"><h2>Import a train search</h2><button class="ghost" id="trainImportClose" type="button">Close</button></div>
    <p id="trainImportLeg" class="helper"></p>
    <p class="helper">Search results are not verified booking prices. Check the requested cities/airports and actual stations, travel date, one-way trip, operator, passenger count and ticket conditions before importing.</p>
    <div class="import-actions"><button class="secondary" id="trainImportOpen" type="button">Open train search ↗</button><button class="secondary" id="trainImportCapture" type="button">Capture visible train results</button></div>
    <p id="trainImportStatus" class="helper" role="status"></p>
    <label for="trainImportSource">Train search URL</label><input id="trainImportSource" type="url" placeholder="https://www.omio.com/…" />
    <label for="trainImportText">Or paste one train journey result (for manual review)</label><textarea id="trainImportText" rows="4" placeholder="e.g. 08:00 → 10:45 · Barcelona Sants → Madrid Atocha · €45.90"></textarea>
    <button id="trainImportParse" class="secondary" type="button">Analyze pasted train result</button>
    <label for="trainImportChoice">Captured EUR-priced journey</label><select id="trainImportChoice"></select>
    <label for="trainImportFare">Fare to save (€)</label><input id="trainImportFare" type="number" min="0.01" max="5000" step="0.01" />
    <label class="import-confirm"><input id="trainImportConfirmed" type="checkbox"/> I checked this one-way train's actual departure and arrival stations, travel date, EUR fare, passenger count and fare conditions on the provider page.</label>
    <div class="import-actions"><button class="secondary" id="trainCacheSave" type="button">Cache indicative train quote</button><button class="primary" id="trainFareSave" type="button">Save checked train fare</button></div>`;
  trainPanel().appendChild(editor);
  $('trainImportClose').addEventListener('click',()=>{editor.hidden=true;});
  $('trainImportOpen').addEventListener('click',()=>{if(workflowRunning||trainImportBusy||trainBatchBusy)return;const task=trainTasks().find(t=>t.key===trainTaskKey);if(task)void openAndImportTrain(task);});
  $('trainImportCapture').addEventListener('click',()=>{if(!workflowRunning&&!trainImportBusy&&!trainBatchBusy)void captureTrainTab();});
  $('trainImportParse').addEventListener('click',()=>{
    if(workflowRunning||trainImportBusy||trainBatchBusy)return;
    const task=activeTrainReviewTask();if(!task)return;
    trainCapture={sourceUrl:$('trainImportSource').value,cards:[$('trainImportText').value]};
    displayTrainCapture(task,trainCapture);
  });
  $('trainImportChoice').addEventListener('change',()=>{
    const task=activeTrainReviewTask();if(!task||!trainCapture)return;
    try{$('trainImportFare').value=parseTrainCapture(trainCapture,task).options[Number($('trainImportChoice').value)]?.fareEur??'';}
    catch{$('trainImportFare').value='';}
  });
  async function saveTrain({checked}){
    if(workflowRunning||trainImportBusy||trainBatchBusy)return;
    const task=activeTrainReviewTask();
    if(!task)return;
    try{
      if(!$('trainImportConfirmed').checked)throw new Error('Check the provider page and confirm the exact one-way train search first.');
      const amount=Number($('trainImportFare').value);
      if(!Number.isFinite(amount)||amount<=0||amount>5000)throw new Error('Enter a valid EUR train fare.');
      const sourceUrl=$('trainImportSource').value.trim();
      const parsed=trainCapture ? parseTrainCapture({...trainCapture,sourceUrl},task):null;
      if(!parsed?.sourceUrl)throw new Error('Use the original Omio/Trainline source URL.');
      const selectedIndex=Number($('trainImportChoice').value);
      const selectedOption=parsed.options[selectedIndex];
      const option=selectedOption?.fareEur===Math.round(amount*100)/100?selectedOption:parsed.options.find(x=>x.fareEur===Math.round(amount*100)/100);
      if(!option)throw new Error('This price must match a captured train journey card. Re-capture or paste that card.');
      if(checked){
        if(task.leg.researchEndpoints)trainCache[task.key]={...parsed,selected:{...option},quoteStatus:'indicative',manualSelection:true};
        // Save the reviewed fare for every identical station/date train leg.
        // GTFS feed IDs can differ even when the operator search is identical.
        let count=0;
        for(const leg of visibleRoutes().flatMap(route=>route.legs||[])){
          if(trainResearchKey(leg)!==task.key)continue;
          offers[leg.key]=normalizedOffer({fare:amount,bagFee:0,transferCost:0,
            source:parsed.sourceUrl,note:`User-reviewed one-way train quote; confirm operator, seat and luggage terms. ${option.departureClock||''}`});
          count++;
        }
        await persist();render();editor.hidden=true;$('reviewTrainImport').hidden=true;
        status(`Saved checked ${money(amount)} train fare for ${task.from} → ${task.to} (${task.date}) across ${count} matching leg(s).`);
      }else{
        trainCache[task.key]={...parsed,selected:{...option},quoteStatus:'indicative',manualSelection:true};
        await persist();render();$('reviewTrainImport').hidden=true;
        status(`Cached indicative ${money(amount)} train quote for ${task.from} → ${task.to}. Verified fares unchanged.`);
      }
    }catch(error){$('trainImportStatus').textContent=`Could not save: ${error.message}`;}
  }
  $('trainCacheSave').addEventListener('click',()=>{void saveTrain({checked:false});});
  $('trainFareSave').addEventListener('click',()=>{void saveTrain({checked:true});});
  return editor;
}
function renderTrainResearch(){
  const panel=trainPanel(),tasks=trainTasks();
  const excluded=trainResearchTasks(candidatePool()).filter(t=>hasNoTrainsResult(t.key,trainCache));
  panel.hidden=!tasks.length&&!excluded.length;
  if(!activeTrainReviewTask()){$('reviewTrainImport').hidden=true;if($('trainImport'))$('trainImport').hidden=true;}
  if(!tasks.length&&!excluded.length)return;
  $('trainSearchList').innerHTML=`
    <p class="helper">Open a dated Omio train search to discover actual stations and fares. New intercity searches use country-qualified cities only. Eligible local airport transfers use an assumed €10 fare for comparison only; actual fares and timing remain unverified. Older airport-specific itineraries can be reviewed individually; regenerate routes to include them in automated city research. Cached quotes are indicative; the recommendations may choose another captured train to fit flight times. Manually chosen trains remain fixed. Only a separately checked fare counts as a recorded price. Google Routes API calls are paused.</p>
    <p class="helper">${tasks.length} unique rail search(es) · ${tasks.filter(t=>trainCache[t.key]).length} indicative quotes cached · up to ${searchBudget(trip.researchBudget)} new searches per batch</p>
    <div class="import-actions"><button id="trainImportAll" class="primary" type="button" ${workflowRunning||broadBatchRunning||broadImportBusy||trainImportBusy||trainBatchBusy||!automaticTrainResearchTasks(tasks).some(t=>!trainCache[t.key])?'disabled':''}>Import next train batch ↗</button>${trainBatchBusy?'<button id="trainBatchStop" class="secondary" type="button">Stop research</button>':''}</div>
    <div class="broad-searches">${tasks.map(task=>{
      const quote=indicativeTrainQuote(trainCache,task.leg);
      return `<div class="broad-task"><div><strong>${escapeHtml(task.from)} → ${escapeHtml(task.to)} · ${escapeHtml(task.date)}</strong>
      <small>${quote?`${money(quote.fareEur)} ${trainCache[task.key]?.manualSelection?'manually selected':'cached reference'} indicative · ${escapeHtml(quote.capturedAt)}`:'Not researched'} · used by ${task.routeCount} itinerary(ies)${automaticTrainResearchTasks([task]).length?'':' · legacy airport search; manual only'}${quote?.cityFallback?' · city fallback; transfer required':quote?.transferRequired?' · nearby station; transfer required':''}</small></div>
      <div><button class="secondary" data-train-open="${escapeHtml(task.key)}">Open and import ↗</button>
      <button class="ghost" data-train-capture="${escapeHtml(task.key)}">Review/import</button>
      ${quote?`<button class="ghost" data-train-clear="${escapeHtml(task.key)}">Clear</button>`:''}</div></div>`;
    }).join('')}${excluded.map(task=>`<div class="broad-task"><div><strong>${escapeHtml(task.from)} → ${escapeHtml(task.to)} · ${escapeHtml(task.date)}</strong><small>No trains found on Omio · ${task.routeCount} candidate(s) excluded</small></div><button class="secondary" data-train-restore="${escapeHtml(task.key)}">Retry / undo exclusion</button></div>`).join('')}</div>`;
  trainEditor();
}
function activeTrainReviewTask(){
  const base=trainTasks().find(t=>t.key===trainTaskKey);
  return base&&(trainReviewTask?.key===base.key?trainReviewTask:base);
}
function revealTrainEditor(){
  if(view.dashboard)$('dashboardAdvanced').open=true;
  if(workflowRunning||trainImportBusy||trainBatchBusy)return;
  if(!activeTrainReviewTask())return;
  const editor=trainEditor();
  trainPanel().open=true;editor.hidden=false;
  editor.scrollIntoView({behavior:'smooth',block:'start'});
}
$('reviewTrainImport').addEventListener('click',revealTrainEditor);
function openTrainImport(key,{reveal=true}={}){
  const base=trainTasks().find(t=>t.key===key);
  if(!base){status('No matching train leg exists in the current itineraries.');return;}
  const editor=trainEditor();
  if(trainTaskKey!==key){trainCapture=null;trainResearchTabId=null;trainReviewTask=null;}
  trainTaskKey=key;
  const task=activeTrainReviewTask()||base;
  editor.hidden=!reveal;
  $('trainImportLeg').textContent=`${task.from} → ${task.to} · ${task.date}${task.fallbackFor?' · city fallback; airport transfer required':''}`;
  $('trainImportSource').value=trainCapture?.sourceUrl || trainSearchUrl(task);
  $('trainImportStatus').textContent='Open the prefilled train search. Check the results, then capture the visible journey cards or paste one card.';
  $('trainImportConfirmed').checked=false;
  if(trainCapture)displayTrainCapture(task,trainCapture);
  else{$('trainImportChoice').replaceChildren(new Option('No priced journey captured',''));$('trainImportFare').value='';}
  if(reveal)revealTrainEditor();
}
function displayTrainCapture(task,capture){
  trainCapture=capture;
  try{
    const parsed=parseTrainCapture(capture,task);
    $('trainImportSource').value=parsed.sourceUrl;
    const select=$('trainImportChoice');select.replaceChildren();
    parsed.options.forEach((o,i)=>select.add(new Option(`${money(o.fareEur)} · ${displayClock(o.departureClock)||'time unknown'} → ${displayClock(o.arrivalClock)||'time unknown'}${o.operator?' · '+o.operator:''}${o.changes?' · '+o.changes:''}${o.toStation?' · '+o.toStation:''}${o.transferRequired?' · airport transfer required'+(o.fromDistanceKm!==null?' (origin +'+o.fromDistanceKm+' km)':'')+(o.toDistanceKm!==null?' (arrival +'+o.toDistanceKm+' km)':''):''}`,String(i))));
    if(parsed.options.length){select.value='0';$('trainImportFare').value=parsed.options[0].fareEur;}
    else{$('trainImportFare').value='';select.add(new Option('No EUR-priced journey cards found',''));}
    $('trainImportConfirmed').checked=false;
    $('trainImportStatus').textContent=parsed.options.length
      ? `Found ${parsed.options.length} ${parsed.journeyCardsSeen?'endpoint-matching':'possible'} EUR-priced train journey(s)${parsed.excludedStationMismatch?`; excluded ${parsed.excludedStationMismatch} journey(s) to different stations`:''}. Confirm date, passenger, seat and fare conditions before saving.`
      : parsed.excludedStationMismatch
        ? `No journeys match the requested stations. Excluded ${parsed.excludedStationMismatch} result(s) arriving at or departing from a different station.`
        : 'No recognizable EUR train journey cards. Complete the search on the provider page, capture again, or paste one journey card.';
  }catch(error){$('trainImportStatus').textContent=error.message;}
}
async function captureTrainTab(){
  const task=activeTrainReviewTask();
  if(!task)return;
  let tabId=trainResearchTabId;
  if(!Number.isInteger(tabId)){
    const tabs=await chrome.tabs.query({active:true,currentWindow:true});tabId=tabs[0]?.id;
  }
  if(!Number.isInteger(tabId)){status('Open a train result tab first.');return;}
  try{
    const reply=await chrome.tabs.sendMessage(tabId,{type:'routewise:capture-train-results'});
    if(!reply?.ok)throw new Error('Train page did not respond.');
    displayTrainCapture(task,reply);
  }catch(error){$('trainImportStatus').textContent='Train results are not ready. Finish loading the Omio results page, then click Capture visible train results. You can also paste a single journey card.';}
}
async function attemptTrainSearch(task,{reuseTabId=null,reuseDocumentId=null,active=true,tabSession=null}={}){
  trainTaskKey=task.key;trainReviewTask=task;trainCapture=null;trainResearchTabId=null;
  $('reviewTrainImport').hidden=true;
  openTrainImport(task.key,{reveal:false});
  try{
    let openedUrl=trainSearchUrl(task);
    const navigationStarted=performance.now();
    const {tab,previousDocumentId}=await openTrainResearchTab(tabSession?.tabs||chrome.tabs,openedUrl,{reuseTabId,reuseDocumentId,active});
    if(!Number.isInteger(tab?.id))throw new Error('Chrome did not open the train search tab.');
    trainResearchTabId=tab.id;
    $('trainImportStatus').textContent='Waiting for Omio to load and for its journey list to stop changing (up to 90 seconds).';
    const readStarted=performance.now();
    let priorDocument=previousDocumentId;
    const waitForResults=()=>waitForStableTrainResults({
      standard:trip.researchCaptureMode==='standard',
      read:()=>readTrainResearchTab(tabSession?.tabs||chrome.tabs,tab.id,priorDocument,{allowPartial:trip.researchCaptureMode!=='standard'}),
      task,
      // Fast-settle only when this capture could pass the same automatic
      // import checks below. An unresolved date or malformed fare may still load.
      canFastSettle:reply=>Boolean(automaticTrainSearchEvidence(reply,task,{openedUrl}) &&
        parseTrainCapture(reply,task).options.some(option=>(option.stationMatch||option.endpointMatch)&&option.departureClock&&option.arrivalClock)),
      canSettleEmpty:reply=>Boolean(automaticTrainEmptyEvidence(reply,task,{openedUrl})),
      shouldStop:()=>trainBatchStop,
      onProgress:({elapsedMs,settling,journeysSeen,matchingSeen})=>{
        const secs=Math.round(elapsedMs/1000);
        if(secs===0 || secs%6<2){
          $('trainImportStatus').textContent=settling
            ? `Omio: ${journeysSeen} priced journey card(s), ${matchingSeen} matching endpoint(s). Waiting for matching fares to settle… (${secs}s)`
            : `Waiting for readable Omio results… (${secs}s / 90s). No fare has been saved.`;
        }
      }
    });
    let wait=await waitForResults();
    // A city-only fallback is a single retry of the same research key, not
    // a new candidate or a new fare. Validate against the actual opened URL.
    if(wait.status==='homepage_redirect'&&!trainBatchStop){
      const retryUrl=trainCityOnlyRetryUrl(task);
      if(await retryTrainHomepage(tabSession?.tabs||chrome.tabs,tab.id,wait.documentId,retryUrl,{active})){
        priorDocument=wait.documentId;openedUrl=retryUrl;
        $('trainImportStatus').textContent='Omio did not resolve the qualified location; retrying with city names only.';
        wait=await waitForResults();
      }
    }
    // Omio sometimes automatically opens flights when rail is unavailable.
    // Select the explicit Trains control once on the same verified document.
    // Only a real, validated train page may establish a no-service result.
    if(wait.status==='mode_review'&&!trainBatchStop){
      try{
        const switched=await chrome.tabs.sendMessage(tab.id,{type:'routewise:select-train-mode',documentId:wait.capture.documentId});
        if(switched?.switched){
          $('trainImportStatus').textContent='Omio switched transportation modes; checking the Trains results.';
          wait=await waitForResults();
        }
      }catch{/* no verified control: leave the search for review */}
    }
    if(wait.status==='mode_review')return {ok:false,tabId:tab.id,error:`Omio displayed ${wait.capture.activeMode} instead of trains; no rail fare or exclusion saved.`,timing:wait.timing};
    if(wait.status==='stopped'){
      $('trainImportStatus').textContent='Train batch stopped. No fare was saved; reopen the search from review if needed.';
      return {ok:false,tabId:tab.id,error:'Stopped by user'};
    }
    if(wait.status==='homepage_redirect'){
      $('trainImportStatus').textContent=`Omio redirected this search to its homepage instead of a results page. The search terms may not resolve; no fare was saved.`;
      return {ok:false,tabId:tab.id,error:'Omio homepage redirect (search unresolved)'};
    }
    if(wait.status==='empty_review'){
      $('trainImportStatus').textContent='Omio reports no trains, but the exact endpoints or date could not be verified. No fare or exclusion saved.';
      return {ok:false,tabId:tab.id,error:'No trains shown; exact search needs review'};
    }
    if(wait.status==='unavailable'){
      const evidence=automaticTrainEmptyEvidence(wait.capture,task,{openedUrl});
      if(!evidence)return {ok:false,tabId:tab.id,error:'Unverified empty train search'};
      trainCache[task.key]={status:'no_trains',searchEvidence:evidence,sourceUrl:wait.capture.sourceUrl,capturedAt:new Date().toISOString()};
      await persist();render();
      status(`Omio found no trains for ${task.from} → ${task.to} on ${task.date}. Excluded dependent routes for this search; retry in advanced train searches.`);
      return {ok:true,unavailable:true,tabId:tab.id,documentId:wait.capture.documentId,timing:wait.timing};
    }
    if(wait.status==='review'){
      // Results appeared but never stabilized; preserve them for an explicit
      // traveler review rather than discarding them after the timeout.
      displayTrainCapture(task,wait.capture);
      $('trainImportStatus').textContent='Omio results need review: the list changed or no eligible EUR-priced journey could be verified. Check the date, mode and stations before saving.';
      return {ok:false,tabId:tab.id,error:`Train results need review. ${describeTrainCapture(wait.capture,task)}`,timing:wait.timing};
    }
    if(wait.status!=='ready'){
      $('trainImportStatus').textContent='No readable Omio journey cards appeared within 90 seconds. Finish loading the tab, then click Capture visible train results; no price was saved.';
      return {ok:false,tabId:tab.id,error:`Train results not ready${wait.capture?'. '+describeTrainCapture(wait.capture,task):''}`};
    }
    const reply=wait.capture;
    const parsed=parseTrainCapture(reply,task);
    if(reply.cardSource!=='omio_result_cards'){
      displayTrainCapture(task,reply);
      $('trainImportStatus').textContent='This site did not expose supported Omio result cards. Review the original page, then capture/paste a journey and save it manually.';
      return {ok:false,tabId:tab.id,error:`Train result layout needs review. ${describeTrainCapture(reply,task)}`};
    }
    if(!parsed.options.length){
      displayTrainCapture(task,reply);
      $('trainImportStatus').textContent=`Omio loaded ${parsed.journeyCardsSeen} journey(s), but none match both ${task.from} and ${task.to} with a readable EUR price and times. Do not import a journey outside the requested endpoints.`;
      return {ok:false,tabId:tab.id,error:`Different stations or no matching fares. ${describeTrainCapture(reply,task)}`,timing:wait.timing};
    }
    const evidence=automaticTrainSearchEvidence(reply,task,{openedUrl});
    if(!evidence){
      displayTrainCapture(task,reply);
      $('trainImportStatus').textContent=`Omio returned ${parsed.options.length} endpoint-matching fare(s), but the requested day could not be matched to the opened search. Check ${task.date} and both stations, then manually confirm and cache the quote.`;
      return {ok:false,tabId:tab.id,error:`Provider search/date needs review. Expected ${task.date}. ${describeTrainCapture(reply,task)}`,timing:wait.timing};
    }
    const timed=parsed.options.filter(option=>(option.stationMatch||option.endpointMatch)&&option.departureClock&&option.arrivalClock);
    if(!timed.length){
      displayTrainCapture(task,reply);
      $('trainImportStatus').textContent='Omio journey times could not be verified. Review a specific train manually before saving.';
      return {ok:false,tabId:tab.id,error:`Times need review. ${describeTrainCapture(reply,task)}`};
    }
    const saveStarted=performance.now();
    trainCapture=reply; // Keep the last successful capture available on explicit manual review.
    trainCache[task.key]={...parsed,selected:timed[0],quoteStatus:'indicative',searchEvidence:evidence};
    await persist();const savedAt=performance.now();render();const renderedAt=performance.now();
    const dateNote=evidence.yearIndependentlyVerified
      ? 'Date matched on the results page.'
      : 'Month/day matched Omio; year comes from the original dated link and is not independently verified.';
    status(`Auto-cached indicative ${money(timed[0].fareEur)} for ${task.from} → ${task.to}. ${dateNote}${timed[0].transferRequired?' Airport transfer required; its fare and time are not included.':''} Check the provider before booking.`);
    return {ok:true,tabId:tab.id,documentId:reply.documentId,options:parsed.options.length,
      timing:{...wait.timing,tabRequestMs:readStarted-navigationStarted,saveMs:savedAt-saveStarted,renderMs:renderedAt-savedAt}};
  }catch(error){
    $('trainImportStatus').textContent=`Train search: ${error.message}. No fare was saved.`;
    return {ok:false,error:error.message,tabId:trainResearchTabId};
  }
}
async function openAndImportTrain(task,options={}){
  if(trainImportBusy)return {ok:false,error:'Another train search is active'};
  trainImportBusy=true;
  try{
    const result=await attemptTrainSearch(task,options);
    if(!result?.ok){
      // Keep the dashboard in view; review is available on explicit request.
      $('reviewTrainImport').hidden=Boolean(options.tabSession);
      trainEditor().hidden=Boolean(options.tabSession);
    }
    return result;
  }finally{trainImportBusy=false;if(!trainBatchBusy)trainBatchStop=false;renderBroadResearch();renderTrainResearch();}
}
async function importAllTrains({fromWorkflow=false}={}){
  if(trainBatchBusy||trainImportBusy||broadBatchRunning||broadImportBusy||(workflowRunning&&!fromWorkflow))return null;
  trainBatchBusy=true;trainBatchStop=false;renderBroadResearch();renderTrainResearch();
  let success=0,unavailable=0;
  const failures=[];
  let reuseTabId=null,reuseDocumentId=null;
  const tabSession=createResearchTabSession(chrome.tabs);
  setResearchReview([]);
  const legacyPending=trainTasks().filter(t=>!trainCache[t.key]&&!automaticTrainResearchTasks([t]).length).length;
  const batch=pendingResearchBatch(automaticTrainResearchTasks(trainTasks()),t=>Boolean(trainCache[t.key]),trip.researchBudget);
  try{
    for(const task of batch.tasks){
      if(trainBatchStop)break;
      status(`Researching train ${task.from} → ${task.to} on ${task.date}...`);
      if(!trainTasks().some(t=>t.key===task.key))continue;
      const result=await tabSession.record(await openAndImportTrain(task,{reuseTabId,reuseDocumentId,tabSession,active:researchTabsActive(trip.researchTabMode,'train',{otherProviderPending:false})}));
      if(result?.ok){if(result.unavailable)unavailable++;else success++;reuseTabId=result.tabId;reuseDocumentId=result.documentId;continue;}
      failures.push({task:{...task,mode:'train'},error:result?.error||'Import unavailable',tabId:result?.tabId});
      reuseTabId=null;reuseDocumentId=null;
    }
    setResearchReview(failures);
    const summary=`${success} train search(es) cached as indicative; ${unavailable} no-options; ${failures.length} need review${trainBatchStop?' (stopped early)':''}. No unchecked train fares were recorded.`+(legacyPending?` ${legacyPending} legacy airport search(es) skipped; regenerate routes for city searches.`:'')+(batch.deferred?` ${batch.deferred} more search(es) deferred by the batch limit; run another batch to continue.`:'');
    status(summary);
    if(fromWorkflow)$('workflowStatus').textContent=summary;
    return {success,needsReview:failures.length,paused:false,summary};
  }finally{await tabSession.close();trainBatchBusy=false;trainBatchStop=false;renderBroadResearch();renderTrainResearch();}
}

function broadTasks(){return researchTasks(visibleBaseRoutes());}
function rankedComparisons(allRoutes=visibleBaseRoutes()){
  const bufferMinutes=Number(trip.connectionBuffer)||180;
  const rows=compareBroadRoutes(allRoutes,broadCache,offers,roundTripTickets,
    {bufferMinutes,groundTimes,groundQuotes:{},trainCache,assumeLocalTransfers:true,goal:trip.goal,timeWeight:trip.timeWeight,arrivalDeadline:trip.endDate,arrivalRule:trip.arrivalRule});
  // Preserve independently checked timing conflicts when the detailed cards
  // follow the indicative recommendation order. Never count a conflict twice.
  for(const row of rows){
    const checked=connectionWindows(row.route,offers,{bufferMinutes,flightTimes,groundTimes}).filter(w=>
      w.status==='below_buffer'||w.status==='window_next_day').length;
    row.conflicts=Math.max(row.conflicts,checked);
  }
  return rankItineraryComparisons(rows,trip.goal,{timeWeight:trip.timeWeight});
}
function renderBroadResearch(ranked=rankedComparisons()){
  const tasks=broadTasks();
  const pending=tasks.filter(task=>!broadCache[task.key]);
  const matched=tasks.filter(task=>broadCache[task.key]);
  const importing=broadImportBusy || broadBatchRunning || workflowRunning || trainBatchBusy || trainImportBusy;
  $('continueResearch').disabled=importing||!buildResearchTasks(visibleBaseRoutes()).some(t=>!cachedResearchTask(t));
  $('broadImportAll').disabled=importing || pending.length===0;
  $('broadOpenNext').disabled=importing || pending.length===0;
  $('showGoogleFlightsOverlay').disabled=importing;
  $('broadStopImport').hidden=!broadBatchRunning;
  $('broadStopImport').disabled=broadBatchCancelRequested;
  $('researchBudget').disabled=importing||trainBatchBusy;
  $('researchTabMode').disabled=importing;
  $('researchExecution').disabled=importing;
  $('reviewTrainImport').disabled=importing;
  $('researchCaptureMode').disabled=importing;
  $('timeWeight').disabled=importing;
  $('resultTimeWeight').disabled=importing;
  $('broadStats').textContent=`${tasks.length} unique one-way flight searches · ${matched.length} cached · ${pending.length} pending · ${trainTasks().length} unique train search(es) below`;
  const excludedTasks=researchTasks(candidatePool()).filter(task=>hasNoFlightsResult(task.key,unavailableFlights));
  $('broadSearches').innerHTML=tasks.length?tasks.map(task=>{
    const record=broadCache[task.key];
    const statusText=record?`${record.options.length} options · ${researchAge(record)==='stale'?'older than 24h':'cached'}`:'Needs research';
    return `<div class="broad-task"><div><strong>${escapeHtml(task.leg.from)} → ${escapeHtml(task.leg.to)} · ${escapeHtml(task.leg.date)}</strong>
      <small>${escapeHtml(statusText)} · used by ${task.routeCount} route(s)</small></div>
      <div><button type="button" class="secondary" data-broad-open="${escapeHtml(task.key)}">${record?'Refresh':'Open'} ↗</button>
      ${record?`<button type="button" class="ghost" data-broad-remove="${escapeHtml(task.key)}">Clear</button>`:''}
      <button type="button" class="ghost" data-broad-no-flights="${escapeHtml(task.key)}" ${importing?'disabled':''}>No flights found</button></div></div>
      ${record?`<details class="broad-options"><summary>View ${record.options.length} captured flight options</summary>
        ${record.options.map(item=>`<div class="broad-option"><div><strong>${escapeHtml(displayClock(item.departureClock))} → ${escapeHtml(displayClock(item.arrivalClock))}${item.arrivalDayOffset==null?' (arrival day unknown)':item.arrivalDayOffset?` (+${item.arrivalDayOffset}d)`:''}</strong> · ${escapeHtml(item.carrier)}${item.duration?' · '+escapeHtml(item.duration):''}${item.stops?` · ${item.stops} stop(s)`:' · Nonstop'}</div><strong>${money(item.estimatedEur)}</strong></div>`).join('')}
        <p class="helper">Indicative one-way prices · ${escapeHtml(record.capturedAt||'Capture time unknown')} · Check baggage and seller for finalists.</p></details>`:''}`;
  }).join(''):'<p class="helper">No available candidate flight searches.</p>';
  if(excludedTasks.length){
    $('broadSearches').insertAdjacentHTML('beforeend',excludedTasks.map(task=>
      `<div class="broad-task"><div><strong>${escapeHtml(task.leg.from)} → ${escapeHtml(task.leg.to)} · ${escapeHtml(task.leg.date)}</strong>
       <small>No flights found · ${task.routeCount} candidate(s) excluded · ${unavailableFlights[task.key]?.source==='google_flights_exact_search'?'explicit Google Flights search result':'checked by user'}</small></div>
       <div><button type="button" class="secondary" data-broad-restore="${escapeHtml(task.key)}" ${importing?'disabled':''}>Retry / undo exclusion</button></div></div>`).join(''));
  }
  const choices=tasks.map(task=>({task,matched:pendingFlightCapture?.text &&
    parseGoogleFlightsSearchResults(pendingFlightCapture.text)?.options?.some(o=>
      searchOptionMatchesLeg(o,task.leg))})).filter(row=>row.matched);
  const selection=$('broadCaptureTask');
  const before=selection.value;
  selection.replaceChildren(new Option('Select a matching one-way search',''));
  choices.forEach(({task})=>selection.add(new Option(`${task.leg.from} → ${task.leg.to} · ${task.leg.date}`,task.key)));
  const preferred=choices.find(x=>x.task.key===activeResearchKey)?.task.key;
  selection.value=choices.some(x=>x.task.key===before)?before:preferred||(choices.length===1?choices[0].task.key:'');
  $('broadCaptureArea').hidden=!pendingFlightCapture?.text;
  if(pendingFlightCapture?.text){
    const count=Number(pendingFlightCapture.captureCount)||1;
    $('broadCaptureStatus').textContent=`${count} captured card(s). ${choices.length?'Choose the matching one-way search and save its indicative results (or results from a Waypoint-opened one-way search are cached automatically).':'No candidate flight search matches the captured airports/date.'}`;
    $('broadCaptureSave').disabled=importing || !choices.length;
  }
  // Compare complete, non-conflicting options before partial subtotals.
  // Honor the traveler's selected planning priority without inventing total journey time.
  const pendingTrains=automaticTrainResearchTasks(trainTasks()).filter(task=>!trainCache[task.key]).length;
  const pendingLabels=[pending.length?`${pending.length} flight`:null,pendingTrains?`${pendingTrains} train`:null].filter(Boolean);
  $('broadSummary').textContent=pendingLabels.length?`${pendingLabels.join(' · ')} searches remaining.`:'';
  $('resultFareNotice').hidden=!ranked.length;
  const displayed=displayedComparisons(ranked);
  $('resultFareNotice').textContent='Indicative fares. Verify connections, baggage and final prices.'+(displayed.some(row=>row.assessment.assumedTransfers)?' Local transfers may include an assumed €10 fare.':'');
}

// Import a single dated one-way search. Batch mode reuses a successful tab,
// waits for the exact capture to be validated and cached, and only then advances.
// Google Flights can change its markup; failures remain available for review.
let broadImportBusy = false;
let workflowRunning = false;
let workflowStopRequested = false;
let broadBatchRunning = false;
let broadBatchCancelRequested = false;
async function openAndImportResearch(task,{reuseTabId=null,active=true,tabSession=null}={}) {
  if (broadImportBusy) return {ok:false,error:'Another flight import is already in progress.'};
  broadImportBusy = true;
  activeResearchKey = task.key;
  renderBroadResearch();
  const expectedUrl = googleFlightsSearchUrl(task.leg);
  let tab;
  const navigationStarted=performance.now();
  try {
    tab=await openFlightResearchTab(tabSession?.tabs||chrome.tabs,expectedUrl,{reuseTabId,active});
    if (!Number.isInteger(tab?.id)) throw new Error('Chrome did not return a tab ID.');
    status(`Searching ${task.leg.from} to ${task.leg.to} on ${task.leg.date}. Waiting for Google Flights cards...`);
    const readStarted=performance.now();
    const reply=await waitForFlightResults({expectedUrl,standard:trip.researchCaptureMode==='standard',
      read:()=>(tabSession?.tabs||chrome.tabs).sendMessage(tab.id,{type:'routewise:flight-results-snapshot',expectedUrl})});
    if(reply?.ok && reply.unavailable){
      // A positive no-options page must match the exact tfs/date search URL.
      // Import failures and nearby-airport suggestions never trigger this.
      if(reply.evidence!=='explicit_no_matching_options' ||
        !sameExactGoogleFlightsSearch(reply.sourceUrl,expectedUrl)){
        const message='Unverified empty-results signal; please check the exact search manually.';
        status(message);return {ok:false,error:message,tabId:tab.id};
      }
      unavailableFlights[task.key]={status:'no_flights',source:'google_flights_exact_search',
        observedAt:new Date().toISOString()};
      delete broadCache[task.key];
      await persist();render();
      const eliminated=researchTasks(candidatePool()).find(item=>item.key===task.key)?.routeCount||1;
      status(`Google Flights found no matching options for ${task.leg.from} → ${task.leg.to} on ${task.leg.date}. Excluded ${eliminated} candidate(s). Nearby-airport alternatives were ignored; use Retry / undo exclusion to reverse.`);
      return {ok:true,unavailable:true,tabId:tab.id,timing:{...reply.timing,tabRequestMs:readStarted-navigationStarted}};
    }
    if(reply?.ok) {
      try {
        // Do not advance on a content-script acknowledgement alone: the
        // captured search must match this task and survive validation.
        const capture=reply.capture;
        const writeStarted=performance.now();
        await chrome.storage.local.set({pendingFlightCapture:capture});
        const timing={...reply.timing,tabRequestMs:readStarted-navigationStarted,captureWriteMs:performance.now()-writeStarted};
        if(!captureFromOpenedOneWaySearch(capture,task)) {
          throw new Error('Captured cards did not match this one-way search and date.');
        }
        const cached=await autoCacheBroadCapture(capture,task,timing);
        if(!cached || broadCache[task.key]?.capturedAt!==capture.capturedAt) {
          throw new Error('The matching results could not be saved.');
        }
        return {ok:true,tabId:tab.id,options:broadCache[task.key].options.length,timing};
      } catch(error) {
        const message=`Import needs review: ${error.message}`;
        status(message);return {ok:false,error:message,tabId:tab.id};
      }
    }
    const message=`Automatic import unavailable: ${reply?.error || 'No flight results returned'}. Use the manual Google Flights overlay.`;
    status(message);return {ok:false,error:message,tabId:tab.id};
  } catch(error) {
    const message=`Could not open/import flight search: ${error.message}`;
    status(message);return {ok:false,error:message,tabId:tab?.id};
  } finally {
    broadImportBusy=false;
    renderBroadResearch();
  }
}
$('broadSearches').addEventListener('click',async event=>{
  const mark=event.target.closest('button[data-broad-no-flights]');
  const restore=event.target.closest('button[data-broad-restore]');
  if(mark || restore){
    if(broadBatchRunning || broadImportBusy || workflowRunning)return;
    const key=mark?.dataset.broadNoFlights || restore.dataset.broadRestore;
    const task=researchTasks(candidatePool()).find(item=>item.key===key);
    if(!task)return;
    if(mark){
      if(!window.confirm(`Did you check flights from ${task.leg.from} to ${task.leg.to} on ${task.leg.date} and find NO available flights? A failed import, empty page, or missing price does not count. This excludes ${task.routeCount} candidate(s).`))return;
      unavailableFlights[key]={status:'no_flights',confirmedAt:new Date().toISOString(),source:'user_review'};
      delete broadCache[key];
    }else{
      delete unavailableFlights[key];
    }
    await persist();render();
    status(mark ? `Excluded ${task.routeCount} route(s) containing ${task.leg.from} → ${task.leg.to} on ${task.leg.date}.`
      : `Restored routes containing ${task.leg.from} → ${task.leg.to} on ${task.leg.date}. Research this flight again.`);
    return;
  }
  const open=event.target.closest('button[data-broad-open]');
  const clear=event.target.closest('button[data-broad-remove]');
  if(broadBatchRunning || broadImportBusy || workflowRunning || trainBatchBusy || trainImportBusy)return;
  if(clear){delete broadCache[clear.dataset.broadRemove];await persist();render();return;}
  if(!open)return;
  const task=broadTasks().find(item=>item.key===open.dataset.broadOpen);
  if(task)await openAndImportResearch(task);
});
$('broadOpenNext').addEventListener('click',async()=>{
  if(broadImportBusy||broadBatchRunning||workflowRunning||trainBatchBusy||trainImportBusy)return;
  const task=broadTasks().find(item=>!broadCache[item.key]);
  if(!task){status('All unique flight searches already have cached results. Open an individual search to refresh it.');return;}
  await openAndImportResearch(task);
});
$('broadStopImport').addEventListener('click',()=>{
  if(!broadBatchRunning)return;
  broadBatchCancelRequested=true;
  $('broadStopImport').disabled=true;
  $('broadBatchProgress').textContent='Stopping after the current flight search finishes...';
});
async function importAllMissingFlights({fromWorkflow=false}={}) {
  if(broadBatchRunning||broadImportBusy||trainBatchBusy||trainImportBusy||(workflowRunning&&!fromWorkflow))return null;
  const todo=broadTasks().filter(task=>!broadCache[task.key]);
  if(!todo.length){status('All unique flight searches are already cached. Use Refresh on an individual leg if needed.');return {total:0,completed:0,imported:0,failures:[],stopped:false};}
  broadBatchRunning=true;
  broadBatchCancelRequested=false;
  renderBroadResearch();
  let report;
  const tabSession=createResearchTabSession(chrome.tabs);
  try {
    report=await runFlightImportQueue(broadTasks(),{
      maxSearches:searchBudget(trip.researchBudget),
      isCached:task=>Boolean(broadCache[task.key]),
      shouldStop:()=>broadBatchCancelRequested,
      shouldSkip:task=>!broadTasks().some(active=>active.key===task.key),
      importTask:async(task,options)=>tabSession.record(await openAndImportResearch(task,{...options,tabSession,active:researchTabsActive(trip.researchTabMode,'flight',{otherProviderPending:false})})),
      onProgress:progress=>{
        const failures=progress.failures.length;
        if(progress.current){
          const {task,number}=progress.current;
          const message=`Flight ${number} of ${progress.total}: ${task.leg.from} → ${task.leg.to} (${task.leg.date}). ${progress.imported} imported${progress.unavailable?`, ${progress.unavailable} no-options`:''}${failures?`, ${failures} need review`:''}.`;
          $('broadBatchProgress').textContent=message;
          if(fromWorkflow)$('workflowStatus').textContent=message;
        }else if(progress.completed===progress.total || progress.stopped){
          const message=`${progress.imported} imported · ${progress.unavailable||0} no-options · ${progress.skipped||0} no longer needed${failures?` · ${failures} need review`:''}${progress.stopped?' (stopped early)':''}.`;
          $('broadBatchProgress').textContent=message;
          if(fromWorkflow)$('workflowStatus').textContent=message;
        }
      }
    });
    const failures=report.failures.length;
    const summary=`${report.imported} of ${report.total} missing one-way searches imported; ${report.unavailable} confirmed no-options; ${report.skipped} skipped as irrelevant${failures?`; ${failures} need manual review`:''}${report.stopped?' (stopped early)':''}. Saved fares were not changed.${report.deferred?` ${report.deferred} search(es) deferred by the batch limit; run another batch to continue.`:''}`;
    $('broadBatchProgress').textContent=summary;
    status(summary);
    return report;
  } catch(error) {
    const message=`Batch import stopped unexpectedly: ${error.message}. Any completed searches remain cached.`;
    $('broadBatchProgress').textContent=message;
    status(message);
    return null;
  } finally {
    await tabSession.close();
    broadBatchRunning=false;
    broadBatchCancelRequested=false;
    renderBroadResearch();
  }
}
$('broadImportAll').addEventListener('click',()=>{void importAllMissingFlights();});
// Review entries belong to the completed pass, not the fare cache. A failure
// is not evidence of no service. Retrying a pass can retry unresolved keys.
function setResearchReview(failures){
  researchReviewFailures=failures;
  const panel=$('researchReview');
  panel.hidden=!failures.length;
  panel.innerHTML=failures.length?`<details><summary>${failures.length} search${failures.length===1?'':'es'} needing review</summary>
    <p class="helper">These searches could not be verified. Other searches continued; no unverified fare or no-service result was saved. Routes that depend on missing fares may be incomplete.</p>
    ${failures.map(({task,error,tabId},i)=>`<div class="broad-task"><div><strong>${escapeHtml(task.mode==='train'?'Train':'Flight')} · ${escapeHtml(task.leg?.fromLabel||task.leg?.from||task.from)} → ${escapeHtml(task.leg?.toLabel||task.leg?.to||task.to)} · ${escapeHtml(task.leg?.date||task.date)}</strong><small>${escapeHtml(error)}</small></div><button class="secondary" type="button" data-research-review="${i}">${task.mode==='train'?'Review / import':Number.isInteger(tabId)?'Open review tab':'Reopen search'} ↗</button></div>`).join('')}</details>`:'';
}
$('researchReview').addEventListener('click',async event=>{
  const button=event.target.closest('[data-research-review]');
  if(!button||workflowRunning||trainBatchBusy||trainImportBusy||broadBatchRunning||broadImportBusy)return;
  const failure=researchReviewFailures[Number(button.dataset.researchReview)];
  if(!failure)return;
  const {task,tabId}=failure;
  let tab=null;
  if(Number.isInteger(tabId))try{tab=await chrome.tabs.get(tabId);}catch{/* closed */}
  if(task.mode==='train'){
    if(!trainTasks().some(t=>t.key===task.key)){status('This search no longer belongs to the current routes.');return;}
    trainCapture=null;trainTaskKey=null;trainReviewTask=null;trainResearchTabId=null;
    openTrainImport(task.key);
    if(tab){trainResearchTabId=tab.id;$('trainImportStatus').textContent='The original research tab is available. Complete the exact train search there, then return and capture visible train results.';}
    else {try{const fresh=await chrome.tabs.create({url:trainSearchUrl(task),active:true});trainResearchTabId=fresh.id;$('trainImportStatus').textContent='Opened a fresh train search. Complete it, then capture visible train results.';}catch{$('trainImportStatus').textContent='Could not reopen the train search. Use Open search or paste a journey.';}}
  }else if(!tab){
    if(view.dashboard)$('dashboardAdvanced').open=true;
    $('broadResearch').open=true;
    $('broadResearch').scrollIntoView({block:'start'});
    try{await chrome.tabs.create({url:googleFlightsSearchUrl(task.leg),active:true});}catch{status('Could not reopen the exact flight search. Use the individual search button.');}
  }
  if(tab)try{await chrome.tabs.update(tab.id,{active:true});}catch{/* tab closed during review */}
});
// The primary and continuation controls share a single adaptive queue.
function cachedResearchTask(task){return Boolean(task.mode==='flight'?broadCache[task.key]:trainCache[task.key]);}
function renderResearchLog(decisions,deferred=[],elapsedMs=0){
  const formatMs=ms=>`${(ms/1000).toFixed(2)}s`;
  const names={documentWaitMs:'document wait',tabRequestMs:'tab request',firstCardsMs:'first structured cards',firstResultsMs:'first eligible cards',observationMs:'observation after first cards',finalStableMs:'final stable window',captureWriteMs:'capture write',saveMs:'validate/save',renderMs:'optimize/render'};
  const timingLine=d=>d.outcome==='running'?'':`\n   ${Number.isFinite(d.elapsedMs)?formatMs(d.elapsedMs)+' total':''}${Number.isFinite(d.options)?` · ${d.options} saved options`:''}${Object.entries(names).filter(([k])=>Number.isFinite(d.timing?.[k])).map(([k,label])=>` · ${label} ${formatMs(d.timing[k])}`).join('')}${Number.isFinite(d.timing?.samples)?` · ${d.timing.samples} samples`:''}${Number.isFinite(d.timing?.observedCards)?` · ${d.timing.observedCards} observed / ${d.timing.capturedCards} captured / ${d.timing.rejectedCards} parser-rejected cards`:''}`;
  $('researchDecisionLog').textContent=`Capture: ${trip.researchCaptureMode||'fast'} · Tabs: ${trip.researchTabMode} · Execution: ${trip.researchExecution}\nBatch wall time: ${formatMs(elapsedMs)}\n`+decisions.map((d,i)=>`${i+1}. ${d.mode}: ${d.key} · ${d.score.toFixed(1)} · ${Number.isFinite(d.startedOffsetMs)?'started +'+formatMs(d.startedOffsetMs)+' · ':''}${d.reason} · ${d.outcome}${d.error?` (${d.error})`:''}\n   ${Object.entries(d.factors).map(([k,v])=>`${k}=${v.toFixed(2)}`).join(' · ')} · ${d.routeIds.length} candidate(s)${timingLine(d)}`).join('\n')+ (deferred.length?'\n\nDeferred (not excluded):\n'+deferred.map(d=>d.policy==='speculative-rail-budget'?`${d.mode}: ${d.key} · ${d.reason}`:`${d.mode}: ${d.key} · €${d.minimumCapturedAirfare.toFixed(2)} captured airfare > €${d.threshold.toFixed(2)} threshold${d.policy==='balance'?` · optimistic captured stay up to ${d.maximumCapturedStayHours.toFixed(1)}h · ${d.routeEvidence.map(e=>`${e.routeId}: €${e.subtotal.toFixed(2)} vs €${e.threshold.toFixed(2)} threshold; stay ≤${e.ceiling.toFixed(1)}h vs ≥${e.peerStay.toFixed(1)}h in 3 complete peers`).join(' / ')}`:''} · ${d.reason}`).join('\n'):'');
}
async function runUnifiedResearch({generate=false}={}){
  if(!workspaceReady||!workspaceOwned||workspaceLaunching||workflowRunning||broadBatchRunning||broadImportBusy||trainBatchBusy||trainImportBusy||$('interpret').disabled||$('generate').disabled)return;
  workflowRunning=true;workflowStopRequested=false;
  setResearchReview([]);
  const tabSession=createResearchTabSession(chrome.tabs);
  dashboardPhase('building',generate?'Finding promising route combinations…':'Preparing remaining searches…');
  $('findBestRoutes').disabled=true;
  $('findBestRoutes').textContent=generate?'Finding your routes…':'Researching routes…';
  $('workflowStop').hidden=false;$('workflowStop').disabled=true;
  $('researchDecisionLog').textContent='';
  $('researchMetrics').hidden=false;
  $('researchCandidates').textContent=String(visibleBaseRoutes().length);
  $('researchFlights').textContent='0';$('researchTrains').textContent='0';
  renderBroadResearch();renderTrainResearch();
  try{
    if(generate){
      $('workflowStatus').textContent='Building candidate itineraries…';
      if(!await generateCandidateRoutes()){$('workflowStatus').textContent='Could not build routes. Review your trip details and try again.';dashboardPhase('error',$('generationStatus').textContent||'Could not build routes. Review your trip details and try again.');if(view.dashboard){$('dashboardAdvanced').open=true;$('tripSetup').open=true;}return;}
    }
    $('findBestRoutes').textContent='Researching routes…';$('workflowStop').disabled=false;
    const parallel=trip.researchExecution==='parallel';
    const report=await runMultimodalResearchQueue({
      parallel,
      getContext:()=>({routes:visibleBaseRoutes(),comparisons:rankedComparisons(),goal:trip.goal,timeWeight:trip.timeWeight,flightCache:broadCache}),
      adaptive:generate,
      isCached:cachedResearchTask,budget:trip.researchBudget,
      shouldStop:()=>workflowStopRequested,
      importTask:async(task,options)=>{
        const tabOptions={...options,tabSession,active:researchTabsActive(trip.researchTabMode,task.mode,{parallel,otherProviderPending:options.otherProviderPending})};
        return tabSession.record(await (task.mode==='flight'?openAndImportResearch(task,tabOptions):openAndImportTrain(task,tabOptions)));
      },
      onProgress:p=>{
        renderResearchLog(p.decisions,p.deferred,p.elapsedMs);
        renderDashboardProgress(p);
        $('researchCandidates').textContent=String(visibleBaseRoutes().length);
        $('researchFlights').textContent=String(p.imported.flight);
        $('researchTrains').textContent=String(p.imported.train);
        const counts=`${p.attempted.flight} flight / ${p.attempted.train} train attempts · ${p.remaining.flight} flight / ${p.remaining.train} train pending · ${p.deferred.length} provisionally deferred`;
        const active=p.activeTasks.map(t=>`${t.mode==='flight'?'Google Flights':'Omio'}: ${t.leg.fromLabel||t.leg.from} → ${t.leg.toLabel||t.leg.to} (${t.leg.date})`);
        const prefix=workflowStopRequested?'Stopping after active searches finish. ':p.failures.length?`${p.failures.length} search(es) need review; continuing. `:'';
        $('workflowStatus').textContent=prefix+counts+(active.length?'\n'+active.join('\n'):'');
      }
    });
    renderDashboardProgress(report,true);
    setResearchReview(report.failures);
    const remaining=report.remaining.flight+report.remaining.train;
    const summary=`${(report.elapsedMs/1000).toFixed(1)}s research · ${report.imported.flight} flight and ${report.imported.train} train searches imported (indicative); ${report.unavailable} exact no-options; ${report.failures.length} need review.`;
    $('workflowStatus').textContent=summary+(report.stopped?' Stopped after active searches finished.':report.failures.length?' Review unresolved searches below.':'')+(report.adaptiveStopped?' Adaptive first pass finished.':'')+(report.deferred.length?` ${report.deferred.length} lower-value search(es) provisionally deferred, not ruled out.`:'')+(remaining?` ${report.remaining.flight} flight and ${report.remaining.train} train searches remain. Continue research to include deferred searches without regenerating routes.`:' No automatic searches remain.')+' Rankings are provisional.';
    if(!view.dashboard&&!report.paused)$('routeResults').scrollIntoView({behavior:'smooth',block:'start'});
  }catch(error){
    $('workflowStatus').textContent=`Could not complete route research: ${error.message}. Completed imports remain cached.`;
    dashboardPhase('error','Research could not finish. Completed imports are saved; see research details.');
    status(`Route research error: ${error.message}`);
  }finally{
    await tabSession.close();
    workflowRunning=false;workflowStopRequested=false;
    $('findBestRoutes').disabled=false;$('findBestRoutes').textContent='Find my best routes ↗';
    $('workflowStop').hidden=true;$('workflowStop').disabled=false;
    render();
  }
}
async function startRouteSearch(){
  if(!workspaceReady||!workspaceOwned||workspaceLaunching||workflowRunning||broadBatchRunning||broadImportBusy||trainBatchBusy||trainImportBusy||groundLookupBusy||priceTestResetInProgress||$('interpret').disabled||$('generate').disabled)return;
  if(view.dashboard)return runUnifiedResearch({generate:true});
  const guarded=protectReviewedTrip(getFormTrip(),{parsedPlan,parsedRequest});
  if(guarded.error){planFeedback(guarded.error);return;}
  if(!guarded.trip.origin||!guarded.trip.destination||!guarded.trip.startDate||!guarded.trip.endDate){
    $('tripConstraints').open=true;planFeedback('Choose your start, end and travel dates before searching.');return;
  }
  const previous=trip;
  workspaceLaunching=true;$('planningMain').inert=true;$('findBestRoutes').disabled=true;
  $('findBestRoutes').textContent='Opening your trip workspace…';
  try{
    trip=guarded.trip;
    await launchDashboard({persist,open:options=>chrome.tabs.create(options),
      url:dashboardUrl(chrome.runtime.getURL('panel.html'),{start:true}),release:()=>{
        workspaceReady=false;workspaceOwned=false;
        showWorkspaceNotice('Your trip is in the workspace','Research and live itinerary comparisons now run in the main Waypoint tab. Close it and reload this panel to plan here again.');
        releaseWorkspace?.();
      }});
  }catch(error){
    trip=previous;workspaceLaunching=false;$('planningMain').inert=false;
    $('findBestRoutes').disabled=false;$('findBestRoutes').textContent='Find my best routes ↗';
    planFeedback(`Could not open the workspace: ${error.message}. Try again.`);
  }
}
$('findBestRoutes').addEventListener('click',startRouteSearch);
$('continueResearch').addEventListener('click',()=>runUnifiedResearch());
$('workflowStop').addEventListener('click',()=>{
  if(!workflowRunning)return;
  workflowStopRequested=true;$('workflowStop').disabled=true;
  $('workflowStatus').textContent='Stopping after active searches finish…';
  if(view.dashboard)$('dashboardPhaseMessage').textContent='Finishing active searches…';
});

$('broadCaptureSave').addEventListener('click',async()=>{
  const task=broadTasks().find(item=>item.key===$('broadCaptureTask').value);
  if(!task)return;
  try{
    const record=captureBroadSearch(pendingFlightCapture,task,{confirmOneWay:$('broadConfirmOneWay').checked});
    broadCache[task.key]=record;
    await persist();render();
    status(`Cached ${record.options.length} one-way flight estimate(s) for ${task.leg.from} → ${task.leg.to} ${task.leg.date}. Updated preliminary route comparisons; verified fares were not changed.`);
  }catch(error){$('broadCaptureStatus').textContent=`Could not import for broad research: ${error.message}`;}
});

function lookupLeg(key) { return visibleRoutes().flatMap(route => route.legs).find(leg => leg.key === key); }
function linkedTicketFlightConflict(key,{departureClock='',carrier=''}={}){
  if(!ticketsUsingLeg(roundTripTickets,key).length)return false;
  const prior=flightResearch[key]||{};
  if(prior.departureClock && departureClock && prior.departureClock!==departureClock)return true;
  if(prior.carrier && carrier && prior.carrier!==carrier)return true;
  return false;
}

function announceSavedFare(leg, offer) {
  lastSavedFareKey=leg.key;
  const appearances=visibleRoutes().reduce((count,route)=>count+route.legs.filter(item=>item.key===leg.key).length,0);
  const total=money(offer.fare+offer.bagFee+offer.transferCost);
  lastSavedTicketKeys=[];
  const message=`Saved ${total} for ${leg.from} to ${leg.to} on ${leg.date}. Updated ${appearances} matching leg ${appearances===1?'entry':'entries'} across the route comparisons. Incomplete itineraries show a known subtotal, not a complete ticket total.`;
  $('priceSaveNotice').textContent=message;
  $('priceSaveNotice').hidden=false;
  render();
  const matched=[...document.querySelectorAll('[data-leg-key]')].find(node=>node.dataset.legKey===leg.key);
  if(matched?.closest('details.route'))matched.closest('details.route').open=true;
  matched?.scrollIntoView({behavior:'smooth',block:'center'});
  status(message);
}

function editOffer(key) {
  const linked=ticketsUsingLeg(roundTripTickets,key);
  if(linked.length){
    const pair=pairContainingLeg(visibleRoutes(),key);
    if(pair)openTicketEditor(pair.route.id,pair.outboundIndex);
    else status('This leg is linked to a round-trip ticket. Open the itinerary containing both flights to edit it.');
    return;
  }
  const leg = lookupLeg(key);
  if (!leg) { status('That leg no longer exists.'); return; }
  currentKey = key;
  const offer = offers[key];
  $('editingLeg').textContent = `${placeName(leg.from)} → ${placeName(leg.to)} · ${leg.date} · ${leg.mode}`;
  $('fare').value = offer?.fare ?? '';
  $('bagFee').value = offer?.bagFee ?? 0;
  $('transferCost').value = offer?.transferCost ?? 0;
  $('source').value = offer?.source ?? '';
  $('note').value = offer?.note ?? '';
  const time=Object.hasOwn(flightTimes,key)?flightTimes[key]:offer;
  $('departureClock').value = time?.departureClock ?? '';
  $('departureTimezone').value = time?.departureTimezone ?? '';
  $('editor').hidden = false;
  $('editor').scrollIntoView({behavior:'smooth',block:'start'});
  $('fare').focus();
}
function searchLeg(key) {
  const leg = lookupLeg(key);
  if (!leg) { status('That leg no longer exists.'); return; }
  try {
    const search=leg.mode==='train'?{provider:'Omio train search',url:trainSearchUrl(leg),datePreFilled:true}:transportSearch(leg);
    chrome.tabs.create({url:search.url});
    const routeText = `${placeName(leg.from)} → ${placeName(leg.to)} on ${leg.date}`;
    status(`Opened ${search.provider} for ${routeText}. ${search.datePreFilled ? 'Check that the route/date are correct. ' : 'Set the travel date manually; dates are not prefilled. '}Verify the exact terminals, actual service, transfer times, baggage and fares before recording a price.`);
  } catch (error) {
    status(`Could not open search: ${error.message}`);
  }
}

function searchRoundTrip(routeId, outboundIndex) {
  const route = visibleRoutes().find(candidate => candidate.id === routeId);
  if (!route) { status('That route no longer exists.'); return; }
  const match = findRoundTripPairs(route.legs).find(pair => pair.outboundIndex === outboundIndex);
  if (!match) { status('That route no longer contains a valid round-trip flight pair.'); return; }
  const outbound = route.legs[match.outboundIndex];
  const returning = route.legs[match.returnIndex];
  try {
    chrome.tabs.create({url: googleFlightsRoundTripUrl(outbound, returning)});
    status(`Opened a round-trip search ${outbound.from} → ${outbound.to} (${outbound.date}) returning ${returning.date}. These are tentative itinerary dates: verify both in Google Flights. A round-trip fare covers BOTH legs; do not save the full price twice.`);
  } catch (error) {
    status(`Could not open round-trip search: ${error.message}`);
  }
}

// When changing regions manually, clear a stop that belongs to a different region.
$('requestedRegion').addEventListener('change', () => {
  const region = $('requestedRegion').value;
  const preferred = $('preferred').value;
  // A newly entered region should not silently retain a vacation stop from the last trip.
  if(region && region !== trip.requestedRegion && preferred) $('preferred').value = '';
});
async function generateCandidateRoutes() {
  if(broadBatchRunning || broadImportBusy){status('Finish importing flight searches before regenerating routes.');return false;}
  $('generate').disabled=true;
  try {
    const guarded=protectReviewedTrip(getFormTrip(),{parsedPlan,parsedRequest});
    if(guarded.error)throw new Error(guarded.error);
    const next=guarded.trip;
    if(guarded.notices.length) $('preferred').value=next.preferred;
    const plan = generationPlan(next);
    const region = next.requestedRegion?.trim();
    let candidates = [];
    const requiresSuggestions = plan.destination_search === 'open' || plan.destination_search === 'region';
    if (requiresSuggestions) {
      const key=candidateKey(next);
      if (destinationCandidateKey===key && destinationCandidates.length) {
        candidates=destinationCandidates;
      } else {
        generationStatus(`Asking Groq for candidate cities ${region ? `in ${region}` : 'for this trip'}…`);
        const response=await fetch('http://127.0.0.1:8787/suggest-destinations',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({request:next.request,region:region||'',destinationSearch:plan.destination_search,origin:next.origin,destination:next.destination,
            startDate:next.startDate,endDate:next.endDate}),signal:AbortSignal.timeout(35000)
        });
        const data=await response.json();
        if(!response.ok) throw new Error(data.error||`Destination service returned ${response.status}`);
        if (!Array.isArray(data.candidates) || !data.candidates.length) throw new Error('No candidate cities returned.');
        candidates=data.candidates;
        destinationCandidates=candidates;
        destinationCandidateKey=key;
      }
    }
    // Named-destination journeys should also consider plausible connection
    // airports. This is a separate AI call, NOT a real timetable search.
    let hubs = null;
    let hubWarning = '';
    if (plan.destination_search === 'specified' && plan.preferred && plan.max_connections !== 0) {
      const key=hubKey(next,plan.max_connections);
      if(connectionCandidateKey === key &&
          (connectionCandidates.outbound?.length || connectionCandidates.inbound?.length)) {
        hubs=connectionCandidates;
      } else {
        generationStatus('Asking Groq for possible airport connections (not verified flights)…');
        try {
          const response=await fetch('http://127.0.0.1:8787/suggest-connections',{
            method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({request:next.request,origin:next.origin,preferred:next.preferred,
              destination:next.destination,startDate:next.startDate,endDate:next.endDate,
              maxConnections:plan.max_connections}),signal:AbortSignal.timeout(35000)
          });
          const data=await response.json();
          if(!response.ok)throw new Error(data.error||`Connection service returned ${response.status}`);
          if(!Array.isArray(data.outbound)||!Array.isArray(data.inbound))
            throw new Error('Unexpected connection response.');
          hubs={outbound:data.outbound,inbound:data.inbound};
          connectionCandidates=hubs;connectionCandidateKey=key;
        } catch(error) {
          // Preserve the useful direct candidate if the server or Groq fails.
          hubWarning=` Connection suggestions unavailable: ${error.message}. Direct, explicitly requested and geographic regional patterns remain available.`;
        }
      }
    }
    const cityScopes=parsedPlan&&parsedRequest===next.request.trim()
      ? reviewedCityScopes(next.request,plan).filter(field=>parsedPlan[field]===plan[field]) : [];
    const flightRoutes=generatePlannedRoutes(plan,{destinationCandidates:candidates,connectionCandidates:hubs,regionalDiscovery:true,maxRoutes:RESEARCH_CANDIDATE_LIMIT,cityScopes});
    let nextRoutes=flightRoutes,groundNotice='';
    try {
      generationStatus('Checking local GTFS network for train, bus, and ferry trip patterns…');
      const flightLegs=[...new Map(flightRoutes.flatMap(route=>route.legs.map(({from,to})=>[`${from}|${to}`,{from,to}]))).values()];
      const response=await fetch('http://127.0.0.1:8787/discover-ground',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({request:next.request,origin:plan.origin,preferred:plan.preferred,
          destination:plan.destination,departureDate:plan.depart_earliest,flightLegs,corridorDiscovery:true}),signal:AbortSignal.timeout(20000)
      });
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||`Ground network HTTP ${response.status}`);
      nextRoutes=expandHybridGround(plan,flightRoutes,data.alternatives||[],{maxRoutes:RESEARCH_CANDIDATE_LIMIT,bufferMinutes:Number(next.connectionBuffer)||180});
      const modeCount=nextRoutes.filter(route=>route.networkEvidence).length;
      if(modeCount){groundNotice=` ${modeCount} mixed-mode possibilities; rail endpoints and fares require Omio research.`;}
      else if(!data.hasNetwork)groundNotice=' No GTFS feeds loaded and no relevant same-landmass rail candidates.';
      else groundNotice=' The imported GTFS feeds did not show a relevant intercity connection.';
    }catch(error){nextRoutes=expandHybridGround(plan,flightRoutes,[],{maxRoutes:RESEARCH_CANDIDATE_LIMIT,bufferMinutes:Number(next.connectionBuffer)||180});groundNotice=` GTFS lookup unavailable: ${error.message}. Geographic screening still ran.`;}
    trip=next;routes=nextRoutes;sessionCleared=false;groundQuotes={};selectedComparisonId=null;
    $('showAllRouteDetails').checked=false;
  $('showDeveloperRouteDetails').checked=false;
    $('editor').hidden=true;currentKey=null;
    await persist();render();
    const withConnections=routes.filter(route=>route.legs.length>2).length;
    const alternateAirports=routes.filter(route=>route.airportAlternative&&!route.networkEvidence).map(route=>route.airportAlternative.to);
    const airportNotice=alternateAirports.length?` Also researching alternative city airports: ${[...new Set(alternateAirports)].join(', ')}.`:'';
    generationStatus(`${guarded.notices.join(' ')} Generated ${routes.length} research candidates${withConnections?` (${withConnections} with connections)`:''}.${airportNotice}${hubWarning}${groundNotice}`.trim());
    return routes.length > 0;
  } catch(error) {generationStatus(`Could not generate routes: ${error.message}`);return false;}
  finally {$('generate').disabled=false;}
}
// Keep the original generation-only control for advanced troubleshooting.
$('generate').addEventListener('click', async () => {
  if(broadBatchRunning || broadImportBusy){status('Finish importing flight searches before regenerating routes.');return;}
  if(workflowRunning||trainBatchBusy||trainImportBusy||$('interpret').disabled)return;
  await generateCandidateRoutes();
});
$('resetPlan').addEventListener('click', async()=>{await resetTravelerTrip(false);});
async function resetTravelerTrip(newTrip=false){
  if (!workspaceReady || !workspaceOwned || workspaceLaunching || groundLookupBusy || priceTestResetInProgress || $('interpret').disabled || $('generate').disabled || broadImportBusy || broadBatchRunning || workflowRunning || trainBatchBusy || trainImportBusy) {
    planFeedback('Finish the current search or interpretation before starting fresh.');
    return;
  }
  if (!confirm(newTrip?'Start a new trip? The current itinerary and description will be cleared from this view. Saved fares, baggage and research caches will be kept.':'Clear the displayed trip, selections, route results, and unfinished edits? Your trip description, saved baggage, saved fares, and cached research will be kept.')) return;
  groundQuotes={};
  const description=$('request').value; // Include edits not yet saved to storage.
  trip={...DEFAULT_TRIP,researchTabMode:trip.researchTabMode,researchCaptureMode:trip.researchCaptureMode,researchExecution:trip.researchExecution,origin:'',preferred:'',destination:'',requestedRegion:'',
    startDate:'',endDate:'',request:description};
  if(newTrip)trip.request='';
  routes=[]; sessionCleared=true;selectedComparisonId=null;
  setResearchReview([]);
  $('showAllRouteDetails').checked=false;
  $('showDeveloperRouteDetails').checked=false;
  parsedPlan=null;parseWarnings=[];parseSource='';parsedRequest=''; // Keep diagnostics in developer console.
  activeResearchKey=null;currentKey=null;importLegKey=null;ticketEditorPair=null;
  ticketEditorRaw='';ticketEditorQuoteOptions=[];lastSavedTicketKeys=[];lastSavedFareKey=null;
  manualDraftRows=[];manualDraftId=null;pendingFlightCapture=null;
  trainCapture=null;trainTaskKey=null;trainReviewTask=null;trainResearchTabId=null;
  $('reviewTrainImport').hidden=true;if($('trainImport'))$('trainImport').hidden=true;
  $('manualEditor').hidden=true; $('flightImport').hidden=true;
  $('ticketEditor').hidden=true; $('editor').hidden=true;
  $('priceSaveNotice').hidden=true; $('priceSaveNotice').textContent='';
  $('generationStatus').textContent='';
  $('workflowStatus').textContent='';
  $('researchMetrics').hidden=true;
  if(view.dashboard){dashboardPhase('idle','Your trip is ready. Start a new search.');$('dashboardElapsed').textContent='';for(const mode of ['flight','train']){$(mode+'ProgressBar').max=1;$(mode+'ProgressBar').value=0;$(mode+'ProgressCount').textContent='—';$(mode+'ProgressText').textContent='Waiting to start';}}
  $('planFeedback').textContent='';
  $('researchDecisionLog').textContent='';
  $('broadConfirmOneWay').checked=false;
  $('broadCaptureArea').hidden=true;
  setForm();showPlanPreview();showCaptureNotice();render();
  $('tripSetup').open=true;
  try{await persist();await chrome.storage.local.remove('pendingFlightCapture');}
  catch(error){if(view.dashboard)$('dashboardAdvanced').open=true;planFeedback('Could not save the reset. Reload Waypoint to recover your saved trip. '+error.message);return;}
  if(view.dashboard){$('dashboardAdvanced').open=true;$('tripSetup').scrollIntoView({block:'start'});}
  if(newTrip){$('tripConstraints').open=false;$('request').focus();}
  planFeedback(newTrip?'Describe your next trip. Saved fares and research caches are available.':'Started a fresh planning view. Your trip description, saved fares, and research caches are still available.');
}
$('showAllRouteDetails').addEventListener('change',render);
$('showDeveloperRouteDetails').checked=false;
$('showDeveloperRouteDetails').addEventListener('change',render);
$('timeWeight').addEventListener('input',updateBestValueControls);
$('resultTimeWeight').addEventListener('input',()=>{
  $('timeWeight').value=$('resultTimeWeight').value;
  updateBestValueControls();
});
$('resultTimeWeight').addEventListener('change',()=>{
  $('timeWeight').value=$('resultTimeWeight').value;
  $('timeWeight').dispatchEvent(new Event('change'));
});
$('timeWeight').addEventListener('change',async()=>{
  trip.timeWeight=String(normalizeTimeWeight($('timeWeight').value));
  await persist();render();
});
$('researchBudget').addEventListener('change',async()=>{
  trip.researchBudget=String(searchBudget($('researchBudget').value));
  await persist();render();
});
$('researchTabMode').addEventListener('change',async()=>{
  trip.researchTabMode=normalizeResearchTabMode($('researchTabMode').value);
  await persist();
});
$('researchExecution').addEventListener('change',async()=>{
  trip.researchExecution=$('researchExecution').value==='sequential'?'sequential':'parallel';
  await persist();
});
$('researchCaptureMode').addEventListener('change',async()=>{
  trip.researchCaptureMode=$('researchCaptureMode').value==='standard'?'standard':'fast';
  await persist();
});
$('connectionBuffer').addEventListener('change', async()=>{
  trip.connectionBuffer=$('connectionBuffer').value;
  await persist();render();
});
$('saveBag').addEventListener('click', async () => {
  const candidate = {
    name: $('bagName').value.trim(), length: Number($('bagL').value),
    width: Number($('bagW').value),depth: Number($('bagD').value),kg:Number($('bagKg').value)
  };
  if (!candidate.name || [candidate.length,candidate.width,candidate.depth,candidate.kg].some(v=>!Number.isFinite(v)||v<=0)) {
    status('Enter a bag name and positive dimensions/weight.'); return;
  }
  bag = candidate; await persist(); status('Bag profile saved. Fare-specific baggage compatibility is not yet automated.');
});
// All unverified ground terminal names come from user input, not from a
// supposed global train/ferry timetable. A route may be copied and edited
// without affecting the original flight candidate or its saved offers.
function renderManualEditor(){
  const editor=$('manualEditor');
  if(!manualDraftRows.length){editor.hidden=true;return;}
  const kindOptions=selected=>TERMINAL_KINDS.map(kind=>`<option value="${kind}" ${kind===selected?'selected':''}>${kind.replace('_',' ')}</option>`).join('');
  const modeOptions=selected=>TRAVEL_MODES.map(mode=>`<option value="${mode}" ${mode===selected?'selected':''}>${modeLabel(mode)}</option>`).join('');
  $('manualLegRows').innerHTML=manualDraftRows.map((row,index)=>`<div class="manual-leg" data-index="${index}">
    <div class="manual-row-heading"><strong>Leg ${index+1}</strong><div><button class="ghost" type="button" data-insert-leg="${index}">+ Transfer after</button> <button class="danger" type="button" data-delete-leg="${index}" ${manualDraftRows.length<=1?'disabled':''}>Remove</button></div></div>
    <div class="two-col"><div><label>Mode</label><select data-field="mode">${modeOptions(row.mode)}</select></div>
    <div><label>Travel date</label><input data-field="date" type="date" value="${escapeHtml(row.date)}"/></div></div>
    <div class="two-col"><div><label>From terminal type</label><select data-field="fromKind">${kindOptions(row.fromKind)}</select></div>
    <div><label>To terminal type</label><select data-field="toKind">${kindOptions(row.toKind)}</select></div></div>
    <label>From (airport code or exact stop name)</label><input data-field="from" value="${escapeHtml(row.from)}" placeholder="e.g. Barcelona Sants" />
    <label>To (airport code or exact stop name)</label><input data-field="to" value="${escapeHtml(row.to)}" placeholder="e.g. Madrid Atocha" />
  </div>`).join('');
  editor.hidden=false;
}
function syncManualDraft(){
  for(const node of $('manualLegRows').querySelectorAll('.manual-leg')){
    const row=manualDraftRows[Number(node.dataset.index)];
    if(!row)continue;
    for(const field of ['mode','date','fromKind','toKind','from','to'])row[field]=node.querySelector(`[data-field="${field}"]`).value;
  }
}
function openManualEditor(routeId){
  const route=visibleRoutes().find(candidate=>candidate.id===routeId);
  if(!route){status('Choose a route to copy.');return;}
  manualDraftRows=draftFromRoute(route);
  manualDraftId=route.manual?route.id:null;
  $('manualName').value=route.manual?route.name:`Multimodal alternative: ${route.name}`;
  renderManualEditor();
  $('manualEditor').scrollIntoView({behavior:'smooth',block:'start'});
  status('Edit terminal types and names, then add transfers if needed. No train, bus, ferry or flight service is assumed to exist.');
}
$('manualLegRows').addEventListener('change',(event)=>{
  const select=event.target.closest('select[data-field="mode"]');
  if(!select)return;
  const block=select.closest('.manual-leg');
  const preset=select.value==='train'?'station':select.value==='ferry'?'port':select.value==='flight'?'airport':null;
  if(preset){
    block.querySelector('[data-field="fromKind"]').value=preset;
    block.querySelector('[data-field="toKind"]').value=preset;
  }
});
$('manualLegRows').addEventListener('click',event=>{
  const add=event.target.closest('[data-insert-leg]');
  const remove=event.target.closest('[data-delete-leg]');
  if(!add && !remove)return;
  syncManualDraft();
  if(add){const i=Number(add.dataset.insertLeg);if(manualDraftRows.length>=16){status('Maximum 16 legs per manual route.');return;}
    manualDraftRows.splice(i+1,0,insertedTransfer(manualDraftRows,i));}
  else if(manualDraftRows.length>1)manualDraftRows.splice(Number(remove.dataset.deleteLeg),1);
  renderManualEditor();
});
$('closeManual').addEventListener('click',()=>{manualDraftRows=[];manualDraftId=null;renderManualEditor();});
$('manualForm').addEventListener('submit',async event=>{
  event.preventDefault();
  try{
    syncManualDraft();
    // The source trip is the reviewed form used to generate candidate routes.
    const manual=buildManualRoute({name:$('manualName').value,rows:manualDraftRows,trip,
      primary:trip.preferred,id:manualDraftId||undefined});
    if(manualDraftId)manualRoutes=manualRoutes.filter(route=>route.id!==manualDraftId);
    manualRoutes.push(manual);
    $('showAllRouteDetails').checked=true;
    manualDraftRows=[];manualDraftId=null;renderManualEditor();
    await persist();render();
    status('Saved a manual mixed-mode route for comparison. Verify terminals, dates, services and transfers before using any fare.');
  }catch(error){status(`Could not save multimodal route: ${error.message}`);}
});

// A round trip is priced as ONE booking linking both flight leg keys. This
// editor can start from a paired route button or a user-pasted selected-flights
// page; the Google Flights quote is never silently treated as a confirmed fare.
function openTicketEditor(routeId,outboundIndex,sourceText='',sourceUrl=''){
  const route=visibleRoutes().find(r=>r.id===routeId);
  const pair=pairedFlightLegs(route,outboundIndex);
  if(!pair){status('This itinerary has no matching outbound/return flight pair.');return;}
  ticketEditorPair=pair;
  const old=roundTripTickets[ticketKey(pair.outbound.key,pair.returning.key)];
  $('ticketForm').reset();
  $('ticketLegs').textContent=`OUTBOUND ${pair.outbound.from} → ${pair.outbound.to} · ${pair.outbound.date}\nRETURN ${pair.returning.from} → ${pair.returning.to} · ${pair.returning.date}`;
  $('ticketTotal').value=old?.totalEur??'';
  $('ticketSeller').value=old?.seller??'';
  $('ticketSource').value=old?.sourceUrl||sourceUrl||'';
  $('ticketNotes').value=old?.notes||'';
  $('ticketConfirmed').checked=false;
  $('ticketBagVerified').checked=false;
  $('ticketMessage').textContent=old?'Editing the existing shared ticket will replace its combined total.':'Confirm the actual fare for BOTH directions, including overhead baggage, before saving.';
  $('removeTicket').hidden=!old;
  const capture=sourceText||pendingFlightCapture?.text||'';
  updateTicketQuotesFromCapture(capture,sourceUrl||pendingFlightCapture?.sourceUrl||'',{autoPrefillSingle:true});
  $('ticketEditor').hidden=false;
  $('ticketEditor').scrollIntoView({behavior:'smooth',block:'start'});
}
// An imported result-card quote can prefill an open ticket editor, but it
// cannot identify a return-flight selection or booking seller by itself.
function useTicketQuote(index){
  const quote=ticketEditorQuoteOptions[index];
  if(!quote)return;
  $('ticketQuoteChoice').value=String(index);
  $('ticketTotal').value=String(quote.amount);
  $('ticketSeller').value=quote.seller; // Blank for result cards: not a verified seller.
  $('ticketConfirmed').checked=false;
  $('ticketBagVerified').checked=false;
  $('ticketMessage').textContent=quote.kind==='search_card' ?
    `Prefilled EUR ${quote.amount} from the ${quote.carrier} ${quote.from} → ${quote.to} search card. This is only a ROUND-TRIP estimate; Google Flights has not confirmed the return flight or seller. Select both flights with the seller, check baggage and booking fees, then confirm the actual total before saving.` :
    'Prefilled the selected round-trip booking quote. Recheck that the seller offers BOTH selected flights at this total, including the overhead bag and booking fees.';
}
function updateTicketQuotesFromCapture(capture,sourceUrl='',{autoPrefillSingle=false}={}){
  if(!ticketEditorPair)return;
  const {outbound,returning}=ticketEditorPair;
  const {kind,selected,choices}=roundTripQuoteChoices(capture,outbound,returning);
  ticketEditorRaw=selected?capture:'';
  ticketEditorQuoteOptions=choices;
  const select=$('ticketQuoteChoice');
  select.replaceChildren(new Option('Choose an imported quote (not yet verified)',''));
  choices.forEach((quote,index)=>select.add(new Option(quote.label,String(index))));
  $('ticketQuoteArea').hidden=!choices.length;
  $('ticketQuoteHelp').textContent=kind==='search_results' ?
    'These are Google Flights search-card round-trip estimates. A card does not include the chosen return flight or final booking seller. Select a quote, then verify both flights, all fees and baggage before saving.' :
    'Booking quotes on the selected round-trip page are not final. Verify the exact seller, both flights, and the all-in price before saving.';
  if(sourceUrl && choices.length)$('ticketSource').value=sourceUrl;
  if(autoPrefillSingle && kind==='search_results' && choices.length===1){
    useTicketQuote(0);
    $('ticketMessage').textContent+=' The quote was imported from Google Flights; it has NOT been saved to your itinerary yet.';
  } else if(kind==='search_results' && choices.length>1){
    $('ticketMessage').textContent=`${choices.length} matching round-trip search quotes imported. Select one in the dropdown to prefill its amount. Nothing has been saved.`;
  } else if(kind==='selected_round_trip' && choices.length){
    $('ticketMessage').textContent='Select a booking seller quote to prefill the shared round-trip total, then verify the final price and both confirmations.';
  } else if(capture && kind==='search_results'){
    $('ticketMessage').textContent='The imported card does not contain a labeled round-trip quote for either flight in this pair. The shared total was not changed.';
  } else if(capture && parseGoogleFlightsPage(capture)){
    $('ticketMessage').textContent='The captured round-trip selection does not match both of these flight dates and airports. Enter a checked amount manually.';
  }
}
$('ticketQuoteChoice').addEventListener('change',()=>{
  if($('ticketQuoteChoice').value==='')return;
  useTicketQuote(Number($('ticketQuoteChoice').value));
});
$('closeTicketEditor').addEventListener('click',()=>{ticketEditorPair=null;ticketEditorRaw='';ticketEditorQuoteOptions=[];$('ticketEditor').hidden=true;});
$('ticketForm').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!ticketEditorPair){status('Choose a pair of flights first.');return;}
  const {outbound,returning}=ticketEditorPair;
  try{
    const ticket=buildRoundTripTicket({
      totalEur:$('ticketTotal').value,seller:$('ticketSeller').value,
      confirmed:$('ticketConfirmed').checked,baggageVerified:$('ticketBagVerified').checked,
      sourceUrl:$('ticketSource').value,notes:$('ticketNotes').value
    },outbound,returning);
    const related=ticketsUsingLeg(roundTripTickets,outbound.key).concat(ticketsUsingLeg(roundTripTickets,returning.key));
    const conflicts=[outbound.key,returning.key].filter(key=>offers[key]);
    if((conflicts.length || related.some(t=>t.id!==ticket.id)) && !confirm('This shared ticket replaces saved one-way prices or other tickets using these two flights. Continue?'))return;
    roundTripTickets=replaceTicketsForPair(roundTripTickets,ticket);
    delete offers[outbound.key];delete offers[returning.key];
    const selected=parseGoogleFlightsPage(ticketEditorRaw);
    if(matchingTicketSelection(selected,outbound,returning)){
      for(const [leg,direction] of [[outbound,selected.outbound],[returning,selected.inbound]]){
        const prior=flightResearch[leg.key]||{};
        flightResearch[leg.key]={...prior,legKey:leg.key,from:leg.from,to:leg.to,date:leg.date,
          carrier:direction.carrier,flightNumber:direction.flightNumbers.join(' / '),
          stops:direction.stops,departureClock:direction.departureClock,arrivalClock:direction.arrivalClock,
          arrivalDayOffset:prior.arrivalDayOffset??0,sourceUrl:ticket.sourceUrl,reviewedByUser:true,reviewedAt:ticket.checkedAt,
          bagStatus:'included_in_checked_round_trip_total'};
      }
    }
    lastSavedFareKey=null;
    lastSavedTicketKeys=[outbound.key,returning.key];
    await persist();
    $('ticketEditor').hidden=true;ticketEditorPair=null;ticketEditorRaw='';ticketEditorQuoteOptions=[];
    const message=`Saved ${money(ticket.totalEur)} as ONE ${ticket.seller} round-trip ticket covering ${outbound.from} → ${outbound.to} (${outbound.date}) AND ${returning.from} → ${returning.to} (${returning.date}). Counted once in each itinerary containing both legs.`;
    $('priceSaveNotice').textContent=message;$('priceSaveNotice').hidden=false;
    render();
    const savedLeg=[...document.querySelectorAll('[data-leg-key]')].find(el=>el.dataset.legKey===outbound.key);
    if(savedLeg?.closest('details.route'))savedLeg.closest('details.route').open=true;
    savedLeg?.scrollIntoView({behavior:'smooth',block:'center'});
    status(message);
  }catch(error){
    $('ticketMessage').textContent=`Could not save: ${error.message}`;
    status(`Could not save ticket: ${error.message}`);
  }
});
$('removeTicket').addEventListener('click',async()=>{
  if(!ticketEditorPair)return;
  const key=ticketKey(ticketEditorPair.outbound.key,ticketEditorPair.returning.key);
  if(!roundTripTickets[key])return;
  if(!confirm('Remove this shared round-trip price? Both flight legs will become unpriced unless a separate fare is saved.'))return;
  delete roundTripTickets[key];
  lastSavedTicketKeys=[];
  await persist();
  $('ticketEditor').hidden=true;ticketEditorPair=null;ticketEditorRaw='';ticketEditorQuoteOptions=[];
  render();status('Linked round-trip ticket removed. Both flights are available for separate fare entries.');
});

// Flight research is user-directed: paste, right-click selected text, or
// import Google Flights cards through an explicit on-page overlay action.
function showCaptureNotice(){
  const ready=Boolean(pendingFlightCapture?.text);
  $('pendingCaptureNotice').hidden=!ready;
  $('useFlightCapture').disabled=!ready;
  if(ready){
    const count=Number(pendingFlightCapture.captureCount)||1;
    $('pendingCaptureNotice').textContent=pendingFlightCapture.captureMode==='page' ?
      `${count} Google Flights result cards received. Open Import flight on the matching itinerary leg to choose a flight.` :
      pendingFlightCapture.captureMode==='card' ?
        'One Google Flights card received. Open Import flight on the matching leg to review it.' :
        'Selected flight text received. Open Import flight on the matching leg to review it.';
  }
}
function renderFlightImportPreview(suggested) {
  const preview=$('flightImportPreview');
  if(suggested.searchResults){
    const leg=lookupLeg(importLegKey);
    const options=suggested.searchResults.options;
    preview.hidden=false;
    preview.innerHTML=`<strong>Google Flights search results · ${options.length} option(s)</strong>
      <p class="helper">Choose a flight to fill its times. Search prices may be one-way, round-trip, or not explicitly labeled; verify before treating any amount as a checked fare.</p>
      <div class="flight-search-options">${options.map((option,index)=>{
        const matched=searchOptionMatchesLeg(option,leg);
        const price=option.displayedPriceEur===null?'Price unavailable':money(option.displayedPriceEur ?? option.quotedRoundTripEur);
        const priceLabel=option.priceScope==='round_trip_search_quote'?'round-trip search quote':
          option.priceScope==='one_way_search_quote'?'one-way search quote':'search price (scope unverified)';
        return `<div class="flight-search-option${matched?'':' option-mismatch'}">
          <div><strong>${escapeHtml(option.departureClock)} → ${escapeHtml(option.arrivalClock)}${option.arrivalDayOffset==null?' (arrival day unknown)':option.arrivalDayOffset?` (+${option.arrivalDayOffset} day)`:''}</strong>
          <div>${escapeHtml(option.carrier)}${option.operatedBy?` · operated by ${escapeHtml(option.operatedBy)}`:''}</div>
          <small>${escapeHtml(option.from)} → ${escapeHtml(option.to)} · ${escapeHtml(option.dateISO||option.dateLabel||'Date unverified')} · ${option.stops?'via '+escapeHtml(option.via.join(', ')||`${option.stops} stop(s)`):'Nonstop'}${option.duration?' · '+escapeHtml(option.duration):''}</small>
          <div class="search-quote">${price} · ${escapeHtml(priceLabel)}</div></div>
          <div class="flight-search-option-actions"><button type="button" class="secondary" data-choose-search-option="${index}" ${matched?'':'disabled'}>${matched?'Use this flight':'Different leg/date'}</button>
          ${matched&&option.priceScope==='round_trip_search_quote'&&pairContainingLeg(visibleRoutes(),importLegKey)?`<button type="button" class="secondary" data-price-search-option="${index}">Use round-trip quote €</button>`:''}</div>
        </div>`;
      }).join('')}</div>
      <p class="helper">Choosing a flight only fills the review form. Confirm before saving its time; search prices are never saved automatically as checked fares.</p>`;
    return;
  }
  if(!suggested.roundTrip){preview.hidden=true;preview.innerHTML='';return;}
  const trip=suggested.roundTrip;
  const directionHtml=(label,part)=>`<div class="roundtrip-direction">
    <strong>${escapeHtml(label)} · ${escapeHtml(part.dateLabel)}</strong>
    <div>${escapeHtml(part.from)} ${escapeHtml(part.departureClock)} → ${escapeHtml(part.to)} ${escapeHtml(part.arrivalClock)}</div>
    <small>${part.stops?`${part.stops} stop(s) via ${escapeHtml(part.via.join(', '))}`:'Nonstop'}${part.carrier?` · ${escapeHtml(part.carrier)}`:''}</small>
  </div>`;
  const booking=trip.bookingOptions.slice(0,6).map(option=>`<span>${escapeHtml(option.seller)}: ${money(option.fareEur)}</span>`).join(' · ');
  const pair=pairContainingLeg(visibleRoutes(),importLegKey);
  const canPricePair=pair&&matchingTicketSelection(trip,pair.outbound,pair.returning);
  preview.hidden=false;
  preview.innerHTML=`<strong>Google Flights round-trip selection</strong>
    ${directionHtml('Departing',trip.outbound)}
    ${directionHtml('Returning',trip.inbound)}
    <p><strong>Lowest round-trip total: ${trip.lowestTotalEur!==null?money(trip.lowestTotalEur):'Not identified'}</strong>${trip.carryOnNote?` · ${escapeHtml(trip.carryOnNote)}`:''}</p>
    ${booking?`<p class="helper">Booking quotes: ${booking}</p>`:''}
    ${canPricePair?'<button type="button" class="primary" data-open-ticket-from-import>Save as one round-trip ticket €</button>':''}
    <p class="helper">${suggested.matchedDirection?`Times populated for the ${escapeHtml(suggested.matchedDirection)} flight leg.`:'No matching flight leg/date selected.'} The price covers both directions and must be recorded as one linked ticket, not as a single-leg fare.${trip.baggageSellerUnknown?' Check baggage terms with the selected seller.':''}</p>`;
}
function applySearchOption(option){
  const leg=lookupLeg(importLegKey);
  if(!searchOptionMatchesLeg(option,leg)){
    status('The selected flight does not match this itinerary leg and departure date.');
    return false;
  }
  $('flightImportDeparture').value=option.departureClock;
  $('flightImportArrival').value=option.arrivalClock;
  $('flightImportArrivalDayOffset').value=option.arrivalDayOffset==null?'':String(option.arrivalDayOffset);
  $('flightImportCarrier').value=option.carrier;
  $('flightImportNumber').value=''; // A search card is not reliable evidence of a flight number.
  $('flightImportStops').value=option.stops;
  const provenOneWay=option.priceScope==='one_way_search_quote' ||
    (pendingFlightCapture && captureFromOpenedOneWaySearch(pendingFlightCapture,{leg}));
  $('flightImportFare').value=provenOneWay && option.displayedPriceEur!==null ? String(option.displayedPriceEur) : ''; // One-way quotes are drafts only; verification remains required.
  $('flightImportBagStatus').value='unknown';
  $('flightImportOneWayVerified').checked=false;
  $('flightImportConfirmed').checked=false;
  const quote=option.displayedPriceEur??option.quotedRoundTripEur;
  const quoteKind=option.priceScope==='round_trip_search_quote'?'round-trip ticket quote':option.priceScope==='one_way_search_quote'?'one-way search quote':'search quote (ticket scope unknown)';
  $('flightImportQuoteNotice').hidden=false;
  $('flightImportQuoteNotice').textContent=quote===null?'No captured price. Enter a separately checked one-way EUR fare if you have one.':`Captured ${money(quote)} ${quoteKind}. ${provenOneWay?'Prefilled as a DRAFT one-way fare.':'NOT added to the one-way price field.'} Confirm the exact flight, seller, overhead baggage and all-in cost before saving.`;
  $('flightImportHints').textContent=`Selected ${option.carrier} ${option.departureClock} to ${option.arrivalClock}. Enter the departure airport time zone. Save checked departure time, or independently verify a one-way fare and save it with the confirmation below.`;
  return true;
}
function parseCaptureText(){
  const leg=lookupLeg(importLegKey);
  const suggested=parseFlightSelection($('flightImportText').value,{leg});
  $('flightImportDeparture').value=suggested.departureClock;
  $('flightImportArrival').value=suggested.arrivalClock;
  $('flightImportArrivalDayOffset').value=String(suggested.arrivalDayOffset??0);
  $('flightImportFare').value=suggested.fareEur??'';
  $('flightImportOneWayVerified').checked=false;
  $('flightImportQuoteNotice').hidden=!suggested.roundTrip;
  $('flightImportQuoteNotice').textContent=suggested.roundTrip?'This is a round-trip ticket quote. Do not enter its full price as one leg. Only save a price after separately verifying the exact one-way cost.':'';
  if(suggested.roundTrip){
    $('flightImportCarrier').value=suggested.carrier||'';
    $('flightImportNumber').value=suggested.flightNumber||'';
    $('flightImportStops').value=suggested.stops??'';
    $('flightImportBagStatus').value='unknown'; // Never assume one seller honors another seller's bag allowance.
  }
  renderFlightImportPreview(suggested);
  $('flightImportHints').textContent=suggested.warnings.join(' ') ||
    'Suggestions filled where unambiguous. Confirm airports, date, times, currency and baggage yourself.';
  // A card was explicitly selected on Google Flights. Prefill its timing
  // immediately when it matches the exact Waypoint leg; still require review.
  if(suggested.searchResults?.options?.length===1){
    applySearchOption(suggested.searchResults.options[0]);
  }
  $('flightImportConfirmed').checked=false;
}
$('flightImportPreview').addEventListener('click',(event)=>{
  const roundTripButton=event.target.closest('button[data-open-ticket-from-import]');
  if(roundTripButton){
    const pair=pairContainingLeg(visibleRoutes(),importLegKey);
    if(pair)openTicketEditor(pair.route.id,pair.outboundIndex,$('flightImportText').value,$('flightImportSource').value);
    return;
  }
  const ticketButton=event.target.closest('button[data-price-search-option]');
  if(ticketButton){
    const parsed=parseGoogleFlightsSearchResults($('flightImportText').value);
    const option=parsed?.options?.[Number(ticketButton.dataset.priceSearchOption)];
    const pair=pairContainingLeg(visibleRoutes(),importLegKey);
    if(!option || !pair || !searchOptionMatchesLeg(option,lookupLeg(importLegKey)))return;
    const normalized=`<li data-routewise-from="${escapeHtml(option.from)}" data-routewise-to="${escapeHtml(option.to)}" data-routewise-date="${escapeHtml(lookupLeg(importLegKey).date)}" data-routewise-departure="${escapeHtml(option.departureClock)}" data-routewise-arrival="${escapeHtml(option.arrivalClock)}" data-routewise-carrier="${escapeHtml(option.carrier)}" data-routewise-stops="${option.stops}" data-routewise-price="${option.displayedPriceEur}" data-routewise-price-scope="round_trip_search_quote"></li>`;
    openTicketEditor(pair.route.id,pair.outboundIndex,normalized,$('flightImportSource').value);
    return;
  }
  const button=event.target.closest('button[data-choose-search-option]');
  if(!button)return;
  const parsed=parseGoogleFlightsSearchResults($('flightImportText').value);
  const index=Number(button.dataset.chooseSearchOption);
  const option=parsed?.options?.[index];
  if(!Number.isInteger(index)||!option)return;
  if(applySearchOption(option))$('flightImportDeparture').focus();
});
function usePendingCapture(){
  if(!pendingFlightCapture?.text){status('No browser capture is waiting. Paste a flight summary instead.');return;}
  $('flightImportText').value=pendingFlightCapture.text;
  $('flightImportSource').value=pendingFlightCapture.sourceUrl||'';
  parseCaptureText();
}
function openFlightImport(key){
  const leg=lookupLeg(key);
  if(!leg||leg.mode!=='flight'){status('Choose a flight leg to review.');return;}
  importLegKey=key;
  $('flightImportForm').reset();
  $('flightImportQuoteNotice').hidden=true;
  $('flightImportQuoteNotice').textContent='';
  $('flightImportText').value='';
  $('flightImportHints').textContent='';
  $('flightImportPreview').hidden=true;
  $('flightImportPreview').innerHTML='';
  $('flightImportLeg').textContent=`${placeName(leg.from)} (${leg.from}) → ${placeName(leg.to)} (${leg.to}), ${leg.date}. Saving a fare replaces any prior fare for this exact leg.`;
  const old=offers[key];const time=flightTimes[key]||old||{};const research=flightResearch[key]||{};
  $('flightImportDeparture').value=time.departureClock||'';
  $('flightImportZone').value=time.departureTimezone||'';
  $('flightImportArrival').value=research.arrivalClock||'';
  $('flightImportArrivalDayOffset').value=String(research.arrivalDayOffset??0);
  $('flightImportCarrier').value=research.carrier||'';
  $('flightImportNumber').value=research.flightNumber||'';
  $('flightImportStops').value=research.stops??'';
  $('flightImportFare').value=old?.fare??'';
  $('flightImportBagFee').value=old?.bagFee??'';
  $('flightImportTransferCost').value=old?.transferCost??0;
  $('flightImportSource').value=old?.source||research.sourceUrl||'';
  if(['included','extra'].includes(research.bagStatus))$('flightImportBagStatus').value=research.bagStatus;
  $('flightImport').hidden=false;
  if(pendingFlightCapture?.text)usePendingCapture();
  $('flightImport').scrollIntoView({behavior:'smooth',block:'start'});
}
function closeFlightImport(){
  importLegKey=null;
  $('flightImport').hidden=true;
}
$('closeFlightImport').addEventListener('click',closeFlightImport);
$('useFlightCapture').addEventListener('click',usePendingCapture);
$('parseFlightImport').addEventListener('click',parseCaptureText);
$('discardFlightCapture').addEventListener('click',async()=>{
  pendingFlightCapture=null;
  await chrome.storage.local.remove('pendingFlightCapture');
  showCaptureNotice();
  $('flightImportHints').textContent='Browser capture discarded. Pasted text remains available until you close this editor.';
});
$('flightImportText').addEventListener('input',()=>{ $('flightImportConfirmed').checked=false; $('flightImportOneWayVerified').checked=false; });
$('flightImportForm').addEventListener('submit',async(event)=>{
  event.preventDefault();
  const leg=lookupLeg(importLegKey);
  if(!leg){status('That flight is no longer in the itinerary.');return;}
  const form={
    confirmed:$('flightImportConfirmed').checked,
    mode:event.submitter?.value==='fare'?'fare':'timing',
    carrier:$('flightImportCarrier').value,flightNumber:$('flightImportNumber').value,
    departureClock:$('flightImportDeparture').value,arrivalClock:$('flightImportArrival').value,
    arrivalDayOffset:$('flightImportArrivalDayOffset').value,
    departureTimezone:$('flightImportZone').value,stops:$('flightImportStops').value,
    fareEur:$('flightImportFare').value,bagStatus:$('flightImportBagStatus').value,
    oneWayFareVerified:$('flightImportOneWayVerified').checked,
    bagFee:$('flightImportBagFee').value,transferCost:$('flightImportTransferCost').value,
    sourceUrl:$('flightImportSource').value,notes:$('flightImportNotes').value,
    rawSelectionText:$('flightImportText').value
  };
  try{
    const reviewed=buildReviewedFlight(form,leg);
    if(linkedTicketFlightConflict(leg.key,reviewed.research)){
      throw new Error('This departure/airline differs from the flight attached to a linked round-trip ticket. Edit or remove the shared ticket before choosing another flight.');
    }
    flightResearch[leg.key]=reviewed.research;
    if(reviewed.offer){
      if(ticketsUsingLeg(roundTripTickets,leg.key).length)throw new Error('This leg is covered by a linked round-trip ticket. Remove or edit the ticket before saving an individual fare.');
      offers[leg.key]=reviewed.offer;
      delete flightTimes[leg.key];
    }else if(reviewed.flightTime){flightTimes[leg.key]=reviewed.flightTime;}
    await persist();
    if(pendingFlightCapture){pendingFlightCapture=null;await chrome.storage.local.remove('pendingFlightCapture');}
    showCaptureNotice();closeFlightImport();
    if(reviewed.offer)announceSavedFare(leg,reviewed.offer);
    else {render();status('Reviewed departure time saved; prices unchanged.');}
  }catch(error){
    $('flightImportHints').textContent=`Could not save: ${error.message}`;
    status(`Could not save research: ${error.message}`);
  }
});
async function autoCacheBroadCapture(capture,expectedTask=null,timing=null) {
  if (!capture?.text) return false;
  const task = expectedTask||broadTasks().find(item => captureFromOpenedOneWaySearch(capture,item));
  if (!task) return false;
  // Manual capture notifications may repeat on reopening the panel. Automated
  // imports always await their own save, even if a matching cache entry exists.
  if(!expectedTask && broadCache[task.key]?.capturedAt===capture.capturedAt)return true;
  try {
    const started=performance.now();
    const record = await saveOpenedFlightCapture(capture,task,broadCache,persist);
    const savedAt=performance.now();
    render();
    if(timing){timing.saveMs=savedAt-started;timing.renderMs=performance.now()-savedAt;}
    status(`Auto-cached ${record.options.length} indicative one-way results for ${task.leg.from} to ${task.leg.to}. Preliminary comparison updated; verified fares unchanged.`);
    return true;
  } catch (error) {
    if(expectedTask)throw error;
    status(`Broad import needs review: ${error.message}`);
    return false;
  }
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(!workspaceOwned||!workspaceReady||workspaceLaunching||area!=='local')return;
  if(changes.priceTestMode){
    priceTestMode = changes.priceTestMode.newValue === true;
    // Entering test mode restores the first-flight import starting point.
    // Turning it off keeps AI caches intact and resumes normal persistence.
    if (priceTestMode) void restartPriceImportTest();
    else { clearPriceImportSessionState(); showCaptureNotice(); render();
      status('Price import test mode disabled. New prices will be saved normally.'); }
  }
  if(changes.priceImportResetRequest && priceTestMode) void restartPriceImportTest();
  if(!changes.pendingFlightCapture)return;
  pendingFlightCapture=changes.pendingFlightCapture.newValue||null;
  showCaptureNotice();
  $('broadConfirmOneWay').checked=false;
  render();
  // Automated imports own their capture/save transaction; do not race them.
  if(!broadImportBusy)void autoCacheBroadCapture(pendingFlightCapture);
  if(importLegKey && pendingFlightCapture?.text)usePendingCapture();
  if(ticketEditorPair && pendingFlightCapture?.text){
    updateTicketQuotesFromCapture(pendingFlightCapture.text,pendingFlightCapture.sourceUrl||'',{autoPrefillSingle:true});
  }
});

$('showGoogleFlightsOverlay').addEventListener('click',async()=>{
  try{
    const tabs=await chrome.tabs.query({active:true,currentWindow:true});
    if(!tabs[0]?.id)throw new Error('No browser tab found.');
    const result=await chrome.tabs.sendMessage(tabs[0].id,{type:'routewise:show-flight-overlay'});
    if(!result?.ok)throw new Error('The Google Flights importer did not respond.');
    status(`Flight overlay opened on Google Flights; ${result.count} cards detected.`);
  }catch{
    status('Open or refresh a Google Flights search-results tab, then press Show flight import overlay again.');
  }
});
$('routes').addEventListener('click', async (event) => {
  const bookButton=event.target.closest('[data-book-itinerary]');
  if(bookButton){
    if(workflowRunning||selectedComparisonId!==bookButton.dataset.bookItinerary||bookButton.disabled)return;
    const row=rankedComparisons().find(r=>String(r.route.id)===bookButton.dataset.bookItinerary);
    if(!selectionState(row).allowed){render();return;}
    const feedback=bookButton.closest('.selected-itinerary-actions').querySelector('[data-book-feedback]');
    bookButton.disabled=true;
    try{
      const result=await openItineraryBookingLinks(chrome.tabs,row);
      feedback.textContent=`Opened ${result.opened} search/directions tab(s).${result.failed?` ${result.failed} could not open; use the individual search buttons.`:''}${result.unavailable.length?` No automatic link for ${result.unavailable.join(', ')}.`:''} No tickets purchased.`;
    }finally{bookButton.disabled=false;}
    return;
  }
  const exportButton=event.target.closest('[data-copy-itinerary]');
  if(exportButton){
    const row=rankedComparisons().find(r=>String(r.route.id)===exportButton.dataset.copyItinerary);
    if(!row||selectedComparisonId!==exportButton.dataset.copyItinerary)return;
    const actions=exportButton.closest('.selected-itinerary-actions'),feedback=actions.querySelector('[data-copy-feedback]'),fallback=actions.querySelector('textarea');
    const text=itineraryText(row,comparisonCity);
    try{await navigator.clipboard.writeText(text);feedback.textContent='Travel plan copied.';fallback.hidden=true;}
    catch{fallback.value=text;fallback.hidden=false;fallback.focus();fallback.select();feedback.textContent='Clipboard unavailable. Select and copy the travel plan below.';}
    return;
  }
  const choose=event.target.closest('[data-choose-route]');
  if(choose&&view.dashboard){
    const row=rankedComparisons().find(r=>String(r.route.id)===choose.dataset.chooseRoute);
    if(!selectionState(row).allowed){render();return;}
    selectedComparisonId=choose.dataset.chooseRoute;render();$('routeResults').scrollIntoView({block:'start'});return;
  }
  const importButton = event.target.closest('button[data-import-flight]');
  const trainButton = event.target.closest('button[data-import-train]');
  const editButton = event.target.closest('button[data-edit]');
  const searchButton = event.target.closest('button[data-search]');
  const roundTripButton = event.target.closest('button[data-roundtrip-route]');
  const ticketButton=event.target.closest('button[data-price-roundtrip-route]');
  const copyButton = event.target.closest('button[data-copy-route]');
  const removeButton = event.target.closest('button[data-remove-manual]');
  if(importButton)openFlightImport(importButton.dataset.importFlight);
  if(trainButton)openTrainImport(trainResearchKey(lookupLeg(trainButton.dataset.importTrain)));
  if(copyButton)openManualEditor(copyButton.dataset.copyRoute);
  if(removeButton){manualRoutes=manualRoutes.filter(route=>route.id!==removeButton.dataset.removeManual);persist().then(render);status('Manual itinerary removed. Saved fare entries were left intact.');}
  if (roundTripButton) searchRoundTrip(roundTripButton.dataset.roundtripRoute, Number(roundTripButton.dataset.roundtripIndex));
  if(ticketButton)openTicketEditor(ticketButton.dataset.priceRoundtripRoute,Number(ticketButton.dataset.priceRoundtripIndex));
  if (editButton) editOffer(editButton.dataset.edit);
  if (searchButton) searchLeg(searchButton.dataset.search);
});
// A flight departure can be entered before any fare has been researched.
// That keeps timing decisions independent from the pricing model.
$('routes').addEventListener('submit',async event=>{
  const form=event.target.closest('form[data-flight-time-form]');
  if(!form)return;
  event.preventDefault();
  const key=form.dataset.flightTimeForm;
  if(!lookupLeg(key)) {status('This flight is no longer part of your route.');return;}
  try {
    const checked=validatedFlightTime({departureClock:form.elements.clock.value,
      departureTimezone:form.elements.timezone.value});
    if(linkedTicketFlightConflict(key,checked))throw new Error('This flight time differs from the linked round-trip ticket selection. Edit or remove the ticket before changing flights.');
    flightTimes[key]=checked;
    await persist();render();
    status('Flight departure recorded for the connection check. No fare was added.');
  } catch(error) {status(`Could not check departure: ${error.message}`);}
});
$('routes').addEventListener('click',async event=>{
  const button=event.target.closest('button[data-clear-flight-time]');
  if(!button)return;
  const key=button.dataset.clearFlightTime;
  delete flightTimes[key];
  if(offers[key])offers[key]={...offers[key],departureClock:'',departureTimezone:''};
  await persist();render();status('Saved departure time cleared; fare amount retained.');
});
// The traveler reviews the returned stop/route before a Google fare may count.
$('routes').addEventListener('click',event=>{
  const button=event.target.closest('button[data-accept-ground]');
  if(!button)return;
  const route=visibleRoutes().find(r=>r.id===button.dataset.acceptGroundRoute);
  const leg=route?.legs?.find(l=>l.key===button.dataset.acceptGround);
  if(!leg||leg.mode!=='transfer')return;
  const key=routeTransferQuoteKey(route,leg),record=groundQuotes[key];
  if(!record?.fare || record.fare.currencyCode!=='EUR'||record.requestedDate!==leg.date)return;
  groundQuotes[key]={...record,acceptedForComparison:true};
  render();status('Reviewed Google transit estimate added to the provisional route total. No fare was booked or saved.');
});
// Explicit, billable Google Maps transit research; never runs during page render.
$('routes').addEventListener('submit',async event=>{
  const form=event.target.closest('form[data-google-ground]');
  if(!form)return;
  event.preventDefault();
  if(!GOOGLE_ROUTES_ENABLED){status('Google Routes API lookups are temporarily disabled; no Google API call was made.');return;}
  if(groundLookupBusy){status('Finish the current ground-transfer lookup first.');return;}
  const route=visibleRoutes().find(r=>r.id===form.dataset.googleGroundRoute);
  const leg=route?.legs?.find(item=>item.key===form.dataset.googleGround);
  if(leg?.mode!=='transfer'){status('Choose a local transfer to research.');return;}
  try{
    const localTime=form.elements.localTime.value;
    const time=localTransitTimeToISO(localTime,form.elements.timeZone.value.trim());
    const from=leg.fromKind==='airport' ? airportName(leg.from) : (leg.fromLabel||leg.from);
    const to=leg.toKind==='airport' ? airportName(leg.to) : (leg.toLabel||leg.to);
    groundLookupBusy=true;
    status(`Finding public transit for ${from} to ${to}...`);
    const response=await fetch('http://127.0.0.1:8787/ground-transit',{method:'POST',
      headers:{'content-type':'application/json'},body:JSON.stringify({origin:from,destination:to,
        time,timeKind:form.elements.timeKind.value,localDate:localTime.slice(0,10)})});
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Google transit lookup failed.');
    const first=data.routes?.[0]||null;
    groundQuotes[routeTransferQuoteKey(route,leg)]={...data,requestedDate:localTime.slice(0,10),fare:first?.fare||null,acceptedForComparison:false};
    render();
    status(!first?'Google did not return a public transit route; no fare was assigned.':
      `Google returned ${data.routes.length} transit option(s) for this local transfer. ${first.fare?'A provider estimate is available.':'No complete fare was returned.'} Check the actual stations and connection buffer.`);
  }catch(error){status(`Ground transfer research: ${error.message}`);}
  finally{groundLookupBusy=false;}
});
// Save confirmed ground arrival times even when GTFS only has route-pattern evidence.
$('routes').addEventListener('submit',async event=>{
  const form=event.target.closest('form[data-ground-time-form]');
  if(!form)return;
  event.preventDefault();
  const key=form.dataset.groundTimeForm;
  if(!lookupLeg(key)){status('This ground leg is no longer in the itinerary.');return;}
  try {
    groundTimes[key]=validatedGroundTime({arrivalDate:form.elements.day.value,
      arrivalClock:form.elements.clock.value,arrivalTimezone:form.elements.timezone.value});
    await persist();render();status('Ground arrival recorded. The onward-flight buffer was recalculated.');
  } catch(error) { status(`Could not save ground arrival: ${error.message}`); }
});
$('routes').addEventListener('click',async event=>{
  const button=event.target.closest('button[data-clear-ground-time]');
  if(!button)return;
  delete groundTimes[button.dataset.clearGroundTime];
  await persist();render();status('Ground arrival override cleared; published timetable restored when available.');
});
$('cancelEdit').addEventListener('click', () => { $('editor').hidden = true; currentKey = null; });
$('offerForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!currentKey) return;
  try {
    const offer = normalizedOffer({
      fare:$('fare').value,bagFee:$('bagFee').value,
      transferCost:$('transferCost').value,source:$('source').value,note:$('note').value,
      departureClock:$('departureClock').value,departureTimezone:$('departureTimezone').value
    });
    if(ticketsUsingLeg(roundTripTickets,currentKey).length)throw new Error('Remove or edit the linked round-trip ticket before adding a one-way fare.');
    offers[currentKey] = offer;
    delete flightResearch[currentKey]; // A later manual edit no longer has the previous review attestation.
    delete flightTimes[currentKey]; // The fare editor now owns this leg's saved time.
    await persist();
    const savedLeg=lookupLeg(currentKey);
    $('editor').hidden = true; currentKey = null;
    if(savedLeg)announceSavedFare(savedLeg,offer);
    else {render();status('Offer saved. Shared route segments update automatically.');}
  } catch (error) { status(`Could not save fare: ${error.message}`); }
});
$('clearOffers').addEventListener('click', async () => {
  if (!confirm('Delete every saved one-way fare and linked round-trip ticket? This cannot be undone.')) return;
  offers = {}; roundTripTickets={};lastSavedTicketKeys=[]; await persist(); render(); status('Saved one-way fares and round-trip tickets cleared.');
});
$('export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({version:'0.4.23',trip,bag,offers,roundTripTickets,flightTimes,groundTimes,flightResearch,broadCache,trainCache,routes,manualRoutes,parsedPlan,parseWarnings,parseSource,parsedRequest,parseDebug},null,2)],{type:'application/json'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = 'routewise-trip.json';
  document.body.append(link); link.click(); link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  status('Exported trip data.');
});
async function init() {
  try {
    const saved = await chrome.storage.local.get(['trainCache','trip','bag','offers','roundTripTickets','flightTimes','groundTimes','flightResearch','broadCache','pendingFlightCapture','routes','manualRoutes','destinationCandidates','destinationCandidateKey','connectionCandidates','connectionCandidateKey','parsedPlan','parseWarnings','parseSource','parsedRequest','parseDebug','sessionCleared','lastAiInterpretation','priceTestMode','unavailableFlights']);
    priceTestMode = saved.priceTestMode === true;
    // Upgrade from v0.2.1: restore an explicitly named country from saved request text.
    const previous = saved.trip || {};
    const oldRegion = /\bportugal\b/i.test(previous.request || '') ? 'Portugal' :
      /canary islands/i.test(previous.request || '') ? 'Canary Islands' : '';
    const oldPreferred = oldRegion === 'Portugal' && !('requestedRegion' in previous) &&
      ['SPC','TFN','TFS','LPA'].includes(previous.preferred) ? '' : previous.preferred;
    trip = {...DEFAULT_TRIP,...previous,requestedRegion: previous.requestedRegion ?? (oldRegion || DEFAULT_TRIP.requestedRegion)};
    if (oldPreferred !== undefined) trip.preferred = oldPreferred;
    bag = {...DEFAULT_BAG,...(saved.bag||{})};
    offers = saved.offers || {};
    roundTripTickets = saved.roundTripTickets && typeof saved.roundTripTickets==='object' && !Array.isArray(saved.roundTripTickets)?saved.roundTripTickets:{};
    flightResearch = saved.flightResearch && typeof saved.flightResearch==='object' && !Array.isArray(saved.flightResearch) ? saved.flightResearch : {};
    broadCache = saved.broadCache && typeof saved.broadCache==='object' && !Array.isArray(saved.broadCache) ? saved.broadCache : {};
    const legacyFlightCount=Object.keys(broadCache).length;
    broadCache=refreshLegacyFlightDates(broadCache);
    const refreshFlightCount=legacyFlightCount-Object.keys(broadCache).length;
    if(refreshFlightCount&&!priceTestMode)await chrome.storage.local.set({broadCache});
    unavailableFlights = saved.unavailableFlights && typeof saved.unavailableFlights==='object' && !Array.isArray(saved.unavailableFlights) ? saved.unavailableFlights : {};
    trainCache = saved.trainCache && typeof saved.trainCache==='object' && !Array.isArray(saved.trainCache) ? saved.trainCache : {};
    pendingFlightCapture = saved.pendingFlightCapture?.text ? saved.pendingFlightCapture : null;
    flightTimes = saved.flightTimes && !Array.isArray(saved.flightTimes) && typeof saved.flightTimes === 'object' ? saved.flightTimes : {};
    groundTimes = saved.groundTimes && !Array.isArray(saved.groundTimes) && typeof saved.groundTimes==='object' ? saved.groundTimes : {};
    manualRoutes=Array.isArray(saved.manualRoutes)?saved.manualRoutes.filter(route=>route?.manual===true && Array.isArray(route.legs)):[];
    parsedPlan = saved.parsedPlan || null;
    parseWarnings = saved.parseWarnings || [];
    parseSource = saved.parseSource || '';
    parseDebug = saved.parseDebug || null;
    parsedRequest = saved.parsedRequest || '';
    sessionCleared = saved.sessionCleared === true || (!saved.trip && !saved.routes?.length);
    lastAiInterpretation = saved.lastAiInterpretation || (
      saved.parseSource==='ai' && saved.parsedPlan && saved.parsedRequest && saved.parseDebug?.referenceDate
        ? {request:saved.parsedRequest,referenceDate:saved.parseDebug.referenceDate,
           plan:saved.parsedPlan,debug:saved.parseDebug,warnings:saved.parseWarnings||[]} : null
    );
    destinationCandidates = saved.destinationCandidates || [];
    destinationCandidateKey = saved.destinationCandidateKey || '';
    connectionCandidates = saved.connectionCandidates && typeof saved.connectionCandidates === 'object' ? saved.connectionCandidates : {outbound:[],inbound:[]};
    connectionCandidateKey = saved.connectionCandidateKey || '';
    // A v0.3.3 saved form had no arrival rule. Honor any already-reviewed fixed date.
    if (!previous.arrivalRule && parsedPlan && parsedRequest === trip.request && parsedPlan.fixed_arrival) {
      trip.arrivalRule = 'fixed';
    }
    // Older parser results do not have requested_regions. Keep the displayed plan safe.
    if (parsedPlan && !Array.isArray(parsedPlan.requested_regions)) {
      parsedPlan = null; parseWarnings = []; parseSource = ''; parsedRequest = ''; parseDebug = null;
    }
    if(priceTestMode){
      clearPriceImportSessionState();
      // Older saved values (or a leftover capture) must never reappear after
      // a side-panel/browser/extension reload while testing imports.
      await chrome.storage.local.remove(PRICE_STORAGE_KEYS);
    await chrome.storage.local.remove('trainCache');
    }
    setForm();
    showPlanPreview();
    // A previously saved country may require Groq. Don't fail extension startup.
    routes = view.autoStart ? [] : (Array.isArray(saved.routes) ? saved.routes : []);
    if (!view.autoStart && !routes.length && !sessionCleared) {
      try { const guarded=protectReviewedTrip(trip,{parsedPlan,parsedRequest});if(guarded.error)planFeedback(guarded.error);else routes=generatePlannedRoutes(generationPlan(guarded.trip),{destinationCandidates,maxRoutes:RESEARCH_CANDIDATE_LIMIT}); }
      catch { routes=[]; }
    }
    render();
    if(view.dashboard&&sessionCleared){$('dashboardAdvanced').open=true;$('tripSetup').open=true;dashboardPhase('idle','Describe your next trip or review your trip details.');}
    showCaptureNotice();
    status(priceTestMode ? 'Price import test ready. All flight searches start uncached; your routes and trip details remain.' : refreshFlightCount?`Ready. ${refreshFlightCount} older flight search(es) need refresh for corrected arrival dates. Other saved research is preserved.`:'Ready. Your data stays in this Chrome extension’s local storage.');
    if(pendingFlightCapture&&!view.autoStart) void autoCacheBroadCapture(pendingFlightCapture);
    return true;
  } catch (error) { status(`Startup error: ${error.message}`); return false; }
}
async function bootWorkspace(){
  try{
    // An explicit launch waits briefly for the side panel's persisted handoff.
    // A second ordinary view never loads or writes a competing copy of state.
    const controller=new AbortController();
    const timer=view.autoStart?setTimeout(()=>controller.abort(),10000):null;
    const acquired=await withWorkspaceLock(navigator.locks,async()=>{
      clearTimeout(timer);workspaceOwned=true;
      const released=new Promise(resolve=>{releaseWorkspace=resolve;});
      try{
        if(view.dashboard){
          const tab=await chrome.tabs.getCurrent();
          if(Number.isInteger(tab?.id))await chrome.storage.session.set({waypointWorkspaceTabId:tab.id});
          // Consume the launch instruction before research; reload must never start a second batch.
          history.replaceState(null,'',dashboardUrl(chrome.runtime.getURL('panel.html')));
        }else await chrome.storage.session.remove('waypointWorkspaceTabId');
        const initialized=await init();
        if(!initialized)throw new Error('Could not load the saved trip.');
        workspaceReady=true;$('planningMain').inert=false;
        if(view.autoStart)void runUnifiedResearch({generate:true});
        await released;
      }finally{workspaceOwned=false;workspaceReady=false;}
    },{handoff:view.autoStart,signal:controller.signal});
    clearTimeout(timer);
    if(!acquired)showWorkspaceNotice('Waypoint is open in another view','Only one planning view can edit or research a trip at a time. Return to the dashboard, or close the active view and reload here.');
  }catch(error){
    showWorkspaceNotice('Workspace unavailable',`Could not open the planning workspace: ${error.message}. Reload this view or return to the active workspace.`);
  }
}
// The browser releases the lock when its owner is closed. A restored page must
// reacquire ownership and load current storage rather than reuse stale state.
window.addEventListener('pageshow',event=>{if(event.persisted)window.location.reload();});
void bootWorkspace();
