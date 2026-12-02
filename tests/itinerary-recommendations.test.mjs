import test from 'node:test';
import assert from 'node:assert/strict';
import {assessItinerary, rankItineraryComparisons, rankingExplanation} from '../itinerary-recommendations.mjs';

const route = (name, attrs={})=>({route:{name},complete:true,total:220,known:220,missing:0,conflicts:0,
  uncheckedConnections:0,destinationHours:145,observedDurationMinutes:900,unknownDurations:0,trainCount:0,selected:[],...attrs});

test('complete estimates outrank cheaper-looking partial totals',()=>{
  const ranked=rankItineraryComparisons([
    route('train lower bound',{total:null,known:170,complete:false,missing:2,trainCount:1}),
    route('complete',{total:211,known:211})
  ],'lowest_cost');
  assert.deepEqual(ranked.map(r=>r.route.name),['complete','train lower bound']);
  assert.equal(ranked[1].assessment.label,'Incomplete estimate');
});

test('known connection conflict never wins over a viable estimate',()=>{
  const ranked=rankItineraryComparisons([
    route('conflicted',{total:100,conflicts:1}),
    route('viable',{total:300})
  ],'lowest_cost');
  assert.deepEqual(ranked.map(r=>r.route.name),['viable','conflicted']);
});

test('timing-check required ranks below other complete estimates',()=>{
  const ranked=rankItineraryComparisons([
    route('timing unknown',{total:90,uncheckedConnections:2}),
    route('timed',{total:220})
  ],'lowest_cost');
  assert.deepEqual(ranked.map(r=>r.route.name),['timed','timing unknown']);
});

test('destination-time priority beats cost among equally complete itineraries',()=>{
  const ranked=rankItineraryComparisons([
    route('cheap',{total:150,destinationHours:130}),
    route('more holiday',{total:230,destinationHours:160})
  ],'more_time_at_preferred');
  assert.equal(ranked[0].route.name,'more holiday');
});

test('lowest-cost priority orders by complete total',()=>{
  const ranked=rankItineraryComparisons([route('expensive',{total:230}),route('cheap',{total:210})],'lowest_cost');
  assert.equal(ranked[0].route.name,'cheap');
});

test('fastest mode does not compare unpriced train time against flights only',()=>{
  const ranked=rankItineraryComparisons([
    route('train',{total:150,observedDurationMinutes:450,trainCount:1}),
    route('all-flight',{total:210,observedDurationMinutes:600})
  ],'fastest');
  assert.match(rankingExplanation('fastest',ranked[0].assessment),/partial measure/);
});

test('stale quotes, unpriced train leg and unknown durations are visible caveats',()=>{
  const flags=assessItinerary(route('mixed',{trainCount:1,unknownDurations:1,selected:[{cacheAge:'stale'}]})).flags.join(' ');
  assert.match(flags,/no universal fare assumed/);
  assert.match(flags,/over 24 hours/);
  assert.match(flags,/duration/);
  assert.match(flags,/not verified/);
});

test('unknown totals and unknown destination time are never converted into zero',()=>{
  const empty=assessItinerary({route:{name:'unknown'},complete:true,total:null,known:0,missing:0});
  assert.equal(empty.total,null);
  assert.equal(empty.destinationHours,null);
  assert.equal(empty.complete,false);
});

test('stable comparison leaves original rows and fare records unchanged',()=>{
  const a=route('a',{selected:[{costEur:211}]});
  const b=route('b',{selected:[{costEur:220}]});
  rankItineraryComparisons([a,b],'balance');
  assert.equal(a.assessment,undefined);
  assert.equal(a.selected[0].costEur,211);
});


test('the actual five-option example puts two complete flight itineraries ahead of three incomplete prices',()=>{
  const choices=[
    route('Madrid flights',{total:211,known:211,destinationHours:158.8,observedDurationMinutes:1005}),
    route('direct flights',{total:251,known:251,destinationHours:142.7,observedDurationMinutes:2175}),
    route('Madrid train',{total:null,known:170,complete:false,missing:2,trainCount:1,destinationHours:165.8}),
    route('Valencia train',{total:null,known:189,complete:false,missing:2,trainCount:1,destinationHours:156.5}),
    route('Mallorca return',{total:null,known:346,complete:false,missing:1,destinationHours:145.6})
  ];
  const shown=rankItineraryComparisons(choices,'more_time_at_preferred');
  assert.deepEqual(shown.slice(0,2).map(x=>x.route.name),['Madrid flights','direct flights']);
  assert.ok(shown.slice(2).every(x=>x.assessment.label==='Incomplete estimate'));
});

