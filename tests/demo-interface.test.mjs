import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL(`../${name}`,import.meta.url),'utf8');
const html=read('panel.html'),js=read('panel.mjs');
test('demo layout keeps existing journey and provider controls inside expandable sections',()=>{
  for(const id of ['tripConstraints','researchStage','researchMetrics','resultTimeWeight','showAllRouteDetails','routes','broadResearch','broadSearches','offerForm','flightImportForm','ticketForm'])assert.match(html,new RegExp(`id="${id}"`));
  assert.match(js,/data-route-id="\$\{escapeHtml\(route.id\)\}"/);
  assert.match(js,/openRoutes.has\(String\(route.id\)\)/);
  for(const key of ['data-search','data-edit','data-import-flight','data-import-train','data-copy-route','data-price-roundtrip-route'])assert.ok(js.includes(key));
});
test('demo research counts use reported successful imports rather than manufactured progress',()=>{
  assert.match(js,/researchFlights'\)\.textContent=String\(p.imported.flight\)/);
  assert.match(js,/researchTrains'\)\.textContent=String\(p.imported.train\)/);
  assert.match(js,/researchMetrics'\)\.hidden=true/);
});
test('public Waypoint brand leaves existing extension messaging identifiers in place',()=>{
  assert.match(JSON.parse(read('manifest.json')).name,/^Waypoint/);
  assert.match(read('flights-overlay.js'),/routewise:/);
  assert.match(read('service-worker.js'),/routewise-selected-flight/);
  assert.equal(JSON.parse(read('manifest.json')).version,JSON.parse(read('package.json')).version);
});

test('automatic train import prepares the hidden editor without opening or scrolling it',()=>{
  const automatic=js.split('async function attemptTrainSearch(task,')[1].split('async function openAndImportTrain(task,')[0];
  assert.match(automatic,/openTrainImport\(task.key,\{reveal:false\}\)/);
  assert.doesNotMatch(automatic,/scrollIntoView|revealTrainEditor\(/);
  const manual=js.split('function openTrainImport(key,')[1].split('function displayTrainCapture(')[0];
  assert.match(manual,/editor.hidden=!reveal/);
  assert.match(manual,/if\(reveal\)revealTrainEditor\(\)/);
  const reveal=js.split('function revealTrainEditor(){')[1].split('function openTrainImport(')[0];
  assert.match(reveal,/trainPanel\(\).open=true;editor.hidden=false/);
  assert.match(reveal,/editor.scrollIntoView/);
});
test('manual train editor remains within advanced controls across list refreshes',()=>{
  assert.match(js,/trainPanel\(\).appendChild\(editor\)/);
  const render=js.split('function renderTrainResearch(){')[1].split('function activeTrainReviewTask(){')[0];
  assert.match(render,/\$\('trainSearchList'\).innerHTML=/);
  assert.doesNotMatch(render,/panel.innerHTML=/);
  const wrapper=js.split('async function openAndImportTrain(task,')[1].split('async function importAllTrains(')[0];
  assert.match(wrapper,/if\(!result\?\.ok\)\{[\s\S]*?\$\('reviewTrainImport'\).hidden=Boolean\(options.tabSession\)/);
  assert.doesNotMatch(wrapper,/scrollIntoView|revealTrainEditor\(/);
  assert.match(html,/id="reviewTrainImport"[^>]*hidden/);
  assert.match(js,/\$\('reviewTrainImport'\).addEventListener\('click',revealTrainEditor\)/);
});
test('results omit zero pending counts and disclose assumed transfers only when displayed',()=>{
  assert.match(js,/\$\('broadSummary'\).textContent=pendingLabels.length\?.*:''/);
  assert.match(js,/displayed.some\(row=>row.assessment.assumedTransfers\)\?' Local transfers may include an assumed €10 fare.':''/);
  assert.doesNotMatch(js,/All \$\{tasks.length\} unique flight searches have cached results/);
  assert.match(read('styles.css'),/#broadSummary:empty/);
});
test('expanded route starts with journey rows, repeated metadata is nested in diagnostics',()=>{
  const body=js.split('<div class="route-body">')[1].split('}).join(\'\')||\'<p class="empty-routes">')[0];
  const [main,advanced]=body.split('<summary>Optimization &amp; fare details</summary>');
  assert.match(main,/\$\{legs\}/);
  for(const repeated of ['routeDescription','dests','coverage','stayText']){
    assert.ok(!main.includes(repeated));assert.ok(advanced.includes(repeated));
  }
  assert.match(main,/Final arrival/);
});

test('batch review lists skipped searches and preserves the matching train tab for explicit capture',()=>{
  assert.match(html,/id="researchReview"[^>]*hidden/);
  assert.match(js,/setResearchReview\(report.failures\)/);
  assert.match(js,/trainResearchTabId=tab.id/);
  assert.match(js,/openTrainImport\(task.key\);/);
  assert.match(js,/setResearchReview\(\[\]\)/);
});
