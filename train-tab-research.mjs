import {isOmioHomepage} from './train-import-readiness.mjs';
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

// Retry only the same completed homepage document we just observed. Never
// navigate a tab the traveler has since repurposed, and never create another
// tab for this retry. The next read must observe a new document identity.
export async function retryTrainHomepage(tabs,tabId,documentId,url,{active=false}={}){
  if(!url||!documentId||!Number.isInteger(tabId))return false;
  try{
    const current=await tabs.get(tabId);
    if(current.pendingUrl||current.status!=='complete'||!isOmioHomepage(current.url))return false;
    const reply=await tabs.sendMessage(tabId,{type:'routewise:train-document-id'});
    if(!reply?.ok||reply.documentId!==documentId)return false;
    const updated=await tabs.update(tabId,{url,active});
    return updated?.id===tabId;
  }catch{return false;}
}
