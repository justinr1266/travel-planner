// Serialize full-session writes from independent providers. Read live state
// when each write starts, not when it is queued; rejection never poisons later writes.
export function createSerialWriter(write){
  let tail=Promise.resolve();
  return ()=>{
    const result=tail.then(write);
    tail=result.catch(()=>{});
    return result;
  };
}
