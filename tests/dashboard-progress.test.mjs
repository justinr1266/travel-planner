import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {providerProgress,dashboardBatchMessage} from '../dashboard-progress.mjs';
const flight={mode:'flight',leg:{from:'BCN',to:'MAD'}};
const report={decisions:[{mode:'flight',outcome:'imported'},{mode:'flight',outcome:'running'},{mode:'train',outcome:'needs-review'}],planned:{flight:5,train:3},activeTasks:[flight],failures:[],remaining:{flight:3,train:2}};
test('dashboard counts actual completed attempts and keeps active searches separate',()=>{
  assert.deepEqual(providerProgress(report,'flight'),{finished:1,total:5,review:0,active:flight});
  assert.deepEqual(providerProgress(report,'train'),{finished:1,total:3,review:1,active:null});
});
test('dynamic plans never display fewer total searches than reserved attempts',()=>{
  assert.deepEqual(providerProgress({...report,planned:{flight:0}},'flight'),{finished:1,total:2,review:0,active:flight});
  assert.deepEqual(providerProgress({decisions:[],planned:{flight:0}},'flight'),{finished:0,total:0,review:0,active:null});
});
test('completion status distinguishes pause, stop, errors and remaining work',()=>{
  assert.match(dashboardBatchMessage({...report,paused:true}),/paused/);
  assert.match(dashboardBatchMessage({...report,stopped:true}),/stopped/);
  assert.match(dashboardBatchMessage({...report,failures:[{}]}),/review/);
  assert.match(dashboardBatchMessage(report),/More searches/);
  assert.match(dashboardBatchMessage({...report,remaining:{flight:0,train:0}}),/Research complete/);
});
test('dashboard reuses the original controls, collapses advanced tools and limits live shortlist',()=>{
  const js=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  assert.match(js,/setup\.before\(\$\('tripSnapshot'\),stage\)/);
  assert.match(js,/tools\.append\(setup,\$\('bagProfile'\)/);
  assert.match(js,/visibleComparisonLimit\(view.dashboard,document.body.dataset.researchPhase,RECOMMENDATION_LIMIT\)/);
  assert.match(js,/renderDashboardProgress\(p\)/);
  assert.match(js,/renderDashboardProgress\(report,true\)/);
  assert.match(js,/\$\('resultTimeWeight'\)\.disabled=importing/);
  assert.match(js,/if\(view\.dashboard\)\$\('dashboardAdvanced'\)\.open=true/);
});
