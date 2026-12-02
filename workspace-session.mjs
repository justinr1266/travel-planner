// The side panel and full-page workspace share one extension origin and storage.
// Hold a browser-managed exclusive lock for the lifetime of the editing view.
// Closing or reloading that view releases the lock automatically.
export const WORKSPACE_LOCK='waypoint-planning-workspace';
export function workspaceMode(search){
  const params=new URLSearchParams(search);
  return {dashboard:params.get('workspace')==='1',autoStart:params.get('workspace')==='1'&&params.get('start')==='1'};
}
export function dashboardUrl(base,{start=false}={}){
  const url=new URL(base);
  url.search='';url.searchParams.set('workspace','1');
  if(start)url.searchParams.set('start','1');
  return url.href;
}
export async function withWorkspaceLock(locks,run,{handoff=false,signal}={}){
  const options=handoff?{mode:'exclusive',...(signal?{signal}:{})}:{mode:'exclusive',ifAvailable:true};
  return locks.request(WORKSPACE_LOCK,options,async lock=>{
    if(!lock)return false;
    await run();return true;
  });
}
// Persist the reviewed controls before opening the tab. The new workspace
// waits for the old owner to release its lock before loading the saved state.
export async function launchDashboard({persist,open,release,url}){
  await persist();
  const tab=await open({url,active:true});
  if(!Number.isInteger(tab?.id))throw new Error('Chrome did not return a workspace tab.');
  release();
  return tab;
}
