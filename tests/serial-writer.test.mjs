import test from 'node:test';
import assert from 'node:assert/strict';
import {createSerialWriter} from '../serial-writer.mjs';
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('session writes serialize and later writes see both providers live state',async()=>{
  const state={flight:{},train:{}};const stored=[];let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const persist=createSerialWriter(async()=>{
    const snapshot=structuredClone(state);
    if(!stored.length)await gate;
    stored.push(snapshot);
  });
  state.flight.a=1;const first=persist();await turn();
  state.train.b=2;const second=persist();await turn();assert.equal(stored.length,0);
  release();await Promise.all([first,second]);
  assert.deepEqual(stored,[{flight:{a:1},train:{}},{flight:{a:1},train:{b:2}}]);
});
test('failed storage write rejects its own caller but does not poison later writes',async()=>{
  let attempt=0;
  const persist=createSerialWriter(async()=>{if(++attempt===1)throw Error('quota');return attempt;});
  const first=persist(),second=persist();await assert.rejects(first,/quota/);assert.equal(await second,2);
});
