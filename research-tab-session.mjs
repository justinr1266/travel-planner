// A batch owns only tabs it creates. Keep failed searches available for review;
// do not close tabs the user navigated away from after a successful capture.
export function createResearchTabSession(tabs){
  const owned=new Map();
  const onUpdated=(id,change)=>{
    const entry=owned.get(id);
    if(entry?.complete&&(change.status==='loading'||change.url))entry.repurposed=true;
  };
  tabs.onUpdated?.addListener(onUpdated);
  const api={
    create:async options=>{
      const tab=await tabs.create(options);
      if(Number.isInteger(tab?.id))owned.set(tab.id,{complete:false,repurposed:false});
      return tab;
    },
    update:async(id,options)=>{
      const entry=owned.get(id);
      if(!entry||entry.repurposed)throw new Error('Research tab is no longer available for reuse.');
      entry.complete=false;
      return tabs.update(id,options);
    },
    get:id=>tabs.get(id),sendMessage:(...args)=>tabs.sendMessage(...args)
  };
  return {tabs:api,record(result){
    const entry=owned.get(result?.tabId);
    if(entry)entry.complete=Boolean(result.ok);
    return result;
  },async close(){
    try{
      for(const [id,entry] of owned){
        if(!entry.complete||entry.repurposed)continue;
        try{
          const tab=await tabs.get(id);
          if(tab?.pendingUrl||entry.repurposed)continue;
          await tabs.remove(id);
        }catch{/* already closed or unavailable; cleanup must not fail the trip */}
      }
    }finally{tabs.onUpdated?.removeListener(onUpdated);owned.clear();}
  }};
}
