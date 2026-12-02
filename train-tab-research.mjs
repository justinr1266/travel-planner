// Reuse only a tab that still contains the document from our last successful
// train search. A manually navigated or closed tab is left alone.
export async function openTrainResearchTab(tabs,url,{reuseTabId=null,reuseDocumentId=null,active=true}={}){
  if(Number.isInteger(reuseTabId)&&typeof reuseDocumentId==='string'&&reuseDocumentId){
    try{
      const current=await tabs.get(reuseTabId);
      if(!current.pendingUrl){
        const reply=await tabs.sendMessage(reuseTabId,{type:'routewise:train-document-id'});
        if(reply?.ok&&reply.documentId===reuseDocumentId){
          const tab=await tabs.update(reuseTabId,{url,active});
          if(Number.isInteger(tab?.id))return {tab,previousDocumentId:reuseDocumentId};
        }
      }
    }catch{ /* closed tab or unavailable content script: create a fresh tab */ }
  }
  return {tab:await tabs.create({url,active}),previousDocumentId:null};
}

export async function readTrainResearchTab(tabs,tabId,previousDocumentId=null,{allowPartial=false}={}){
  const current=await tabs.get(tabId);
  if(current.pendingUrl||(!allowPartial&&current.status!=='complete'))return null;
  const reply=await tabs.sendMessage(tabId,{type:'routewise:capture-train-results'});
  if(!reply?.ok||!reply.documentId)return null;
  // A tab may still report complete before navigation starts. Do not pass
  // an old document (or an unidentifiable one) into the settling algorithm.
  if(previousDocumentId&&(!reply.documentId||reply.documentId===previousDocumentId))return null;
  return {...reply,tabComplete:current.status==='complete'};
}
