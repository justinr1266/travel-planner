import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {applyPlanToForm,balancePreferences} from '../plan-ui.mjs';
import {DEMO_PLAN,normalizeTripWithDiagnostics} from '../trip-parser.mjs';

test('all recognized model priorities leave the traveler slider unchanged',()=>{
  for(const priority of ['lowest_cost','more_time_at_preferred','fastest','balance','unspecified']){
    const request='Spend as much time as possible in La Palma while balancing cost and time.';
    const {plan}=normalizeTripWithDiagnostics(request,{...DEMO_PLAN,priority});
    assert.equal(plan.priority,'balance');
    for(const weight of [0,25,50,75,100]){
      const applied=applyPlanToForm({...DEMO_PLAN,priority},{goal:'fastest',timeWeight:String(weight)},{});
      assert.equal(applied.trip.goal,'balance');
      assert.equal(applied.trip.timeWeight,String(weight));
    }
  }
});
test('legacy saved goals normalize to balance while valid slider values survive',()=>{
  assert.deepEqual(balancePreferences({goal:'more_time_at_preferred'}),{goal:'balance',timeWeight:'50'});
  assert.deepEqual(balancePreferences({goal:'lowest_cost',timeWeight:'0'}),{goal:'balance',timeWeight:'0'});
  assert.deepEqual(balancePreferences({goal:'fastest',timeWeight:'bad'}),{goal:'balance',timeWeight:'50'});
});
test('traveler HTML has no separate goal selector and both synchronized slider endpoints',()=>{
  const html=readFileSync(new URL('../panel.html',import.meta.url),'utf8');
  const panel=readFileSync(new URL('../panel.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(html,/id="goal"/);
  assert.doesNotMatch(panel,/\$\('goal'\)/);
  for(const id of ['timeWeight','resultTimeWeight'])assert.match(html,new RegExp(`id="${id}"[^>]*min="0"[^>]*max="100"[^>]*value="50"`));
  assert.match(panel,/priority: 'balance'/);
});
