import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {workspaceMode,dashboardUrl,withWorkspaceLock,launchDashboard,WORKSPACE_LOCK} from '../workspace-session.mjs';
const base='chrome-extension://example/panel.html';
test('only explicitly launched dashboard autostarts; its normal URL is reload-safe',()=>{
  assert.deepEqual(workspaceMode('?start=1'),{dashboard:false,autoStart:false});
  assert.deepEqual(workspaceMode(new URL(dashboardUrl(base,{start:true})).search),{dashboard:true,autoStart:true});
  assert.deepEqual(workspaceMode(new URL(dashboardUrl(base)).search),{dashboard:true,autoStart:false});
});
test('persist reviewed controls before tab activation and relinquish only after success',async()=>{
  const calls=[];
  const result=await launchDashboard({persist:async()=>calls.push('save'),open:async options=>{calls.push(options);return {id:42};},release:()=>calls.push('release'),url:dashboardUrl(base,{start:true})});
  assert.equal(result.id,42);
  assert.deepEqual(calls,['save',{url:base+'?workspace=1&start=1',active:true},'release']);
});
test('failed save or tab launch keeps the original workspace',async()=>{
  let opened=0,released=0;
  const release=()=>released++;
  await assert.rejects(launchDashboard({persist:async()=>{throw Error('storage');},open:async()=>{opened++;},release,url:base}),/storage/);
  assert.equal(opened,0);assert.equal(released,0);
  await assert.rejects(launchDashboard({persist:async()=>{},open:async()=>{opened++;throw Error('tabs');},release,url:base}),/tabs/);
  assert.equal(opened,1);assert.equal(released,0);
});
test('ordinary views never wait for or run alongside an existing owner; handoff waits',async()=>{
  const calls=[];let ran=0;
  const locks={request:async(name,options,callback)=>{calls.push({name,options});return callback(options.ifAvailable?null:{name});}};
  assert.equal(await withWorkspaceLock(locks,async()=>ran++),false);
  assert.equal(ran,0);
  assert.equal(await withWorkspaceLock(locks,async()=>ran++,{handoff:true}),true);
  assert.equal(ran,1);
  assert.deepEqual(calls,[{name:WORKSPACE_LOCK,options:{mode:'exclusive',ifAvailable:true}},{name:WORKSPACE_LOCK,options:{mode:'exclusive'}}]);
});
test('dashboard moves the existing controls rather than cloning, consumes launch flag, and protects shared writes',()=>{
  const js=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  const html=readFileSync(new URL('../panel.html',import.meta.url),'utf8');
  assert.match(js,/setup\.before\(\$\('tripSnapshot'\),stage\)/);
  assert.match(js,/tools\.append\(setup,\$\('bagProfile'\)/);
  assert.match(js,/history\.replaceState\(null,'',dashboardUrl/);
  assert.match(js,/if\(view\.autoStart\)void runUnifiedResearch\(\{generate:true\}\)/);
  assert.match(js,/if\(!workspaceOwned\)throw new Error/);
  assert.match(js,/if\(!workspaceOwned\|\|!workspaceReady\|\|workspaceLaunching\|\|area!=='local'\)return/);
  assert.match(js,/if\(view\.dashboard\)return runUnifiedResearch\(\{generate:true\}\)/);
  assert.match(html,/id="planningMain" inert/);
  assert.match(html,/id="workspaceNotice"[^>]*hidden/);
});