const laPalma=()=>[
  route('via Seville',{total:165,destinationHours:60+35/60}),
  route('via Madrid',{total:186,destinationHours:72+50/60}),
  route('via both',{total:242,destinationHours:54.75}),
  route('basic',{total:245,destinationHours:141.75}),
  route('return via Seville',{total:316,destinationHours:71+25/60})
];
test('Best Value defaults to equal weights and preserves the three non-dominated La Palma routes',()=>{
  const ranked=rankItineraryComparisons(laPalma());
  assert.equal(ranked[0].route.name,'basic');
  assert.deepEqual(new Set(ranked.slice(0,3).map(r=>r.route.name)),new Set(['basic','via Madrid','via Seville']));
  assert.equal(ranked.length,5);
  assert.ok(ranked.slice(3).every(r=>r.assessment.bestValue.paretoFront>0));
  assert.match(rankingExplanation('balance',ranked[0].assessment),/50% cost \/ 50% destination time/);
});
test('adjustable Best Value weights change ranking; endpoints match explicit single-objective modes',()=>{
  for(const [weight,goal] of [[0,'lowest_cost'],[100,'more_time_at_preferred']]) {
    assert.deepEqual(rankItineraryComparisons(laPalma(),'balance',{timeWeight:weight}).map(r=>r.route.name),rankItineraryComparisons(laPalma(),goal).map(r=>r.route.name));
  }
  assert.equal(rankItineraryComparisons(laPalma(),'balance',{timeWeight:10})[0].route.name,'via Seville');
});
test('Best Value never treats unknown stay time as a zero-duration stay or partial prices as complete',()=>{
  const rows=[route('missing time',{total:10,destinationHours:null}),route('known',{total:200,destinationHours:20}),route('conflict',{total:1,destinationHours:1000,conflicts:1}),route('partial',{complete:false,total:null,known:0,missing:1,destinationHours:1000})];
  const ranked=rankItineraryComparisons(rows);
  assert.deepEqual(ranked.map(r=>r.route.name),['known','missing time','partial','conflict']);
  assert.equal(ranked[1].assessment.bestValue,undefined);
  assert.match(rankingExplanation('balance',ranked[1].assessment),/time unavailable/);
  assert.equal(rankItineraryComparisons([route('a',{total:15,destinationHours:null}),route('b',{total:10,destinationHours:null})])[0].route.name,'b');
});
test('Best Value handles zero fares and zero stays without nonfinite scores',()=>{
  const ranked=rankItineraryComparisons([route('free',{total:0,destinationHours:0}),route('paid',{total:15,destinationHours:0})]);
  assert.equal(ranked[0].route.name,'free');
  assert.ok(ranked.every(r=>Number.isFinite(r.assessment.bestValue.score)));
});
test('invalid weight falls back to 50 and out-of-range weights are clamped',()=>{
  for(const weight of [undefined,null,'bad','',true]) assert.equal(rankItineraryComparisons(laPalma(),'balance',{timeWeight:weight})[0].assessment.bestValue.timeWeight,50);
  assert.equal(rankItineraryComparisons(laPalma(),'balance',{timeWeight:-5})[0].assessment.bestValue.timeWeight,0);
  assert.equal(rankItineraryComparisons(laPalma(),'balance',{timeWeight:110})[0].assessment.bestValue.timeWeight,100);
});

test('Best Value weighted score outranks Pareto tier while retaining its label',()=>{
  const rows=[route('via Seville',{total:190,destinationHours:156+35/60}),
    route('via Madrid',{total:225,destinationHours:158+35/60}),
    route('via both',{total:296,destinationHours:161.25}),
    route('basic',{total:197,destinationHours:145.25}),
    route('return via Seville',{total:268,destinationHours:147+55/60})];
  const ranked=rankItineraryComparisons(rows,'balance');
  assert.deepEqual(ranked.map(r=>r.route.name),['via Seville','basic','via Madrid','via both','return via Seville']);
  assert.ok(ranked[1].assessment.bestValue.paretoFront>0);
});
