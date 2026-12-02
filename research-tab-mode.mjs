// Preserve saved background/foreground preferences. In a parallel batch,
// legacy foreground means rail priority rather than competing for activation.
export function normalizeResearchTabMode(mode){
  return ['background','foreground','train','flight'].includes(mode)?mode:'background';
}
export function researchTabsActive(mode,provider,{parallel=false,otherProviderPending=true}={}) {
  mode=normalizeResearchTabMode(mode);
  if(mode==='background')return false;
  if(mode==='foreground'&&!parallel)return true;
  const preferred=mode==='flight'?'flight':'train';
  return provider===preferred||!otherProviderPending;
}

// Individual manual searches use the foreground default.
export async function openFlightResearchTab(tabs,url,{reuseTabId=null,active=true}={}) {
  if(Number.isInteger(reuseTabId)) {
    try {
      const tab=await tabs.update(reuseTabId,{url,active});
      if(tab)return tab;
    } catch { /* the traveler may have closed the tab */ }
  }
  return tabs.create({url,active});
}
