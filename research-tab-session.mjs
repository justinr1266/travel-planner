// A batch owns only the provider tabs it creates. Keep the review task,
// not the failed browser tab. Never close unrelated/repurposed tabs.
function sameProvider(value,expected){
  try{
    const a=new URL(value),b=new URL(expected);
    return a.protocol==='https:'&&a.hostname.replace(/^www\./,'')===b.hostname.replace(/^www\./,'')&&
      (!/google\./.test(b.hostname)||a.pathname.startsWith('/travel/flights'));
  }catch{return false;}
}
export function createResearchTabSession(tabs){
  const owned=new Map();
  const onUpdated=(id,change)=>{
    const entry=owned.get(id);
    if(!entry)return;
    // Chrome can emit the initial blank document during provider navigation.
    // Treat that as transient only before the first provider document.
    if(change.url&&sameProvider(change.url,entry.url))entry.seenProvider=true;
    const initialBlank=change.url==='about:blank'&&!entry.seenProvider&&!entry.complete;
    if((entry.complete&&(change.status==='loading'||change.url))||
       (change.url&&!initialBlank&&!sameProvider(change.url,entry.url)))entry.repurposed=true;
  };
  tabs.onUpdated?.addListener(onUpdated);
  const api={
    create:async options=>{
      // A successful tab can fail the document-reuse guard. Retire that
      // settled tab before creating its replacement, if still owned.
      for(const [id,entry] of owned){
        if(entry.complete&&!entry.repurposed&&sameProvider(options.url,entry.url))await retire(id,entry);
      }
      const tab=await tabs.create(options);
      if(Number.isInteger(tab?.id))owned.set(tab.id,{url:options.url,complete:false,repurposed:false,seenProvider:sameProvider(tab.url,options.url)});
      return tab;
    },
    update:async(id,options)=>{
      const entry=owned.get(id);
      if(!entry||entry.repurposed)throw new Error('Research tab is no longer available for reuse.');
      entry.complete=false;entry.url=options.url;entry.documentId=null;
      return tabs.update(id,options);
    },
    get:id=>tabs.get(id),sendMessage:async(id,...args)=>{
      const reply=await tabs.sendMessage(id,...args),entry=owned.get(id);
      if(entry&&!entry.repurposed&&reply?.ok&&reply.documentId&&sameProvider(reply.sourceUrl,entry.url))entry.documentId=reply.documentId;
      return reply;
    }
  };
  async function retire(id,entry){
    if(entry.repurposed)return false;
    try{
      const tab=await tabs.get(id);
      // Without tabs/host permission Chrome may omit URL fields. Verify the
      // same captured provider document by messaging the scoped content script.
      if(!tab.pendingUrl&&!tab.url){
        if(!entry.documentId||tab.status==='loading')return false;
        const reply=await tabs.sendMessage(id,{type:'routewise:provider-document-id'});
        if(entry.repurposed||!reply?.ok||reply.documentId!==entry.documentId||!sameProvider(reply.sourceUrl,entry.url))return false;
        await tabs.remove(id);owned.delete(id);return true;
      }
      if(entry.repurposed||!sameProvider(tab.pendingUrl||tab.url,entry.url)||
        (tab.url&&!sameProvider(tab.url,entry.url)&&!(tab.url==='about:blank'&&!entry.seenProvider&&sameProvider(tab.pendingUrl,entry.url))))return false;
      await tabs.remove(id);owned.delete(id);return true;
    }catch{return false;}
  }
  return {tabs:api,async record(result){
    const entry=owned.get(result?.tabId);
    if(!entry)return result;
    if(!result.ok){
      // Await cleanup before the scheduler allocates the next provider slot.
      // Manual review can reopen the exact task URL in a new user-owned tab.
      const closed=await retire(result.tabId,entry);
      if(!closed)entry.complete=true;
      return {...result,tabId:null,...(!closed?{error:`${result.error||'Import unavailable'} · Automated tab cleanup did not close tab ${result.tabId} (already closed, repurposed or navigation not verified).`}:{})};
    }
    entry.complete=true;
    return result;
  },async close(){
    try{
      for(const [id,entry] of owned){
        if(!entry.complete||entry.repurposed)continue;
        await retire(id,entry);
      }
    }finally{tabs.onUpdated?.removeListener(onUpdated);owned.clear();}
  }};
}
