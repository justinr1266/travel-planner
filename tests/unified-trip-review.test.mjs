import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {interpretedTripNotes} from '../plan-ui.mjs';
const html=readFileSync(new URL('../panel.html',import.meta.url),'utf8');
const js=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
test('single editable trip review retains compact snapshot and hides unused detail rows',()=>{
  assert.match(html,/id="tripSnapshot"/);
  assert.match(html,/id="tripConstraints"[^>]*><summary>Review or edit trip details/);
  assert.ok(html.indexOf('id="parsedResult"')>html.indexOf('id="tripConstraints"'));
  assert.ok(html.indexOf('id="parsedWarnings"')<html.indexOf('id="tripConstraints"'));
  assert.doesNotMatch(js.slice(js.indexOf('function showPlanPreview()'),js.indexOf('async function setParsedPlan(')),/Apply known details to trip form|Review extracted trip details|data-field/);
  assert.deepEqual(interpretedTripNotes({bag_type:'unspecified'},{}),[]);
});
test('additional requested preferences preserve specified zero values and distinguish informational filters',()=>{
  const notes=interpretedTripNotes({max_connections:0,min_nights_at_preferred:2,earliest_departure_hour:9,bag_type:'overhead',alternate_stops:['MAD'],hard_constraints:['No overnight transfers'],soft_preferences:['Trains if reasonable']},{});
  assert.ok(notes.some(n=>n.includes('Maximum 0')));
  assert.ok(notes.some(n=>n.includes('2 night')));
  assert.ok(notes.some(n=>n.includes('09:00')&&n.includes('not an enforced search filter')));
  assert.ok(notes.some(n=>n.includes('MAD')));
  assert.ok(notes.some(n=>n.includes('No overnight transfers')));
  assert.ok(notes.some(n=>n.includes('Overhead cabin bag')));
});
test('interpretation fills form only after checking description and active research',()=>{
  const body=js.slice(js.indexOf('async function setParsedPlan('),js.indexOf('const staleInterpretationNotice'));
  assert.ok(body.indexOf("sourceText!==$('request').value.trim()")<body.indexOf('applyPlanToForm('));
  assert.ok(body.indexOf('if(workflowRunning')<body.indexOf('applyPlanToForm('));
  assert.match(body,/protectReviewedTrip\(applied.trip/);
  assert.match(body,/setForm\(\);\s*showPlanPreview\(\);\s*\$\('tripConstraints'\).open=true/);
  assert.match(body,/Kept previous values for:/);
  assert.match(body,/await persist\(\)/);
  assert.match(js,/if\(!await setParsedPlan\(data.plan/);
  assert.match(js,/if\(await setParsedPlan\(lastAiInterpretation.plan/);
  const init=js.slice(js.indexOf('async function init()'));
  assert.doesNotMatch(init,/await setParsedPlan\(/);
});
test('date review identifies flexible departure and arrival requirements without altering planning logic',()=>{
  assert.match(html,/id="departureWindowHint"[^>]*hidden/);
  assert.match(js,/flexibleEnd\?'Earliest departure':'Departure date'/);
  assert.match(js,/\$\('arrivalRule'\).value==='fixed'\?'Arrive on':'Arrive by'/);
  assert.match(js,/parsedPlan.depart_latest>parsedPlan.depart_earliest/);
});
test('technical capture and connection messages remain accessible inside advanced sections',()=>{
  assert.match(html,/<details class="card" id="connectionDiagnostics">[\s\S]*?id="bufferSummary"[\s\S]*?<\/details>/);
  assert.ok(html.indexOf('id="pendingCaptureNotice"')>html.indexOf('id="broadResearch"'));
});
